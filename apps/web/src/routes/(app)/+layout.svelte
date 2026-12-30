<script lang="ts">

  import {
    BottomBar,
    BottomTabs,
    Sidebar,
    SidebarItem,
    SidebarSection,
  } from '@nuit-one/ui';
  import type { Snippet } from 'svelte';
  import { onDestroy } from 'svelte';
  import { page } from '$app/stores';
  import LiveBadge from '$lib/components/LiveBadge.svelte';
  import { icons } from '$lib/icons';
  import { createLayoutStore } from '$lib/stores/layout.svelte';
  import { getRealtimeStore } from '$lib/stores/realtime.svelte';
  import { getSessionStore } from '$lib/stores/session.svelte';
  import { getSidebarStore } from '$lib/stores/sidebar.svelte';
  import type { LayoutData } from './$types';

  interface Props {
    data: LayoutData;
    children: Snippet;
  }

  const { data, children }: Props = $props();

  const sidebar = getSidebarStore();
  const layout = createLayoutStore();
  const session = getSessionStore();
  const realtime = getRealtimeStore();

  // Connect to Soketi real-time service
  $effect(() => {
    if (data.workspaceId && data.soketi?.appKey) {
      realtime.connect(
        data.workspaceId,
        data.soketi.appKey,
        data.soketi.host,
        data.soketi.port,
      );
    }
  });

  onDestroy(() => {
    realtime.disconnect();
  });

  // Auto-collapse sidebar on tablet
  $effect(() => {
    if (layout.isTablet) {
      sidebar.collapsed = true;
    }
  });
</script>

<!-- Sidebar icon snippets -->
{#snippet dashIcon()}
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d={icons.dashboard}/></svg>
{/snippet}
{#snippet discoverIcon()}
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d={icons.discover}/></svg>
{/snippet}
{#snippet libIcon()}
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d={icons.library}/></svg>
{/snippet}
{#snippet setlistIcon()}
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d={icons.setlist}/></svg>
{/snippet}
{#snippet studioIcon()}
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d={icons.studio}/></svg>
{/snippet}
{#snippet synesthesiaIcon()}
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12H5L8 4L12 20L16 7L19 12H22"/></svg>
{/snippet}
{#snippet settingsIcon()}
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d={icons.settings}/></svg>
{/snippet}

<!-- Mobile tab icon snippets -->
{#snippet mDashIcon()}
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d={icons.dashboard}/></svg>
{/snippet}
{#snippet mDiscoverIcon()}
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d={icons.discover}/></svg>
{/snippet}
{#snippet mLibIcon()}
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d={icons.library}/></svg>
{/snippet}
{#snippet mSetlistIcon()}
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d={icons.setlist}/></svg>
{/snippet}
{#snippet mStudioIcon()}
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d={icons.studio}/></svg>
{/snippet}
{#snippet mSettingsIcon()}
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d={icons.settings}/></svg>
{/snippet}

<!-- Both navigations are in the page and CSS shows one, so a phone gets its own from the first paint. -->
<a class="skip-link" href="#content">Skip to content</a>
<div class="app-shell">
  <div class="shell-sidebar">
    <Sidebar collapsed={sidebar.collapsed} onToggle={() => sidebar.toggle()}>
      <SidebarSection>
        {#if !sidebar.collapsed}
          <div class="realtime-status">
            {#if realtime.connected}
              <span class="online-count">{realtime.onlineCount} online</span>
            {/if}
            <LiveBadge count={realtime.livePerformances.length} />
          </div>
        {/if}
        <SidebarItem
          href="/dashboard"
          icon={dashIcon}
          label="Dashboard"
          active={$page.url.pathname === '/dashboard'}
          collapsed={sidebar.collapsed}
        />
        <SidebarItem
          href="/discover"
          icon={discoverIcon}
          label="Discover"
          active={$page.url.pathname.startsWith('/discover')}
          collapsed={sidebar.collapsed}
        />
        <SidebarItem
          href="/library"
          icon={libIcon}
          label="Library"
          active={$page.url.pathname.startsWith('/library')}
          collapsed={sidebar.collapsed}
        />
        <SidebarItem
          href="/setlist"
          icon={setlistIcon}
          label="Setlist"
          active={$page.url.pathname.startsWith('/setlist')}
          collapsed={sidebar.collapsed}
        />
        <SidebarItem
          href="/practice/synesthesia"
          icon={synesthesiaIcon}
          label="Synesthesia"
          active={$page.url.pathname === '/practice/synesthesia'}
          collapsed={sidebar.collapsed}
        />
        <SidebarItem
          href="/projects"
          icon={studioIcon}
          label="Projects"
          active={$page.url.pathname.startsWith('/projects') || $page.url.pathname.startsWith('/studio')}
          collapsed={sidebar.collapsed}
        />
        <SidebarItem
          href="/settings"
          icon={settingsIcon}
          label="Settings"
          active={$page.url.pathname.startsWith('/settings')}
          collapsed={sidebar.collapsed}
        />
      </SidebarSection>
    </Sidebar>
  </div>

  <div class="main-area">
    <main class="page-content" id="content" tabindex="-1">
      {@render children()}
    </main>

    {#if session.activeTrackTitle}
      <BottomBar
        trackTitle={session.activeTrackTitle}
        isPlaying={session.activePlayer?.isPlaying ?? false}
        currentTime={session.activePlayer?.currentTime ?? 0}
        duration={session.activePlayer?.duration ?? 0}
        onPlayPause={() => session.activePlayer?.togglePlayback()}
        onSeek={(t) => session.activePlayer?.seek(t)}
      />
    {/if}
  </div>

  <div class="shell-tabs">
    <BottomTabs
      items={[
        { href: '/dashboard', label: 'Home', icon: mDashIcon },
        { href: '/discover', label: 'Discover', icon: mDiscoverIcon },
        { href: '/library', label: 'Library', icon: mLibIcon },
        { href: '/setlist', label: 'Setlist', icon: mSetlistIcon },
        { href: '/projects', label: 'Projects', icon: mStudioIcon },
      ]}
      activeHref={$page.url.pathname.replace(/^\/studio(?=\/|$)/, '/projects')}
    />
  </div>
</div>

<style>
  .app-shell {
    display: flex;
    flex-direction: column;
    height: 100vh;
    height: 100dvh;
    overflow: hidden;
    background: #0a0a0f;
  }

  .skip-link {
    position: absolute;
    top: 0.5rem;
    left: 0.5rem;
    z-index: 300;
    padding: 0.75rem 1rem;
    border-radius: 8px;
    color: #0a0a0f;
    background: #00f5ff;
    transform: translateY(-200%);
  }

  .skip-link:focus {
    transform: none;
  }

  .shell-sidebar {
    display: none;
  }

  @media (min-width: 768px) {
    .app-shell {
      flex-direction: row;
    }

    .shell-sidebar {
      display: flex;
    }

    .shell-tabs {
      display: none;
    }
  }

  .main-area {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-width: 0;
    min-height: 0;
    overflow: hidden;
  }

  .page-content:focus-visible {
    outline-offset: -2px;
  }

  .page-content {
    flex: 1;
    overflow-y: auto;
    overflow-x: hidden;
  }

  .realtime-status {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    padding: 0.375rem 0.75rem;
    font-size: 0.6875rem;
  }

  .online-count {
    color: #00ff88;
    font-weight: 600;
  }
</style>
