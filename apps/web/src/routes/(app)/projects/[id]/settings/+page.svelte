<script lang="ts">
  
  import { Button, GlassCard } from '@nuit-one/ui';
import { enhance } from '$app/forms';
  import type { PageData } from './$types';

  let { data, form }: { data: PageData; form: { error?: string; success?: boolean } | null } = $props();

  const TIME_SIGNATURES = ['4/4', '3/4', '6/8', '2/4', '5/4', '7/8', '12/8'];
</script>

<svelte:head>
  <title>{data.project.name} · Project settings · Nuit One</title>
</svelte:head>

<div class="p-4 pb-10 sm:p-8">
  <header class="mx-auto max-w-md mb-6">
    <a href="/studio/{data.project.id}" class="inline-flex min-h-11 items-center text-sm text-text-muted hover:text-text-secondary">&larr; Back to project</a>
    <h1 class="text-xl font-bold">{data.project.name}</h1>
    <p class="text-text-muted text-sm">Project Settings</p>
  </header>

  <div class="mx-auto max-w-md space-y-6">
    {#if form?.error}
      <p class="text-red-400 text-sm" role="alert">{form.error}</p>
    {/if}
    {#if form?.success}
      <p class="text-green-400 text-sm" role="status">Settings saved.</p>
    {/if}

    <GlassCard padding="md">
      <h2 class="text-sm font-semibold mb-3">Tempo</h2>
      <form method="POST" action="?/updateTempo" use:enhance class="flex gap-3 items-end">
        <div class="flex-1">
          <label for="tempoBpm" class="text-text-muted text-xs block mb-1">BPM</label>
          <input
            id="tempoBpm"
            type="number"
            name="tempoBpm"
            value={data.project.tempoBpm}
            min="20"
            max="300"
            class="w-full rounded-lg border border-white/10 bg-white/5 px-4 py-2 text-sm text-white focus:border-neon-cyan"
          />
        </div>
        <Button variant="primary" size="sm" type="submit">Save</Button>
      </form>
    </GlassCard>

    <GlassCard padding="md">
      <h2 class="text-sm font-semibold mb-3">Time Signature</h2>
      <form method="POST" action="?/updateTimeSignature" use:enhance class="flex gap-3 items-end">
        <div class="flex-1">
          <label for="timeSignature" class="text-text-muted text-xs block mb-1">Beats per bar</label>
          <select
            id="timeSignature"
            name="timeSignature"
            class="w-full rounded-lg border border-white/10 bg-white/5 px-4 py-2 text-sm text-white focus:border-neon-cyan"
          >
            {#each TIME_SIGNATURES as ts}
              <option value={ts} selected={ts === data.project.timeSignature}>{ts}</option>
            {/each}
          </select>
        </div>
        <Button variant="primary" size="sm" type="submit">Save</Button>
      </form>
    </GlassCard>
  </div>
</div>
