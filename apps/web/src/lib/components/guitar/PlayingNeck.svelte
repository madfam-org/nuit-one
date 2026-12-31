<script lang="ts">
  import { DEFAULT_SETTINGS, swingHz } from '@nuit-one/stage';
  import { clamp, type Instrument } from '../../guitar/acoustics/instrument.js';
  import { noteName as label } from '../../guitar/acoustics/practice.js';
  import type { Stroke } from '../../guitar/acoustics/string.js';

  interface Props {
    instrument: Instrument;
    frets: number[];
    sounding: (Stroke | null)[];
    next: Stroke | null;
    time: number;
    score: boolean;
    pick: number;
    harmonic: boolean;
    onStop: (string: number, fret: number) => void;
    onSweep: (strings: number[], pickMm: number, direction?: 'up' | 'down') => void;
  }
  const { instrument, frets, sounding, next, time, score, pick, harmonic, onStop, onSweep }: Props = $props();
  const wires = $derived(instrument.courses[0].stops);
  // The fret spacing is the projected pitch of the twin, subject to minimum touch targets.
  const tracks = $derived(wires.slice(1).map((f, i) =>
    'minmax(var(--cell), ' + (wires[i].spanMm - f.spanMm) + 'fr)').join(' '));
  const point = (h: Stroke | null) => h?.touch ?? h?.fret;
  let focus = $state(0);
  const keys = $state<HTMLButtonElement[]>([]);
  let pad: HTMLDivElement;
  let scroll = $state<HTMLDivElement>();
  let more = $state(false);
  let ruler: HTMLDivElement;
  let motion = $state(false);
  let geometry = $state.raw<{ stops: number[]; bridge: number } | null>(null);
  function overflow() {
    if (!scroll || !pad || !ruler) return;
    more = scroll.scrollWidth - scroll.clientWidth - scroll.scrollLeft > 2;
    const left = scroll.getBoundingClientRect().left;
    const end = pad.getBoundingClientRect();
    const stops = Array.from(ruler.children, cell => Math.min(end.left, cell.getBoundingClientRect().right - 2) - left);
    geometry = {stops:[-scroll.scrollLeft, ...stops], bridge:end.right - left - 4};
  }
  $effect(() => {
    if (!scroll) return;
    const observer = new ResizeObserver(overflow);
    observer.observe(scroll);
    observer.observe(ruler);
    const pref = window.matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => (motion = !pref.matches);
    update();
    pref.addEventListener('change', update);
    return () => {
      observer.disconnect();
      pref.removeEventListener('change', update);
    };
  });
  // Like the 3D view, slow the swing so it can be seen. The end points
  // are the actual displayed wire and saddle, even on a scrolled neck.
  function vibration(hit: Stroke, at: number) {
    if (!geometry) return '';
    const course = instrument.courses[hit.string - 1];
    const start = geometry.stops[hit.fret];
    const mode = hit.touch ? course.stops[hit.touch].touch : 1;
    const width = (geometry.bridge - start) / mode;
    const age = Math.max(0, at - hit.onset);
    const hz = swingHz(course.stops[hit.fret].midi + Math.round(12 * Math.log2(mode)));
    const level = Math.exp(-age * (1 / DEFAULT_SETTINGS.decaySeconds + hit.palm ** 2 * 24));
    const offset = motion ? 7 * level * (hit.velocity / 127) * Math.sin(2 * Math.PI * hz * age) : 0;
    let path = 'M' + start + ',10';
    for (let n = 0; n < mode; n++) {
      const y = offset * (n % 2 ? -1 : 1);
      path += ' q' + width / 2 + ',' + (2 * y).toFixed(2) + ' ' + width + ',0';
    }
    return path;
  }

  let surface: DOMRect;
  let drag = -1;
  let previous = 0;
  let held = $state(false);

  function move(event: KeyboardEvent, course: number, fret: number) {
    let row = course;
    let col = fret;
    switch (event.key) {
      case 'ArrowUp': row--; break;
      case 'ArrowDown': row++; break;
      case 'ArrowLeft': col--; break;
      case 'ArrowRight': col++; break;
      case 'Home': col = 0; break;
      case 'End': col = 19; break;
      default: return;
    }
    event.preventDefault();
    focus = clamp(row, 0, 5) * 20 + clamp(col, 0, 19);
    const key = keys[focus];
    key.focus({ preventScroll: true });
    key.scrollIntoView({block: 'nearest', inline: 'nearest'});
  }

  function sweep(event: PointerEvent) {
    if (event.pointerId !== drag) return;
    const box = surface;
    const current = clamp(Math.floor((event.clientY - box.top) * 6 / box.height), 0, 5) + 1;
    if (previous === current) return;
    const pickMm = Math.round(185 - 177 * clamp((event.clientX - box.left) / box.width, 0, 1));
    const strings = [];
    // A fast swipe can cross several strings between pointer samples.
    if (!previous) strings.push(current);
    else {
      const step = Math.sign(current - previous);
      for (let s = previous; s !== current; s += step) strings.push(s + step);
    }
    const direction = previous ? (current < previous ? 'down' : 'up') : undefined;
    previous = current;
    onSweep(strings, pickMm, direction);
  }
  function begin(event: PointerEvent) {
    if (event.button !== 0 || drag !== -1) return;
    drag = event.pointerId;
    surface = pad.getBoundingClientRect();
    pad.setPointerCapture(drag);
    held = true;
    previous = 0;
    sweep(event);
  }
  function end(event: PointerEvent) {
    if (event.pointerId === drag) {
      if (event.type === 'pointerup') sweep(event);
      drag = -1;
      held = false;
    }
  }
</script>

<div class="strings" style:--tracks={tracks}>
  <div class="nut">
    <div class="legend">Open</div>
    {#each instrument.courses as c, i (c.id)}
      {@const active = point(sounding[i]) === 0}
      <button type="button" class="open" class:active class:waiting={next?.string === i + 1 && point(next) === 0}
        bind:this={keys[i * 20]} tabindex={focus === i * 20 ? 0 : -1}
        aria-label={'String ' + c.number + ', open ' + label(c.stops[0].midi)}
        aria-pressed={frets[i] === 0}
        onfocus={() => (focus = i * 20)}
        onkeydown={(e) => move(e, i, 0)} onclick={() => onStop(i + 1, 0)}>
        <span>{c.number}</span><strong>{label(c.stops[0].midi)}</strong>
      </button>
    {/each}
  </div>

  <div class="scroll" bind:this={scroll} onscroll={overflow} class:more>
    <div class="wires">
      <div class="ruler" aria-hidden="true" bind:this={ruler}>
        {#each wires.slice(1) as f (f.fret)}
          <span class:landmark={[5,7,12,17,19].includes(f.fret)}>{f.fret}</span>
        {/each}
      </div>
      <div class="board" role="group" aria-label="Frets. Move with the arrow keys and pluck with Enter.">
        {#each instrument.courses as c, i (c.id)}
          {@const hit = sounding[i]}
          <div class="course" style:--gauge={c.diameterMm * (i > 2 ? 2.9 : 1.85) + 'px'} class:wound={i > 2}>
            {#each c.stops.slice(1) as f (f.fret)}
              {@const id = i * 20 + f.fret}
              {@const active = point(hit) === f.fret}
              {@const selected = !score && frets[i] === f.fret}
              {@const waiting = next?.string === i + 1 && point(next) === f.fret}
              {@const node = harmonic && f.touch > 1}
              <button class="fret" type="button" class:active class:waiting class:selected class:node
                bind:this={keys[id]} tabindex={focus === id ? 0 : -1} aria-pressed={selected}
                aria-label={'String ' + c.number + ', fret ' + f.fret + ', ' + (node ? 'harmonic ' + f.touch : label(f.midi))}
                onfocus={() => (focus = id)} onkeydown={(e) => move(e, i, f.fret)}
                onclick={() => onStop(i + 1, f.fret)}>
                <span class="dot" class:diamond={active ? !!hit?.touch : (waiting ? !!next?.touch : node)}></span>
              </button>
            {/each}
          </div>
        {/each}
      </div>
    </div>
  </div>

  <div class="hand">
    <div class="legend">Strum</div>
    <div class="pad" bind:this={pad} role="group" aria-label="Strum the strings. Drag nearer the bridge for a brighter tone."
      style:--contact={((185 - pick) * 100 / 177) + '%'} class:held
      onpointerdown={begin} onpointermove={sweep} onpointerup={end} onpointercancel={end} onlostpointercapture={end}>
      <span class="line" aria-hidden="true"></span>
      {#each instrument.courses as c, i (c.id)}
        <button type="button" class="pluck" class:active={!!sounding[i]} class:wound={i > 2}
          style:--gauge={c.diameterMm * (i > 2 ? 2.9 : 1.85) + 'px'}
          aria-label={'Pluck string ' + c.number}
          onclick={(e) => { if (!e.detail) onSweep([i + 1], pick); }}></button>
      {/each}
    </div>
  </div>
  <div class="motion" aria-hidden="true">
    {#each sounding as hit, row (row)}
      <div>
        {#if hit}
          <svg width="100%" height="20">
            <path d={vibration(hit, time)} fill="none" stroke="currentColor"
              stroke-width={instrument.courses[row].diameterMm * (row > 2 ? 2.9 : 2)} />
          </svg>
        {/if}
      </div>
    {/each}
  </div>
</div>

<style>
  .strings {
    --cell: 26px;
    --open: 62px;
    position: relative;
    --row: clamp(39px, 4.8vh, 48px);
    --metal: #d1cad0;
    display: grid;
    grid-template-columns: var(--open) minmax(0, 1fr) clamp(84px, 17%, 204px);
    font-family: var(--font-mono);
    font-size: .8125rem;
    font-variant-numeric: tabular-nums;
    user-select: none;
    -webkit-user-select: none;
  }
  .legend, .ruler {
    color: var(--color-text-secondary);
    font-size: .75rem;
    height: 2rem;
    line-height: 2rem;
    text-align: center;
  }
  .legend { font-family: var(--font-sans); font-weight: 600; }
  .ruler, .course { display: grid; grid-template-columns: var(--tracks); }
  .landmark { color: var(--color-text-primary); font-weight: 700; }
  .scroll { overflow-x: auto; overscroll-behavior-inline: contain; scrollbar-color: #646473 transparent; scrollbar-width: thin; }
  .more { mask-image: linear-gradient(to left, transparent, black 22px); }
  .wires { min-width: calc(19 * var(--cell)); }
  .board {
    background-color: #33251f;
    background-image:
      linear-gradient(90deg, #120b0652, transparent 25%, #09040942 90%),
      repeating-linear-gradient(0deg, #784b3112 0px, transparent 1px 4px, #12090616 5px, transparent 6px 9px),
      linear-gradient(#724932 0%, #36251f 3%, #402c22 38%, #291d19 91%, #211612 100%);
    box-shadow: inset 0 3px 6px #150d0929, inset 0 -3px 4px #0b070590;
  }
  button {
    background: none;
    position: relative;
    display: block;
    height: var(--row);
    padding: 0;
    border: none;
    min-width: 0;
    color: var(--color-text-primary);
    font: inherit;
    cursor: pointer;
    touch-action: manipulation;
    -webkit-tap-highlight-color: transparent;
  }
  button:focus-visible { outline: 2px solid var(--color-neon-cyan); outline-offset: -3px; z-index: 3; }
  .open {
    display: flex;
    align-items: center;
    gap: 6px;
    width: 100%;
    background: linear-gradient(to left, #d8cdbc, #f4e6cb 4px, #241811 6px, transparent 7px);
  }
  .open span { color: var(--color-text-secondary); font-size: .75rem; }
  .open strong, .dot {
    display: grid;
    place-items: center;
    width: 26px;
    height: 26px;
    border: 2px solid transparent;
    border-radius: 4px;
    box-sizing: border-box;
  }
  .open[aria-pressed="true"] strong { background: #ffffff14; }
  .fret { display: grid; place-items: center; }
  .fret::before {
    content: '';
    position: absolute;
    height: 100%;
    right: 0;
    width: 4px;
    background: linear-gradient(to right, #665f58, #d5cbbf 45%, #a5a09b 63%, #4c443d);
    box-shadow: 2px 0 2px #1009006b;
  }
  .fret::after, .pluck::after {
    content: '';
    position: absolute;
    top: calc(50% - var(--gauge) / 2);
    height: var(--gauge);
    left: 0;
    right: 0;
    background: var(--metal);
    box-shadow: 0 1px 0 #8d878176, 0 4px 3px #10090591;
    pointer-events: none;
  }
  .wound .fret::after, .pluck.wound::after {
    background: repeating-linear-gradient(102deg, #a194807d 0 1px, transparent 1px 2px), linear-gradient(#e7d5bb, #d5c3ac 64%, #ada18d);
  }
  .dot { width: 19px; height: 19px; border-radius: 50%; z-index: 1; pointer-events: none; }
  .diamond { transform: rotate(45deg); border-radius: 2px; width: 16px; height: 16px; }
  .selected .dot { border-color: var(--color-text-primary); background: var(--color-nuit-base); }
  .node:not(.selected) .dot { border-color: var(--color-text-secondary); }
  .waiting .dot, .open.waiting strong { border-color: #a78bfa; background: var(--color-nuit-elevated); }
  .active .dot, .open.active strong { background: var(--color-neon-cyan); border-color: var(--color-neon-cyan); color: var(--color-nuit-base); }
  .active::after { background: var(--color-neon-cyan); }
  .pad {
    position: relative;
    touch-action: none;
    background: linear-gradient(90deg, var(--color-nuit-base), var(--color-nuit-surface) 54%, var(--color-nuit-base));
    box-shadow: inset -5px 0 #88786d, inset -7px 0 #c3baa8;
    isolation: isolate;
  }
  .line {
    position: absolute;
    left: clamp(4px, var(--contact), 100% - 10px);
    inset-block: 0;
    border-left: 1px dashed #ffffff81;
    pointer-events: none;
  }
  .line::before, .line::after {
    position: absolute;
    content: '';
    height: 6px;
    width: 9px;
    left: -5px;
    background: #f0f0f5;
    clip-path: polygon(0 0, 100% 0, 50% 100%);
  }
  .line::after { bottom: 0; transform: rotate(180deg); }
  .held .line { border-color: var(--color-neon-cyan); }
  .held .line::before, .held .line::after { background: var(--color-neon-cyan); }
  .pluck { width: 100%; touch-action: none; cursor: crosshair; }
  .motion { position: absolute; top: 2rem; left: var(--open); right: 0; pointer-events: none; color: var(--color-neon-cyan); }
  .motion div { display: flex; align-items: center; height: var(--row); }
  .motion svg { display: block; overflow: hidden; }
  .pluck.active::after { opacity: .22; }
  @media (hover: hover) {
    .fret:hover, .pluck:hover { background: #ffffff13; }
    .open:hover strong, .fret:not(.active):hover .dot { border-color: var(--color-neon-cyan); }
  }
  @media (any-pointer: coarse) {
    .strings { --cell: 44px; --row: 44px; }
  }
  @media (max-width: 560px) {
    .strings { --open: 52px; grid-template-columns: var(--open) minmax(0, 1fr) 72px; --cell: 44px; --row: 44px; }
    .open { gap: 3px; }
  }
</style>
