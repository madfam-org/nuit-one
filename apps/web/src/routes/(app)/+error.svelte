<script lang="ts">
  import { Button, GlassCard } from '@nuit-one/ui';
  import { onMount } from 'svelte';
  import { page } from '$app/stores';

  let offline = $state(false);
  onMount(() => {
    offline = !navigator.onLine;
  });

  const title = $derived(
    offline
      ? 'You are offline'
      : $page.status === 404
        ? 'Not found'
        : $page.status === 401
          ? 'You are not signed in'
          : 'Something went wrong',
  );
  const detail = $derived(
    offline
      ? 'This page needs a connection. Reconnect and try again.'
      : $page.status === 404
        ? 'It may have been deleted, or the address is wrong.'
        : ($page.error?.message ?? 'An unexpected error occurred.'),
  );
</script>

<svelte:head>
  <title>{title} · Nuit One</title>
</svelte:head>

<div class="app-error">
  <GlassCard>
    <div class="error-content">
      {#if !offline}<span class="error-code">{$page.status}</span>{/if}
      <h1 class="error-title">{title}</h1>
      <p class="error-message">{detail}</p>
      <div class="error-actions">
        {#if offline}
          <Button variant="primary" onclick={() => location.reload()}>Try again</Button>
        {/if}
        <Button variant="secondary" onclick={() => window.history.back()}>Go Back</Button>
        <Button variant="ghost" href="/library">Library</Button>
      </div>
    </div>
  </GlassCard>
</div>

<style>
  .app-error {
    display: flex;
    align-items: center;
    justify-content: center;
    min-height: 60vh;
    padding: 2rem;
  }

  .error-content {
    text-align: center;
    padding: clamp(0.5rem, 4vw, 2rem);
    max-width: 380px;
  }

  .error-code {
    font-size: 3.5rem;
    font-weight: 900;
    line-height: 1;
    color: #00f5ff;
    text-shadow: 0 0 30px rgba(0, 245, 255, 0.25);
    display: block;
    margin-bottom: 0.5rem;
  }

  .error-title {
    font-size: 1.125rem;
    font-weight: 600;
    margin-bottom: 0.5rem;
    color: #f0f0f5;
  }

  .error-message {
    font-size: 0.875rem;
    color: #a0a0b0;
    margin-bottom: 1.5rem;
    line-height: 1.5;
  }

  .error-actions {
    display: flex;
    gap: 0.75rem;
    justify-content: center;
    flex-wrap: wrap;
  }
</style>
