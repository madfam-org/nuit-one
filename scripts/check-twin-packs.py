#!/usr/bin/env python3
"""Check the twin packs this repository commits, without building them.

A twin pack is an instrument as the pages draw it: a model, a data file and a provenance file,
built from cartridges of the hyperobjects commons by `y4d-spec twin build` and committed here
(docs/architecture/twin-packs.md). Building one needs a CAD kernel; checking one does not.

    check-twin-packs.py [--root DIR] [--notices FILE] [--verify-main]

For every `PROVENANCE.json` under the root it checks that:

- the model, the data file and the preset file are the ones the provenance names, by sha256;
- the data file is valid against the keystone's `instrument-twin` schema, read from the installed
  `hyperobjects-spec`, whose version is the one the pack was built with;
- the data file and the provenance agree on the slug, the preset and the model;
- every node the data file names is a node of the model;
- the source and every cartridge name a commit and were built from a clean checkout;
- the notices file names the pack's folder, its source commit and each cartridge's licence.

`--verify-main` also asks GitHub whether the source commit is on the `main` branch of its
repository. It reads `GITHUB_TOKEN` when it is set and needs none for a public repository.

Exit code 0 when every pack passes, 1 when any check fails, 2 when the check could not run.
"""

from __future__ import annotations

import argparse
import hashlib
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
GITHUB_REPOSITORY = re.compile(r"https://github\.com/([A-Za-z0-9_.-]+)/([A-Za-z0-9_.-]+?)(?:\.git)?/?")
COMMIT = re.compile(r"[0-9a-f]{40}")
GLB_MAGIC = 0x46546C67
GLB_JSON_CHUNK = 0x4E4F534A


class CannotRun(Exception):
    """The check itself could not run: a missing package, or no answer from GitHub."""


def sha256_of(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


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
    return {node["name"] for node in doc.get("nodes", []) if isinstance(node, dict) and "name" in node}


def load_schema_validator():
    """The keystone's schema for a twin's data file, and the version of the package it came from."""
    try:
        from hyperobjects_schemas import load
        from jsonschema import Draft202012Validator
    except ImportError as exc:
        raise CannotRun(
            f"{exc}. Install the keystone: pip install "
            "'hyperobjects-spec @ git+https://github.com/madfam-org/hyperobjects-spec@<commit>'"
        ) from None
    return Draft202012Validator(load("instrument-twin")), metadata.version("hyperobjects-spec")


def commit_is_on_main(repository: str, commit: str) -> bool:
    """Whether GitHub says `commit` is `main` or one of its ancestors."""
    match = GITHUB_REPOSITORY.fullmatch(repository)
    if not match:
        raise CannotRun(f"{repository} is not a GitHub repository address")
    owner, name = match.groups()
    request = urllib.request.Request(
        f"https://api.github.com/repos/{owner}/{name}/compare/{commit}...main",
        headers={"Accept": "application/vnd.github+json", "User-Agent": "check-twin-packs"},
    )
    token = os.environ.get("GITHUB_TOKEN")
    if token:
        request.add_header("Authorization", f"Bearer {token}")
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            status = json.load(response).get("status")
    except urllib.error.HTTPError as exc:
        if exc.code == 404:
            return False
        raise CannotRun(f"GitHub answered {exc.code} for {owner}/{name}") from None
    except (urllib.error.URLError, TimeoutError, ValueError) as exc:
        raise CannotRun(f"GitHub could not be asked about {owner}/{name}: {exc}") from None
    # `main` compared with the commit as its base: ahead of it, or the same commit.
    return status in ("ahead", "identical")


def check_file(directory: Path, named: object, what: str, findings: list[str]) -> Path | None:
    """The file a provenance block names, when it is there and its sha256 is the one stated."""
    if not isinstance(named, dict) or not isinstance(named.get("file"), str):
        findings.append(f"the provenance names no {what}")
        return None
    name = named["file"]
    path = directory / name
    if Path(name).name != name or not path.is_file():
        findings.append(f"the {what} {name} is not beside the provenance")
        return None
    actual = sha256_of(path)
    if actual != named.get("sha256"):
        findings.append(
            f"the {what} {name} has sha256 {actual}, and the provenance says {named.get('sha256')}"
        )
    if "bytes" in named and named["bytes"] != path.stat().st_size:
        findings.append(
            f"the {what} {name} is {path.stat().st_size} bytes, and the provenance says {named['bytes']}"
        )
    return path


def check_origin(block: object, who: str, findings: list[str]) -> None:
    """A source or cartridge block: a repository, a full commit and a clean checkout."""
    if not isinstance(block, dict):
        findings.append(f"{who} is not described")
        return
    if not GITHUB_REPOSITORY.fullmatch(str(block.get("repository", ""))):
        findings.append(f"{who} names no GitHub repository")
    if not COMMIT.fullmatch(str(block.get("commit", ""))):
        findings.append(f"{who} names no full commit")
    if block.get("clean") is not True:
        findings.append(
            f"{who} was not built from a clean checkout (clean: {json.dumps(block.get('clean'))})"
        )


def check_pack(
    provenance_path: Path,
    notices: str | None,
    notices_name: str,
    validator,
    keystone_version: str,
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

    model_path = check_file(directory, provenance.get("model"), "model", findings)
    twin_path = check_file(directory, provenance.get("twin"), "data file", findings)

    source = provenance.get("source")
    check_origin(source, "the source", findings)
    cartridges = provenance.get("cartridges")
    if not isinstance(cartridges, list) or not cartridges:
        findings.append("the provenance lists no cartridge")
        cartridges = []
    for cartridge in cartridges:
        slug = cartridge.get("slug") if isinstance(cartridge, dict) else None
        check_origin(cartridge, f"the cartridge {slug}", findings)
        if isinstance(cartridge, dict) and not cartridge.get("licence"):
            findings.append(f"the cartridge {slug} states no licence")

    preset = provenance.get("preset") if isinstance(provenance.get("preset"), dict) else {}
    preset_id = preset.get("id")
    if preset.get("sha256") is not None:
        preset_path = directory / f"{preset_id}.preset.json"
        if not preset_path.is_file():
            findings.append(f"the preset file {preset_path.name} is not beside the provenance")
        elif sha256_of(preset_path) != preset["sha256"]:
            findings.append(f"the preset file {preset_path.name} is not the one the pack was built from")

    built_with = (provenance.get("tools") or {}).get("hyperobjects_spec")
    if built_with != keystone_version:
        findings.append(
            f"the pack was built with hyperobjects-spec {built_with}, "
            f"and the schema here is from {keystone_version}"
        )

    twin = read_json(twin_path, findings) if twin_path else None
    if twin is not None:
        for error in sorted(validator.iter_errors(twin), key=lambda e: list(e.absolute_path)):
            where = "/".join(str(part) for part in error.absolute_path) or "(the document)"
            findings.append(f"the data file is not valid at {where}: {error.message}")
        slug = source.get("slug") if isinstance(source, dict) else None
        if twin.get("slug") != slug:
            findings.append(f"the data file's slug is {twin.get('slug')!r}, and the provenance's is {slug!r}")
        if twin.get("preset") != preset_id:
            findings.append(
                f"the data file's preset is {twin.get('preset')!r}, and the provenance's is {preset_id!r}"
            )
        if twin.get("model") != {k: (provenance.get("model") or {}).get(k) for k in ("file", "sha256")}:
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
                named = {n.get("name") for n in nodes if isinstance(n, dict)}
                named |= {p.get("node") for p in playables if isinstance(p, dict)}
                for name in sorted(str(n) for n in named - in_model):
                    findings.append(f"the data file names the node {name}, which the model lacks")

    if notices is None:
        findings.append(f"there is no notices file at {notices_name}")
    else:
        try:
            folder = directory.resolve().relative_to(repo_root.resolve()).as_posix()
        except ValueError:
            folder = directory.name
        if folder not in notices:
            findings.append(f"{notices_name} does not name the pack's folder, {folder}")
        commit = source.get("commit") if isinstance(source, dict) else None
        if commit and commit not in notices:
            findings.append(f"{notices_name} does not name the source commit, {commit}")
        for licence in sorted({c["licence"] for c in cartridges if isinstance(c, dict) and c.get("licence")}):
            if licence not in notices:
                findings.append(f"{notices_name} does not name the licence {licence}")

    if verify_main and isinstance(source, dict):
        commit, repository = str(source.get("commit", "")), str(source.get("repository", ""))
        named = COMMIT.fullmatch(commit) and GITHUB_REPOSITORY.fullmatch(repository)
        if named and not commit_is_on_main(repository, commit):
            findings.append(f"the source commit {commit} is not on the main branch of {repository}")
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
        validator, keystone_version = load_schema_validator()
    except CannotRun as exc:
        print(f"cannot check: {exc}", file=sys.stderr)
        return 2
    packs = sorted(args.root.rglob("PROVENANCE.json"))
    if not packs:
        print(f"cannot check: no PROVENANCE.json under {args.root}", file=sys.stderr)
        return 2
    notices = args.notices.read_text(encoding="utf-8") if args.notices.is_file() else None

    failed = 0
    for provenance_path in packs:
        try:
            findings = check_pack(
                provenance_path,
                notices,
                args.notices.name,
                validator,
                keystone_version,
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
    print(f"{len(packs)} pack(s), {failed} failed; schema from hyperobjects-spec {keystone_version}")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
