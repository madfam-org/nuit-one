"""Compile a small, local binding of two Vibes graphs to the checked classical guitar.

Run with the sound reader from the spec pin below. See docs/architecture/guitar-acoustics.md.
No network, CAD kernel, running Vibes instance or recording is needed.
"""

from __future__ import annotations

import argparse
import hashlib
import io
import json
import math
import subprocess
import tarfile
import tempfile
from pathlib import Path

from guitar_body import plan_paths, project_body, shape_maps
from guitar_mesh import decode, measure, require
from hyperobjects_schemas.generator_output import canonical_json, tree_sha256
from hyperobjects_sound import bank_from_catalog, read_complex
from hyperobjects_sound.twin import load_twin

ROOT = Path(__file__).resolve().parents[1]
WEB = ROOT / "apps/web"
PREVIOUS = WEB / "static/twins/fretted-neck-assembly/classical-650"
PACK = WEB / "static/twins/classical-guitar/classical-650"
OUTPUT = WEB / "src/lib/guitar/acoustics/inputs.json"
MAPS = OUTPUT.with_name("shapes.json")
SPEC = "a48a7a8b890f7c594b78915e5bf57d43d531abcf"
SOLIDS = "41bc390553eb1f33883d9ecff5ab15ac0e64b12d"
CARTRIDGES = (
    "fretted-neck",
    "fingerboard",
    "string-nut",
    "guitar-rim",
    "guitar-plate",
    "guitar-brace",
    "guitar-bridge",
    "guitar-rosette",
    "guitar-saddle",
)
SOUNDS = "15957ea47402ed96f815e6eb84549ed273a3b9de"


def digest(data):
    return hashlib.sha256(data).hexdigest()


def source(repo, commit, path):
    return subprocess.check_output(["git", "-C", repo, "show", f"{commit}:{path}"])


def check_solids(repo, proof, preset):
    require(
        proof["source"]["commit"] == SOLIDS and proof["source"]["clean"],
        "Unexpected assembly source",
    )
    root = "assemblies/classical-guitar"
    require(
        preset == source(repo, SOLIDS, f"{root}/classical-650.preset.json"),
        "Changed assembly preset",
    )
    require(
        sorted(c["slug"] for c in proof["cartridges"]) == sorted(CARTRIDGES),
        "Changed cartridges",
    )
    archive = subprocess.check_output(
        ["git", "-C", repo, "archive", "--format=tar", SOLIDS, *CARTRIDGES]
    )
    with (
        tempfile.TemporaryDirectory() as temp,
        tarfile.open(fileobj=io.BytesIO(archive)) as f,
    ):
        f.extractall(temp, filter="data")
        for c in proof["cartridges"]:
            require(
                c["commit"] == SOLIDS
                and c["clean"]
                and tree_sha256(Path(temp) / c["slug"]) == c["tree_sha256"],
                f"Changed {c['slug']}",
            )
    return source(repo, SOLIDS, f"{root}/assembly.json")


def compatible_neck(twin):
    """Permit old Nuit takes only if the entire 34-member playing interface is unchanged."""
    proof = json.loads((PREVIOUS / "PROVENANCE.json").read_bytes())
    data = (PREVIOUS / proof["twin"]["file"]).read_bytes()
    old = json.loads(data)
    require(
        digest(data) == proof["twin"]["sha256"]
        and old["nodes"] == twin["nodes"][:34]
        and old["playables"] == twin["playables"],
        "Retire the old score binding before changing the neck",
    )
    return digest(data)


def section(triangles, x):
    """Signed boundary integrals of area, first and second moment in the YZ slice.

    Slicing the triangles instead of a bounding box retains the curved back,
    headstock holes, fret slots and stiffener channel.
    """
    area = moment = inertia = 0.0
    for tri in triangles:
        if not min(v[0] for v in tri) <= x < max(v[0] for v in tri):
            continue
        cuts = {}
        for a, b in zip(tri, (tri[1], tri[2], tri[0])):
            if (a[0] > x) != (b[0] > x):
                f = (x - a[0]) / (b[0] - a[0])
                cuts[b[0] > a[0]] = (a[1] + f * (b[1] - a[1]), a[2] + f * (b[2] - a[2]))
        (y, z), (u, v) = cuts[True], cuts[False]
        cross = y * v - z * u
        area += cross / 2
        moment += cross * (z + v) / 6
        inertia += cross * (z * z + z * v + v * v) / 12
    sign = -1 if area < 0 else 1
    return (sign * area, sign * moment, sign * inertia)


def neck_shape(solids, heel, slices=320):
    """Rayleigh estimate, static deflection under a tip load with a rigid head.

    Geometry only. Wood density, elastic modulus and tuner mass enter in the
    player, so assumptions cannot be confused with measurements of the neck.
    """
    pieces = {name: solids[name].triangles.tolist() for name in ("neck", "fingerboard")}
    tuners = [float(solids[f"tuner_{i}"].offset[0]) for i in range(1, 7)]
    (crown,) = {
        round(float(f.hi[2] - f.offset[2]), 6)
        for k, f in solids.items()
        if k.startswith("fret_")
    }
    tip = min(p[0] for tri in pieces["neck"] for p in tri)
    span = heel - tip
    dx = span / slices
    strips = []
    for i in range(slices):
        x = heel - dx * (i + 0.5)
        areas = [section(piece, x) for piece in pieces.values()]
        a, z, zz = (sum(v) for v in zip(*areas))
        if a <= 0 or zz <= z * z / a:
            raise ValueError(f"Invalid composite section at {x}")
        curvature = (x - tip) * dx / (zz - z * z / a) if x > 0 else 0
        strips.append((x, curvature, areas[0][0], areas[1][0]))

    def displacement(x):
        return sum(k * (u - x) for u, k, _, _ in strips if u > x)

    compliance = displacement(tip)
    modes = [(displacement(x) / compliance) ** 2 for x, *_ in strips]
    return {
        "joint_mm": heel,
        "tip_mm": round(tip, 4),
        "compliance_per_mm": round(compliance, 8),
        "neck_mm3": round(sum(d * row[2] * dx for d, row in zip(modes, strips)), 3),
        "fingerboard_mm3": round(
            sum(d * row[3] * dx for d, row in zip(modes, strips)), 3
        ),
        "tuner_factor": round(
            sum((displacement(x) / compliance) ** 2 for x in tuners), 8
        ),
        "crown_mm": round(crown, 6),
    }


def bind(solid, sounds):
    proof = json.loads((PACK / "PROVENANCE.json").read_bytes())
    model = (PACK / proof["model"]["file"]).read_bytes()
    preset = (PACK / "classical-650.preset.json").read_bytes()
    if (
        digest(model) != proof["model"]["sha256"]
        or digest(preset) != proof["preset"]["sha256"]
    ):
        raise ValueError("Changed geometry")
    assembly = check_solids(solid, proof, preset)
    parts = {c["id"]: c["source"] for c in json.loads(assembly)["components"]}
    strings = {}
    for i in range(1, 7):
        part = parts[f"string_{i}"]
        if part["key"] != "instrument-string":
            raise ValueError("Unknown string")
        strings[f"string_{i}"] = part["parameters"]
    with tempfile.TemporaryDirectory() as d:
        studies = []
        for slug in ("bridge-pluck", "finger-pluck"):
            directory = Path(d) / slug
            directory.mkdir()
            for name in ("project.json", "sound.graph.json"):
                (directory / name).write_bytes(source(sounds, SOUNDS, f"{slug}/{name}"))
            studies.append(read_complex(directory / "project.json"))
    signatures = {}
    for hz in (432, 440):
        bank = bank_from_catalog(studies, PACK, reference_hz=hz)
        signatures[str(hz)] = digest(canonical_json(bank) + b"\n")
        for study in bank["complexes"]:
            if len(study["voices"]) != 120 or study["source"]["licence"] != "MIT":
                raise ValueError("Expected complete classical plucks")
            for v in study["voices"]:
                if "fret" not in v["target"] and not math.isclose(
                    strings[v["node"]]["length_mm"], v["length_mm"], abs_tol=0.0006
                ):
                    raise ValueError("Assembly string and twin disagree")
    joint = json.loads(preset)["components"]["neck"]["joint_fret"]
    data = (PACK / proof["twin"]["file"]).read_bytes()
    require(digest(data) == proof["twin"]["sha256"], "Changed twin")
    twin = json.loads(data)
    previous = compatible_neck(twin)
    solids = decode(model)
    geometry = measure(solids, twin["playables"])
    operator, maps = project_body(solids, geometry)
    heel = next(
        p["contact"]["origin"][0]
        for p in twin["playables"]
        if p["id"] == f"fret_{joint}"
    )
    neck = json.loads(preset)["components"]["neck"]
    return {
        "geometry": bank["geometry"],
        "preset": {
            "nut_width": neck["nut_width"],
            "heel_width": neck["heel_width"],
            "joint_fret": int(joint),
            "scale_length": neck["scale_length"],
        },
        "assembly_sha256": digest(assembly),
        "strings": strings,
        "assembly_digest": proof["assembly_digest"],
        "neck": neck_shape(solids, heel),
        "compatible_neck": previous,
        "shape": geometry,
        "body": operator,
        "reader": SPEC,
        "commons": SOUNDS,
        "banks": signatures,
        "studies": {
            c["source"]["slug"]: {
                "sha256": c["source_sha256"],
                "attack_ms": c["source"]["attack_ms"],
                "from_saddle_mm": c["source"]["excitation"]["from_saddle_mm"],
                "modes": [
                    [m["ratio"], m["gain"], m["t60_s"]] for m in c["source"]["modes"]
                ],
            }
            for c in bank["complexes"]
        },
        "notice": studies[0]["graph"]["meta"]["notice"],
    }, {
        "twin_sha256": digest(data),
        "paths": plan_paths(solids),
        **shape_maps(geometry, maps),
    }


def study(folder):
    """Compare independent CAD builds without changing the registered pack."""
    original, base = load_twin(PACK)
    twin, proof = load_twin(folder)
    require(
        proof["source"] == base["source"]
        and proof["cartridges"] == base["cartridges"]
        and proof["tessellation"] == base["tessellation"]
        and proof["tools"] == base["tools"],
        "Use the same source, cartridges, builder and tessellation",
    )
    require(
        twin["playables"] == original["playables"]
        and twin["nodes"] == original["nodes"],
        "A body comparison must leave all playing coordinates unchanged",
    )
    check = json.loads((folder / "check.json").read_bytes())
    require(
        proof["assembly_digest"] == check["assembly_digest"]
        and check["components"] == 54
        and check["braces"] == 14,
        "Missing fit check for this assembly",
    )
    model = (folder / proof["model"]["file"]).read_bytes()
    require(digest(model) == proof["model"]["sha256"], "Changed study model")
    parts = decode(model)
    shape = measure(parts, twin["playables"])
    nominal = json.loads(OUTPUT.read_bytes())
    beam = neck_shape(parts, nominal["neck"]["joint_mm"])
    require(beam == nominal["neck"], "The neck differs")
    require(
        abs(shape["cavity_mm3"] / check["cavity_mm3"] - 1) < 0.001,
        "Cavity drift exceeds 0.1%",
    )
    for name, volume in shape["volumes_mm3"].items():
        require(
            abs(volume / check["solid_mm3"][name] - 1) < 0.005, f"Changed part {name}"
        )
    body, _ = project_body(parts, shape)
    record = {
        "reference": base["twin"]["sha256"],
        "model": proof["model"]["sha256"],
        "assembly": check["assembly_digest"],
        "study": twin["preset"],
        "shape": shape,
        "body": body,
    }
    with (folder / "study.json").open("x", encoding="utf-8") as f:
        json.dump(record, f, allow_nan=False)
        f.write("\n")
    print(f"Checked {folder.name} at {shape['cavity_mm3'] / 1e6:.3f} L.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--solid", type=Path)
    parser.add_argument("--sounds", type=Path)
    parser.add_argument(
        "--study",
        type=Path,
        nargs="+",
        help="Checked CAD experiment folders, outside the registered packs",
    )
    parser.add_argument("--write", action="store_true")
    args = parser.parse_args()
    if args.study:
        if args.write or args.solid or args.sounds:
            parser.error("Use --study alone")
        for folder in args.study:
            require(
                not folder.resolve().is_relative_to(PACK.parents[1]),
                "Keep experiments outside the twin packs",
            )
            study(folder)
        return
    if not args.solid or not args.sounds:
        parser.error("Specify --solid and --sounds to check or write the binding")
    result, maps = bind(args.solid, args.sounds)
    for out, values in ((OUTPUT, result), (MAPS, maps)):
        text = json.dumps(values, indent=2, ensure_ascii=False, allow_nan=False) + "\n"
        if args.write:
            out.write_text(text, encoding="utf-8")
        elif canonical_json(values) != canonical_json(
            json.loads(out.read_text(encoding="utf-8"))
        ):
            raise SystemExit(
                f"Changed {out.name}. Check the twin, graph pins and numerical environment."
            )
    print(
        f"2 graphs, 120 stops, both tunings. Air {result['shape']['cavity_mm3'] / 1e6:.3f} L. "
        f"Plate coordinates {result['body']['dofs']}."
    )


if __name__ == "__main__":
    main()
