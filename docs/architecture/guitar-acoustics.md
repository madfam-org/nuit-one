# Playing the classical guitar twin

Nuit One can perform an original score or a new take on the same six strings that the stage draws. A take contains gestures. The player calculates the sound again on every performance. Neither playback nor WAV export opens a recording, needs a microphone or calls a service.

The `classical-guitar/classical-650` [twin pack](twin-packs.md) covers the body, bridge, bracing and strung neck. The [source assembly](https://github.com/madfam-org/solid-hyperobjects/tree/41bc390553eb1f33883d9ecff5ab15ac0e64b12d/assemblies/classical-guitar) has merged. Its [provenance](../../apps/web/static/twins/classical-guitar/classical-650/PROVENANCE.json) pins the parts, tools and outputs. The [demo switch](twin-stage.md#the-switch) remains off in production. Its status is **unmeasured**. The surfaces and contacts come from the drawing. Material properties, constraints, string construction and playing forces are assumptions. No instrument built from this drawing was available for identification.

## Play

In an installed checkout with the usual [development environment](../../README.md), start the web app locally.

```sh
TWIN_STAGE_ENABLED=true pnpm --filter @nuit-one/web dev
```

Open `/practice/guitar/demo`. The server switch remains off by default. With the switch off, the original practice player stays available. With it on, the page checks the pack before starting the physical model. **Follow score** shows the same notes on the stage or flat view. Reduced motion and missing WebGL2 select the flat view. A failed instrument load offers a retry.

To build a single local file with the complete instrument, study, take recorder and renderer, use a new file name.

```sh
cd apps/web
node tools/guitar-studio.mjs /tmp/nuit-guitar.html
```

Open that file directly in a current browser. The portable file includes the 3D assembly and a projected drawing, with the model and twin data embedded. The stage loader checks the GLB against the twin’s digest even offline. The in-memory loader accepts only those two pack files. Opening the provenance link takes you to the inline credits. No database or local server is needed.

Choose **Dos luces** in **Performance** and press Play. The [new study](../../apps/web/src/lib/data/guitar-dos-luces.json) starts with one pitch on two strings, moves to shorter strokes near the bridge, then closes with three natural harmonics. All 79 notes carry finger assignments for the stage. Two body taps enter as forces. The [A minor étude](../../apps/web/src/lib/data/guitar-demo-performance.json) remains the initial selection.

1. Fret one note per string. Tap the open note to release that fret. Use the arrows and Enter on the neck, or keys **1–6** to play a string. String 1 is high E. On a phone the frets scroll horizontally.
2. Sweep the right-hand area or press **D** or **U**. Press **X** to damp. For a useful A/B check, pluck the same open A at 112 mm and 36 mm from the saddle, then add palm mute. Compare open G with fret 5 on the D string. The two Gs have different gauges and speaking lengths.
3. **Record take** starts timing at the first stroke. Try a slide or legato by playing two successive frets on one string. For a natural harmonic touch a diamond. Finish with **Stop take** and listen with Play. The speed control changes practice timing while keeping the tuning.
4. **Save score** writes local JSON. **Open score** brings it back. **Save WAV** renders the selected performance at full speed in stereo, 48 kHz, 24-bit PCM. Takes stay in the page until you leave. Save any you want to keep.
5. Choose **Instrument** to turn the guitar or **Inside** to open directly on the bracing. Use **Back** for the rear braces and **Modes** to show movement. These are greatly amplified relative displacements at a slowed rate. They illustrate individual modes, independent of the notes being played. The accessible drawing uses the same part boundaries when the 3D renderer is unavailable.
6. Tap the top, bridge and back. Open **Dimensions and tap response** to see the build dimensions or the brace schedule, and to compare the three simulated taps. The worker applies equal strength (0.72) for each, renders 420 ms in stereo at 48 kHz and evaluates the mono sum every 2 Hz from 50 to 650 Hz. Levels share the loudest bin, so differences in level survive. The strongest bins can coincide, for instance 184 Hz on the top and bridge at the reference setting.
7. Change A4, depth, plate thickness, hole diameter, fan height or bridge mass under **Guitar setup and sources**. Replay the same gestures to compare. Save with the new setup before switching performances to keep a variation.

## Preview a Vibes bank locally

For an isolated pluck from [Vibes Lab](https://vibes-lab.madfam.io/), choose **Export for Nuit.one** on a compatible guitar study. This produces an `instrument.sound.v1` file for the [650 mm fretted neck](../../apps/web/static/twins/fretted-neck-assembly/classical-650/NOTICE.md).

With the local development server and demo switch enabled as above, expand **Preview a local sound bank** under the guitar demo. Choose **Open a Vibes bank**. The file stays in the browser. The reader checks the twin, the source and model identifiers, every string and stop, and the mode limits before playing. Use the fretboard or arrow keys to move between positions. **Same note** keeps unisons on different strings distinct. Switch plucking positions to hear the change in spectrum. **Save WAV** exports the isolated note as 48 kHz, 16-bit mono PCM. The full instrument in the studio has a separate stereo performance renderer.

The preview plays on its own and leaves the demo's transport, score and twin pack unchanged. The [reader](../../apps/web/src/lib/guitar/sound-bank.ts) checks that a bank fits this neck. It does not rebuild the voices from their sound graphs. To compare a bank byte for byte with its source, run [`ho-sound verify`](https://github.com/madfam-org/hyperobjects-spec/blob/main/docs/SOUND_COMPLEXES.md) with the original sound collection, this neck pack and the bank's reference frequency. Neither the preview nor the page below checks a study's licence. A `null` licence means a local draft, with no grant to redistribute it.

To make a standalone preview with no server or account, run these commands from `apps/web` after installing dependencies.

```sh
out=$(mktemp -d)
curl -fsS 'https://vibes-lab.madfam.io/api/v1/bank?reference_hz=440' -o "$out/bank.json"
node tools/sound-preview.mjs "$out/bank.json" "$out/preview.html"
```

Open the resulting HTML file directly. Use `reference_hz=432` and a fresh output path to try the other reference tuning. Each published bank contains two plucks with 120 positions apiece. The standalone page embeds the selected bank, neck data and provenance. Keep it local, with the neck pack's [notice](../../apps/web/static/twins/fretted-neck-assembly/classical-650/NOTICE.md) and [licence](../../apps/web/static/twins/CERN-OHL-W-2.0.txt). The preview control is excluded from production builds, and the normal demo switch stays off by default.

## Render a score without the browser

From `apps/web`, the local [command-line renderer](../../apps/web/tools/guitar-render.mjs) uses the same checked neck, input checks, tuning, solver and WAV writer. It accepts 44,100, 48,000 (default) or 96,000 Hz. A render prints a JSON summary and refuses to overwrite a file. These commands use a new output directory and require no running server.

```sh
out=$(mktemp -d)
node tools/guitar-render.mjs src/lib/data/guitar-dos-luces.json "$out/dos-luces.wav"
```

For a directory of saved scores, use the same `out` and run this loop.

```sh
for score in ./takes/*.json
do
  node tools/guitar-render.mjs "$score" "$out/$(basename "$score" .json).wav" 96000
done
```

To author a variation, start with a saved score. Keep note IDs stable, give every new ID its own entry under `style.acoustic.hand`, and use seconds for `onset` and `offset`. For a tone comparison, leave one note's pitch and timing unchanged and edit its `pickMm`. For a change of position, match its `midi` to the chosen `string` and `fret`. A slide, hammer-on or pull-off follows the preceding note on the same string. `palm` ranges from 0 to 1. Save your variation under a new name.

## What crosses the boundary

- [Solid hyperobjects](https://github.com/madfam-org/solid-hyperobjects/tree/41bc390553eb1f33883d9ecff5ab15ac0e64b12d) supply a 650 mm scale, a 52 mm nut, a 12th-fret joint, 19 frets, individual string gauges, endpoints, crossing points, contact normals and a 54-member mesh. The 490 × 370 mm hollow body has a rim, linings, end blocks, a perforated soundboard with inlay, back, 14 separate braces, bridge and saddle. The 34 members of the original neck retain their playing geometry. The pack retains its own provenance and licence.
- The [finger](https://github.com/madfam-org/sound-hyperobjects/tree/15957ea47402ed96f815e6eb84549ed273a3b9de/finger-pluck) and [bridge](https://github.com/madfam-org/sound-hyperobjects/tree/15957ea47402ed96f815e6eb84549ed273a3b9de/bridge-pluck) studies are original MIT sound graphs. The spec reader evaluates them against the pack. Their pluck distances, attack, relative modal gains and decay times shape the hand model. The native graphs and `instrument.sound.v1` format stay in the commons.
- [The compiler](../../scripts/compile-guitar.py) records the two graph digests, the geometry and assembly digests, both bank digests, the material-independent neck integrals, projected body matrices and credits in [inputs.json](../../apps/web/src/lib/guitar/acoustics/inputs.json). It reads pinned Git objects. For synthesis the player needs only this projection plus the pack’s `instrument.twin.v1` data. The 3D display also uses the GLB.
- Nuit One owns tempo, fingering, performance and audio. The input is the existing [guitar score](../../apps/transcriber/src/nuit_transcriber/schema/guitar-performance.v1.schema.json). New takes use `nuit.guitar-performance/1`, with `style.acoustic.version = 1`, `twin` (SHA-256 of the original twin JSON), `commons` (sound repository revision), `setup` (`referenceHz`, `depthMm`, `plateMm`, `holeMm`, `fanPercent`, `bridgePercent`) and `hand` keyed by note ID (`pickMm` in millimetres and `palm` from 0 to 1). Finger assignments for both hands, string, fret, velocity, onsets, offsets, techniques and taps stay in the normal score fields. A live key or touch identifies a stop but leaves the left-hand finger unspecified.

Only synthetic, standard-tuned, uncapoed classical scores matching this neck can be opened. A compatible older score can omit `style.acoustic`. For older acoustic scores the importer accepts just the pinned neck digest in `compatible_neck`, after the compiler verifies all the playing coordinates. They will sound different on this body. File limit is 1 MiB, with up to 1,024 combined notes and taps, 90 seconds of onsets and up to 5 seconds for final offsets. Each note needs a playable position. A connected gesture needs a predecessor on that course. The importer checks before scheduling, rebuilds a playable score and ignores external links. Export captures the performance settings, not a lossless edit of imported annotations or beat maps.

## From contact to sound

The [acoustics modules](../../apps/web/src/lib/guitar/acoustics) share one set of equations between the audio thread and the file renderer.

### Geometry and pitch

`instrument.ts` verifies the original bytes and indexes the same pack as the stage. For each of the 120 open or fretted positions it keeps both the unpressed crossing and the stopped centre line. At a fret the string centre sits one radius above the 1.09 mm crown. Distances include the lateral fan and vertical action. The next crown supplies a unilateral clearance constraint. The solver works in SI units.

For open length `L₀`, speaking length `L`, linear density `μ`, bending rigidity `EI` and axial stiffness `EA`, the model uses

```text
T₀ = μ (2 L₀ f₀)² − EI (π / L₀)²
ΔL = max(0, |nut − stop| + L − L₀)
T  = T₀ + EA ΔL / L₀
B  = EI (π / L)² / T
fₙ = n / (2 L) √((T / μ) (1 + B n²))
```

The open note fixes the tuning target. Fretted pitch follows length, tension and stiffness. MIDI labels validate the score. The readout shows string pitch before the further effects of coupling, amplitude, bends and vibrato. Gauges come from the assembly. Effective densities and elastic moduli for plain nylon and wound bass strings are assumptions listed in `instrument.ts`.

The compiler slices the actual two timber meshes at 320 locations along the assembly. Oriented edge integrals account for voids. The bending estimate uses the composite second moment of area, a clamped heel, a rigid head and six tuner positions. The effective volumes are weighted by squared modal displacement. With the assumed densities, reinforcement and tuner masses the Rayleigh estimate for the neck is about 73.6 Hz.

### Player, contact and bridge

`string.ts` projects the initial load and release impulse onto up to 120 normal and 22 lateral modes per string. Each mode keeps the sign of `sin(n π p / L)` for distance `p` from the saddle. This preserves physical cancellations. Contact width, release time, force, finger and direction affect the two projections. A frequency taper suppresses modes near the bandwidth limit. Losses vary by string, frequency, stiffness and hand contact. The high-frequency continuation uses the last authored graph weight and decay together with those physical losses. See Woodhouse’s [plucked-string treatment](https://euphonics.org/5-3-synthesising-plucked-strings/) and [measurements of a related string set, Table I](https://euphonics.org/wp-content/uploads/2022/03/Guitar_II.pdf#page=2).

A light touch selects partials with a node there. Hammer-ons and pull-offs project the old displacement and velocity onto the new span. The difference in the resting lines excites the new modes. A pull-off also releases the string laterally at the old fret. A slide moves along the actual fret spacing and keeps the phase of surviving modes. It changes support, tension, clearance and bridge coefficients as the finger passes successive crowns. The assumed travel time is 34 ms plus distance at 950 mm/s, capped at 220 ms and three quarters of the note. Contact changes at the midpoint between neighbouring crowns. At extreme speeds a 64-frame control interval may span multiple frets.

A slowly varying tension term accounts for amplitude-dependent pitch. At a hard stroke the next wire can interrupt normal motion. Minimum energy projection removes penetration and the incoming velocity reflects with restitution 0.22. This is a single-obstacle, finite-mode approximation. Later fret contacts, finger friction, independent winding motion and detailed nail geometry remain outside the model.

### From an assembled body to a vibrating surface

[The mesh reader](../../scripts/guitar_mesh.py) places every local mesh in assembly millimetres, then measures the timber, aperture, clear internal section, volume behind the plates, bridge contact and individual brace beds. The reference tessellation uses 0.05 mm linear and 0.16 rad angular tolerance. The mesh gives 12.28074 L of free volume. Independently evaluating the exact solids gives 12.28639 L, a difference of 0.046%. The aperture is a free edge. Glue beds transfer strain. The rim and blocks supply distributed support.

[The structural model](../../scripts/guitar_ritz.py) represents the top and back with tensor products of smooth cubic splines on a 6 mm grid. There are 4,322 and 4,407 transverse coordinates respectively, plus two in-plane fields per plate. Thin plate bending, in-plane strain and their coupling account for layers away from the midplane. Integration uses the actual cut cells and the first three thickness moments of each solid, including the changing brace height, the wings of the bridge, the saddle and the part of the fingerboard over the top. Each layer has an orthotropic stiffness tensor rotated to its grain direction. [Wood properties vary even within a species](https://euphonics.org/10-3-wood-properties-and-measurement/).

The reduction eliminates in-plane strain coordinates statically, retains rotary inertia, and uses reflection symmetry for the two drive directions. It assumes perfect bonding, 7% added mass for air loading, and effective support stiffnesses of 3.5 and 0.25 GN/m³ respectively for translation and rocking. They represent losses of constraint through the body and support. The result excludes local glue slip, moving sides, the full fluid field and stress under string tension.

[The projection](../../scripts/guitar_body.py) retains nine even top, ten even back and seven odd top modes. It stores their mass-normalized shapes, volume displacement, rocking moment, contact with the saddle and finite tap areas. [The display data](../../apps/web/src/lib/guitar/acoustics/shapes.json) stores 65 × 49 signed samples per field and outline paths. It has no audio role.

`plate.ts` first adjusts reduced mass and bending matrices, including eccentric layers. One air piston couples the even plate modes by a rank-one stiffness term, a multimode extension of [Woodhouse's example](https://euphonics.org/4-2-2-coupling-of-a-helmholtz-resonator-and-a-body-mode/). For aperture area `A`, diameter `D`, thickness `h`, air density `ρ`, speed `c` and volume `V` the port mass is `ρ A (h + 0.85 D)`. The displacement vector `u` comprises `A / √mass` and signed integrated plate motions. The update to the stiffness in squared hertz is `ρ (c / 2π)² u uᵀ / V`. The runtime solves the generalized eigenproblem using Cholesky reduction and Jacobi rotations. Symmetric compression decouples from the odd modes. At the reference setting the first coupled resonances are 100.82, 183.53 and 235.34 Hz, with rocking at 223.53 Hz. A separate 4 mm calculation gave 100.46, 182.50, 234.75 and 222.10 Hz. Agreement on these low modes is a discretization check only.

`body.ts` adds the neck and empirical higher bands to the reduced system. Their spacing follows effective plate flexure and their gain follows bridge mobility. Positive modal masses keep radiation separate from mechanical feedback. The shared cavity omits higher internal air modes. The reduced controls are listening experiments on one fixed drawing. In particular, changing the aperture varies the port without recutting the wood, and the bridge mass control leaves its shape and stiffness fixed. A large construction change requires a new projection.

`solver.ts` maps the six forces to bridge translation and torque about its centre. The tap arm comes from the outer string pairs. The moving bridge acts back on **all** strings. The held-instrument contact factor of 0.22 is an assumption, applied reciprocally to keep the work consistent. Using energy coordinates `x = √m ω q` and `u = √m v`, the implicit midpoint exchange needs only a 2 × 2 solve. Modal rotations carry damping between exchanges. A tap projects a short force onto the wood at its actual site. Top (`golpe`), bridge (`tambora`) and back (`percussive`) sample distinct signed fields. A fixed fraction of the bridge response approximates unresolved spatial detail. The pressure mix, stereo image and overload knee are listening choices. Output levels do not represent calibrated SPL.

`player.ts` uses the shared Web Audio context and an AudioWorklet. A buffered fallback can add latency. A dedicated worker renders files with the same solver and a 420 ms tail. Pause holds the state. Seeking or changing playback speed rearticulates notes still held at the destination. The default live note lasts 3.2 seconds unless damped or replaced.

## Reproduce the checks

The application uses the checked-in projection. For independent verification, use local clones containing the pinned objects and a Python environment with the spec reader’s dependencies. Run from this repository’s root with the spec checkout at `a48a7a8b890f7c594b78915e5bf57d43d531abcf`. The reference run used Python 3.13, NumPy 1.26, SciPy 1.17, Shapely 2.2 and trimesh 5.2. Use a single numerical thread.

```sh
export OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1 VECLIB_MAXIMUM_THREADS=1
PYTHONPATH=../hyperobjects-spec/src python scripts/compile-guitar.py \
  --solid ../solid-hyperobjects --sounds ../sound-hyperobjects
pnpm --filter @nuit-one/web exec vitest run src/lib/guitar/acoustics
cd apps/web
pnpm exec playwright test e2e/guitar-studio.spec.ts
out=$(mktemp -d)
for rate in 44100 48000 96000
do
  node tools/guitar-audit.mjs "$out/$rate" "$rate"
done
```

The compiler checks by default. For an intentional input revision, review the pins, run the compiler with `--write` and format `inputs.json` and `shapes.json` with the project formatter. Compare the two bank digests and review the source notices. Rebuilding the original geometry is a separate [twin-pack operation](twin-packs.md).

The pitch check sounds each stop in isolation with velocity 84, contact at 112 mm, default body and no palm mute. It estimates the local peak near the expected fundamental in the mono sum from 35–500 ms with a Hann window and log-magnitude interpolation. It measures intonation on the rendered signal. This narrow search does not grade timbre, perceived pitch in a chord or expressive playing. Values are absolute cents from equal temperament.

| Sample rate | A4 | Stops | Median | 95th percentile | Worst |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 44,100 | 432 | 120 | 0.70 | 2.61 | 3.78 |
| 44,100 | 440 | 120 | 0.70 | 2.48 | 3.57 |
| 48,000 | 432 | 120 | 0.71 | 2.61 | 3.78 |
| 48,000 | 440 | 120 | 0.70 | 2.49 | 3.57 |
| 96,000 | 432 | 120 | 0.71 | 2.61 | 3.78 |
| 96,000 | 440 | 120 | 0.70 | 2.49 | 3.57 |

The script flags a 95th percentile above 3.5 cents or an individual deviation above 7 cents. Tests also change the fret crown under the same MIDI note, check phase and energy behaviour, excite sympathetic strings, replay the existing original study, exercise score round trips and compare streaming with file synthesis.

### Independent changes to the solid

Sixteen further assemblies were rebuilt with the same neck and playing coordinates. Each used the same four plucks and three taps. Each waveform changed before the taps. The table lists selected calculations in hertz. Rotating and re-spacing the fan preserves its wood volume. Its effect is easiest to hear in the rocking branch.

| Build | Air and wood | Second | Third | First rocking |
| --- | ---: | ---: | ---: | ---: |
| Reference | 100.82 | 183.53 | 235.34 | 223.53 |
| Fan pitch 26 mm, slope 0.13 | 100.53 | 183.01 | 235.19 | 213.83 |
| Fan crests 3.2 mm | 97.68 | 173.82 | 231.33 | 208.60 |
| Fan crests 7.6 mm | 103.38 | 192.08 | 240.56 | 246.78 |
| Bridge 205 mm, thicker wings and tie | 100.77 | 181.78 | 234.34 | 219.29 |
| Depth 118 mm | 96.31 | 182.83 | 228.04 | 223.53 |
| Soundboard 3.3 mm | 104.01 | 190.13 | 238.27 | 245.97 |
| Hole 74 mm | 93.66 | 183.72 | 233.39 | 223.38 |

Build each study outside the registered packs using the same geometry revision, tools, component trees and tessellation. Keep the complete generated pack in its own directory. Save the assembly verifier's JSON for that very preset under `check.json` there. The compiler checks the mesh and source, fit report, neck, playing geometry, part volumes and air volume before writing `study.json`. Use new paths for each run.

```sh
# From apps/web
python ../../scripts/compile-guitar.py --study "$low" "$high"
node tools/guitar-study.mjs "$out/comparisons" "$low" "$high"
```

The output contains a reference WAV, one WAV per changed solid, geometry digests and measurements. The RMS of the waveform difference is normalized to the reference over the first 2.9 seconds. A difference detects change, without estimating perceived quality.

### Comparison with mechanical measurements

The isolated bridge is checked against [Robert Mores’ 2021 measurements](https://doi.org/10.5281/zenodo.4604577), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Effective masses and signed radiation weights were adjusted using regularized fits to aggregate levels of three 650 mm reference guitars (5, 27 and 32). Frequencies, quality factors and signs include modelling choices. Eleven additional classical guitars were inspected during development. Neither group is a blind test or a measured example of this twin.

With NumPy and SciPy installed and the local data file from the archive, continue from `apps/web` after the 48 kHz audit.

```sh
python ../../scripts/compare-guitar.py /path/to/qualified_selected_impulses.mat \
  "$out/48000" > "$out/bridge-report.json"
```

The script verifies the data digest. It calibrates the hammer, accelerometers and microphones, estimates velocity/force and pressure/force, and separates centre and side responses. It compares one-second digital impulses before stereo mixing with the group median in each of 21 RMS bands between 58 and 8,500 Hz. Each entry is the mean absolute difference in dB across the bands.

| Response | Reference group | Additional group |
| --- | ---: | ---: |
| Centre mobility | 0.43 | 1.92 |
| Centre pressure | 0.35 | 1.53 |
| Rocking mobility | 0.59 | 5.67 |
| Rocking pressure | 1.28 | 3.40 |

The biggest uncertainty here is how the bridge rocks across different bodies. Band levels also leave phase, transient detail, individual resonances and room response largely unconstrained. A physical example would need as-built dimensions, material and bracing data, gauges and measured bridge transfers, followed by independent comparisons of held notes and controlled plucks. Keep any such evidence separate from the player. See [source notices](../../NOTICES.md#guitar-acoustics).
