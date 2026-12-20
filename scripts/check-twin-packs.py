#!/usr/bin/env python3
"""Check the twin packs this repository commits, without building them.

A twin pack is an instrument as the pages draw it: a model, a data file and a provenance file,
built from cartridges of the hyperobjects commons by `y4d-spec twin build` and committed here
(docs/architecture/twin-packs.md). Building one needs a CAD kernel; checking one does not.

    check-twin-packs.py [--root DIR] [--notices FILE] [--verify-main]

For every `PROVENANCE.json` under the root it checks that:

- the model, the data file and the preset file are the ones the provenance names, by sha256, and
  are real files beside it;
- the data file is valid against the keystone's `instrument-twin` schema, read from the installed
  `hyperobjects-spec`, which is the very builder the pack was built with: the same version, and
  the same builder files by sha256;
- the data file and the provenance agree on the slug, the preset and the model;
- every node the data file names is a node of the model;
- the source and every cartridge name one repository and one full commit, and nothing was changed
  in the folders they were built from;
- a `NOTICE.md` beside the pack, and the pack's row in the repository's notices file, name its
  source commit and each cartridge's licence.

It also refuses any file under the root that no pack vouches for, and any symbolic link.

`--verify-main` also asks GitHub whether the source commit is on the `main` branch of its
repository. It reads `GITHUB_TOKEN` when it is set and needs none for a public repository.

Exit code 0 when every pack passes, 1 when any check fails, 2 when the check could not run.
"""

from __future__ import annotations

import argparse
import hashlib
import importlib.util
import json
import os
import re
import struct
import sys
import urllib.error
import urllib.request
from importlib import metadata
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_ROOT = REPO_ROOT / "apps" / "web" / "static" / "twins"
DEFAULT_NOTICES = REPO_ROOT / "NOTICES.md"
CONTRACT = "instrument.twin.v1"
PROVENANCE = "PROVENANCE.json"
PACK_NOTICE = "NOTICE.md"
GITHUB_REPOSITORY = re.compile(r"https://github\.com/([A-Za-z0-9_.-]+)/([A-Za-z0-9_.-]+?)(?:\.git)?/?")
COMMIT = re.compile(r"[0-9a-f]{40}")
GLB_MAGIC = 0x46546C67
GLB_JSON_CHUNK = 0x4E4F534A


class CannotRun(Exception):
    """The check itself could not run: a missing package, or no answer from GitHub."""


def sha256_of(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def read_text(path: Path) -> str | None:
    """A file's text, or None when it is not there or is not UTF-8."""
    try:
        return path.read_text(encoding="utf-8")
    except (OSError, UnicodeDecodeError):
        return None


def read_json(path: Path, findings: list[str]) -> dict | None:
    try:
        doc = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError) as exc:
        findings.append(f"{path.name} cannot be read as JSON: {exc}")
        return None
    if not isinstance(doc, dict):
        findings.append(f"{path.name} is not a JSON object")
        return None
    return doc


def glb_node_names(path: Path) -> set[str]:
    """The names of the nodes of a binary glTF file, read from its JSON chunk."""
    raw = path.read_bytes()
    if len(raw) < 20:
        raise ValueError("the file is too short to be a binary glTF")
    magic, version, _length = struct.unpack_from("<III", raw, 0)
    chunk_length, chunk_type = struct.unpack_from("<II", raw, 12)
    if magic != GLB_MAGIC or version != 2 or chunk_type != GLB_JSON_CHUNK:
        raise ValueError("the file is not a binary glTF 2.0")
    doc = json.loads(raw[20 : 20 + chunk_length])
    nodes = doc.get("nodes") if isinstance(doc, dict) else None
    if not isinstance(nodes, list):
        raise ValueError("the model lists no nodes")
    return {n["name"] for n in nodes if isinstance(n, dict) and isinstance(n.get("name"), str)}


def builder_file_hashes() -> dict[str, str]:
    """The sha256 of the installed builder's own files, keyed as a provenance records them."""
    spec = importlib.util.find_spec("y4d_spec")
    if spec is None or not spec.submodule_search_locations:
        raise CannotRun("the installed hyperobjects-spec has no y4d_spec package")
    package = Path(next(iter(spec.submodule_search_locations)))
    return {f"y4d_spec/twin/{p.name}": sha256_of(p) for p in sorted((package / "twin").glob("*.py"))}


def load_keystone():
    """The keystone's schema for a twin's data file, its version, and its builder's file hashes."""
    try:
        from hyperobjects_schemas import load
        from jsonschema import Draft202012Validator
    except ImportError as exc:
        raise CannotRun(
            f"{exc}. Install the keystone: pip install "
            "'hyperobjects-spec @ git+https://github.com/madfam-org/hyperobjects-spec@<commit>'"
        ) from None
    validator = Draft202012Validator(load("instrument-twin"))
    return validator, metadata.version("hyperobjects-spec"), builder_file_hashes()


def commit_is_on_main(repository: str, commit: str) -> bool:
    """Whether GitHub says `commit` is `main` or one of its ancestors."""
    match = GITHUB_REPOSITORY.fullmatch(repository)
    if not match:
        raise CannotRun(f"{repository} is not a GitHub repository address")
    owner, name = match.groups()
    request = urllib.request.Request(
        # One commit a page: the answer's `status` is all that is read, and the list grows with `main`.
        f"https://api.github.com/repos/{owner}/{name}/compare/{commit}...main?per_page=1",
        headers={"Accept": "application/vnd.github+json", "User-Agent": "check-twin-packs"},
    )
    token = os.environ.get("GITHUB_TOKEN")
    if token:
        request.add_header("Authorization", f"Bearer {token}")
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            answer = json.load(response)
    except urllib.error.HTTPError as exc:
        if exc.code == 404:
            return False
        raise CannotRun(f"GitHub answered {exc.code} for {owner}/{name}") from None
    except (OSError, ValueError) as exc:
        raise CannotRun(f"GitHub could not be asked about {owner}/{name}: {exc}") from None
    status = answer.get("status") if isinstance(answer, dict) else None
    # `main` compared with the commit as its base: ahead of it, or the same commit.
    return status in ("ahead", "identical")


def names_whole(text: str, token: str) -> bool:
    """Whether `text` has `token` as a whole word: `CERN-OHL-W` is not named by `CERN-OHL-W-2.0`."""
    return re.search(rf"(?<![\w./-]){re.escape(token)}(?![\w/-]|\.\w)", text) is not None


def check_file(directory: Path, named: object, what: str, findings: list[str]) -> Path | None:
    """The file a provenance block names, when it is there and its sha256 is the one stated."""
    if not isinstance(named, dict) or not isinstance(named.get("file"), str):
        findings.append(f"the provenance names no {what}")
        return None
    name = named["file"]
    path = directory / name
    if Path(name).name != name or path.is_symlink() or not path.is_file():
        findings.append(f"the {what} {name} is not a file beside the provenance")
        return None
    actual = sha256_of(path)
    if actual != named.get("sha256"):
        findings.append(
            f"the {what} {name} has sha256 {actual}, and the provenance says {named.get('sha256')!r}"
        )
    if "bytes" in named and named["bytes"] != path.stat().st_size:
        findings.append(
            f"the {what} {name} is {path.stat().st_size} bytes, and the provenance says {named['bytes']!r}"
        )
    return path


def check_origin(block: object, who: str, findings: list[str]) -> None:
    """A source or cartridge block: a repository, a full commit, and nothing changed in its folder."""
    if not isinstance(block, dict):
        findings.append(f"{who} is not described")
        return
    if not GITHUB_REPOSITORY.fullmatch(str(block.get("repository", ""))):
        findings.append(f"{who} names no GitHub repository")
    if not COMMIT.fullmatch(str(block.get("commit", ""))):
        findings.append(f"{who} names no full commit")
    if block.get("clean") is not True:
        findings.append(
            f"{who} was built from a folder with changes, or it is not known "
            f"(clean: {json.dumps(block.get('clean'))})"
        )


def check_notices(
    directory: Path,
    commit: object,
    licences: list[str],
    notices: str | None,
    notices_name: str,
    repo_root: Path,
    findings: list[str],
) -> None:
    """The notice served beside the pack, and the pack's row in the repository's notices."""
    wanted = [str(commit)] if isinstance(commit, str) and commit else []
    wanted += licences

    beside = directory / PACK_NOTICE
    text = None if beside.is_symlink() else read_text(beside)
    if text is None:
        findings.append(f"there is no {PACK_NOTICE} beside the pack, or it cannot be read")
    else:
        for token in wanted:
            if not names_whole(text, token):
                findings.append(f"{PACK_NOTICE} does not name {token}")

    if notices is None:
        findings.append(f"there is no notices file at {notices_name}, or it cannot be read")
        return
    try:
        folder = directory.resolve().relative_to(repo_root.resolve()).as_posix()
    except ValueError:
        folder = directory.name
    rows = [line for line in notices.splitlines() if line.lstrip().startswith("|") and f"`{folder}`" in line]
    if not rows:
        findings.append(f"{notices_name} has no row for the pack's folder, `{folder}`")
        return
    for token in wanted:
        if not any(names_whole(row, token) for row in rows):
            findings.append(f"{notices_name} does not name {token} in the row of `{folder}`")


def check_pack(
    provenance_path: Path,
    notices: str | None,
    notices_name: str,
    validator,
    keystone_version: str,
    builder_hashes: dict[str, str],
    verify_main: bool,
    repo_root: Path,
) -> list[str]:
    findings: list[str] = []
    directory = provenance_path.parent
    provenance = read_json(provenance_path, findings)
    if provenance is None:
        return findings
    if provenance.get("contract") != CONTRACT:
        findings.append(f"the provenance's contract is {provenance.get('contract')!r}, not {CONTRACT}")

    model_block = provenance.get("model") if isinstance(provenance.get("model"), dict) else {}
    model_path = check_file(directory, provenance.get("model"), "model", findings)
    twin_path = check_file(directory, provenance.get("twin"), "data file", findings)

    source = provenance.get("source")
    check_origin(source, "the source", findings)
    source = source if isinstance(source, dict) else {}
    cartridges = provenance.get("cartridges")
    if not isinstance(cartridges, list) or not cartridges:
        findings.append("the provenance lists no cartridge")
        cartridges = []
    licences: set[str] = set()
    for cartridge in cartridges:
        slug = cartridge.get("slug") if isinstance(cartridge, dict) else None
        check_origin(cartridge, f"the cartridge {slug}", findings)
        if not isinstance(cartridge, dict):
            continue
        if isinstance(cartridge.get("licence"), str) and cartridge["licence"]:
            licences.add(cartridge["licence"])
        else:
            findings.append(f"the cartridge {slug} states no licence")
        # One commit of one repository: the one `--verify-main` asks about.
        if (cartridge.get("repository"), cartridge.get("commit")) != (
            source.get("repository"),
            source.get("commit"),
        ):
            findings.append(f"the cartridge {slug} is not from the source's repository and commit")

    preset = provenance.get("preset")
    preset_id = preset.get("id") if isinstance(preset, dict) else None
    if not isinstance(preset_id, str) or not re.fullmatch(r"[a-z0-9]+(-[a-z0-9]+)*", preset_id):
        findings.append("the provenance names no preset")
        preset_id = None
    elif preset.get("sha256") is None:
        # The builder records no hash only for a pack built at the source's own defaults, with no file.
        if preset_id != "defaults":
            findings.append(f"the provenance has no sha256 for the preset {preset_id}")
    else:
        preset_path = directory / f"{preset_id}.preset.json"
        if preset_path.is_symlink() or not preset_path.is_file():
            findings.append(f"the preset file {preset_path.name} is not a file beside the provenance")
        elif sha256_of(preset_path) != preset["sha256"]:
            findings.append(f"the preset file {preset_path.name} is not the one the pack was built from")

    tools = provenance.get("tools") if isinstance(provenance.get("tools"), dict) else {}
    built_with = tools.get("hyperobjects_spec")
    if built_with != keystone_version:
        findings.append(
            f"the pack was built with hyperobjects-spec {built_with!r}, "
            f"and the schema here is from {keystone_version}"
        )
    if tools.get("sha256") != builder_hashes:
        findings.append("the builder's files are not the ones of the hyperobjects-spec installed here")

    twin = read_json(twin_path, findings) if twin_path else None
    if twin is not None:
        for error in sorted(validator.iter_errors(twin), key=lambda e: [str(p) for p in e.absolute_path]):
            where = "/".join(str(part) for part in error.absolute_path) or "(the document)"
            findings.append(f"the data file is not valid at {where}: {error.message}")
        if twin.get("slug") != source.get("slug"):
            findings.append(
                f"the data file's slug is {twin.get('slug')!r}, "
                f"and the provenance's is {source.get('slug')!r}"
            )
        if twin.get("preset") != preset_id:
            findings.append(
                f"the data file's preset is {twin.get('preset')!r}, and the provenance's is {preset_id!r}"
            )
        if twin.get("model") != {key: model_block.get(key) for key in ("file", "sha256")}:
            findings.append("the data file and the provenance name different models")
        stem = f"{twin.get('slug')}.{twin.get('preset')}"
        if model_path and model_path.name != f"{stem}.glb":
            findings.append(f"the model is not named {stem}.glb")
        if twin_path and twin_path.name != f"{stem}.twin.json":
            findings.append(f"the data file is not named {stem}.twin.json")
        if model_path:
            try:
                in_model = glb_node_names(model_path)
            except (ValueError, struct.error) as exc:
                findings.append(f"the model cannot be read: {exc}")
            else:
                nodes = twin.get("nodes") if isinstance(twin.get("nodes"), list) else []
                playables = twin.get("playables") if isinstance(twin.get("playables"), list) else []
                named = [n.get("name") for n in nodes if isinstance(n, dict)]
                named += [p.get("node") for p in playables if isinstance(p, dict)]
                for name in sorted({n for n in named if isinstance(n, str)} - in_model):
                    findings.append(f"the data file names the node {name}, which the model lacks")

    check_notices(
        directory, source.get("commit"), sorted(licences), notices, notices_name, repo_root, findings
    )

    if verify_main:
        commit, repository = str(source.get("commit", "")), str(source.get("repository", ""))
        named_fully = COMMIT.fullmatch(commit) and GITHUB_REPOSITORY.fullmatch(repository)
        if named_fully and not commit_is_on_main(repository, commit):
            findings.append(f"the source commit {commit} is not on the main branch of {repository}")
    return findings


def vouched_files(provenance_path: Path) -> set[Path]:
    """The files a pack's folder may hold: the ones its provenance names, and its notice."""
    directory = provenance_path.parent
    names = {PROVENANCE, PACK_NOTICE}
    try:
        provenance = json.loads(provenance_path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        provenance = None
    if isinstance(provenance, dict):
        for key in ("model", "twin"):
            block = provenance.get(key)
            if isinstance(block, dict) and isinstance(block.get("file"), str):
                names.add(block["file"])
        preset = provenance.get("preset")
        if isinstance(preset, dict) and isinstance(preset.get("id"), str):
            names.add(f"{preset['id']}.preset.json")
    return {directory / name for name in names}


def licence_names(provenance_paths: list[Path]) -> set[str]:
    """The licences the packs' cartridges state: each may have its text at the root, as `<id>.txt`."""
    names: set[str] = set()
    for path in provenance_paths:
        try:
            provenance = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            continue
        cartridges = provenance.get("cartridges") if isinstance(provenance, dict) else None
        for cartridge in cartridges if isinstance(cartridges, list) else []:
            if isinstance(cartridge, dict) and isinstance(cartridge.get("licence"), str):
                names.add(cartridge["licence"])
    return names


def check_strays(root: Path, provenance_paths: list[Path]) -> list[str]:
    """Everything under the root is served to anyone: refuse what no pack vouches for, and any link."""
    allowed: set[Path] = set()
    for path in provenance_paths:
        allowed |= vouched_files(path)
    allowed |= {root / f"{licence}.txt" for licence in licence_names(provenance_paths)}
    findings = []
    for path in sorted(root.rglob("*")):
        where = path.relative_to(root).as_posix()
        if path.is_symlink():
            findings.append(f"{where} is a symbolic link")
        elif path.is_file() and path not in allowed:
            findings.append(f"{where} is a file no pack vouches for")
    return findings


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Check the committed twin packs against their provenance.")
    parser.add_argument("--root", type=Path, default=DEFAULT_ROOT, help="the folder the packs are under")
    parser.add_argument("--notices", type=Path, default=DEFAULT_NOTICES, help="the repository's notices file")
    parser.add_argument(
        "--repo-root", type=Path, default=REPO_ROOT, help="what the notices name folders from"
    )
    parser.add_argument(
        "--verify-main", action="store_true", help="ask GitHub that each source commit is on main"
    )
    args = parser.parse_args(argv)

    try:
        validator, keystone_version, builder_hashes = load_keystone()
    except CannotRun as exc:
        print(f"cannot check: {exc}", file=sys.stderr)
        return 2
    packs = sorted(p for p in args.root.rglob(PROVENANCE) if not p.is_symlink())
    if not packs:
        print(f"cannot check: no {PROVENANCE} under {args.root}", file=sys.stderr)
        return 2
    notices = read_text(args.notices)

    failed = 0
    for provenance_path in packs:
        try:
            findings = check_pack(
                provenance_path,
                notices,
                args.notices.name,
                validator,
                keystone_version,
                builder_hashes,
                args.verify_main,
                args.repo_root,
            )
        except CannotRun as exc:
            print(f"cannot check {provenance_path.parent}: {exc}", file=sys.stderr)
            return 2
        label = provenance_path.parent.relative_to(args.root).as_posix()
        if findings:
            failed += 1
            print(f"FAIL {label}")
            for finding in findings:
                print(f"  - {finding}")
        else:
            print(f"ok   {label}")
    strays = check_strays(args.root, packs)
    if strays:
        failed += 1
        print(f"FAIL {args.root.name}/")
        for finding in strays:
            print(f"  - {finding}")
    print(f"{len(packs)} pack(s), {failed} failed; schema from hyperobjects-spec {keystone_version}")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
