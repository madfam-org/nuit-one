<script lang="ts">
  import { Button, GlassCard } from '@nuit-one/ui';
  import { tick } from 'svelte';
  import { goto } from '$app/navigation';
  import { getSetlistStore } from '$lib/stores/setlist.svelte.js';
  import type { PageData } from './$types';

  let { data }: { data: PageData } = $props();

  const setlist = getSetlistStore();

  // Track which available track is already in the setlist
  const setlistTrackIds = $derived(new Set(setlist.tracks.map((t) => t.trackId)));
  const canStart = $derived(setlist.tracks.length > 0);

  function addTrack(id: string, title: string) {
    if (setlistTrackIds.has(id)) return;
    setlist.addTrack({ trackId: id, title });
  }

  function removeTrack(index: number) {
    setlist.removeTrack(index);
  }

  function startSetlist() {
    if (!canStart) return;
    setlist.start();
    const first = setlist.currentTrack;
    if (first) {
      goto(`/perform/${first.trackId}?setlist=true`);
    }
  }

  let moved = $state('');

  /** The keyboard and touch way to reorder. The focus follows the track, not the row it left. */
  async function moveTrack(index: number, step: -1 | 1) {
    const track = setlist.tracks[index];
    if (!track) return;
    setlist.moveTrack(index, index + step);
    moved = `${track.title} is now number ${index + step + 1} of ${setlist.tracks.length}.`;
    await tick();
    const row = document.querySelector(`[data-track="${CSS.escape(track.trackId)}"]`);
    const same = row?.querySelector<HTMLButtonElement>(`[data-step="${step}"]:not(:disabled)`);
    (same ?? row?.querySelector<HTMLButtonElement>('[data-step]:not(:disabled)'))?.focus();
  }

  // Drag-and-drop state
  let dragIndex = $state<number | null>(null);
  let dropTargetIndex = $state<number | null>(null);

  function onDragStart(index: number, e: DragEvent) {
    dragIndex = index;
    if (e.dataTransfer) {
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', String(index));
    }
  }

  function onDragOver(index: number, e: DragEvent) {
    e.preventDefault();
    if (e.dataTransfer) {
      e.dataTransfer.dropEffect = 'move';
    }
    dropTargetIndex = index;
  }

  function onDragLeave() {
    dropTargetIndex = null;
  }

  function onDrop(toIndex: number, e: DragEvent) {
    e.preventDefault();
    if (dragIndex !== null && dragIndex !== toIndex) {
      setlist.moveTrack(dragIndex, toIndex);
    }
    dragIndex = null;
    dropTargetIndex = null;
  }

  function onDragEnd() {
    dragIndex = null;
    dropTargetIndex = null;
  }
</script>

<svelte:head>
  <title>Setlist · Nuit One</title>
</svelte:head>

<div class="setlist-page">
  <header class="setlist-header">
    <h1 class="page-title">Build Your Setlist</h1>
    <p class="page-subtitle">Add tracks and arrange the order for your performance session.</p>
  </header>

  <div class="setlist-layout">
    <!-- Available Tracks -->
    <div class="panel">
      <GlassCard padding="md">
        <h2 class="panel-title">Available Tracks</h2>
        {#if data.availableTracks.length === 0}
          <p class="empty-text">
            Nothing to play yet. A track appears here once it has notes to play along with. Upload a song from the
            <a href="/dashboard" class="link">dashboard</a>.
          </p>
        {:else}
          <ul class="track-list" role="list">
            {#each data.availableTracks as track (track.id)}
              {@const inSetlist = setlistTrackIds.has(track.id)}
              <li class="track-item" class:in-setlist={inSetlist}>
                <span class="track-title">{track.title}</span>
                <button
                  type="button"
                  class="add-btn"
                  disabled={inSetlist}
                  onclick={() => addTrack(track.id, track.title)}
                  aria-label={inSetlist ? `${track.title} is in the setlist` : `Add ${track.title} to setlist`}
                >
                  {#if inSetlist}
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
                      stroke-linecap="round" stroke-linejoin="round" width="16" height="16">
                      <path d="M20 6L9 17l-5-5"/>
                    </svg>
                  {:else}
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
                      stroke-linecap="round" stroke-linejoin="round" width="16" height="16">
                      <path d="M12 5v14M5 12h14"/>
                    </svg>
                  {/if}
                </button>
              </li>
            {/each}
          </ul>
        {/if}
      </GlassCard>
    </div>

    <!-- Your Setlist -->
    <div class="panel">
      <GlassCard padding="md">
        <div class="panel-header">
          <h2 class="panel-title">Your Setlist</h2>
          {#if setlist.tracks.length > 0}
            <span class="track-count">{setlist.tracks.length} track{setlist.tracks.length !== 1 ? 's' : ''}</span>
          {/if}
        </div>

        {#if setlist.tracks.length === 0}
          <div class="empty-setlist">
            <p class="empty-text">Add tracks from the list to build your setlist.</p>
          </div>
        {:else}
          <ol class="setlist-list" role="list">
            {#each setlist.tracks as track, i (track.trackId)}
              <li
                class="setlist-item"
                data-track={track.trackId}
                class:dragging={dragIndex === i}
                class:drop-target={dropTargetIndex === i && dragIndex !== i}
                draggable="true"
                ondragstart={(e) => onDragStart(i, e)}
                ondragover={(e) => onDragOver(i, e)}
                ondragleave={onDragLeave}
                ondrop={(e) => onDrop(i, e)}
                ondragend={onDragEnd}
                role="listitem"
              >
                <span class="setlist-position">{i + 1}</span>
                <span class="drag-handle" aria-hidden="true">
                  <svg viewBox="0 0 24 24" fill="currentColor" width="14" height="14">
                    <circle cx="9" cy="6" r="1.5"/>
                    <circle cx="15" cy="6" r="1.5"/>
                    <circle cx="9" cy="12" r="1.5"/>
                    <circle cx="15" cy="12" r="1.5"/>
                    <circle cx="9" cy="18" r="1.5"/>
                    <circle cx="15" cy="18" r="1.5"/>
                  </svg>
                </span>
                <span class="setlist-track-title">{track.title}</span>
                <button
                  type="button"
                  class="move-btn"
                  data-step="-1"
                  disabled={i === 0}
                  onclick={() => moveTrack(i, -1)}
                  aria-label="Move {track.title} up"
                >
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
                    stroke-linecap="round" stroke-linejoin="round" width="16" height="16" aria-hidden="true">
                    <path d="M18 15l-6-6-6 6"/>
                  </svg>
                </button>
                <button
                  type="button"
                  class="move-btn"
                  data-step="1"
                  disabled={i === setlist.tracks.length - 1}
                  onclick={() => moveTrack(i, 1)}
                  aria-label="Move {track.title} down"
                >
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
                    stroke-linecap="round" stroke-linejoin="round" width="16" height="16" aria-hidden="true">
                    <path d="M6 9l6 6 6-6"/>
                  </svg>
                </button>
                <button
                  type="button"
                  class="remove-btn"
                  onclick={() => removeTrack(i)}
                  aria-label="Remove {track.title} from setlist"
                >
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
                    stroke-linecap="round" stroke-linejoin="round" width="14" height="14">
                    <path d="M18 6L6 18M6 6l12 12"/>
                  </svg>
                </button>
              </li>
            {/each}
          </ol>
        {/if}
        <p class="sr-only" role="status">{moved}</p>
      </GlassCard>
    </div>
  </div>

  <div class="setlist-actions">
    <Button variant="primary" size="lg" disabled={!canStart} onclick={startSetlist}>
      Start Setlist
    </Button>
    {#if setlist.tracks.length > 0}
      <Button variant="ghost" onclick={() => setlist.clear()}>
        Clear All
      </Button>
    {/if}
  </div>
</div>

<style>
  .setlist-page {
    padding: 1rem 1rem 2.5rem;
    max-width: 1100px;
    margin: 0 auto;
  }

  .setlist-header {
    margin-bottom: 1.5rem;
  }

  .page-title {
    font-size: 1.5rem;
    font-weight: 700;
    color: #f0f0f5;
    margin-bottom: 0.25rem;
  }

  .page-subtitle {
    font-size: 0.875rem;
    color: #868698;
  }

  .setlist-layout {
    display: flex;
    flex-direction: column;
    gap: 1rem;
  }

  @media (min-width: 768px) {
    .setlist-layout {
      flex-direction: row;
    }

    .panel {
      flex: 1;
      min-width: 0;
    }
  }

  .panel-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: 0.75rem;
  }

  .panel-title {
    font-size: 1rem;
    font-weight: 600;
    color: #f0f0f5;
    margin-bottom: 0.75rem;
  }

  .panel-header .panel-title {
    margin-bottom: 0;
  }

  .track-count {
    font-size: 0.75rem;
    color: #00f5ff;
    font-weight: 600;
    background: rgba(0, 245, 255, 0.1);
    padding: 0.125rem 0.5rem;
    border-radius: 9999px;
  }

  .track-list,
  .setlist-list {
    list-style: none;
    padding: 0;
    margin: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .track-item {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 0.625rem 0.75rem;
    background: rgba(26, 26, 46, 0.4);
    border-radius: 6px;
    transition: background 150ms ease;
  }

  .track-item:hover {
    background: rgba(26, 26, 46, 0.7);
  }

  .track-item.in-setlist .track-title {
    color: #a0a0b0;
  }

  .track-title {
    font-size: 0.85rem;
    color: #f0f0f5;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    flex: 1;
    min-width: 0;
  }

  .add-btn {
    flex-shrink: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 32px;
    height: 32px;
    border-radius: 50%;
    border: 1px solid rgba(0, 245, 255, 0.3);
    background: rgba(0, 245, 255, 0.08);
    color: #00f5ff;
    cursor: pointer;
    transition: all 150ms ease;
    margin-left: 0.5rem;
  }

  .add-btn:hover:not(:disabled) {
    background: rgba(0, 245, 255, 0.2);
    border-color: #00f5ff;
  }

  .add-btn:disabled {
    cursor: default;
    opacity: 0.4;
    border-color: rgba(255, 255, 255, 0.1);
    color: #868698;
    background: transparent;
  }

  .setlist-item {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    padding: 0.625rem 0.75rem;
    background: rgba(26, 26, 46, 0.4);
    border-radius: 6px;
    border: 1px solid transparent;
    cursor: grab;
    transition: all 150ms ease;
    user-select: none;
  }

  .setlist-item:hover {
    background: rgba(26, 26, 46, 0.7);
  }

  .setlist-item.dragging {
    opacity: 0.4;
  }

  .setlist-item.drop-target {
    border-color: #00f5ff;
    background: rgba(0, 245, 255, 0.06);
  }

  .setlist-position {
    font-family: var(--font-mono, monospace);
    font-size: 0.75rem;
    font-weight: 700;
    color: #868698;
    width: 1.25rem;
    text-align: center;
    flex-shrink: 0;
  }

  .drag-handle {
    color: #868698;
    flex-shrink: 0;
    display: flex;
    align-items: center;
  }

  .setlist-track-title {
    font-size: 0.85rem;
    color: #f0f0f5;
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  /* Dragging needs a mouse; the arrows work everywhere. */
  @media (pointer: coarse) {
    .drag-handle {
      display: none;
    }
  }

  .move-btn,
  .remove-btn {
    flex-shrink: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 32px;
    height: 32px;
    border-radius: 50%;
    border: 1px solid transparent;
    background: transparent;
    color: #868698;
    cursor: pointer;
    transition: all 150ms ease;
  }

  .move-btn:hover:not(:disabled) {
    color: #f0f0f5;
    background: rgba(240, 240, 245, 0.1);
  }

  .move-btn:disabled {
    opacity: 0.3;
    cursor: default;
  }

  @media (pointer: coarse) {
    .add-btn,
    .move-btn,
    .remove-btn {
      width: 44px;
      height: 44px;
    }
  }

  .remove-btn:hover {
    color: #ff4466;
    border-color: rgba(255, 68, 102, 0.3);
    background: rgba(255, 68, 102, 0.1);
  }

  .empty-setlist {
    padding: 2rem 1rem;
    text-align: center;
  }

  .link {
    color: #00f5ff;
    text-decoration: underline;
    text-underline-offset: 2px;
  }

  .empty-text {
    font-size: 0.85rem;
    color: #868698;
  }

  .setlist-actions {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 0.75rem;
    margin-top: 1.5rem;
    padding-top: 1.5rem;
    border-top: 1px solid rgba(255, 255, 255, 0.06);
    flex-wrap: wrap;
  }
</style>
