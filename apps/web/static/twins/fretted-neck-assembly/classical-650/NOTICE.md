# Notice

The files in this folder are a twin pack: the neck of a guitar of classical size, strung, as a model
(`fretted-neck-assembly.classical-650.glb`) and a data file
(`fretted-neck-assembly.classical-650.twin.json`).

- **Licence.** CERN Open Hardware Licence Version 2, Weakly Reciprocal (CERN-OHL-W-2.0). Its text is at
  [`../../CERN-OHL-W-2.0.txt`](../../CERN-OHL-W-2.0.txt).
- **Source location.** The pack is derived from the assembly `fretted-neck-assembly` and the cartridges
  `fretted-neck`, `fingerboard` and `string-nut`, by Innovaciones MADFAM, in
  <https://github.com/madfam-org/solid-hyperobjects> at commit
  `38ecea17d26bbb5804e3f6acf0470b8edab7d16b`. `PROVENANCE.json`, beside this file, names each
  cartridge's version and digest and the tools the pack was built with.
- **What was changed.** On 2026-12-19 the assembly was evaluated at the preset in
  `classical-650.preset.json`, its parts were cut into triangles, and the result was written as one
  binary glTF model and one data file. No dimension was changed. Strings, frets and tuning machines
  are bought parts: each is drawn from the simple solids its entry in the catalogue of
  [hyperobjects-spec](https://github.com/madfam-org/hyperobjects-spec) (Apache-2.0) builds from cited
  dimensions.
- **Status.** Unmeasured: no unit has been built and measured, and nothing is claimed about how the
  instrument sounds or plays.
