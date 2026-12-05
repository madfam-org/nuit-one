<script lang="ts">
  import type { PageData } from './$types';

  let { data }: { data: PageData } = $props();

  const recoveryCopy = {
    en: {
      title: 'Sign in to Nuit One',
      denied: 'Sign-in was declined. Use the account invited to your workspace.',
      failed: 'We couldn’t complete your sign-in.',
      retry: 'Try again',
    },
    es: {
      title: 'Inicia sesión en Nuit One',
      denied: 'Se rechazó el inicio de sesión. Usa la cuenta invitada a tu espacio de trabajo.',
      failed: 'No pudimos completar el inicio de sesión.',
      retry: 'Volver a intentar',
    },
  };
  const copy = $derived(recoveryCopy[data.language ?? 'en']);
</script>

<div class="flex min-h-screen items-center justify-center px-4">
  <div class="glass w-full max-w-sm rounded-2xl p-8 text-center" lang={data.language ?? 'en'}>
    <h1 class="text-2xl font-semibold">{copy.title}</h1>
    {#if data.devMode}
      <p class="mt-2 text-text-secondary">Development mode</p>
      <div class="mt-6">
        <a
          href="/dashboard"
          class="rounded-lg bg-neon-cyan/10 px-6 py-3 text-neon-cyan transition-all hover:bg-neon-cyan/20"
        >
          Continue (Dev Mode)
        </a>
      </div>
    {:else if data.failure}
      <p class="mt-2 text-text-secondary">{copy[data.failure]}</p>
      <div class="mt-6">
        <a
          href="/auth/login"
          data-sveltekit-reload
          data-sveltekit-preload-data="off"
          class="inline-flex min-h-11 items-center justify-center rounded-lg bg-neon-cyan/10 px-6 py-3 text-neon-cyan transition-colors hover:bg-neon-cyan/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-neon-cyan"
        >
          {copy.retry}
        </a>
      </div>
    {:else}
      <p class="mt-2 text-text-secondary">Redirecting to authentication...</p>
    {/if}
  </div>
</div>
