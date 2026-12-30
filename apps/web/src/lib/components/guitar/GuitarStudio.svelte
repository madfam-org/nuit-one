<script lang="ts">
  import type { GuitarPerformance } from '@nuit-one/shared';
  import type { PackLoaderOptions, TwinData } from '@nuit-one/stage';
  import { onDestroy, untrack } from 'svelte';
  import dosLuces from '../../data/guitar-dos-luces.json';
  import { bodyModes, type TapKind } from '../../guitar/acoustics/body.js';
  import { Capture } from '../../guitar/acoustics/capture.js';
  import { baseSetup, bridge, buildInstrument, finger, inputs } from '../../guitar/acoustics/instrument.js';
  import { TAP_STRENGTH } from '../../guitar/acoustics/measure.js';
  import { GuitarPlayer } from '../../guitar/acoustics/player.js';
  import { atTime, localPiece, openPiece, type Piece, reading, saveFile } from '../../guitar/acoustics/practice.js';
  import { holdTime, readScore, writeScore } from '../../guitar/acoustics/score.js';
  import { MAX_DURATION, TAIL_SECONDS } from '../../guitar/acoustics/solver.js';
  import type { Stroke } from '../../guitar/acoustics/string.js';
  import { isGuitarPerformance } from '../../guitar/timeline.js';
  import GuitarBody from './GuitarBody.svelte';
  import GuitarScore from './GuitarScore.svelte';
  import GuitarTransport from './GuitarTransport.svelte';
  import PlayingNeck from './PlayingNeck.svelte';

  interface Props {
    twin: TwinData;
    demo: GuitarPerformance;
    processor: string;
    waveWorker: () => Worker;
    loader?: PackLoaderOptions;
  }
  const { twin, demo, processor, waveWorker, loader }: Props = $props();
  const initial = untrack(() => ({ title: 'Étude in A minor', score: demo, gestures: readScore(demo, twin) }));
  const study = untrack(() => {
    if (!isGuitarPerformance(dosLuces)) throw new Error('Missing Dos luces score.');
    return { title: 'Dos luces', score: dosLuces, gestures: readScore(dosLuces, twin) };
  });
  const originals = [initial, study];
  let pieces = $state.raw<Piece[]>(originals);
  let selected = $state(0);
  const piece = $derived(pieces[selected]);
  let setup = $state({ ...initial.gestures.setup });
  const instrument = $derived(buildInstrument(twin, setup));
  const body = $derived(bodyModes(instrument));
  const duration = $derived(Math.max(holdTime(piece.gestures.hits), piece.score.source.durationSec ?? 0));

  let frets = $state([0, 0, 0, 0, 0, 0]);
  let pick = $state<number>(finger.from_saddle_mm);
  let velocity = $state(87);
  let palm = $state(0);
  let gesture = $state('Pluck');
  let shortcuts = $state(true);
  let untouched = $state(true);
  let view = $state<'play'|'instrument'|'score'>('play');
  let bodyView = $state<'guitar'|'braces'|'back'|'modes'>('guitar');
  const following = $derived(view==='score');
  let preferFlat = $state(false);
  let capture = $state.raw<Capture | null>(null);
  let count = $state(0);
  let elapsed = $state(0);
  let playing = $state(false);
  let starting = $state(false);
  let paused = $state(false);
  let speed = $state(1);
  let position = $state(0);
  let scrub = $state<number | null>(null);
  let showScore = $state(false);
  let live = $state.raw<Stroke[]>([]);
  let now = $state(0);
  let notice = $state('');
  let error = $state('');
  let compatibility = $state(false);
  let loading = $state(false);
  let rendering = $state(false);
  let importing: HTMLInputElement;
  let download = $state.raw<{file: Blob; name: string} | null>(null);
  let worker: Worker | null = null;
  let generation = 0;
  let raf = 0;
  let disposed = false;
  const player = untrack(() => new GuitarPlayer(processor, failed));

  const cursor = $derived(scrub ?? position);
  const showing = $derived(showScore || scrub !== null || following);
  const visual = $derived(showing ? atTime(piece.gestures.hits, cursor) : atTime(live, now));
  const readout = $derived(visual.last && reading(instrument, visual.last));
  const ahead = $derived(showing && visual.next && reading(instrument, visual.next));
  const cue = $derived(!showing && untouched && !capture ? piece.gestures.hits[0] : null);

  function failed() {
    if (disposed) return;
    stop();
    if (capture) finish();
    error = 'The guitar could not start. Check the audio output and try playing again.';
  }

  async function unlock() {
    const token = generation;
    try {
      await player.ready();
      if (disposed || token !== generation) return false;
      error = '';
      compatibility = player.fallback;
      return true;
    } catch {
      if (token === generation) failed();
      return false;
    }
  }

  function animate() {
    if (!raf) raf = requestAnimationFrame(tick);
  }
  function tick() {
    raf = 0;
    now = player.now();
    if (playing) {
      position = player.position();
      if (position >= duration + TAIL_SECONDS * speed) stop();
    }
    if (capture) {
      elapsed = capture.elapsed(now);
      if (capture.full(now)) finish(true);
    }
    if (playing || capture || live.some(h => h.onset + h.duration >= now)) animate();
  }

  function stop() {
    generation++;
    player.stop();
    playing = starting = paused = false;
    position = 0;
    scrub = null;
    live = [];
  }

  function toggle() {
    if (capture || starting) return;
    if (playing) {
      position = Math.min(duration, player.pause());
      playing = false;
      paused = true;
    } else void play();
  }
  async function play() {
    starting = true;
    if (!(await unlock())) return;
    if (position >= duration - .01) { position = 0; paused = false; }
    if (paused) player.resume();
    else player.play(instrument, piece.gestures, position, speed);
    paused = starting = false;
    live = [];
    playing = showScore = true;
    animate();
  }
  function seek(seconds: number, rate = speed) {
    position = Math.min(duration, Math.max(0, seconds));
    scrub = null;
    speed = rate;
    paused = false;
    showScore = true;
    if (playing) player.play(instrument, piece.gestures, position, speed);
    else { player.stop(); live = []; }
  }

  function choose(index: number) {
    stop();
    selected = index;
    setup = { ...piece.gestures.setup };
    download = null;
    showScore = true;
    notice = error = '';
  }
  function addPiece(newPiece: Piece) {
    pieces = [...pieces, newPiece];
    choose(pieces.length - 1);
  }
  function record() {
    if (capture) return finish();
    stop();
    view='play';
    showScore = false;
    count = elapsed = 0;
    capture = new Capture(instrument.setup);
    notice = error = '';
    void unlock();
    animate();
  }
  function finish(limit = false) {
    if (!capture) return;
    const take = capture.finish();
    capture = null;
    stop();
    if (!take.hits.length) {
      notice = 'No notes played. The previous score is still selected.';
      return;
    }
    addPiece(localPiece('Take ' + (pieces.length - originals.length + 1), take, twin));
    notice = (limit ? 'Take limit reached. ' : '') + take.hits.length + ' notes captured. Save the score to keep it after leaving.';
  }

  function makeHit(string: number, onset: number, contact: number): Stroke {
    const target = frets[string - 1];
    const touch = gesture === 'Harmonic' && instrument.courses[string - 1].stops[target].touch > 1;
    return { string, onset, fret: touch ? 0 : target, velocity, pickMm: contact, palm: palm / 100,
      duration: gesture === 'Staccato' ? .14 : 3.2, ...(touch ? { touch:target } : {}),
      ...(gesture === 'Vibrato' ? {vibratoHz: 5.1, vibratoCents: 20} : {}) };
  }

  async function strike(strings: number[], contact: number, delay = .012, direction?: 'up' | 'down') {
    if (playing || starting || paused) stop();
    showScore = false;
    untouched = false;
    pick = contact;
    const group = strings.map((s,i) => {
      const hit = makeHit(s, i * delay, contact);
      if (strings.length > 1 || direction) {
        hit.direction = direction ?? (strings[0] > strings[1] ? 'down' : 'up');
        hit.finger = hit.direction === 'down' ? 'p' : 'i';
      } else {
        hit.finger = s >= 4 ? 'p' : s === 3 ? 'i' : s === 2 ? 'm' : 'a';
      }
      return hit;
    });
    if (!(await unlock())) return;
    now = player.now();
    const before = atTime(live, now).strings;
    for (const h of group) {
      const old = before[h.string-1];
      if ((gesture === 'Slide' || gesture === 'Legato') && old && old.fret !== h.fret && !old.touch) {
        h.attack = gesture === 'Slide' ? 'slide' : old.fret < h.fret ? 'hammer-on' : 'pull-off';
      }
    }
    const hits = capture ? capture.add(now, group) : group;
    if (capture) count = capture.count;
    if (!hits.length) return;
    player.strike(instrument, hits, now);
    live = [...live.filter(h => h.onset + h.duration > now), ...hits.map(h => ({...h, onset: h.onset + now}))];
    animate();
  }

  function fret(string: number, target: number) {
    frets[string - 1] = target;
    void strike([string], pick);
  }
  function down() { void strike([6,5,4,3,2,1], pick, .025); }
  function up() { void strike([1,2,3,4,5,6], pick, .025); }
  function damp() {
    if (playing || starting || paused) stop();
    else player.damp();
    live = [];
    showScore = false;
    if (capture) { capture.damp(player.now()); count = capture.count; }
  }
  function onKey(event: KeyboardEvent) {
    if (!shortcuts || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.isComposing || event.repeat) return;
    if (event.target instanceof Element && event.target.closest('input,select,textarea,[contenteditable="true"]')) return;
    if (event.code === 'Space') {
      if (event.target instanceof Element && event.target.closest('button,summary,a')) return;
      if (capture) down();
      else toggle();
    } else if (!following && /^[1-6]$/.test(event.key)) void strike([Number(event.key)], pick);
    else if (!following && event.code === 'KeyD') down();
    else if (!following && event.code === 'KeyU') up();
    else if (event.code === 'KeyX') damp();
    else return;
    event.preventDefault();
  }

  async function tapBody(kind:TapKind) {
    if(capture)return;
    const at=position;
    stop();
    position=at;
    if(!(await unlock()))return;
    player.play(instrument,{hits:[],setup:instrument.setup,taps:[{time:0,kind,strength:TAP_STRENGTH}]},0,1);
  }

  function edit() {
    if (capture) return;
    stop();
    download = null;
  }
  async function open() {
    const file = importing.files?.[0];
    if (!file) return;
    importing.value = '';
    loading = true;
    try {
      const piece = await openPiece(file, twin);
      if (!disposed) addPiece(piece);
    } catch (err) {
      error = err instanceof SyntaxError ? 'Choose a valid Nuit One guitar score in JSON format.' :
        err instanceof Error && !(err instanceof TypeError) ? err.message : 'Check the score’s notes and guitar settings.';
    } finally {
      loading = false;
    }
  }
  const fileName = $derived(['nuit-etude-a-minor', 'dos-luces'][selected] ?? 'nuit-guitar-' + (selected - originals.length + 1));
  function saveScore() {
    const doc = writeScore({...piece.gestures,setup:instrument.setup},twin);
    const {id, title, license, uploader} = piece.score.source;
    const source = {...doc.source,id,title,license,uploader};
    const json = JSON.stringify({...doc,source});
    saveFile(new Blob([json], {type:'application/json'}), fileName + '.json');
  }
  function cancelRender() {
    worker?.terminate();
    worker = null;
    rendering = false;
  }
  function exportWave() {
    if (download) return saveFile(download.file, download.name);
    const name = fileName + '.wav';
    rendering = true;
    error = '';
    function fail() {
      cancelRender();
      error = 'The WAV could not be built. Try again or save the score.';
    }
    try {
      worker = waveWorker();
      worker.onmessage = (event: MessageEvent<ArrayBuffer>) => {
        cancelRender();
        download = {file: new Blob([event.data], {type:'audio/wav'}), name};
        saveFile(download.file, name);
      };
      worker.onerror = fail;
      worker.postMessage({instrument, score: piece.gestures});
    } catch { fail(); }
  }

  function leaving() {
    if (!document.hidden) return;
    if (playing) toggle();
    else if (capture) finish();
    else if (!paused) stop();
  }

  onDestroy(() => {
    disposed = true;
    generation++;
    if (raf) cancelAnimationFrame(raf);
    cancelRender();
    player.dispose();
  });
</script>

<svelte:window onkeydown={onKey} />
<svelte:document onvisibilitychange={leaving} />

<section class="studio" aria-label="Classical guitar">
  <div class="top">
    <div>
      <h1>Classical guitar</h1>
      <p>650 mm · 19 frets · A4 {setup.referenceHz} Hz</p>
    </div>
    <div class="mode" role="group" aria-label="Guitar view">
      <button type="button" aria-pressed={view==='play'} onclick={() => (view='play')}>Play guitar</button>
      <button type="button" disabled={!!capture} aria-pressed={view==='instrument' && bodyView==='guitar'} onclick={() => { bodyView='guitar'; view='instrument'; }}>Instrument</button>
      <button type="button" disabled={!!capture} aria-pressed={view==='instrument' && bodyView!=='guitar'} onclick={() => { bodyView='braces'; view='instrument'; }}>Inside</button>
      <button type="button" disabled={!!capture} aria-pressed={following} onclick={() => (view='score')}>Follow score</button>
    </div>
    <button type="button" class="record" class:recording={!!capture} onclick={record} disabled={loading || rendering}>
      <svg viewBox="0 0 20 20" width="18" height="18" fill="currentColor" aria-hidden="true">
        {#if capture}<rect x="4" y="4" width="12" height="12" rx="1" />{:else}<circle cx="10" cy="10" r="6" />{/if}
      </svg>
      {capture ? 'Stop take' : 'Record take'}
    </button>
  </div>

  {#if error}<p class="error" role="alert">{error}</p>{/if}
  {#if compatibility}<p>Using buffered playback on this browser. Playing live may have a little delay.</p>{/if}
  {#if view==='instrument'}
    <GuitarBody bind:view={bodyView} {instrument} {waveWorker} sheet={piece.score} at={cursor} running={playing} {speed} {loader} ontap={tapBody}/>
  {:else if following}
    <div class="follow">
      {#key piece.score}
        <GuitarScore sheet={piece.score} at={cursor} running={playing} rate={speed} enabled
          bind:preferFlat {loader} />
      {/key}
    </div>
  {:else}
    <div>
      {#if capture}
        <div class="status">
          <span role="status">{count ? 'Recording gestures' : 'Ready. Play the first note to begin.'}</span>
          <span>{count} {count === 1 ? 'note' : 'notes'} · {elapsed.toFixed(1)} / {MAX_DURATION} s</span>
        </div>
      {:else}
        <p class="hint">Tap a fret to play it. Sweep across the strings on the right to strum.</p>
      {/if}
      <PlayingNeck {instrument} {frets} sounding={visual.strings} next={cue ?? visual.next} time={showing ? cursor : now} score={showing} {pick}
        harmonic={gesture === 'Harmonic'} onStop={fret} onSweep={(strings, mm, dir) => strike(strings, mm, .012, dir)} />

      <div class="below">
        <div class="reading" aria-live={playing ? 'off' : 'polite'} aria-atomic="true">
          {#if readout}
            <strong>{readout.label}</strong>
            <span>{readout.location}</span>
            <span class="values">{readout.hz.toFixed(1)} Hz · {readout.lengthMm.toFixed(1)} mm</span>
          {:else}
            {#if cue}
              {@const first = reading(instrument, cue)}
              <span class="next">First note</span>
              <span>{first.label} · {first.location}</span>
              <span class="values">{first.hz.toFixed(1)} Hz · {first.lengthMm.toFixed(1)} mm</span>
            {:else}
              <span class="empty">Choose an open string or a fret.</span>
            {/if}
          {/if}
          {#if ahead}<span class="next">Next {ahead.label} · {ahead.location.toLowerCase()}</span>{/if}
        </div>
        <div class="actions">
          <button type="button" onclick={down} aria-keyshortcuts="D">
            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2v12m-5-5 5 5 5-5"/></svg>
            Down
          </button>
          <button type="button" onclick={up} aria-keyshortcuts="U">
            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 14V2m-5 5 5-5 5 5"/></svg>
            Up
          </button>
          <button type="button" onclick={damp} aria-keyshortcuts="X">Damp</button>
          <button type="button" class="quiet" onclick={() => { damp(); frets = [0,0,0,0,0,0]; }}>Clear frets</button>
        </div>
      </div>
    </div>

    <div class="hands">
      <label>Technique
        <select bind:value={gesture}>
          {#each ['Pluck','Staccato','Legato','Slide','Harmonic','Vibrato'] as g (g)}<option>{g}</option>{/each}
        </select>
      </label>
      <label><span>Pluck position <b>{pick} mm</b></span>
        <input type="range" dir="rtl" min="8" max="185" step="1" bind:value={pick} aria-valuetext={pick + ' millimetres from the bridge'} />
      </label>
      <label><span>Velocity <b>{velocity}</b></span>
        <input type="range" min="16" max="127" step="1" bind:value={velocity} />
      </label>
      <label><span>Palm mute <b>{palm ? palm + '%' : 'Off'}</b></span>
        <input type="range" min="0" max="100" step="1" bind:value={palm} aria-valuetext={palm ? palm + '%' : 'Off'} />
      </label>
    </div>
    {#if gesture === 'Slide' || gesture === 'Legato'}
      <p>Play two frets in succession on one string to {gesture === 'Slide' ? 'slide between them' : 'hammer on or pull off'}.</p>
    {:else if gesture === 'Harmonic'}
      <p>Touch a diamond for a natural harmonic. Other frets play normally.</p>
    {/if}
  {/if}

  <div class="score">
    <div class="files">
      <select aria-label="Performance" value={selected} onchange={(event) => choose(Number(event.currentTarget.value))} disabled={!!capture || loading || rendering}>
        {#each pieces as item,i (i)}
          <option value={i}>{item.title}</option>
        {/each}
      </select>
      <span class="summary">{piece.gestures.hits.length} notes</span>
      <input bind:this={importing} type="file" accept="application/json,.json" onchange={open} hidden />
      <button type="button" class="quiet" disabled={!!capture || loading || rendering} onclick={() => importing.click()}>{loading ? 'Opening…' : 'Open score'}</button>
      <button type="button" disabled={!!capture} onclick={saveScore}>Save score</button>
      {#if rendering}
        <button type="button" onclick={cancelRender}>Cancel WAV</button>
      {:else}
        <button type="button" disabled={!!capture} onclick={exportWave}>{download ? 'Save WAV again' : 'Save WAV'}</button>
      {/if}
    </div>
    <GuitarTransport {playing} time={Math.min(duration,cursor)} {duration} {speed} speeds={[.5,.75,1]}
      disabled={!!capture || starting} onToggle={toggle} onRestart={() => seek(0)} onSeek={seek}
      onScrub={seconds => (scrub = seconds)} onSpeed={rate => seek(position,rate)} />
    <p role="status">
      {#if rendering}Rendering the full performance at 48 kHz, 24-bit stereo…
      {:else if starting}Starting the guitar…
      {:else if notice}{notice}
      {:else if selected === 0}<span lang="es">Estudio sintético en La menor</span> · Original Nuit One demo. All sound is synthesized here.
      {:else if selected === 1}<span lang="es">Dos luces</span> · Listen for the open G answered by the same pitch at fret 5 on the D string.
      {:else}Scores save your gestures and guitar setup. WAV files play at the original tempo.{/if}
    </p>
  </div>

  <details>
    <summary>Guitar setup and sources</summary>
    <p>The 54 parts of this guitar define the reference build. Compare changes to the soundbox, bracing and bridge by replaying the same notes. Wood properties and damping are estimates.</p>
    <fieldset disabled={!!capture || rendering}>
      <legend>Model settings</legend>
      <div class="hands">
        <label>Reference A4
          <select bind:value={setup.referenceHz} onchange={edit}>
            {#each [...new Set([432,440,setup.referenceHz])] as hz (hz)}
              <option value={hz}>{hz} Hz</option>
            {/each}
          </select>
        </label>
        <label><span>Body depth <b>{setup.depthMm} mm</b></span>
          <input type="range" min="78" max="118" step="1" bind:value={setup.depthMm} oninput={edit} />
        </label>
        <label><span>Top thickness <b>{setup.plateMm.toFixed(1)} mm</b></span>
          <input type="range" min="2.2" max="3.3" step=".1" bind:value={setup.plateMm} oninput={edit} />
        </label>
        <label><span>Sound hole <b>{setup.holeMm} mm</b></span>
          <input type="range" min="74" max="96" step="1" bind:value={setup.holeMm} oninput={edit} />
        </label>
        <label><span>Fan height <b>{(inputs.shape.fan_mm*setup.fanPercent/100).toFixed(2)} mm</b></span>
          <input type="range" min="70" max="130" step="1" bind:value={setup.fanPercent} oninput={edit}
            aria-valuetext={setup.fanPercent+'% of the original height of all seven fan braces'} />
        </label>
        <label><span>Bridge mass <b>{(inputs.body.mass_g.bridge*setup.bridgePercent/100).toFixed(1)} g</b></span>
          <input type="range" min="75" max="125" step="1" bind:value={setup.bridgePercent} oninput={edit}
            aria-valuetext={(inputs.body.mass_g.bridge*setup.bridgePercent/100).toFixed(1)+' grams'} />
        </label>
      </div>
      <div class="modes">
        <span>Air <b>{(body.volume*1000).toFixed(2)} L</b></span>
        <span>Body <b>{body.common[1][0].toFixed(1)}, {body.common[2][0].toFixed(1)} and {body.common[3][0].toFixed(1)} Hz</b></span>
        <span>Rocking <b>{body.roll[0][0].toFixed(1)} Hz</b></span>
        <span>Neck <b>{body.neckHz.toFixed(1)} Hz</b></span>
        {#if readout}<span>String tension <b>{readout.tensionN.toFixed(1)} N</b></span>{/if}
        <button type="button" onclick={() => { edit(); setup = { ...baseSetup }; }}>Reset setup</button>
      </div>
    </fieldset>
    <p>These listening experiments leave the drawing unchanged. Fan height shows the middle brace and scales all seven together. Bridge mass changes the wood density. Sound hole changes the effective opening. The pitch readout excludes bending, vibrato and body coupling.</p>
    <p>
      <a href={loader?'#pack-sources':'/twins/classical-guitar/classical-650/PROVENANCE.json'}>Guitar geometry</a> · CERN-OHL-W-2.0.
      <a href={'https://github.com/madfam-org/sound-hyperobjects/tree/' + inputs.commons} target="_blank" rel="noreferrer">Vibes pluck graphs</a> · MIT.
      The model adapts bridge response data by <a href="https://doi.org/10.5281/zenodo.4604577" target="_blank" rel="noreferrer">Robert Mores</a>
      under <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">CC BY 4.0</a>.
    </p>
  </details>
  <details>
    <summary>Playing and saving</summary>
    <p>Choose one fret per string to hold a chord. Tap an open note to release its fret. On a small screen, scroll the neck sideways to reach fret 19.</p>
    <p>Strum nearer the bridge on the right for a brighter attack. The bridge pluck starts {bridge.from_saddle_mm} mm from the saddle and the finger pluck starts {finger.from_saddle_mm} mm away.</p>
    <label class="check"><input type="checkbox" bind:checked={shortcuts} /> Enable playing shortcuts</label>
    <p>Use 1–6 to pluck a string, D and U to strum, X to damp, and Space to play or pause. On the neck, move with the arrow keys and press Enter to sound a note.</p>
    <p>Record take captures up to {MAX_DURATION} seconds of gestures without a microphone. The last notes ring out unless you damp them. Takes stay here until you leave. Save a score as JSON to reopen it or save a full-speed WAV for listening.</p>
  </details>
</section>

<style>
  .studio {
    display: grid;
    grid-template-columns: minmax(0,1fr);
    gap: 1rem;
    color: var(--color-text-primary);
    font: .875rem/1.5 var(--font-sans);
    font-variant-numeric: tabular-nums;
    --line: 1px solid #ffffff1a;
    --lit: var(--color-neon-cyan);
    --soft: var(--color-text-secondary);
    --glass: #ffffff09;
    accent-color: var(--lit);
    caret-color: var(--lit);
  }
  .studio ::selection { background: var(--lit); color: var(--color-nuit-base); }
  .top,.actions,.below,.files,.mode,.reading,.status,.modes { display: flex; flex-wrap: wrap; align-items: center; gap: .5rem; }
  .top, .below, .status { justify-content: space-between; gap: .875rem; }
  .top > div:first-child { margin-right: auto; }
  h1 { font-size: 1.5rem; line-height: 1.2; font-weight: 700; margin: 0 0 .25rem; letter-spacing: -.015em; }
  p { margin: 0; font-size: .8125rem; line-height: 1.55; max-width: 75ch; color: var(--soft); }
  .hint { font-size: .875rem; margin-bottom: .25rem; color: var(--color-text-primary); }
  .error { color: #ff4466; }
  .status { margin-bottom: .25rem; color: var(--color-neon-green); line-height: 1.55; }
  @media (max-width: 740px) {
    .status { display: grid; grid-template-rows: repeat(2, 1.36rem); gap: 0; }
    .hint { min-height: 2.72rem; }
  }
  .status span + span { font: .8125rem var(--font-mono); }
  button, select {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: .375rem;
    min-height: 44px;
    padding: 0 .875rem;
    border: var(--line);
    border-radius: 8px;
    background: var(--glass);
    color: inherit;
    font: 600 .8125rem var(--font-sans);
    cursor: pointer;
    touch-action: manipulation;
  }
  select, .studio :global(.instrument select) {
    appearance: none;
    display: block;
    height: 44px;
    max-width: 100%;
    background-color: var(--color-nuit-surface);
    background-image: linear-gradient(45deg, transparent 50%, currentColor 50%),
      linear-gradient(135deg, currentColor 50%, transparent 50%);
    background-repeat: no-repeat;
    background-size: 5px 5px;
    background-position: right 14px center, right 9px center;
    padding-right: 1.65rem;
    text-overflow: ellipsis;
  }
  button:not(:disabled):hover, select:not(:disabled):hover { background-color: #ffffff12; border-color: #ffffff36; }
  .studio :is(button,input,summary,select,a):focus-visible { outline: 2px solid var(--lit); outline-offset: 2px; }
  button:disabled, select:disabled, fieldset:disabled { opacity: .55; cursor: default; }
  .mode { border: var(--line); border-radius: 12px; padding: 3px; gap: 0; }
  .mode button,.quiet { border-color: transparent; color: var(--soft); background: transparent; }
  .mode button[aria-pressed=true] { color: var(--color-text-primary); background: #ffffff19; }
  .record { min-height: 48px; font-size: .875rem; }
  .record svg { color: var(--lit); }
  .recording { border-color: var(--color-neon-green); }
  .recording svg { color: var(--color-neon-green); }
  .below { margin-top: .75rem; }
  .actions svg { stroke: currentColor; stroke-linecap: round; stroke-linejoin: round; fill: none; stroke-width: 1.6; }
  .reading { min-height: 2rem; font-size: .8125rem; column-gap: .875rem; }
  .reading strong { font: 700 1.25rem var(--font-mono); color: var(--lit); }
  .values, .summary, b { color: var(--soft); font: .8125rem var(--font-mono); }
  .empty { color: var(--soft); }
  .next { color: #a78bfa; }
  .follow { display: grid; gap: 1rem; }
  .hands { display: grid; grid-template-columns: .72fr 1.2fr 1fr 1fr; gap: 1.75rem; }
  .check { display: flex; min-height: 44px; align-items: center; }
  .check input { width: 18px; height: 18px; }
  .studio > .hands { border-block: var(--line); padding-block: 1.125rem; }
  label { min-width: 0; display: grid; font-size: .8125rem; font-weight: 600; gap: .375rem; }
  label span { display: flex; align-items: center; justify-content: space-between; gap: .25rem; flex-wrap: wrap; }
  label select { width: 100%; padding-left: .625rem; }
  input[type=range] { margin: 0; width: 100%; min-width: 0; height: 44px; background: transparent; cursor: pointer; }
  .files select { max-width: min(45%,24rem); }
  .summary { margin-right: auto; }
  .files { margin-bottom: .75rem; }
  .score p { margin-top: .625rem; }
  details { border-top: var(--line); padding-top: .25rem; margin-bottom: -.875rem; }
  summary { cursor: pointer; min-height: 44px; line-height: 44px; font-weight: 600; }
  summary:hover { color: var(--lit); }
  details p { margin: .5rem 0 1rem; }
  a { color: var(--color-text-primary); text-underline-offset: .16em; text-decoration: underline; }
  a:hover { color: var(--lit); }
  fieldset { min-width: 0; margin: 0; border: none; padding: .5rem 0; }
  legend { font-weight: 600; margin-bottom: .5rem; }
  .modes { font-size: .8125rem; margin-top: .75rem; gap: 1rem; }
  .modes button { margin-left: auto; }
  @media (max-width: 1030px) {
    .hands { grid-template-columns: repeat(2,minmax(0,1fr)); gap: .75rem 1.5rem; }
    .files select { max-width: 37%; }
  }
  @media (max-width: 800px) {
    .top { gap: .75rem; }
    .mode { order: 1; }
    .below { gap: .5rem; }
    .files select { max-width: 75%; }
    .files .summary { margin-right: 0; }
    .files { display: grid; grid-template-columns: repeat(3,minmax(0,1fr)); }
    .files select { grid-column: span 2; width: 100%; max-width: 100%; }
    .actions button, .files button { padding: 0 .5rem; }
    .actions { justify-content: space-between; width: 100%; }
    .reading { column-gap: .5rem; }
  }
  @media (max-width: 560px) {
    .studio { gap: .875rem; }
    .hands { column-gap: .875rem; }
    h1 { font-size: 1.25rem; }
    .top p, .reading, .values, .summary, b { font-size: .75rem; }
    .top p { white-space: nowrap; }
    .mode { width: 100%; }
    .mode {flex-wrap:nowrap;}
    .mode button { flex: 1 0 auto; padding:0 .25rem; font-size:.75rem; white-space:nowrap; }
    .record { padding: 0 .625rem; font-size: .8125rem; }
    .actions { gap: .375rem; }
    label,label span { font-size: .75rem; }
    .studio > .hands { padding-block: .75rem; }
    .files { gap: .375rem; }
  }
  @media (max-width: 380px) {
    .actions,.files { flex-wrap: wrap; }
    .actions button, .files button { padding: 0 .375rem; font-size: .75rem; }
    .hands { gap: .5rem; }
    .mode button { padding-inline:.125rem; }
  }
</style>
