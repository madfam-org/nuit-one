# The 3D stage

> Last updated: 2026-12-20

The stage draws an instrument's twin pack in three dimensions and shows, on the song's own clock, the
target that sounds now and the one that is next. Today it draws one thing: the fretted neck, on the
guitar demo, behind a switch that is off.

## The switch

`TWIN_STAGE_ENABLED`, read by the web server. The stage is offered only when it is exactly `true`.
Production does not set it, so production shows the flat fretboard as before, and loads neither
three.js nor the pack. Locally:

```bash
TWIN_STAGE_ENABLED=true pnpm --filter @nuit-one/web dev
```

and open `/practice/guitar/demo`. With the switch on, the page offers two views, «3D neck» and «Flat».
The page must be served over HTTPS or from `localhost`: the pack's model is checked against its sha256
with the browser's own digest, which exists only there.

Even with the switch on, the flat fretboard is shown instead when:

- the person's system asks for reduced motion;
- the browser gives no WebGL 2 context;
- the pack does not load, its model is not the one its data file names, or the browser takes the
  drawing context away.

## What is drawn, and from what

Everything with a shape comes out of the twin pack (see [twin-packs.md](./twin-packs.md)), which is built
from cartridges of the hyperobjects commons. Nothing is modelled in this repository, and there is no
scenery: no prop exists in the commons to draw, so the neck stands on the page's plain background.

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
| `apps/web/src/lib/components/stage/` | The page's wrapper, with Threlte. Loaded only when the stage is shown |
| `apps/web/src/lib/guitar/stage-events.ts` | From a `nuit.guitar-performance/1` document to the stage's events |

The stage takes the event shape of the general contract `nuit.performance/1`: a place is a name of the
twin pack (`string_3`, `fret_2`), never a number. That contract's schema, checker and converter are
not in this repository yet. `stage-events.ts` is a stand-in until they are: it carries only what the
stage reads. It does not carry a capo's place, so with a capo an open string is still marked at the nut.
