<script lang="ts">
  import { chooseView, hasWebGL2 } from '@nuit-one/stage';
  import { colors } from '@nuit-one/ui';
  import { onDestroy, onMount } from 'svelte';
  import { getAudioContext } from '$lib/audio/audio-context.js';
  import FretboardHighway from '$lib/components/guitar/FretboardHighway.svelte';
  import GuitarTransport from '$lib/components/guitar/GuitarTransport.svelte';
  import demo from '$lib/data/guitar-demo-performance.json';
  import { toStageEvents } from '$lib/guitar/stage-events.js';
  import { GuitarSynth } from '$lib/guitar/synth.js';
  import { isGuitarPerformance } from '$lib/guitar/timeline.js';
  import { FRETTED_NECK_PROVENANCE_URL, FRETTED_NECK_TWIN_URL } from '$lib/guitar/twin.js';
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

  // The 3D stage is a second view of the same piece, behind a switch that is off unless the server
  // says otherwise. Where it cannot or should not be drawn, the flat highway is shown, as before.
  const stageEvents = $derived(score && data.twinStage ? toStageEvents(score) : []);
  /** False until the browser has been asked what it can do: the server does not know. */
  let asked = $state(false);
  let reducedMotion = $state(false);
  let webgl2 = $state(false);
  /** Why the stage stopped, when it did: the pack did not load, or the drawing context was lost. */
  let stageFailure = $state<string | null>(null);
  /** The person chose the flat view. */
  let preferFlat = $state(false);

  const choice = $derived(chooseView({ enabled: data.twinStage, reducedMotion, webgl2 }));
  const stageAvailable = $derived(asked && choice.view === 'stage' && stageFailure === null);
  const showStage = $derived(stageAvailable && !preferFlat);
  /** The stage's code, asked for once, the first time the stage can be shown. */
  let stageModule = $state.raw<Promise<typeof import('$lib/components/stage/TwinStage.svelte')> | null>(null);
  $effect(() => {
    if (!stageAvailable || stageModule) return;
    const loading = import('$lib/components/stage/TwinStage.svelte');
    loading.catch(() => {
      stageFailure = 'the stage could not be loaded';
    });
    stageModule = loading;
  });
  const fallbackNote = $derived.by(() => {
    if (!data.twinStage || !asked) return null;
    if (stageFailure !== null) return 'The 3D neck could not be drawn here, so the flat view is shown.';
    if (choice.reason === 'reduced-motion') return 'Your system asks for less motion, so the flat view is shown.';
    if (choice.reason === 'no-webgl2') return 'This browser has no WebGL 2, so the flat view is shown.';
    return null;
  });

  onMount(() => {
    if (!data.twinStage) return;
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onMotion = (event: MediaQueryListEvent): void => {
      reducedMotion = event.matches;
    };
    reducedMotion = motion.matches;
    webgl2 = hasWebGL2();
    asked = true;
    motion.addEventListener('change', onMotion);
    return () => motion.removeEventListener('change', onMotion);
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
    if (event.code !== 'Space' || event.defaultPrevented) return;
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
  <title>Guitar karaoke demo · Nuit One</title>
</svelte:head>

<svelte:window onkeydown={onKeydown} />

<div class="practice" style:--pg-cyan={colors.neon.cyan} style:--pg-text={colors.text.primary} style:--pg-soft={colors.text.secondary}>
  <header class="intro">
    <p class="eyebrow">Guitar karaoke · demo</p>
    <h1>{score?.source.title ?? 'Guitar karaoke demo'}</h1>
    <p class="blurb">An original synthetic étude, generated for Nuit One: not a recording of anyone.</p>
  </header>

  {#if score}
    {#if stageAvailable}
      <div class="views" role="group" aria-label="View">
        <button type="button" aria-pressed={!preferFlat} onclick={() => (preferFlat = false)}>3D neck</button>
        <button type="button" aria-pressed={preferFlat} onclick={() => (preferFlat = true)}>Flat</button>
      </div>
    {/if}
    {#if data.twinStage && !asked}
      <div class="stage-wait" aria-hidden="true"></div>
    {/if}
    <!-- Once built, the stage stays while the flat view is shown, so that coming back to it is instant. -->
    {#if stageAvailable && stageModule}
      <div hidden={preferFlat}>
        {#await stageModule}
          <div class="stage-wait" aria-hidden="true"></div>
        {:then { default: TwinStage }}
          <TwinStage
            twinUrl={FRETTED_NECK_TWIN_URL}
            provenanceUrl={FRETTED_NECK_PROVENANCE_URL}
            events={stageEvents}
            currentTime={shownTime}
            {playing}
            {speed}
            shown={!preferFlat}
            onfail={(why) => (stageFailure = why)}
          />
        {/await}
      </div>
    {/if}
    {#if (!data.twinStage || asked) && !showStage}
      {#if fallbackNote}<p class="blurb" role="status">{fallbackNote}</p>{/if}
      <FretboardHighway performance={score} currentTime={shownTime} {playing} {speed} />
    {/if}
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
  {:else}
    <p class="blurb">The demo piece could not be read.</p>
  {/if}
</div>

<style>
  .practice {
    display: grid;
    gap: 1rem;
    max-width: 1240px;
    margin: 0 auto;
    padding: 1.5rem 1.5rem 2.5rem;
    color: var(--pg-text);
  }

  .intro {
    display: grid;
    gap: 0.375rem;
  }

  .eyebrow {
    margin: 0;
    font-family: var(--font-mono, ui-monospace, 'SF Mono', 'JetBrains Mono', Menlo, Consolas, monospace);
    font-size: 0.6875rem;
    font-weight: 700;
    letter-spacing: 0.18em;
    text-transform: uppercase;
    color: var(--pg-cyan);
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

  .views {
    display: inline-flex;
    justify-self: start;
    gap: 0.25rem;
    padding: 0.1875rem;
    border: 1px solid rgba(255, 255, 255, 0.1);
    border-radius: 10px;
  }

  .views button {
    min-height: 2.25rem;
    padding: 0 0.875rem;
    font: inherit;
    font-size: 0.8125rem;
    font-weight: 600;
    color: var(--pg-soft);
    background: transparent;
    border: 0;
    border-radius: 7px;
    cursor: pointer;
  }

  .views button[aria-pressed='true'] {
    color: var(--pg-text);
    background: rgba(255, 255, 255, 0.1);
  }

  .views button:focus-visible {
    outline: 2px solid var(--pg-cyan);
    outline-offset: 2px;
  }

  /* Holds the place of the view while the browser is asked what it can draw. */
  .stage-wait {
    aspect-ratio: 16 / 5;
    min-height: 220px;
    max-height: 520px;
    border: 1px solid rgba(255, 255, 255, 0.07);
    border-radius: 14px;
  }

  @media (max-width: 560px) {
    .practice {
      padding: 1rem 0.75rem 2rem;
    }
  }
</style>
