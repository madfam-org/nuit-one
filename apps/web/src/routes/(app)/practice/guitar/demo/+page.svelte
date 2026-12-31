<script lang="ts">
  import { colors } from '@nuit-one/ui';
  import { onDestroy, onMount } from 'svelte';
  import { dev } from '$app/environment';
  import { getAudioContext } from '$lib/audio/audio-context.js';
  import GuitarScore from '$lib/components/guitar/GuitarScore.svelte';
  import GuitarTransport from '$lib/components/guitar/GuitarTransport.svelte';
  import demo from '$lib/data/guitar-demo-performance.json';
  import { GuitarSynth } from '$lib/guitar/synth.js';
  import { isGuitarPerformance } from '$lib/guitar/timeline.js';
  import type { PageData } from './$types';

  const { data }: { data: PageData } = $props();

  const SPEEDS = [0.5, 0.75, 1] as const;
  /** Let the last chord ring out before the transport stops. */
  const END_TAIL_SECONDS = 1.4;

  const score = isGuitarPerformance(demo) ? demo : null;
  const duration = score ? Math.max(score.source.durationSec ?? 0, ...score.notes.map((n) => n.offset)) : 0;

  let time = $state(0);
  let playing = $state(false);
  let speed = $state<number>(1);
  /** The time under the slider thumb while it is dragged; null otherwise. */
  let scrubTime = $state<number | null>(null);

  const shownTime = $derived(scrubTime ?? time);

  // The physical instrument loads only after the server has enabled the twin.
  type Studio = Awaited<ReturnType<typeof import('$lib/guitar/acoustics/studio.js').loadStudio>>;
  let studio = $state.raw<Studio | null>(null);
  let unavailable = $state(false);

  function loadStudio() {
    const abort = new AbortController();
    unavailable = false;
    import('$lib/guitar/acoustics/studio.js')
      .then((module) => module.loadStudio(abort.signal))
      .then((ready) => {
        if (!abort.signal.aborted) studio = ready;
      })
      .catch(() => {
        if (!abort.signal.aborted) unavailable = true;
      });
    return abort;
  }

  let audition = $state(false);
  onMount(() => {
    if (!data.twinStage) return;
    const load = loadStudio();
    return () => load.abort();
  });

  let synth: GuitarSynth | null = null;
  let raf = 0;

  function startSynth(from: number): void {
    if (!score) return;
    synth ??= new GuitarSynth(getAudioContext());
    synth.start(score.notes, from, speed);
  }

  /** The synth's audio clock is the page's clock: the highway follows what you hear. */
  function tick(): void {
    const position = synth?.position();
    if (position === null || position === undefined) return;
    if (position >= duration + END_TAIL_SECONDS) {
      synth?.stop();
      playing = false;
      time = 0;
      return;
    }
    time = position;
    raf = requestAnimationFrame(tick);
  }

  function play(): void {
    if (!score) return;
    if (time >= duration - 0.05) time = 0;
    startSynth(time);
    playing = true;
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(tick);
  }

  function pause(): void {
    cancelAnimationFrame(raf);
    time = Math.min(synth?.position() ?? time, duration);
    synth?.stop();
    playing = false;
  }

  function toggle(): void {
    if (playing) pause();
    else play();
  }

  function seek(seconds: number): void {
    time = Math.min(Math.max(seconds, 0), duration);
    if (playing) startSynth(time);
  }

  function changeSpeed(next: number): void {
    const now = playing ? Math.min(synth?.position() ?? time, duration) : time;
    speed = next;
    time = now;
    if (playing) startSynth(now);
  }

  function onKeydown(event: KeyboardEvent): void {
    if ((data.twinStage && !unavailable) || event.code !== 'Space' || event.defaultPrevented) return;
    const target = event.target;
    if (target instanceof HTMLElement && target.closest('input, button, select, textarea, a, [contenteditable="true"]')) return;
    event.preventDefault();
    toggle();
  }

  // `onDestroy` also runs when the page is rendered on the server, where there is no animation frame.
  onDestroy(() => {
    if (raf) cancelAnimationFrame(raf);
    synth?.dispose();
  });
</script>

<svelte:head>
  <title>{data.twinStage ? 'Classical guitar' : 'Guitar karaoke demo'} · Nuit One</title>
</svelte:head>

<svelte:window onkeydown={onKeydown} />

<div class="practice" style:--pg-cyan={colors.neon.cyan} style:--pg-text={colors.text.primary} style:--pg-soft={colors.text.secondary}>
  {#if score}
    {#if data.twinStage && studio}
      {@const { GuitarStudio, twin, processor, waveWorker } = studio}
      <GuitarStudio demo={score} {twin} {processor} {waveWorker} />
    {:else if data.twinStage && !unavailable}
      <div class="stage-wait" role="status">Loading the classical guitar…</div>
    {:else}
      <header class="intro">
        <h1 lang={score?.source.title ? 'es' : undefined}>{score?.source.title ?? 'Guitar karaoke demo'}</h1>
        <p class="blurb">
          Guitar karaoke demo. An original synthetic étude, generated for Nuit One: not a recording of anyone.
        </p>
      </header>
      {#if unavailable}
        <p role="alert" class="blurb">
          The guitar model could not load. The basic demo is available.
          <button class="retry" type="button" onclick={() => { pause(); loadStudio(); }}>Try again</button>
        </p>
      {/if}
      <GuitarScore sheet={score} at={shownTime} running={playing} rate={speed} enabled={data.twinStage} />
      <GuitarTransport
        {playing}
        time={Math.min(shownTime, duration)}
        {duration}
        {speed}
        speeds={SPEEDS}
        onToggle={toggle}
        onRestart={() => seek(0)}
        onSeek={seek}
        onScrub={(seconds) => (scrubTime = seconds)}
        onSpeed={changeSpeed}
      />
    {/if}
    {#if dev && data.twinStage}
      <details bind:open={audition}>
        <summary>Preview a local sound bank</summary>
        {#if audition}
          {#await import('$lib/components/guitar/SoundPreview.svelte') then { default: SoundPreview }}
            <SoundPreview />
          {:catch}
            <p role="alert">Could not open the sound preview. Reload the demo to try again.</p>
          {/await}
        {/if}
      </details>
    {/if}
  {:else}
    <p class="blurb">The demo piece could not be read.</p>
  {/if}
</div>

<style>
  .practice {
    display: grid;
    gap: 1rem;
    grid-template-columns: minmax(0, 1fr);
    max-width: 1240px;
    margin: 0 auto;
    padding: 1.5rem 1.5rem 2.5rem;
    color: var(--pg-text);
  }

  .retry {
    color: var(--pg-cyan);
    min-height: 44px;
    text-decoration: underline;
    cursor: pointer;
  }

  .intro {
    display: grid;
    gap: 0.375rem;
  }

  h1 {
    margin: 0;
    font-size: 1.5rem;
    font-weight: 700;
    line-height: 1.2;
  }

  .blurb {
    margin: 0;
    font-size: 0.875rem;
    line-height: 1.5;
    color: var(--pg-soft);
  }

  /* Holds the place of the view while the browser is asked what it can draw. */
  .stage-wait {
    display: grid;
    place-items: center;
    font-size: 0.875rem;
    color: var(--pg-soft);
    aspect-ratio: 16 / 5;
    min-height: 220px;
    max-height: 520px;
    border: 1px solid rgba(255, 255, 255, 0.07);
    border-radius: 12px;
  }

  @media (max-width: 560px) {
    .practice {
      padding: 1rem 0.75rem 2rem;
    }
  }
</style>
