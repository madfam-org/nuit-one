<script lang="ts">
  import { colors } from '@nuit-one/ui/tokens';
  import { onDestroy, tick, untrack } from 'svelte';
  import { getAudioContext } from '../../audio/audio-context.js';
  import {
    type GuitarSound, noteName, readGuitarSounds, renderVoice, SAMPLE_RATE, type Voice, wav
  } from '../../guitar/sound-bank.js';
  import { FRETTED_NECK_PROVENANCE_URL, FRETTED_NECK_TWIN_URL } from '../../guitar/twin.js';

  // The offline preview is given the same bank, twin and provenance as the demo reads locally.
  type Inputs = { bank: unknown; twin: unknown; proof: unknown };
  const { initial }: { initial?: Inputs } = $props();
  function parse({bank, twin, proof}: Inputs) {
    return readGuitarSounds(bank, twin, proof).sort((a,b) => b.distance - a.distance);
  }
  let commit = $state(untrack(() => (initial?.proof as { source: { commit: string } } | undefined)?.source.commit));
  let filePicker = $state<HTMLInputElement>();
  let filename = $state('');
  let sounds = $state.raw<GuitarSound[]>(untrack(() => initial ? parse(initial) : []));
  let tone = $state(0);
  let string = $state(2);
  let fret = $state(5);
  let loading = $state(false);
  let error = $state('');
  let board = $state<HTMLDivElement>();
  let current: { source: AudioBufferSourceNode; gain: GainNode } | undefined;
  let playing = $state(false);
  let request = 0;
  const sound = $derived(sounds[tone]);
  const voice = $derived(sound?.rows[string]?.[fret]);
  const pcm = $derived(voice ? renderVoice(voice) : null);
  const unisons = $derived(sound?.rows.flatMap((row, r) => row.flatMap((v, c) =>
    v.note === voice?.note && r !== string ? [{r,c}] : []
  )) ?? []);
  const widths = $derived(sound?.rows[0]?.map((v,i,row) =>
    i ? 'minmax(44px, ' + ((row[i-1]?.length_mm ?? 0) - v.length_mm) + 'fr)' : '62px'
  ).join(' '));

  async function load(file: File | undefined) {
    if (!file) return;
    stop();
    loading = true;
    error = '';

    try {
      if (file.size > 8_000_000) throw new Error();
      const bank: unknown = JSON.parse(await file.text());
      const [twin,proof] = initial ? [initial.twin, initial.proof] : await Promise.all([
        fetch(FRETTED_NECK_TWIN_URL).then((res) => res.json()),
        fetch(FRETTED_NECK_PROVENANCE_URL).then((res) => res.json()),
      ]);
      tone = 0;
      sounds = parse({bank,twin,proof});
      commit = proof.source.commit;
      filename = file.name;
    } catch {
      error = 'Could not match this file to the classical guitar. Choose a verified classical-650 sound bank.';
    } finally {
      loading = false;
    }
  }

  function stop() {
    request++;
    if (current) {
      const now = current.gain.context.currentTime;
      current.gain.gain.setValueAtTime(1, now);
      current.gain.gain.linearRampToValueAtTime(0, now + 0.012);
      current.source.stop(now + 0.012);
    }
    current = undefined;
    playing = false;
  }
  onDestroy(stop);

  async function play() {
    stop();
    if (!pcm) return;
    const id = request;
    error = '';
    try {
      const ctx = getAudioContext();
      if (ctx.state !== 'running') await ctx.resume();
      if (id !== request) return;
      const source = ctx.createBufferSource();
      const buffer = ctx.createBuffer(1, pcm.length, SAMPLE_RATE);
      const samples = buffer.getChannelData(0);
      for (let i=0; i<pcm.length; i++) samples[i] = (pcm[i] ?? 0) / 32768;
      source.buffer = buffer;
      const gain = ctx.createGain();
      source.connect(gain).connect(ctx.destination);
      source.onended = () => {
        source.disconnect();
        gain.disconnect();
        if (id === request) {
          playing = false;
          current = undefined;
        }
      };
      current = { source, gain };
      source.start();
      playing = true;
    } catch {
      if (id === request) error = 'Audio could not start. Try Play note again or save the WAV.';
    }
  }

  function choose(row: number, column: number) {
    string = row;
    fret = column;
    void play();
  }

  async function move(event: KeyboardEvent) {
    const steps: Record<string, [number,number]> = {
      ArrowUp: [-1,0], ArrowDown: [1,0], ArrowLeft: [0,-1], ArrowRight: [0,1]
    };
    const step = steps[event.key];
    if (!step) return;
    event.preventDefault();
    const r = string + step[0], c = fret + step[1];
    if (!sound?.rows[r]?.[c]) return;
    choose(r,c);
    await tick();
    board?.querySelector<HTMLButtonElement>('button[aria-pressed="true"]')?.focus();
  }

  function save() {
    if (!pcm || !voice || !sound) return;
    const url = URL.createObjectURL(new Blob([wav(pcm)], {type: 'audio/wav'}));
    const link = document.createElement('a');
    link.href = url;
    link.download = sound.slug + '-string-' + (string + 1) + '-fret-' + fret + '.wav';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }

  function waveform(samples: Int16Array, note: Voice) {
    const start = Math.floor(note.attack_ms * SAMPLE_RATE / 1000);
    const count = Math.min(samples.length - start - 1, 4 * SAMPLE_RATE / note.fundamental_hz);
    return Array.from({length: 901}, (_, i) => {
      const value = samples[start + Math.round(i * count / 900)] ?? 0;
      return i + ',' + (80 - value * 105 / 32768).toFixed(2);
    }).join(' ');
  }
</script>

<section class="sound-lab" aria-label="Guitar sound preview" style:--cyan={colors.neon.cyan}
  style:--base={colors.background.base} style:--surface={colors.background.surface}
  style:--main={colors.text.primary} style:--soft={colors.text.secondary}>
  <input type="file" hidden bind:this={filePicker} accept=".json,application/json"
    onchange={(event) => { void load(event.currentTarget.files?.[0]); event.currentTarget.value = ''; }} />
  {#if !sounds.length}
    <button class="save" type="button" disabled={loading} onclick={() => filePicker?.click()}>Open a Vibes bank</button>
  {/if}
  {#if loading}<p role="status">Reading the guitar twin…</p>{/if}
  {#if error}<p role="alert">{error}</p>{/if}
  {#if sound && voice && pcm}
    <header>
      <div>
        <h2>Classical guitar</h2>
        <p>650 mm scale · Simulated sound · Unmeasured instrument</p>
      </div>
      <div class="tones" role="group" aria-label="Plucking position">
        {#each sounds as option, i}
          <button type="button" aria-pressed={i === tone} onclick={() => { tone = i; void play(); }}>
            {option.name}
          </button>
        {/each}
      </div>
    </header>

    <div class="scope">
      <div class="readout" aria-live="polite" aria-atomic="true">
        <strong>{noteName(voice.note)}</strong>

        <p>String {string + 1} · {fret ? 'Fret ' + fret : 'Open'}</p>
      </div>
      <figure>
        <svg viewBox="0 0 900 160" preserveAspectRatio="none" aria-hidden="true">
          <path d="M0 80H900 M225 0V160 M450 0V160 M675 0V160" stroke="currentColor" opacity=".22" />
          <polyline points={waveform(pcm,voice)} stroke="var(--cyan)" stroke-width="2"
            stroke-linejoin="round" vector-effect="non-scaling-stroke" fill="none" />
        </svg>
        <figcaption>Plucked string</figcaption>
      </figure>
      <div class="unisons">
        <h3>Same note</h3>
        {#each unisons as position}
          <button type="button" onclick={() => choose(position.r,position.c)}>
            String {position.r + 1} · {position.c ? 'Fret ' + position.c : 'Open'}
          </button>
        {:else}
          <p>Only on this string</p>
        {/each}
      </div>
    </div>
    <div class="transport">
      <div class="actions">
        <button class="play" type="button" onclick={playing ? stop : play}>
          <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
            <path fill="currentColor" d={playing ? 'M2 2H14V14H2Z' : 'M3 1L15 8L3 15Z'} />
          </svg>{playing ? 'Stop' : 'Play note'}
        </button>
        <button class="save" type="button" onclick={save}>
          <svg width="17" height="17" viewBox="0 0 18 18" aria-hidden="true" fill="none" stroke="currentColor"
            stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
            <path d="M9 2V12M5 8L9 12L13 8M2 12V16H16V12" />
          </svg>Save WAV
        </button>
      </div>
      <div class="actions">
        {#if filename}<p class="filename">{filename}</p>{/if}
        <button type="button" class="load" disabled={loading} onclick={() => filePicker?.click()}>Open a Vibes bank</button>
      </div>
    </div>

    <div class="guide">
      <h3>Fretboard</h3>
      <p class="desktop">Click a string or use the arrow keys to play.</p><p class="mobile">Tap to play. Swipe for more frets.</p>
    </div>
    <div class="scroll" bind:this={board}>
      <div class="neck" style:grid-template-columns={widths}>
        {#each sound.rows[0] ?? [] as _, column}
          <span class="number" class:selected={fret === column}>{column || 'Open'}</span>
        {/each}
        {#each sound.rows as row, r}
          {#each row as v, c}
            {@const chosen = r === string && c === fret}
            <button type="button" class="position" class:open={!c} class:active={chosen}
              class:marked={r === 2 && [3,5,7,9,15,17,19].includes(c) || (r === 1 || r === 3) && c === 12}
              style:--gauge={1 + r * 0.43 + 'px'}
              aria-label={'String ' + (r+1) + ', ' + (c ? 'fret ' + c : 'open') + ', ' + noteName(v.note)}
              aria-pressed={chosen} tabindex={chosen ? 0 : -1}
              onclick={() => choose(r,c)} onkeydown={move}>
              <span>{noteName(v.note)}</span>
            </button>
          {/each}
        {/each}
      </div>
    </div>
    <details>
      <summary>Sound and geometry</summary>
      <p>Play the same note on another string to hear its tone change. Open a bank exported from Vibes to try a different tuning.</p>
      <p>Target <code>{voice.target.playable}{voice.target.fret ? ' · ' + voice.target.fret : ''}</code> · 48 kHz, 16-bit mono</p>
      <p>Geometry from the <a href="https://github.com/madfam-org/solid-hyperobjects/tree/{commit}/assemblies/fretted-neck-assembly">fretted neck assembly</a> (CERN-OHL-W-2.0). The published <a href="https://github.com/madfam-org/sound-hyperobjects">sound graphs</a> carry their MIT notices.</p>
    </details>
  {/if}
</section>

<style>
  .sound-lab {
    color: var(--main);
    font: 400 14px/1.5 Inter, system-ui, sans-serif;
    font-variant-numeric: tabular-nums;
    --violet: #b49afc;
    --rule: rgba(196,197,236,.16);
  }
  * { box-sizing: border-box; }
  h2,h3,figure,p { margin: 0; }
  h2 { font-size: clamp(1.6rem, 3.3vw, 2.1rem); letter-spacing: -.03em; line-height: 1.2; }
  h3 { font-size: 1.1rem; }
  p,figcaption,details { color: var(--soft); }
  header p { margin-top: 6px; }
  header,.transport,.actions,.guide,.tones,.play,.save {
    display: flex; align-items: center; gap: 12px; flex-wrap: wrap;
  }
  header,.transport,.guide { justify-content: space-between; }
  header { padding-bottom: 24px; }
  button {
    font: inherit; color: inherit; background: transparent; border: 0; padding: 0;
    cursor: pointer; touch-action: manipulation; min-height: 44px; font-weight: 600;
  }
  button:focus-visible,summary:focus-visible,a:focus-visible,input:focus-visible {
    outline: 2px solid var(--cyan); outline-offset: 3px;
  }
  .tones { gap: 4px; border: 1px solid var(--rule); padding: 3px; border-radius: 10px; }
  .tones button { overflow-wrap: anywhere; border-radius: 7px; padding: 0 18px; color: var(--soft); }
  .tones button:hover,.save:hover { background: #232331; color: var(--main); }
  .tones button[aria-pressed=true] { color: var(--main); background: #2d2943; box-shadow: inset 0 0 0 1px #74639c; }
  .scope { display: grid; grid-template-columns: auto 1fr 19%; gap: 5%; align-items: center;
    padding: 26px 3%; background: var(--surface); border-radius: 12px; border: 1px solid var(--rule); }
  .readout { min-width: 138px; }
  .readout strong { display: block; font-size: clamp(2.6rem,5.2vw,4.4rem); letter-spacing: -.04em; line-height: 1.12; }
  .readout p { margin-top: 4px; }
  .scope svg { display: block; width: 100%; height: 110px; }
  .unisons { display: grid; align-content: center; }
  .unisons h3 { margin-bottom: 4px; font-size: 14px; }
  .unisons button,.load { color: var(--violet); font-size: 13px; text-align: left; text-decoration: underline; text-underline-offset: 4px; }
  .filename { max-width: 36ch; overflow-wrap: anywhere; }
  .unisons button:hover,.load:hover { color: var(--cyan); }
  figcaption { font-size: 12px; margin-top: 10px; }
  .transport { padding: 16px 0 30px; }
  .actions { gap: 8px; }
  .play,.save { padding: 0 16px; border-radius: 8px; gap: 9px; }
  .play { background: var(--cyan); color: var(--base); min-width: 130px; justify-content: center; }
  .play:hover { background: #1af7ff; }
  .save { border: 1px solid var(--rule); }
  .guide { margin: 0 0 6px; }
  .scroll { overflow-x: auto; scroll-padding-left: 62px; scrollbar-color: #5f557e var(--base); }
  .neck { display: grid; min-width: 912px; padding: 0 0 10px; }
  .number:first-child { position: sticky; left: 0; z-index: 5; background: var(--base); }
  .number { padding: 4px 0 9px; text-align: center; font-size: 12px; color: var(--soft); }
  .selected { color: var(--cyan); font-weight: 700; }
  .position { background: #171720; position: relative; display: grid; place-items: center; border-right: 2px solid #575768; }
  .position::before { content: ''; height: var(--gauge); background: #a4a3b1; position: absolute; left: 0; right: -2px; }
  .position.marked::after { z-index: 2; pointer-events: none; content: ''; position: absolute; bottom: -4px; width: 8px; height: 8px; border-radius: 50%; background: #686780; }
  .position span {
    display: grid; place-items: center; position: relative; background: #403559; opacity: 0;
    width: 36px; height: 36px; border-radius: 50%; font-size: 13px;
  }
  .position:focus-visible { outline-offset: -3px; z-index: 3; }
  .position.open { position: sticky; left: 0; z-index: 4; background: var(--surface); border-right: 4px solid #cccbd9; }
  .open::before { display: none; }
  .open span { opacity: 1; background: transparent; }
  .position.active span { opacity: 1; background: var(--cyan); color: var(--base); font-weight: 800; }
  @media (hover: hover) { .position:hover span { opacity: 1; } }
  details { margin-top: 14px; border-top: 1px solid var(--rule); font-size: 13px; }
  summary { min-height: 48px; padding: 14px 0; cursor: pointer; color: var(--main); font-weight: 600; }
  details p { margin-top: 10px; max-width: 72ch; }
  a { color: var(--cyan); text-underline-offset: 3px; }
  .mobile { display: none; }
  @media (max-width: 950px) { .mobile { display: block; } .desktop { display: none; } }
  @media (max-width: 760px) {
    .scope { grid-template-columns: 1fr 1fr; gap: 18px; padding: 16px; }
    figure { grid-column: 1/-1; grid-row: 2; }
    .scope svg { height: 68px; }
    .readout { min-width: 0; }
    .readout p { font-size: 13px; }
    .tones { flex-wrap: wrap; width: 100%; }
    .tones button { padding: 0 6px; flex: 1; }
    .guide { gap: 4px 12px; }
    p { font-size: 13px; }
    .transport { padding-bottom: 12px; gap: 0 12px; }
    header { padding-bottom: 14px; }
  }
</style>
