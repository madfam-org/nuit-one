<script lang="ts">
  import type { GuitarPerformance } from '@nuit-one/shared';
  import { chooseView, hasWebGL2, type PackLoaderOptions } from '@nuit-one/stage';
  import { onMount } from 'svelte';
  import { toStageEvents } from '../../guitar/stage-events.js';
  import { CLASSICAL_GUITAR_PROVENANCE_URL, CLASSICAL_GUITAR_TWIN_URL } from '../../guitar/twin.js';
  import FretboardHighway from './FretboardHighway.svelte';

  interface Props {
    sheet: GuitarPerformance;
    at: number;
    running: boolean;
    rate: number;
    enabled: boolean;
    preferFlat?: boolean;
    /** In a portable file the same pack loader reads two embedded assets. */
    loader?: PackLoaderOptions;
  }

  let { sheet, at, running, rate, enabled, preferFlat = $bindable(false), loader }: Props = $props();

  /** False until the browser has been asked what it can do: the server does not know. */
  let asked = $state(false);
  let reducedMotion = $state(false);
  let webgl2 = $state(false);
  /** Why the stage stopped, when it did: the pack did not load, or the drawing context was lost. */
  let stageFailure = $state<string | null>(null);

  const choice = $derived(chooseView({ enabled, reducedMotion, webgl2 }));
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
    if (!enabled || !asked) return null;
    if (stageFailure !== null) return 'The 3D neck could not be drawn here, so the flat view is shown.';
    if (choice.reason === 'reduced-motion') return 'Your system asks for less motion, so the flat view is shown.';
    if (choice.reason === 'no-webgl2') return 'This browser has no WebGL 2, so the flat view is shown.';
    return null;
  });

  onMount(() => {
    if (!enabled) return;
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
</script>

{#if stageAvailable}
  <div class="views" role="group" aria-label="View">
    <button type="button" aria-pressed={!preferFlat} onclick={() => (preferFlat = false)}>3D neck</button>
    <button type="button" aria-pressed={preferFlat} onclick={() => (preferFlat = true)}>Flat</button>
  </div>
{/if}
{#if enabled && !asked}
  <div class="stage-wait" role="status">Loading the 3D neck…</div>
{/if}
<!-- Once built, the stage stays while the flat view is shown, so that coming back to it is instant. -->
{#if stageAvailable && stageModule}
  <div hidden={preferFlat}>
    {#await stageModule}
      <div class="stage-wait" role="status">Loading the 3D neck…</div>
    {:then { default: TwinStage }}
      <TwinStage
        twinUrl={CLASSICAL_GUITAR_TWIN_URL}
        provenanceUrl={loader ? '#pack-sources' : CLASSICAL_GUITAR_PROVENANCE_URL}
        {loader}
        events={toStageEvents(sheet)}
        currentTime={at}
        playing={running}
        speed={rate}
        shown={!preferFlat}
        onfail={(why) => (stageFailure = why)}
      />
    {/await}
  </div>
{/if}
{#if (!enabled || asked) && !showStage}
  {#if fallbackNote}<p class="blurb" role="status">{fallbackNote}</p>{/if}
  <FretboardHighway performance={sheet} currentTime={at} playing={running} speed={rate} />
{/if}

<style>
  .blurb {
    margin: 0;
    font-size: 0.875rem;
    line-height: 1.5;
    color: var(--color-text-secondary);
  }

  .views {
    display: inline-flex;
    justify-self: start;
    gap: 0.25rem;
    padding: 0.1875rem;
    border: 1px solid rgba(255, 255, 255, 0.1);
    border-radius: 12px;
  }

  .views button {
    min-height: 2.75rem;
    padding: 0 0.875rem;
    font: inherit;
    font-size: 0.8125rem;
    font-weight: 600;
    color: var(--color-text-secondary);
    background: transparent;
    border: 0;
    border-radius: 8px;
    cursor: pointer;
  }

  .views button[aria-pressed='true'] {
    color: var(--color-text-primary);
    background: rgba(255, 255, 255, 0.1);
  }

  .views button:focus-visible {
    outline: 2px solid var(--color-neon-cyan);
    outline-offset: 2px;
  }

  /* Holds the place of the view while the browser is asked what it can draw. */
  .stage-wait {
    display: grid;
    place-items: center;
    font-size: 0.875rem;
    color: var(--color-text-secondary);
    aspect-ratio: 16 / 5;
    min-height: 220px;
    max-height: 520px;
    border: 1px solid rgba(255, 255, 255, 0.07);
    border-radius: 12px;
  }
</style>
