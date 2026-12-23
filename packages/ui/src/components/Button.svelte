<script lang="ts">
  import type { Snippet } from 'svelte';

  interface Props {
    variant?: 'primary' | 'secondary' | 'ghost';
    size?: 'sm' | 'md' | 'lg';
    type?: 'button' | 'submit' | 'reset';
    disabled?: boolean;
    /** Renders a link with the same look. Use it for navigation instead of wrapping a button in an `<a>`. */
    href?: string;
    class?: string;
    'aria-label'?: string;
    'aria-pressed'?: boolean;
    'aria-busy'?: boolean;
    onclick?: (event: MouseEvent) => void;
    children?: Snippet;
  }

  const {
    variant = 'primary',
    size = 'md',
    type = 'button',
    disabled = false,
    href,
    class: className = '',
    'aria-label': ariaLabel,
    'aria-pressed': ariaPressed,
    'aria-busy': ariaBusy,
    onclick,
    children,
  }: Props = $props();

  const sizes = {
    sm: { padding: '0.375rem 0.75rem', fontSize: '0.75rem' },
    md: { padding: '0.5rem 1.125rem', fontSize: '0.875rem' },
    lg: { padding: '0.625rem 1.5rem', fontSize: '1rem' },
  } as const;
</script>

{#if href !== undefined}
  <a
    class="nuit-btn nuit-btn--{variant} {className}"
    style:--btn-padding={sizes[size].padding}
    style:--btn-font-size={sizes[size].fontSize}
    {href}
    {onclick}
    aria-label={ariaLabel}
  >
    {#if children}
      {@render children()}
    {/if}
  </a>
{:else}
  <button
    class="nuit-btn nuit-btn--{variant} {className}"
    style:--btn-padding={sizes[size].padding}
    style:--btn-font-size={sizes[size].fontSize}
    {disabled}
    {onclick}
    {type}
    aria-label={ariaLabel}
    aria-pressed={ariaPressed}
    aria-busy={ariaBusy}
  >
    {#if children}
      {@render children()}
    {/if}
  </button>
{/if}

<style>
  .nuit-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 0.5rem;
    padding: var(--btn-padding);
    font-family: "Inter", system-ui, sans-serif;
    font-size: var(--btn-font-size);
    font-weight: 500;
    line-height: 1.5;
    border-radius: 8px;
    border: 1px solid transparent;
    cursor: pointer;
    text-decoration: none;
    white-space: nowrap;
    user-select: none;
    transition:
      background 250ms cubic-bezier(0.4, 0, 0.2, 1),
      box-shadow 250ms cubic-bezier(0.4, 0, 0.2, 1),
      border-color 250ms cubic-bezier(0.4, 0, 0.2, 1),
      color 150ms cubic-bezier(0.4, 0, 0.2, 1),
      opacity 150ms ease;
  }

  .nuit-btn:focus-visible {
    outline: 2px solid #00f5ff;
    outline-offset: 2px;
  }

  /* A finger needs more room than a cursor. */
  @media (pointer: coarse) {
    .nuit-btn {
      min-width: 2.75rem;
      min-height: 2.75rem;
    }
  }

  .nuit-btn:disabled {
    opacity: 0.4;
    cursor: not-allowed;
    pointer-events: none;
  }

  /* ---------- Primary ---------- */
  .nuit-btn--primary {
    background: #00f5ff;
    color: #0a0a0f;
    border-color: #00f5ff;
  }

  .nuit-btn--primary:hover {
    box-shadow: 0 0 20px rgba(0, 245, 255, 0.3);
    background: #1af7ff;
  }

  .nuit-btn--primary:active {
    background: #00d4dd;
  }

  /* ---------- Secondary ---------- */
  .nuit-btn--secondary {
    background: rgba(255, 255, 255, 0.04);
    color: #f0f0f5;
    border-color: rgba(255, 255, 255, 0.08);
    backdrop-filter: blur(16px) saturate(180%);
    -webkit-backdrop-filter: blur(16px) saturate(180%);
  }

  .nuit-btn--secondary:hover {
    background: rgba(255, 255, 255, 0.08);
    border-color: rgba(255, 255, 255, 0.14);
  }

  .nuit-btn--secondary:active {
    background: rgba(255, 255, 255, 0.1);
  }

  /* ---------- Ghost ---------- */
  .nuit-btn--ghost {
    background: transparent;
    color: #a0a0b0;
    border-color: transparent;
  }

  .nuit-btn--ghost:hover {
    color: #f0f0f5;
    background: rgba(255, 255, 255, 0.04);
  }

  .nuit-btn--ghost:active {
    background: rgba(255, 255, 255, 0.06);
    color: #f0f0f5;
  }
</style>
