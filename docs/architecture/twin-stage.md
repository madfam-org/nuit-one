# The 3D stage

> Last updated: 2026-12-30

The [guitar studio](./guitar-acoustics.md) uses one classical-guitar
[twin pack](./twin-packs.md) for the playable neck and the complete body.
The score view marks the current and upcoming targets on the performance clock.
[Synesthesia](./synesthesia.md) has its own route and runs independently of this switch.

## The switch

`TWIN_STAGE_ENABLED`, read by the web server. The stage is offered only when it is exactly `true`.
Production does not set it, so production shows the flat fretboard as before, and loads neither
three.js nor the pack. Locally:

```bash
TWIN_STAGE_ENABLED=true pnpm --filter @nuit-one/web dev
```

Open `/practice/guitar/demo` on localhost or HTTPS. The browser uses a secure
context to check the model digest. For a standalone review without a server,
follow the [local export steps](./guitar-acoustics.md#play).

- **Play guitar** opens first. The fretboard controls the strings.
- **Instrument** shows the whole guitar. Compare a tap on the top, bridge or back.
- **Inside** opens the underside of the soundboard. Select **Bracing**, **Back**
  or **Modes** to explore the structure and the modeled plate motion.
- **Follow score** offers **3D neck** and **Flat** where 3D is supported.

If the studio cannot load, the page offers the basic demo and a retry.
With reduced motion, missing WebGL 2 or a failed scene, the body uses a
projected drawing and the score uses the flat view. The plate animation
starts paused and respects reduced motion.

## What is drawn, and from what

The pack contains the rim, soundboard, back, bridge, saddle and braces as well
as the strung neck. The projected body drawing and the mode map use data
derived from the assembly. The map illustrates a calculation. No sensor
measurements are available. The following details describe the score view.

| Drawn | From |
|---|---|
| Neck, fingerboard, nut | The pack's meshes, as they are |
| Frets | Instances of one of the pack's frets, stretched. The pack's frets are one bar at different lengths. Before it draws them as one, the stage verifies that each fret's vertices and normals are the first one's, stretched, and that their triangles cover the same surface: the builder cuts a flat face along one diagonal or the other |
| Tuning machines | Instances of the pack's one tuner mesh |
| Strings | The pack's own cylinders, cut into 48 slices along their length so that a shader can bend them. No vertex leaves the cylinder's surface at rest |
| Marks on targets | Flat marks that face the camera. They are signs, not objects |

The stage adds colours, one light and a camera. It has no shadows and no textures.

## What it shows

- **A note that sounds**: its string swings between where it is stopped and its saddle, and glows; the
  fret it is stopped at lights; a solid mark sits on the target. The swing is drawn larger than life,
  3 mm at most, and far slower than the note: a real string moves about a millimetre, hundreds of times
  a second, which no screen shows.
- **The next note**: a heavy outlined mark that closes in on the target as its time comes.
- **Notes after that**, inside the look-ahead: light outlined marks.

A stopped note is placed where its own string crosses the fret (`frets[].point` in the pack), not at
the middle of the fret. A natural harmonic is placed over the fret it is touched at, and its string
moves in as many parts as the partial it sounds. An artificial harmonic is shown as the stop under it.
A string sounds one note at a time: a note ends when the next one starts on its string.

Colour is never the only sign. The shape of a mark says what the target is (a circle for a stopped
note, a square for an open string, a diamond for a harmonic), its fill says when (solid, heavy outline,
light outline), the string moves, and the page says the same in words under the picture, for a screen
reader too.

The camera is the player's own view: over the bass side of the neck, the nut to the left, the lowest
string nearest. It is the flat fretboard's layout seen at an angle. A teacher's view from the front
and a mirrored view are not built.

## Time

Audio is the only clock. The scene keeps no time of its own: `stageFrame(model, time)` is a pure
function of song time, like the flat view's timeline, so seeking needs no reset and a paused stage is
still. The page's wrapper carries the last reported time forward between two reports, by a quarter of a
second at most, as the flat view does. The stage is drawn on demand: a frame is drawn only when the time
or the size of the picture changed.

## The code

| Where | What |
|---|---|
| `packages/stage` (`@nuit-one/stage`) | No dependency on Svelte or on three.js: reading a pack, placing events on it, the frame at a time, the camera, and whether the stage can be drawn at all |
| `packages/stage` (`@nuit-one/stage/three`) | The scene, with three.js. A host gives it a time and draws it |
| `apps/web/src/lib/components/guitar/` | `GuitarStudio` selects the view. `GuitarBody` hosts the model, drawing and mode map. `GuitarScore` selects the 3D or flat score |
| `apps/web/src/lib/components/stage/` | The page's wrapper, with Threlte. Loaded only when the stage is shown |
| `apps/web/src/lib/guitar/stage-events.ts` | From a `nuit.guitar-performance/1` document to the stage's events |

The stage takes the event shape of the general contract `nuit.performance/1`: a place is a name of the
twin pack (`string_3`, `fret_2`), never a number. That contract's schema, checker and converter are
not in this repository yet. `stage-events.ts` is a stand-in until they are: it carries only what the
stage reads. It does not carry a capo's place, so with a capo an open string is still marked at the nut.
