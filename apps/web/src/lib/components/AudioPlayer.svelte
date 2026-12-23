<script lang="ts">
  import { Button, GlassCard } from '@nuit-one/ui';
  import { untrack } from 'svelte';
  import { createPlayerStore } from '$lib/stores/player.svelte.js';
  import StemMixer from './StemMixer.svelte';
  import TransportBar from './TransportBar.svelte';

  interface Props {
    stemUrls: Record<string, string>;
    muteStem?: string;
  }

  const { stemUrls, muteStem }: Props = $props();

  const player = createPlayerStore();

  let failed = $state(false);
  let attempt = $state(0);

  $effect(() => {
    void attempt;
    const urls = stemUrls;
    const muted = muteStem;
    let cancelled = false;
    failed = false;
    untrack(() => player.loadStems(urls))
      .then(() => {
        if (!cancelled && muted) player.toggleMute(muted);
      })
      .catch((err) => {
        if (cancelled) return;
        console.error('Failed to load the track audio:', err);
        failed = true;
      });

    return () => {
      cancelled = true;
      player.destroy();
    };
  });
</script>

<GlassCard padding="lg">
  {#if player.loading}
    <div class="loading" role="status">
      <p class="loading-text">Loading audio…</p>
      <div class="loading-bar" aria-hidden="true">
        <div class="loading-pulse"></div>
      </div>
    </div>
  {:else if failed}
    <div class="failed" role="alert">
      <p class="loading-text">The audio for this track could not be loaded. Check your connection and try again.</p>
      <Button variant="secondary" onclick={() => attempt++}>Try again</Button>
    </div>
  {:else}
    <div class="player">
      <TransportBar {player} />
      <div class="divider"></div>
      <StemMixer {player} />

      {#if muteStem}
        <div class="karaoke-hint">
          <span class="hint-text">Karaoke Mode — {muteStem} stem muted. Play along!</span>
        </div>
      {/if}
    </div>
  {/if}
</GlassCard>

<style>
  .player {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
  }

  .divider {
    height: 1px;
    background: rgba(255, 255, 255, 0.06);
  }

  .loading,
  .failed {
    text-align: center;
    padding: 2rem 0;
  }

  .loading-text {
    color: #a0a0b0;
    margin-bottom: 1rem;
  }

  .loading-bar {
    width: 200px;
    height: 3px;
    margin: 0 auto;
    background: rgba(255, 255, 255, 0.08);
    border-radius: 2px;
    overflow: hidden;
  }

  .loading-pulse {
    width: 40%;
    height: 100%;
    background: #00f5ff;
    border-radius: 2px;
    animation: pulse 1.5s ease-in-out infinite;
  }

  @media (prefers-reduced-motion: reduce) {
    .loading-pulse {
      width: 100%;
      opacity: 0.4;
      animation: none;
    }
  }

  @keyframes pulse {
    0% { transform: translateX(-100%); }
    100% { transform: translateX(350%); }
  }

  .karaoke-hint {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    padding: 0.5rem 0.75rem;
    background: rgba(0, 245, 255, 0.05);
    border-radius: 8px;
    border: 1px solid rgba(0, 245, 255, 0.1);
  }

  .hint-text {
    font-size: 0.75rem;
    color: #a0a0b0;
  }
</style>
