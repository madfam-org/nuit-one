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
  touches, or play from the keyboard. A pen sets the drive at first
  contact and again as it crosses each new key.
- In **Motion**, the part selector names the surface that the model
  projects onto the assembly. For example, the classical guitar has a
  soundboard, the electric guitar has a solid body and the banjo has a
  head. Switch to a string to see the same gesture along its playing length.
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

## Trace a playing point

Open the [mandolin in inspection](https://nuit.one/practice/synesthesia?instrument=mandolin&port=7&contact=67&effort=37&hardness=24&stroke=reverse&view=inspect).
The contact mark stays on the string as the relative displacement
changes. On a pair of strings, **Course stroke** sweeps the pick in
either direction at a modelled 1 m/s. The stopped strings in this
example start 2.963 ms apart. One string is still while the other has
begun to move. The arrival times come from their 3D positions.

Try **Use natural contact** to return to the strike specified by each
position. **Sul tasto** and **Fingernail** set fixed contact points.
Changing a control applies to the next gesture. Freeze a note and use
the two measurement links to inspect the same gesture in Vibes or
Yantra4D. An independent render can have a different noise seed or gate.

Where the [playing profile](https://github.com/madfam-org/sound-hyperobjects/tree/745773b98c104442ad3ba4cceadb35fe78280aaa/docs/instruments/bench/balance)
applies, the sources panel identifies the additional tone and decay
adjustment. It scales with calibration. At zero the player uses the
unfitted physical response. Neither setting certifies the sound of a
particular specimen.

The player contains 47 additional technique profiles across 28 instruments.
The 23 ranked instruments with profiles account for 38 of those techniques.
The player estimates power separately for partials and diffuse noise so
a change in mallet noise preserves the pitched response. A technique
without a matching profile keeps its earlier response. A muted drum
also keeps its original response, even when its unmuted strike has an
adjustment. The measured interval covers
the first 740 ms. After that the final correction continues with the
model's own tail.

## Compare the pickup and clean amp

Open [electric guitar A3](https://nuit.one/practice/synesthesia?instrument=electric-guitar&port=48&signal=clean&effort=30&view=inspect).
Under **Shape**, use **Pluck and signal** to compare **Direct pickup**
with **Clean amp**. Play again after each change. The clean response
uses the natural pluck. The other plucking techniques use the pickup.
At zero calibration the two natural plucks share the same response.
The pickup blend still follows the geometry of the magnetic pickups.

Try **30%** and **60%** at the same fret. The buttons recall the two
relative effort levels used to fit the response. The slider still covers
the whole range. Bassoon, harmonica and saxophone offer their own pairs.
A pen can override that setting with pressure when playing a key.

Freeze a gesture, open **Measurements & sources** and follow **Vibes Lab**.
The link uses the captured note's signal path and effort to the nearest
percentage point. Editing the next note's controls leaves that gesture
intact. The [effort comparison](https://github.com/madfam-org/sound-hyperobjects/tree/92bd6e3c8fde603daa2d3503355d00079f51c599/docs/instruments/bench/transfer/effort)
documents where this fit helps and where it misses. Both guitar paths use
the same string geometry. No audio file is required for performance.

## Shape a breath

Try the [pan flute](https://nuit.one/practice/synesthesia?instrument=pan-flute&port=0&air=400&view=inspect)
or [reed organ](https://nuit.one/practice/synesthesia?instrument=reed-organ&port=12&air=1400&view=inspect).
Use **Shape** and adjust **Air rise** or **Entrada de aire**. Nineteen wind
and free-reed models support 0–2,000 ms in 10 ms steps. Zero keeps the
original attack. Sustain a note to hear the full rise. Try lifting early,
freeze, then step through the release. The measurements and the link back
to Vibes follow that specific gesture, even after changing the controls.

The link carries a model slug and zero-based port. The optional `air`
(milliseconds), `view=inspect` and `lang=es` selections also survive a
successful sign-in. Air applies only to supported gestures. The return path
is fixed to practice. A plain sign-in still goes to the dashboard.
`effort` accepts 1–100 on every model. `fit` on calibrated models and
`hardness` on mechanical models accept 0–100. `contact` accepts 2–98 on
adjustable strings, bars, shells and heads. All four use whole percentages.
`shift` carries up to six decimal places within ±1,200 cents.
`technique` accepts an available `pizzicato`, `short`, `mute`, `nail` or
`tasto`. Trumpet supports both `short` and `mute` through its declared
gestures. `signal=clean` takes precedence on electric guitar. `stroke`
accepts `forward` or `reverse` on the six plucked course models. Repeated
or out-of-range controls are ignored. Only the selected gesture settings
cross the link. Audio and gesture history stay on the device.

The play button uses the next gesture’s technique and tuning. Measurements
describe the captured gesture, including the applied contact after grip
limits and whether the player actually used a response fit. A very low
requested strength can fall below the fit threshold outside the recorded
range. The worker passes a boolean to the interface so a clean amp request
can be distinguished from a clean amp that was heard.

The [exploratory study](https://github.com/madfam-org/sound-hyperobjects/tree/92bd6e3c8fde603daa2d3503355d00079f51c599/docs/instruments/bench/observations)
compares notes on different instruments. Its two example rise times are
playing choices. Neither guarantees a match to a particular performer.

## Play a theremin sweep

[Try a one-second rise from A4 to A5](https://nuit.one/practice/synesthesia?instrument=theremin&port=33&effort=68&to=45&sweep=1000).
Sign in if prompted. In **Hand sweep**, choose a start and end pitch, then
set the duration between 100 and 2,400 ms with the slider or type it in. **Play sweep** follows the hand
toward or away from the pitch antenna. The pitch holds at the destination
until release. Choose **Fixed pitch** to play a single position.

Use **Freeze** after the first second and scrub back to 500 ms. At standard
tuning the gap reads 104.32 mm and the beat frequency is 605.46 Hz. The
hand starts and stops gently. Half the distance covers less than half the
change in frequency. **Inspect** follows the instantaneous pitch, including
when you slow the display down or step backwards. **Measurements & sources**
gives the period and distance covered. Replay uses the captured audio.
Selecting a recent gesture restores its own path and tuning.

Open **Vibes Lab** to study the same drive or follow the two positions to
Yantra4D. The link carries start, end, duration, effort and any shift in
cents. It recreates the gesture without sending a recording. The player
integrates the changing beat frequency from the modeled antenna and follows
the phase and gain of six harmonics. The [numerical checks and source study](https://github.com/madfam-org/sound-hyperobjects/tree/745773b98c104442ad3ba4cceadb35fe78280aaa/docs/instruments/bench/aerial)
describe an unmeasured design. The distance is a model output.

## Hear one reed register or one oscillator

On the reed organ,
[`register=main`](https://nuit.one/practice/synesthesia?instrument=reed-organ&port=12&effort=68&register=main&view=inspect)
selects only the main reeds. Switch on **Low register** and play the same
key to add a second rank an octave below it. Measurements list the nominal
frequencies of the reeds in the inspected gesture.

On the synthesizer, `mix` is the pulse share
in integer percent from 0 (saw alone) through 50 (both) to 100 (pulse
alone). The [C5 study](https://github.com/madfam-org/sound-hyperobjects/tree/816d12ee3a386fe73da7c501c1a325f87c3e358a/docs/instruments/bench/notes)
uses 68% effort. Try the [three balances](https://nuit.one/practice/synesthesia?instrument=synthesizer&port=24&effort=68&mix=0&view=inspect)
on the same key. As with the air envelope, changing the slider applies
to the next attack. Freeze a note, change the balance, play it again
and freeze the second one. Switch between the two recent gestures.
Each keeps its own sound, measurements and link to Vibes.

## Hearing the impact and the ring

Open [xylophone G5](https://nuit.one/practice/synesthesia?instrument=xylophone&port=26&view=inspect).
Strike the bar and freeze the sound. Compare the first milliseconds
with the same bar 100 ms later. The pressure trace includes the mallet
noise. The motion lines represent only solved modes of the bar.

On calibrated xylophone, glockenspiel, vibraphone and marimba, the
player scales back the extra low-band noise as contact ends. The
[decay study](https://github.com/madfam-org/sound-hyperobjects/tree/92bd6e3c8fde603daa2d3503355d00079f51c599/docs/instruments/bench/mallets)
explains the 29 pitch omissions and their limits. The playing
positions, tuning and motion equations stay the same. Use the
[Vibes lab](https://vibes-lab.madfam.io/?port=26#xylophone) to change
the strength of calibration and inspect the source evidence.

## A clearer sustained note

On classical guitar, electric guitar, flute, tenor saxophone, bassoon,
horn, trombone, tuba and recorder, the player reduces extra fitted noise
as the contact settles. The harmonic share of the response determines
the amount. The original attack, native texture, pitched components,
motion and sample clock keep the same equations. The pressure trace
includes the revised noise. Freezing and stepping through the same
gesture still shows the same string motion or bore displacement.

The additional tone and decay adjustment can change radiated partial
levels while retaining the spatial field and sample clock. The player
normalizes the modes and diffuse noise independently. Changing texture
alone also preserves the displayed partial levels and energy.

The [comparison by pitch](https://github.com/madfam-org/sound-hyperobjects/tree/92bd6e3c8fde603daa2d3503355d00079f51c599/docs/instruments/bench/transfer/residual) reports
583 smaller spectral errors in 600 development cases. In the separate
reserved replay, four cases got worse and median level error rose by
0.001 dB. Use [Vibes at guitar E3](https://vibes-lab.madfam.io/?port=62#classical-guitar)
to inspect the recording evidence for that position. The instrument
programs reference the same solid assemblies and remain unmeasured.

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
is a visual convention. See the [method and reserved-set replay](https://github.com/madfam-org/sound-hyperobjects/tree/92bd6e3c8fde603daa2d3503355d00079f51c599/docs/instruments)
for comparison coverage and known limits.

## Rendering and capture

Nuit registers the offline installer using the SvelteKit build version.
This keeps a cached copy of the previous installer from populating a new
session with old assets. The browser can finish the current performance
before activating the replacement once all tabs using the old worker close.

The app shell includes the catalogue and the player. It skips the instrument
programs at installation. Practice requests a program when a player chooses
it, checks the expanded byte count, SHA-256 and instrument identity, and
starts up to six workers. A failed download leaves the requested playing
position and air rise in the URL, even when changing languages before retry.

Where Cache Storage is available, practice saves the verified public
program under its stable path. It keeps one revision per instrument.
A cached body must pass the same checks before playback. Missing, changed
or corrupt entries fall back to a new request. Storage errors do not
block playback. No gesture or audio enters this cache. An open session
can reuse instruments it has already loaded once the installer controls
the tab. On the first install, the matching worker can take control of
a single open practice tab without a reload. With another tab open, an
older shell installed or a browser that declines control, reload while
connected. Updates still wait until the tabs using the older worker
close. Signing in or starting a new session may require a connection.

The visible
practice room can initialise the shared audio context. Only a playing
gesture connects the output or asks a suspended context to resume. A browser
that requires a gesture to initialise audio can wait until that gesture.

Workers share up to six silent openings, including the selected position,
open courses, pads or keys. They compute the first 750 ms of a 4.8 s
gesture. The preview becomes playable when the worker handling the
selected position is ready. Other workers join as they finish loading.
Freezing a note discards pending attacks, including ones still in transit.
A matching gesture
schedules the prepared stereo samples immediately. The same worker checks
the controls, seed and cursor, then continues from frame 36,000 with the
same oscillator, filter and delay state. Each repeated strike gets a new
deterministic seed. When enough audio is queued, a worker can prepare
400 ms for a repeat. Every prediction is single use. A different touch,
contact point or timbre starts a new render. Onsets stay in playing order
when workers finish in a different order.

The pinned player uses random input for texture, sustained phrasing and
some impact sources. An unchanged gesture on unsustained wires with no
phrase can reuse the previous modal solution. Every source must be a wire.
The worker regenerates the noise seeds with the same `noiseBands` function
as a fresh solve and creates a new renderer. A velocity, contact or other
control change invalidates the solution.

[The buffer](../../apps/web/src/lib/synesthesia/resonance.ts) holds at
most 1.5 seconds of double-precision modal pressure per wire solution.
Each strike adds the new, independently seeded filter response in the
original summation order. The buffer ends before release and skips
modulated signals. If pressure reaches the nonlinear limit, the worker
recomputes that block and its successors with the original renderer.
Tests compare both stereo channels across frame boundaries, the cache
limit and a forced overload. Check these assumptions whenever updating
the player.

Live synthesis and offline rendering use the same model with up to
2,048 partials. The colour view uses those exact levels. Inspect adds
the spatial calculation at the same sample time. Live audio runs at
48 kHz before device resampling. A dense chord or an unprepared gesture
can take longer on a slow device. Loading another instrument discards
the workers and up to 20 recent gestures. At most 12 voices can play at once.

An early key release can occur while the worker's next blocks are already
playing or queued. [The air control](../../apps/web/src/lib/synesthesia/air.ts)
holds the supply at its release value. It divides that value by the drive
already in each future frame. A separate gain stage uses the same linearly
interpolated curve as the captured samples, spatial view and reprint. The
normal exponential release then damps the sound. This is a correction to
the mixed signal. It cannot separate turbulence from the pitched component
once the renderer has combined them. The full-pressure case needs no curve.

A short tap on a sustained note reserves at least 170 ms before release.
On a shared course, repeating key, solo wind or theremin, a new excitation
can damp the old voice sooner. If its 43 ms fade starts before that
pending release, the player cancels the old gain and air events together.
It restores the queued dry samples before applying the new envelope once.
The saved take, display and reprint use the replacement release frame.

A late block leaves a gap in its original time slot and the inspector
reports the missed duration. The saved 24-bit stereo gesture includes
any gaps and the key release, before master volume and output limiting.
A separate worker can recompute that input, seed and release at 48, 96
or 192 kHz. This can recover late samples. Higher rates do not add
evidence about the real instrument. Both exports contain one gesture.
There is no microphone input or recording download.

## Refresh the source

[The importer](../../scripts/import-instruments.py) reads two pinned public
revisions from Git. The catalogue's `revision` identifies the same graphs and
geometry links as Vibes and Yantra4D. The `player_revision` identifies the
compatible player modules and notice shared with Vibes. Use Python 3.12 or newer and the specified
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
