<script lang="ts">
  interface Tab {
    id: string;
    label: string;
  }

  interface Props {
    tabs: Tab[];
    activeTab: string;
    onTabChange?: (tabId: string) => void;
  }

  const { tabs, activeTab, onTabChange }: Props = $props();

  let bar: HTMLDivElement | undefined = $state();

  /** Arrow keys move between tabs, as in any tab list; Tab leaves it. */
  function handleKeydown(e: KeyboardEvent) {
    const current = tabs.findIndex((t) => t.id === activeTab);
    const target = {
      ArrowRight: (current + 1) % tabs.length,
      ArrowLeft: (current - 1 + tabs.length) % tabs.length,
      Home: 0,
      End: tabs.length - 1,
    }[e.key];
    const next = target === undefined ? undefined : tabs[target];
    if (target === undefined || !next) return;
    e.preventDefault();
    onTabChange?.(next.id);
    bar?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[target]?.focus();
  }
</script>

<div class="tab-bar" role="tablist" tabindex="-1" bind:this={bar} onkeydown={handleKeydown}>
  {#each tabs as tab}
    <button
      type="button"
      class="tab"
      class:active={activeTab === tab.id}
      role="tab"
      aria-selected={activeTab === tab.id}
      tabindex={activeTab === tab.id ? 0 : -1}
      onclick={() => onTabChange?.(tab.id)}
    >
      {tab.label}
    </button>
  {/each}
</div>

<style>
  .tab-bar {
    display: flex;
    gap: 0;
    border-bottom: 1px solid rgba(240, 240, 245, 0.08);
  }

  .tab {
    min-height: 44px;
    padding: 10px 16px;
    border: none;
    background: transparent;
    color: #a0a0b0;
    font-size: 13px;
    font-weight: 500;
    cursor: pointer;
    position: relative;
    transition: color 0.15s ease;
  }

  .tab:hover {
    color: #f0f0f5;
  }

  .tab:focus-visible {
    outline: 2px solid #00f5ff;
    outline-offset: -2px;
    border-radius: 4px;
  }

  .active {
    color: #00f5ff;
  }

  .active::after {
    content: '';
    position: absolute;
    bottom: -1px;
    left: 0;
    right: 0;
    height: 2px;
    background: #00f5ff;
    box-shadow: 0 0 8px rgba(0, 245, 255, 0.5);
    border-radius: 2px 2px 0 0;
  }
</style>
