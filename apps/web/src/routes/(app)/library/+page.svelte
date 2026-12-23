<script lang="ts">
  import { GlassCard, NeonBadge, TabBar } from '@nuit-one/ui';
  import type { PageData } from './$types';

  let { data }: { data: PageData } = $props();
  let activeTab = $state('tracks');

  const statusColors: Record<string, 'cyan' | 'magenta' | 'violet' | 'amber' | 'green'> = {
    ready: 'green',
    processing: 'amber',
    uploaded: 'cyan',
    pending_upload: 'violet',
    error: 'magenta',
  };

  const statusLabels: Record<string, string> = {
    ready: 'Ready',
    processing: 'Processing',
    uploaded: 'Uploaded',
    pending_upload: 'Uploading',
    error: 'Error',
  };

  /** Stored names such as `full_mix` read as words. */
  function humanize(name: string): string {
    const words = name.replaceAll('_', ' ');
    return words.charAt(0).toUpperCase() + words.slice(1);
  }

  function formatDuration(seconds: number | null): string {
    if (seconds == null) return '';
    const m = Math.floor(seconds / 60);
    const s = Math.round(seconds % 60);
    return `${m}:${s.toString().padStart(2, '0')}`;
  }
</script>

<svelte:head>
  <title>Library · Nuit One</title>
</svelte:head>

<div class="library-page">
  <header class="library-header">
    <h1 class="page-title">Library</h1>
  </header>

  <TabBar
    tabs={[
      { id: 'tracks', label: 'Tracks' },
      { id: 'projects', label: 'Projects' },
    ]}
    {activeTab}
    onTabChange={(id) => (activeTab = id)}
  />

  <div class="library-content" role="tabpanel" aria-label={activeTab === 'tracks' ? 'Tracks' : 'Projects'}>
    {#if activeTab === 'tracks'}
      {#if data.tracks.length === 0}
        <div class="empty-state">
          <GlassCard padding="lg">
            <p class="empty-text">No tracks yet. Upload a song from the <a href="/dashboard" class="link">dashboard</a>.</p>
          </GlassCard>
        </div>
      {:else}
        <div class="list">
          {#each data.tracks as track (track.id)}
            {@const ready = track.status === 'ready'}
            <div class="list-item">
              <svelte:element this={ready ? 'a' : 'div'} href={ready ? `/tracks/${track.id}` : undefined} class="item-main">
                <span class="item-title">{track.title}</span>
                <span class="item-meta">
                  {#if track.artist}
                    {track.artist}
                    {#if track.instrument || track.durationSeconds} &middot; {/if}
                  {/if}
                  {#if track.instrument}
                    {humanize(track.instrument)}
                    {#if track.durationSeconds} &middot; {/if}
                  {/if}
                  {#if track.durationSeconds}
                    {formatDuration(track.durationSeconds)}
                  {/if}
                </span>
              </svelte:element>
              <div class="item-end">
                {#if track.sourceType}
                  <NeonBadge color="violet">{humanize(track.sourceType)}</NeonBadge>
                {/if}
                {#if track.status === 'ready' && track.hasNotes}
                  <a class="quick-play-btn" aria-label="Perform {track.title}" href="/perform/{track.id}">
                    <svg viewBox="0 0 24 24" fill="currentColor" width="16" height="16" aria-hidden="true">
                      <path d="M8 5v14l11-7z"/>
                    </svg>
                  </a>
                {/if}
                <NeonBadge color={statusColors[track.status] ?? 'cyan'}>{statusLabels[track.status] ?? humanize(track.status)}</NeonBadge>
              </div>
            </div>
          {/each}
        </div>
      {/if}

    {:else}
      {#if data.projects.length === 0}
        <div class="empty-state">
          <GlassCard padding="lg">
            <p class="empty-text">No projects yet. Create one from the <a href="/projects" class="link">projects page</a>.</p>
          </GlassCard>
        </div>
      {:else}
        <div class="list">
          {#each data.projects as project (project.id)}
            <div class="list-item">
              <a href="/studio/{project.id}" class="item-main">
                <span class="item-title">{project.name}</span>
                <span class="item-meta">
                  {project.tempoBpm} BPM · {project.timeSignature} · {project.trackCount}
                  {project.trackCount === 1 ? 'track' : 'tracks'}
                </span>
              </a>
            </div>
          {/each}
        </div>
      {/if}
    {/if}
  </div>
</div>

<style>
  .library-page {
    padding: 1.5rem 1rem 2.5rem;
    max-width: 960px;
    margin: 0 auto;
  }

  .library-header {
    margin-bottom: 1rem;
  }

  .page-title {
    font-size: 1.5rem;
    font-weight: 700;
    color: #f0f0f5;
  }

  .library-content {
    margin-top: 1rem;
  }

  .list {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .list-item {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
    padding-right: 1rem;
    background: rgba(18, 18, 26, 0.6);
    border-radius: 8px;
    color: #f0f0f5;
    transition: background 150ms ease;
  }

  .list-item:hover {
    background: rgba(26, 26, 46, 0.7);
  }

  .item-main {
    flex: 1;
    min-width: 0;
    padding: 0.75rem 0 0.75rem 1rem;
    border-radius: 8px;
    color: inherit;
    text-decoration: none;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .item-title {
    overflow-wrap: anywhere;
    font-size: 0.875rem;
    font-weight: 500;
  }

  .item-meta {
    font-size: 0.75rem;
    color: #868698;
  }

  .item-end {
    flex-shrink: 0;
    display: flex;
    align-items: center;
    gap: 0.5rem;
  }

  .quick-play-btn {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 44px;
    height: 44px;
    border-radius: 50%;
    background: rgba(0, 245, 255, 0.15);
    color: #00f5ff;
    text-decoration: none;
    transition: all 150ms ease;
    flex-shrink: 0;
  }

  .quick-play-btn:hover {
    background: rgba(0, 245, 255, 0.3);
  }

  .empty-state {
    padding: 2rem;
    text-align: center;
  }

  .empty-text {
    color: #a0a0b0;
    font-size: 0.875rem;
  }

  .link {
    color: #00f5ff;
    text-decoration: underline;
    text-underline-offset: 2px;
  }
</style>
