<script lang="ts">
  import type { CatalogTrack } from '@nuit-one/shared';

  interface Props {
    track: CatalogTrack;
  }

  const { track }: Props = $props();

  function formatDuration(seconds: number | null): string {
    if (seconds == null) return '';
    const m = Math.floor(seconds / 60);
    const s = Math.round(seconds % 60);
    return `${m}:${s.toString().padStart(2, '0')}`;
  }

  function sourceBadge(sourceType: string): { label: string; className: string } {
    if (sourceType.toLowerCase().includes('youtube') || sourceType === 'youtube') {
      return { label: 'YT', className: 'source-yt' };
    }
    return { label: 'SP', className: 'source-sp' };
  }

  const badge = $derived(sourceBadge(track.sourceType));
</script>

<div class="track-card">
  <div class="thumbnail-wrap">
    {#if track.thumbnailUrl}
      <img
        src={track.thumbnailUrl}
        alt=""
        class="thumbnail"
        loading="lazy"
        decoding="async"
      />
    {:else}
      <div class="thumbnail-fallback" aria-hidden="true"></div>
    {/if}

    <span class="badge-source {badge.className}">{badge.label}</span>

    {#if track.chartRank != null && track.chartRank <= 10}
      <span class="badge-rank">#{track.chartRank}</span>
    {/if}

    {#if track.durationSeconds != null}
      <span class="badge-duration">{formatDuration(track.durationSeconds)}</span>
    {/if}
  </div>

  <span class="track-title">{track.title}</span>
  <span class="track-artist">{track.artist ?? 'Unknown artist'}</span>
</div>

<style>
  .track-card {
    display: flex;
    flex-direction: column;
    gap: 0.375rem;
    width: 180px;
    min-width: 180px;
    scroll-snap-align: start;
  }

  .thumbnail-wrap {
    position: relative;
    width: 100%;
    aspect-ratio: 1 / 1;
    border-radius: 12px;
    overflow: hidden;
    border: 1px solid rgba(255, 255, 255, 0.06);
  }

  .thumbnail {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }

  .thumbnail-fallback {
    width: 100%;
    height: 100%;
    background: linear-gradient(135deg, #8b5cf6 0%, #00f5ff 50%, #ff00e5 100%);
    opacity: 0.5;
  }

  /* Source badge (top-left) */
  .badge-source {
    position: absolute;
    top: 6px;
    left: 6px;
    padding: 1px 6px;
    border-radius: 6px;
    font-size: 0.6rem;
    font-weight: 700;
    letter-spacing: 0.03em;
    text-transform: uppercase;
    line-height: 1.5;
  }

  .source-yt {
    background: rgba(255, 0, 0, 0.7);
    color: #fff;
  }

  .source-sp {
    background: rgba(30, 215, 96, 0.7);
    color: #fff;
  }

  /* Rank badge (top-right) */
  .badge-rank {
    position: absolute;
    top: 6px;
    right: 6px;
    padding: 1px 6px;
    border-radius: 6px;
    font-size: 0.65rem;
    font-weight: 700;
    font-family: 'JetBrains Mono', monospace;
    background: rgba(0, 245, 255, 0.15);
    color: #00f5ff;
    backdrop-filter: blur(8px);
    -webkit-backdrop-filter: blur(8px);
    line-height: 1.5;
  }

  /* Duration badge (bottom-right) */
  .badge-duration {
    position: absolute;
    bottom: 6px;
    right: 6px;
    padding: 1px 6px;
    border-radius: 6px;
    font-size: 0.6rem;
    font-family: 'JetBrains Mono', monospace;
    background: rgba(0, 0, 0, 0.6);
    color: #e0e0e8;
    backdrop-filter: blur(8px);
    -webkit-backdrop-filter: blur(8px);
    line-height: 1.5;
  }

  /* Title & artist */
  .track-title {
    font-size: 0.8rem;
    font-weight: 500;
    color: #f0f0f5;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    display: block;
  }

  .track-artist {
    font-size: 0.7rem;
    color: #606070;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    display: block;
  }
</style>
