# Twin packs

> Last updated: 2026-12-19

A twin pack is an instrument as the pages draw it: a small 3D model whose parts have names, and a data
file that says where every string and fret is, in millimetres. It is built from the same cartridges of
the hyperobjects commons that a person would make the instrument from, at the same size. Nothing in a
pack is drawn by hand, and nothing in this repository models an instrument.

The contract is `instrument.twin.v1`. It belongs to the keystone,
[hyperobjects-spec](https://github.com/madfam-org/hyperobjects-spec) (`docs/TWIN_PACKS.md`), and so does
the builder, `y4d-spec twin build`.

## Where they are

Packs are committed under `apps/web/static/twins/<slug>/<preset>/` and served from the site's own origin
at `/twins/<slug>/<preset>/`. Each folder holds:

| File | What it is |
|---|---|
| `<slug>.<preset>.glb` | The model: one node per part, named after it, in millimetres, with no material |
| `<slug>.<preset>.twin.json` | What can be played, evaluated at the preset: each string's line and where it crosses every fret |
| `PROVENANCE.json` | What it was built from: the commons' repository and commit, each cartridge's version, licence and digest, the tools and the sha256 of both files |
| `<preset>.preset.json` | The preset file the builder was given. Its sha256 is in the provenance |

| Pack | What it is |
|---|---|
| `fretted-neck-assembly/classical-650` | The neck of a guitar of classical size, strung: 650 mm scale, six strings, 19 frets |

A pack is derived from cartridges under CERN-OHL-W-2.0 and is carried here under that licence, not under
this repository's AGPL: see [NOTICES.md](../../NOTICES.md).

Every pack here is `unmeasured`: a drawing at true size. No unit has been built, and nothing is claimed
about how the instrument sounds or plays.

## The check

`scripts/check-twin-packs.py` runs in CI (job «Twin packs») and needs no CAD kernel. For every pack it
checks that the model, the data file and the preset file are the ones the provenance names, by sha256;
that the data file is valid against the keystone's `instrument-twin` schema, at the keystone version the
pack was built with; that every node the data names is in the model; that the source and every cartridge
were built from a clean checkout of a full commit; that [NOTICES.md](../../NOTICES.md) names the pack,
its commit and its licence; and, with `--verify-main`, that the commit is on the commons' `main`.

```bash
uv run --python 3.12 --isolated --no-project \
  --with "hyperobjects-spec @ git+https://github.com/madfam-org/hyperobjects-spec@3d7e5ca6e16f62cd55ca50760d870ec8d8178c58" \
  python scripts/check-twin-packs.py --verify-main
```

The image smoke test (`scripts/smoke-web.sh`) also asks the built site for the pack and compares what
arrives with the provenance.

## Building a pack again

A pack is never edited. To change one, build it again from a commit on the commons' `main` and commit
all of its files together. Building needs the keystone's geometry extra, which brings a CAD kernel.

```bash
git clone https://github.com/madfam-org/solid-hyperobjects && cd solid-hyperobjects
git checkout 38ecea17d26bbb5804e3f6acf0470b8edab7d16b

python3.12 -m venv ../.venv-twin
../.venv-twin/bin/pip install \
  "hyperobjects-spec[geometry] @ git+https://github.com/madfam-org/hyperobjects-spec@3d7e5ca6e16f62cd55ca50760d870ec8d8178c58"

../.venv-twin/bin/y4d-spec twin build assemblies/fretted-neck-assembly/assembly.json --commons . \
  --preset <nuit-one>/apps/web/static/twins/fretted-neck-assembly/classical-650/classical-650.preset.json \
  --out <an empty folder>
```

Then copy the three files it writes over the pack's folder, update the commit in
[NOTICES.md](../../NOTICES.md) and in the commands above, move `SPEC_PIN` in `.github/workflows/ci.yml`
if the keystone changed, and run the check.

- The checkout must be clean and the commit must be on `main`: the provenance records both, and the
  check refuses anything else.
- The preset file sets each component to its cartridge's own `classical-650` preset.
- A warning from the builder is kept in the provenance. This pack carries one: the neck cartridge's
  constraint `scale_length <= 420`, which tells a maker that a neck this long does not fit most printer
  beds. It is advice about making the part and does not change the drawing.
