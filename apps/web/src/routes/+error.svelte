<script lang="ts">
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
        ? 'Page not found'
        : $page.status === 401
          ? 'You are not signed in'
          : $page.status === 503
            ? 'Temporarily unavailable'
            : 'Something went wrong',
  );
  const detail = $derived(
    offline
      ? 'This page needs a connection. Reconnect and try again.'
      : $page.status === 404
        ? 'There is nothing at this address.'
        : ($page.error?.message ?? 'An unexpected error occurred.'),
  );
</script>

<svelte:head>
  <title>{title} · Nuit One</title>
</svelte:head>

<main class="error-page">
  <div class="error-card">
    {#if !offline}<p class="error-code">{$page.status}</p>{/if}
    <h1 class="error-title">{title}</h1>
    <p class="error-message">{detail}</p>
    {#if offline}
      <button type="button" class="error-link" onclick={() => location.reload()}>Try again</button>
    {:else}
      <a href="/" class="error-link">Return Home</a>
    {/if}
  </div>
</main>

<style>
  .error-page {
    min-height: 100vh;
    min-height: 100dvh;
    display: flex;
    align-items: center;
    justify-content: center;
    background: #0a0a0f;
    color: #f0f0f5;
    font-family: 'Inter', system-ui, sans-serif;
    padding: 2rem;
  }

  .error-card {
    text-align: center;
    max-width: 420px;
    padding: 2.5rem;
    background: rgba(255, 255, 255, 0.03);
    border: 1px solid rgba(255, 255, 255, 0.06);
    border-radius: 16px;
    backdrop-filter: blur(16px);
  }

  .error-code {
    font-size: 5rem;
    font-weight: 900;
    line-height: 1;
    color: #00f5ff;
    text-shadow: 0 0 40px rgba(0, 245, 255, 0.3);
    margin-bottom: 0.5rem;
  }

  .error-title {
    font-size: 1.25rem;
    font-weight: 600;
    margin-bottom: 0.75rem;
  }

  .error-message {
    font-size: 0.875rem;
    color: #a0a0b0;
    margin-bottom: 1.5rem;
    line-height: 1.5;
  }

  .error-link {
    display: inline-flex;
    align-items: center;
    min-height: 2.75rem;
    padding: 0.5rem 1.5rem;
    border: 0;
    cursor: pointer;
    background: #00f5ff;
    color: #0a0a0f;
    font-weight: 500;
    font-size: 0.875rem;
    border-radius: 8px;
    text-decoration: none;
    transition: box-shadow 250ms ease;
  }

  .error-link:hover {
    box-shadow: 0 0 20px rgba(0, 245, 255, 0.3);
  }
</style>
