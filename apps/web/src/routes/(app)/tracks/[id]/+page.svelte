<script lang="ts">
  import { Button } from '@nuit-one/ui';
  import { detectBPM } from '$lib/audio/bpm-detector.js';
  import AudioPlayer from '$lib/components/AudioPlayer.svelte';
  import type { PageData } from './$types';

  let { data }: { data: PageData } = $props();

  const hasNotes = $derived(data.stems.some((s: { hasMidiData: boolean }) => s.hasMidiData));

  let detectedBpm = $state<number | null>(null);
  let detecting = $state(false);
  let bpmError = $state('');

  /** The drums carry the beat best; without them any part will do. */
  const bpmSource = $derived(data.stemUrls.drums ?? Object.values(data.stemUrls)[0]);

  async function handleDetectBpm() {
    if (!bpmSource) return;
    detecting = true;
    bpmError = '';
    const ctx = new AudioContext();
    try {
      const res = await fetch(bpmSource);
      if (!res.ok) throw new Error(`The audio answered ${res.status}`);
      detectedBpm = detectBPM(await ctx.decodeAudioData(await res.arrayBuffer()));
    } catch (err) {
      console.error('BPM detection failed:', err);
      bpmError = 'The tempo could not be read from this track.';
    } finally {
      void ctx.close();
      detecting = false;
    }
  }
</script>

<svelte:head>
  <title>{data.track.title} · Nuit One</title>
</svelte:head>

<div class="p-4 pb-10 sm:p-8">
  <header class="mx-auto max-w-3xl mb-6 flex flex-wrap items-center justify-between gap-4">
    <div class="min-w-0">
      <a href="/dashboard" class="inline-flex min-h-11 items-center text-sm text-text-muted hover:text-text-secondary">&larr; Back to tracks</a>
      <h1 class="text-xl font-bold break-words">{data.track.title}</h1>
      <p class="text-text-muted text-xs mt-0.5">{data.track.tempoBpm} BPM &middot; {data.track.timeSignature}</p>
    </div>
    <div class="flex flex-wrap items-center gap-2 sm:gap-3">
      <p class="text-xs" role="status">
        {#if bpmError}
          <span class="text-red-400">{bpmError}</span>
        {:else if detectedBpm !== null}
          <span class="font-mono text-amber-400">{detectedBpm} BPM detected</span>
        {/if}
      </p>
      {#if bpmSource}
        <Button variant="ghost" onclick={handleDetectBpm} disabled={detecting}>
          {detecting ? 'Detecting…' : 'Detect BPM'}
        </Button>
      {/if}
      <Button variant="ghost" href="/tracks/{data.track.id}/stats">Stats</Button>
      {#if data.track.hasRecording}
        <Button variant="ghost" href="/practice/guitar/{data.track.id}">Guitar karaoke</Button>
      {/if}
      {#if hasNotes}
        <Button variant="primary" href="/perform/{data.track.id}">Play Mode</Button>
      {/if}
    </div>
  </header>

  <div class="mx-auto max-w-3xl">
    <AudioPlayer stemUrls={data.stemUrls} />
  </div>
</div>
