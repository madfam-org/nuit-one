# Notices

Nuit One is licensed under the GNU Affero General Public License, version 3 only ([LICENSE](LICENSE)).
The files named below are carried in this repository under licences of their own, and the AGPL does
not replace them.

## Synesthesia

[The practice bundle](apps/web/static/instruments) includes the MIT
[reference player](apps/web/static/instruments/player),
[gesture modules and response profiles](apps/web/static/instruments/playing)
and compiled performance graphs
from [sound-hyperobjects](https://github.com/madfam-org/sound-hyperobjects).
The [catalogue](apps/web/static/instruments/catalogue.json) identifies the
exact graph, player, compiler and geometry revisions and program digests. See the
[MIT licence](apps/web/static/instruments/LICENSE.txt), [source notice](apps/web/static/instruments/NOTICE.md)
and [per-instrument credits](apps/web/static/instruments/credits).
Calibration uses aggregate measurements from the credited
[CC0 sources](apps/web/static/instruments/CC0-1.0.txt). These programs
contain model coefficients. Audio is generated locally at play time.
The [live string buffer](apps/web/src/lib/synesthesia/resonance.ts) adapts
the MIT player's noise filter and uses the same licence.
Hardware sources linked from individual credits retain their own licences.

## Twin packs

A twin pack is an instrument as the pages draw it: a model whose parts have names, and a data file
that says where every string and fret is. Packs are not drawn by hand. Each is built by
`y4d-spec twin build`, the builder of [hyperobjects-spec](https://github.com/madfam-org/hyperobjects-spec),
from cartridges of the MADFAM hyperobjects commons, and committed here with a `PROVENANCE.json` that
names what it was built from. How they are built and checked is in
[docs/architecture/twin-packs.md](docs/architecture/twin-packs.md).

| Pack | Built from | At commit | Licence |
| --- | --- | --- | --- |
| `apps/web/static/twins/classical-guitar/classical-650` | [Classical guitar](apps/web/static/twins/classical-guitar/classical-650/NOTICE.md) and its nine cartridges from [solid-hyperobjects](https://github.com/madfam-org/solid-hyperobjects), by Innovaciones MADFAM | `41bc390553eb1f33883d9ecff5ab15ac0e64b12d` | CERN-OHL-W-2.0 |
| `apps/web/static/twins/fretted-neck-assembly/classical-650` | The assembly `fretted-neck-assembly` of [solid-hyperobjects](https://github.com/madfam-org/solid-hyperobjects), with its cartridges `fretted-neck` 1.0.0, `fingerboard` 1.0.0 and `string-nut` 1.0.0, by Innovaciones MADFAM | `38ecea17d26bbb5804e3f6acf0470b8edab7d16b` | CERN-OHL-W-2.0 |

- **Licence.** The cartridges and the assembly are licensed under the CERN Open Hardware Licence
  Version 2, Weakly Reciprocal (`CERN-OHL-W-2.0`). A pack is derived from them and is carried here
  under the same licence. Its text is at
  [apps/web/static/twins/CERN-OHL-W-2.0.txt](apps/web/static/twins/CERN-OHL-W-2.0.txt), and is served
  beside the packs. Each pack's folder also holds a `NOTICE.md` with what this section says about it,
  so that whoever fetches a pack from the site receives its notice with it.
- **Source location.** The source of a pack is the repository and commit in its row, which its
  `PROVENANCE.json` also names, with each cartridge's version and tree digest.
- **What was changed.** On 2026-12-19 the assembly was evaluated at the preset kept in the pack's
  folder, its parts were cut into triangles, and the result was written as one binary glTF model and
  one data file. No dimension was changed. Strings, frets and tuning machines are bought parts with no
  design of their own: each is drawn from the simple solids its entry in the catalogue of
  hyperobjects-spec (Apache-2.0) builds from cited dimensions.
- **Status.** Every pack here is `unmeasured`: no unit of the instrument has been built and measured,
  and nothing is claimed about how it sounds or plays.

## Guitar acoustics

The [classical guitar binding](apps/web/src/lib/guitar/acoustics/inputs.json)
and its [physical model](docs/architecture/guitar-acoustics.md) use the following sources.

- The projected dimensions, string gauges, cross-section calculations and
  attachment locations derive from the **classical-650** sources above, under
  CERN-OHL-W-2.0. See the [source and change notice](apps/web/static/twins/classical-guitar/classical-650/NOTICE.md).
  The projection leaves the twin pack untouched.
- The finger and bridge pluck parameters are projections of the two
  [original sound graphs](https://github.com/madfam-org/sound-hyperobjects/tree/15957ea47402ed96f815e6eb84549ed273a3b9de).
  Copyright © 2026 Innovaciones MADFAM S.A.S. de C.V. The complete MIT
  notice is the `notice` field of the binding. The offline player includes it.
- The fitted coefficients in [body.ts](apps/web/src/lib/guitar/acoustics/body.ts)
  use [Robert Mores’ 2021 archive of bridge mobility measurements](https://doi.org/10.5281/zenodo.4604577),
  [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). We converted
  hammer, accelerometer and microphone data to band levels, combined three
  reference guitars and fit effective masses and radiation gains. The
  archive contains other instruments used for comparison. No measured
  waveform is distributed with the model. The fit and assumptions are ours.

The [A minor demo](apps/web/src/lib/data/guitar-demo-performance.json)
and [Dos luces](apps/web/src/lib/data/guitar-dos-luces.json) are original
synthetic Nuit One scores under AGPL-3.0-only. The portable player includes
the project licence and notices for the JavaScript it ships.
