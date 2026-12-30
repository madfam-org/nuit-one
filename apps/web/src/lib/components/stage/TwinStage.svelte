<script lang="ts">
  import { describePlacement, loadTwinPack, type PackLoaderOptions, type StageEvent, type StageFrame, type TwinData } from '@nuit-one/stage';
  import { Stage, type StagePalette, type StageView } from '@nuit-one/stage/three';
  import { colors } from '@nuit-one/ui';
  import { Canvas } from '@threlte/core';
  import { onMount } from 'svelte';
  import { NoToneMapping } from 'three';
  import { parseColor } from '$lib/guitar/palette.js';
  import StageScene from './StageScene.svelte';

  interface Props {
    /** The address of the twin pack's data file, on this origin. */
    twinUrl: string;
    /** An offline player can resolve pack files from memory. Keep the normal digest check. */
    loader?: PackLoaderOptions;
    /** The address of the pack's provenance file, linked under the picture. */
    provenanceUrl: string;
    /** What is played, in the event shape of `nuit.performance/1`. */
    events: readonly StageEvent[];
    /** Position in the piece in seconds, on the song's own clock. */
    currentTime: number;
    /** Whether that clock is running, so the view can bridge the gaps between time updates. */
    playing: boolean;
    /** Playback speed relative to the original. */
    speed?: number;
    /** False while the page shows another view and keeps this one for later. */
    shown?: boolean;
    view?: StageView;
    tilt?: number;
    /** Called when the stage cannot be drawn, so that the page shows the flat highway. */
    onfail: (why: string) => void;
  }

  const { twinUrl, loader, provenanceUrl, events, currentTime, playing, speed = 1, shown = true, view = "neck", tilt = 24, onfail }: Props = $props();

  /** The live-region text changes at most this often while playing (it is read aloud). */
  const LIVE_INTERVAL_MS = 1400;
  /** If the clock stops reporting while "playing", stop extrapolating after this long. */
  const MAX_EXTRAPOLATION_MS = 250;

  const hex = (colour: string): number => {
    const [r, g, b] = parseColor(colour);
    return (r << 16) | (g << 8) | b;
  };
  // Neon is for music, as on the flat highway: cyan sounds now, violet comes next.
  const palette: Partial<StagePalette> = {
    lit: hex(colors.neon.cyan),
    markSounding: hex(colors.neon.cyan),
    markNext: hex(colors.neon.violet),
    markComing: hex(colors.neon.violet),
  };

  let stage = $state.raw<Stage | null>(null);
  let twin = $state.raw<TwinData | null>(null);
  /** The pack's own words, for people. Every pack is a drawing at true size until someone measures a real instrument. */
  const packLabel = $derived.by(() => {
    if (!twin) return '';
    const name = twin.slug.replaceAll('-', ' ');
    const checked =
      twin.status === 'measured' ? 'measured from a real instrument' : 'drawn at true size, not measured from a real one';
    return `${name.charAt(0).toUpperCase()}${name.slice(1)}, ${twin.preset.replaceAll('-', ' ')}: ${checked}.`;
  });

  let nowText = $state('');
  let nextText = $state('');

  onMount(() => {
    let cancelled = false;
    let built: Stage | null = null;
    loadTwinPack(twinUrl, loader)
      .then((pack) => Stage.create(pack, events, { palette }).then((made) => ({ pack, made })))
      .then(({ pack, made }) => {
        if (cancelled) {
          made.dispose();
          return;
        }
        built = made;
        twin = pack.twin;
        stage = made;
        if (import.meta.env.DEV) console.info('twin stage', made.counts, made.model.placed.problems);
      })
      .catch((error: unknown) => {
        if (!cancelled) onfail(error instanceof Error ? error.message : 'the twin could not be loaded');
      });
    return () => {
      cancelled = true;
      built?.dispose();
    };
  });

  // The clock we are given may update every frame, or only a few times a second. Remember when the
  // value last changed and carry it forward, as the flat highway does.
  let anchorTime = Number.NaN;
  let anchorStamp = 0;
  let anchoredPlaying = false;

  function clock(stamp: number): number {
    const reported = Number.isFinite(currentTime) ? currentTime : 0;
    if (reported !== anchorTime || playing !== anchoredPlaying) {
      anchorTime = reported;
      anchorStamp = stamp;
      anchoredPlaying = playing;
    }
    const carried = playing ? (Math.min(stamp - anchorStamp, MAX_EXTRAPOLATION_MS) / 1000) * speed : 0;
    return reported + carried;
  }

  const words = (placements: StageFrame['sounding']): string => placements.map(describePlacement).join(' · ');

  let lastKey = '';
  let lastLiveStamp = Number.NEGATIVE_INFINITY;
  let pending: { now: string; next: string } | null = null;

  // Describe what sounds and what is next whenever they change; while playing, let a screen reader
  // finish before the text moves on.
  function onframe(frame: StageFrame, stamp: number): void {
    const key = `${frame.sounding.map((p) => p.event.id).join(',')}|${frame.next.map((p) => p.event.id).join(',')}`;
    if (key !== lastKey) {
      lastKey = key;
      pending = { now: words(frame.sounding), next: words(frame.next) };
    }
    if (pending && (!playing || stamp - lastLiveStamp >= LIVE_INTERVAL_MS)) {
      nowText = pending.now;
      nextText = pending.next;
      pending = null;
      lastLiveStamp = stamp;
    }
  }
</script>

<section
  class="twin-stage"
  class:assembly={view!=='neck'}
  aria-label={view==='neck'?'Guitar neck in 3D':view==='guitar'?'Complete guitar in 3D':view==='braces'?'Soundboard bracing in 3D':'Back bracing in 3D'}
  style:--ts-base={colors.background.base}
  style:--ts-cyan={colors.neon.cyan}
  style:--ts-violet={colors.neon.violet}
  style:--ts-text={colors.text.primary}
  style:--ts-soft={colors.text.secondary}
>
  <div class="surface" aria-hidden={stage ? 'true' : undefined}>
    {#if !stage}
      <p class="wait" role="status">Loading the {view==='neck'?'neck':'guitar'}…</p>
    {/if}
    {#if stage}
      <svelte:boundary onerror={(error) => onfail(error instanceof Error ? error.message : 'the stage stopped')}>
        <Canvas toneMapping={NoToneMapping} shadows={view!=='neck'} dpr={[1, 2]}>
          <StageScene {stage} {view} {tilt} {clock} {onframe} {shown} onlost={onfail} />
        </Canvas>
      </svelte:boundary>
    {/if}
  </div>

  {#if view==='neck'}
  <div class="words" role="status" aria-live="polite" aria-atomic="true">
    <p><span class="label label--now">Now</span><span class="text">{nowText || '–'}</span></p>
    <p><span class="label label--next">Next</span><span class="text">{nextText || '–'}</span></p>
  </div>

  <div class="legend">
    <ul aria-label="What a mark's fill means">
      <li><i class="mark mark--stop mark--solid"></i>sounds now</li>
      <li><i class="mark mark--stop mark--next"></i>next</li>
      <li><i class="mark mark--stop mark--coming"></i>coming</li>
    </ul>
    <ul aria-label="What a mark's shape means">
      <li><i class="mark mark--stop mark--shape"></i>stopped note</li>
      <li><i class="mark mark--shape"></i>open string</li>
      <li><i class="mark mark--harmonic mark--shape"></i>harmonic</li>
    </ul>
  </div>

  {#if twin}
    <p class="source">
      {packLabel}
      <a href={provenanceUrl}>Built from the hyperobjects commons</a>
    </p>
  {/if}
  {/if}
</section>

<style>
  .twin-stage {
    --ts-mono: var(--font-mono, ui-monospace, 'SF Mono', 'JetBrains Mono', Menlo, Consolas, monospace);
    display: grid;
    gap: 0.75rem;
    min-width: 0;
    color: var(--ts-text);
  }

  .surface {
    position: relative;
    width: 100%;
    /* A neck is long and narrow: a wide surface lets it fill the picture. */
    aspect-ratio: 16 / 5;
    min-height: 220px;
    max-height: 520px;
    overflow: hidden;
    background: var(--ts-base);
    border: 1px solid rgba(255, 255, 255, 0.07);
    border-radius: 14px;
    box-shadow:
      0 24px 60px rgba(0, 0, 0, 0.5),
      inset 0 0 0 1px rgba(255, 255, 255, 0.02);
  }

  .assembly .surface {
    border:0;
    border-radius:0;
    box-shadow:none;
    aspect-ratio: auto;
    height:100%;
    min-height:0;
    max-height:none;
    background:transparent;
  }
  .assembly { height:100%; grid-template-rows:minmax(0,1fr); }

  .wait {
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
    margin: 0;
    font-size: 0.875rem;
    color: var(--ts-soft);
  }

  .words {
    display: grid;
    gap: 0.25rem;
    font-family: var(--ts-mono);
    font-size: 0.8125rem;
    line-height: 1.4;
  }

  .words p {
    display: flex;
    align-items: baseline;
    gap: 0.75rem;
    min-width: 0;
    margin: 0;
  }

  .label {
    flex: none;
    width: 2.75rem;
    font-size: 0.6875rem;
    font-weight: 700;
    letter-spacing: 0.16em;
    text-transform: uppercase;
  }

  .label--now {
    color: var(--ts-cyan);
  }

  .label--next {
    color: color-mix(in srgb, var(--ts-violet) 75%, white);
  }

  .text {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  @media (max-width: 560px) {
    .text {
      white-space: normal;
    }
  }

  .legend {
    display: flex;
    flex-wrap: wrap;
    gap: 0.375rem 2rem;
    font-family: var(--ts-mono);
    font-size: 0.6875rem;
    color: var(--ts-soft);
  }

  .legend ul {
    display: flex;
    flex-wrap: wrap;
    gap: 0.375rem 1.125rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .legend li {
    display: inline-flex;
    align-items: center;
    gap: 0.4375rem;
  }

  /* The same shapes the stage draws: a circle is a stop, a square an open string, a diamond a harmonic. */
  .mark {
    display: block;
    box-sizing: border-box;
    width: 0.6875rem;
    height: 0.6875rem;
    border: 1.5px solid var(--ts-soft);
  }

  .mark--stop {
    border-radius: 50%;
  }

  .mark--harmonic {
    transform: rotate(45deg) scale(0.8);
  }

  .mark--solid {
    border-color: var(--ts-cyan);
    background: var(--ts-cyan);
  }

  .mark--next {
    border-width: 3px;
    border-color: var(--ts-violet);
  }

  .mark--coming {
    border-width: 1px;
    border-color: var(--ts-violet);
    opacity: 0.7;
  }

  /* The shapes are shown filled and plain: they say what a target is, whatever its time. */
  .mark--shape {
    background: var(--ts-soft);
  }

  .source {
    margin: 0;
    font-size: 0.75rem;
    line-height: 1.5;
    color: var(--ts-soft);
  }

  .source a {
    color: inherit;
    text-decoration: underline;
    text-underline-offset: 2px;
  }

  .source a:hover,
  .source a:focus-visible {
    color: var(--ts-text);
  }
</style>
