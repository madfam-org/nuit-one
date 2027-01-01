"""Check or refresh the same-origin instrument bundle from a pinned sound commons.

Requires the base compiler, Python 3.12+ and a checkout containing the named
revision. This command reads committed objects. It never fetches recordings.
"""

import argparse
import csv
import gzip
import hashlib
import io
import json
import posixpath
import re
import subprocess
import tempfile
import zlib
from pathlib import Path

from hyperobjects_schemas.generator_output import canonical_json
from hyperobjects_sound import read_complex
from hyperobjects_sound.graph import compile_program
from hyperobjects_sound.performance import check_geometry
from hyperobjects_sound.twin import load_twin

WEB = Path(__file__).resolve().parents[1] / "apps/web"
BUNDLE = WEB / "static/instruments"
INDEX = BUNDLE / "catalogue.json"
# Keep the graph and credit revision aligned with the Yantra4D packs.
SOUNDS = "92bd6e3c8fde603daa2d3503355d00079f51c599"
PLAYER_REVISION = "745773b98c104442ad3ba4cceadb35fe78280aaa"
SPEC = "e13c4e7f87bc246eda9b32d32227d8ffb1f41d58"
UPSTREAM = "https://github.com/madfam-org/sound-hyperobjects"
PLAYER = [
    "audio",
    "math",
    "motion",
    "noise",
    "perform",
    "phrasing",
    "response",
    "sources",
    "strings",
]


def sha(data):
    return hashlib.sha256(data).hexdigest()


def git(repo, *args):
    return subprocess.check_output(["git", "-C", str(repo), *args])


def source(repo, name, revision=SOUNDS):
    return git(repo, "show", f"{revision}:{name}")


def catalogue(repo):
    text = source(repo, "docs/instruments/selection/comparison.csv").decode()
    order = {
        r["representative"]: int(r["rank"])
        for r in csv.DictReader(io.StringIO(text))
        if int(r["rank"]) <= 50
    }
    if len(order) != 50:
        raise ValueError("Selection changed")
    paths = git(repo, "ls-tree", "-r", "--name-only", SOUNDS).decode().splitlines()
    instruments = []
    # Only the new performance type has this final node. Read the published
    # directory first so compilation never has to walk the recording studies.
    readme = source(repo, "README.md").decode()
    section = readme.split("<!-- physical:start -->", 1)[1].split(
        "<!-- physical:end -->", 1
    )[0]
    for key in re.findall(r"\]\(([a-z0-9-]+)/docs/README\.md\)", section):
        if f"{key}/sound.graph.json" not in paths or key in instruments:
            raise ValueError(f"Bad instrument listing for {key}")
        instruments.append(key)
    if not instruments or instruments[0] != "classical-guitar":
        raise ValueError("The guitar binding is required")
    return [(key, order.get(key)) for key in instruments]


def independent_pack(folder):
    """The analysis archive may store the model as a gzip sibling."""
    provenance = (folder / "PROVENANCE.json").read_bytes()
    cert = json.loads(provenance)
    model, twin = (cert[k]["file"] for k in ("model", "twin"))
    if any(
        name in ("", ".", "..") or name != Path(name).name for name in (model, twin)
    ):
        raise ValueError("Invalid pack filename")
    if (folder / model).is_file():
        return load_twin(folder)
    size = cert["model"]["bytes"]
    if not isinstance(size, int) or not 0 < size < 512 * 1024**2:
        raise ValueError("Invalid mesh size")
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        with gzip.open(folder / (model + ".gz"), "rb") as f:
            raw = f.read(size + 1)
        if len(raw) != size:
            raise ValueError("Archive length mismatch")
        (root / "PROVENANCE.json").write_bytes(provenance)
        (root / model).write_bytes(raw)
        (root / twin).write_bytes((folder / twin).read_bytes())
        return load_twin(root)


def compile_item(folder, key, rank, pack):
    item = read_complex(folder / key / "project.json")
    data = compile_program(item["graph"])
    net = data["instrument"]
    ref = net["origin"]
    if ref["slug"] != key or item["licence"] != "MIT" or ref["status"] != "unmeasured":
        raise ValueError(f"Unexpected source for {key}")
    if pack:
        check_geometry(data, *independent_pack(pack / key))
    raw = canonical_json(data) + b"\n"
    root = net["response"]
    row = {
        "slug": key,
        "name": item["name"],
        "rank": rank,
        "family": net["family"],
        "action": net["actuator"]["kind"],
        "ports": len(net["ports"]),
        "elements": len(net["systems"]),
        "calibration": root.get("relation", "model"),
        "observations": len(root.get("ids", [])),
        "assembly": ref["commit"],
        "sha256": sha(raw),
        "bytes": len(raw),
        "source": sha((folder / key / "sound.graph.json").read_bytes()),
    }
    return row, raw


def linked_text(repo, path, revision=SOUNDS):
    """Resolve relative project links against the exact published tree."""
    text = source(repo, path, revision).decode()

    def link(match):
        ref = match.group(1)
        if ref.startswith(("#", "https://", "http://", "<")):
            return match.group(0)
        target = posixpath.normpath(posixpath.join(posixpath.dirname(path), ref))
        if target.startswith(("/", "../")):
            raise ValueError(f"Link outside source tree at {path}")
        return f"]({UPSTREAM}/blob/{revision}/{target})"

    return re.sub(r"\]\(([^)\s]+)\)", link, text).encode()


def bundle(repo, pack=None):
    rows = []
    keys = catalogue(repo)
    for name in PLAYER:
        yield f"player/{name}.mjs", source(
            repo, f"docs/instruments/player/{name}.mjs", PLAYER_REVISION
        )
    for name in ("stroke", "profiles", "balance", "gesture"):
        yield f"playing/{name}.mjs", source(
            repo, f"docs/instruments/playing/{name}.mjs", PLAYER_REVISION
        )
    yield "LICENSE.txt", source(repo, "LICENSE")
    yield "NOTICE.md", linked_text(repo, "NOTICE.md", PLAYER_REVISION)
    yield "CC0-1.0.txt", source(repo, "docs/licences/CC0-1.0.txt")
    with tempfile.TemporaryDirectory() as td:
        root = Path(td)
        for k, rank in keys:
            p = root / k
            p.mkdir()
            for name in ("project.json", "sound.graph.json"):
                (p / name).write_bytes(source(repo, k + "/" + name))
            row, raw = compile_item(root, k, rank, pack)
            rows.append(row)
            yield (
                "programs/" + k + ".json.gz",
                gzip.compress(raw, compresslevel=9, mtime=0),
            )
            yield "credits/" + k + ".md", linked_text(repo, k + "/docs/README.md")
    catalog = {
        "revision": SOUNDS,
        "player_revision": PLAYER_REVISION,
        "compiler": SPEC,
        "upstream": UPSTREAM,
        "instruments": rows,
    }
    yield "catalogue.json", canonical_json(catalog) + b"\n"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("sounds", type=Path)
    parser.add_argument(
        "--packs",
        type=Path,
        help="Check against an independent analysis pack per assembly",
    )
    parser.add_argument("--write", action="store_true")
    args = parser.parse_args()
    names = set()
    for name, data in bundle(args.sounds, args.packs):
        target = BUNDLE / name
        if not target.resolve().is_relative_to(BUNDLE.resolve()) or target.is_symlink():
            raise ValueError("Unexpected bundle location")
        if args.write:
            target.parent.mkdir(parents=True, exist_ok=True)
            # A player-only update should leave a verified program untouched
            # even when the local zlib emits a different stream or OS byte.
            same = False
            if name.endswith(".gz") and target.is_file():
                try:
                    same = gzip.decompress(target.read_bytes()) == gzip.decompress(data)
                except (gzip.BadGzipFile, EOFError, zlib.error):
                    pass
            if not same:
                target.write_bytes(data)
        actual = target.read_bytes()
        if name.endswith(".gz"):
            # Ignore gzip header and compressor differences between runtimes.
            actual = gzip.decompress(actual)
            data = gzip.decompress(data)
        if actual != data:
            raise ValueError(f"Regenerate {name}")
        names.add(name)
    unexpected = {
        str(f.relative_to(BUNDLE)) for f in BUNDLE.rglob("*") if f.is_file()
    } - names
    if unexpected:
        raise ValueError(f"Review stale files {sorted(unexpected)}")
    rows = json.loads(INDEX.read_bytes())["instruments"]
    noun = "instrument" if len(rows) == 1 else "instruments"
    print(f"{len(rows)} {noun}, {sum(r['ports'] for r in rows)} gestures at {SOUNDS}")


if __name__ == "__main__":
    main()
