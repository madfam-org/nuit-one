# Synesthesia practice

Open [Synesthesia](https://nuit.one/practice/synesthesia) from Practice or
the dashboard. Choose an instrument, then strike a key or touch the
fretboard. The initial field is a silent example. No sound starts until
you play. Try [the E3 stop on the guitar](https://nuit.one/practice/synesthesia?instrument=classical-guitar&port=62&view=inspect)
and compare it with the same string open.

## Listen, freeze and inspect

- The guitar opens on a playable fretboard. Use the number keys for open
  strings, or move focus with the arrow keys and play with Enter. The home
  row follows the visible positions. On other instruments the controls
  follow keys, holes, strokes or pressure points. Drag, use multiple
  touches, or play from the keyboard. Pen pressure changes the drive.
- **Colour** follows the sounding gesture. Switch to **Inspect** for
  motion, a pressure wave and pitch colour together. Enlarge a view to
  see more detail. If reduced motion is enabled the live image stays at
  a representative crest. The keybed still plays.
- **Freeze** stops live output and preserves the selected gesture to the
  audible playhead. You can return to a recent gesture, step one sample
  at a time or slow the field to 1/1000 speed. Playback from 1× to 1/4×
  changes speed and pitch together. Slower rates step the display silently.
  Choose **Go live** or play a new key to return.
- **Shape** exposes the controls the instrument supports. Changes apply
  to the next gesture. **Measurements & sources** shows the selected
  sample, partials and references. Follow the same position to
  [Vibes Lab](https://vibes-lab.madfam.io/?port=62#classical-guitar) for
  frequency analysis or [Yantra4D](https://app.yantra4d.com/projects?instrument=classical-guitar&port=62)
  for the assembly, dimensions and editable source.

The link carries a model slug and zero-based port. The optional `view=inspect`
and `lang=es` selections also survive a successful sign-in. The return path
is fixed to practice. A plain sign-in still goes to the dashboard. Sharing
a link does not transmit any audio, recent gestures or control settings.

## What moves and what the wave means

Every gesture starts from a typed graph compiled from a particular solid
assembly. The same resonance, pitch, phase and envelope calculations drive
the audio and the spatial observer. The observer addresses a frame by
sample index, so scrubbing does not integrate errors. A tuned bar uses a solid line for bending, dashes for
twisting and dots for lateral motion. Plates retain their nonuniform mesh
axes and sound holes. Dotted areas of a plate or disc move towards the
player and hatched areas move away. The disc renderer evaluates the angular cosine
series at each visible point. A radial slice stays a slice where a complete
angular model is unavailable.

All designs are unmeasured. The displayed displacements and internal
pressures are relative. The pressure trace is the mean of the two digital
channels of the selected gesture, before the shared volume control and
limiter. The plot shifts at either end to keep complete cycles in view.
The white dot follows the selected frame. When a take is shorter than
the chosen window, the unused space stays blank. Freezing before the
device starts gives the player a chance to try the note again.

This trace cannot measure acoustic pressure in the room. Colour follows
a repeatable mapping of nominal pitch class, repeating each octave. It
is a visual convention. See the [method and held-out results](https://github.com/madfam-org/sound-hyperobjects/tree/main/docs/instruments)
for comparison coverage and known limits.

## Rendering and capture

The web app fetches its own catalogue and the selected compressed program,
checks its byte count and SHA-256, then starts a local synthesis worker.
The visible practice room initialises the shared audio context while the
worker prepares the first voice. Only a playing gesture connects the
output or asks a suspended context to resume. Browsers that require a
gesture for construction can wait until that gesture. The worker prepares
a full 4.8 s voice and sends the first 420 ms for the silent view. Exactly matching inputs, including velocity, contact
and random seed, can consume this attack once. The page schedules the
transferred block during the gesture without waiting on the worker.
The worker checks the gesture and frame count, then continues from frame
20,160 with the same resonator, noise and delay state. A different gesture
starts a new voice. Audio runs at 48 kHz before device resampling.
The worker prioritises attacks and then the voice with the least audio
in reserve. The live path limits partials for interactive playback.

At most 12 voices and 20 recent gestures are kept in memory. Changing
instruments or leaving the page discards that history. A late block
leaves a gap in its original time slot and the inspector reports the
missed duration. The saved 24-bit stereo gesture includes those gaps and
the release envelope. A separate worker can recompute the same input,
seed and release with the full offline model at 48, 96 or 192 kHz. That
export can differ from the live signal. The higher rate does not add
evidence about the real instrument. Both exports contain a single
gesture. There is no microphone input or recording download.

## Refresh the source

[The importer](../../scripts/import-instruments.py) reads a pinned public
sound-commons revision from Git. Use Python 3.12 or newer and the specified
hyperobjects-spec checkout with its base dependencies. Set `SPEC` and
`SOUNDS` to the absolute checkout paths. Run these checks from the repo root.

```sh
PYTHONPATH="$SPEC/src" python scripts/import-instruments.py "$SOUNDS"
pnpm --filter @nuit-one/web exec vitest run src/lib/synesthesia
```

For a release, add `--packs "$TWINS"` to verify each independent analysis
export and `--write` to refresh the bundle. The [instrument guide](https://github.com/madfam-org/sound-hyperobjects/blob/main/docs/instruments/README.md#rebuild-from-a-solid)
describes the exports. Keep [licences and credits](../../NOTICES.md) with
the player and compiled programs. The separate [3D stage](twin-stage.md)
and hands demo keep their existing switch. Synesthesia does not set it.
