<script lang="ts">
  import { Button, GlassCard, NeonBadge } from '@nuit-one/ui';
  import { untrack } from 'svelte';

  interface Props {
    trackId: string;
    onComplete: () => void;
  }

  const { trackId, onComplete }: Props = $props();

  let status = $state<string>('queued');
  let progress = $state(0);
  let errorMsg = $state('');
  let jobId = $state<string | null>(null);
  /** The job never started, so asking again can work. A job that ran and failed is not restarted from here. */
  let canRetry = $state(false);

  const statusLabels: Record<string, string> = {
    queued: 'Queued',
    downloading: 'Downloading audio…',
    processing: 'Separating stems…',
    uploading: 'Saving stems…',
    complete: 'Done',
    error: 'Error',
  };

  async function start(id: string) {
    status = 'queued';
    progress = 0;
    errorMsg = '';
    canRetry = false;
    jobId = null;
    try {
      const res = await fetch('/api/process', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ trackId: id }),
      });
      if (!res.ok) throw new Error(`Processing answered ${res.status}`);
      jobId = (await res.json()).jobId;
    } catch (err) {
      console.error('Failed to start processing:', err);
      status = 'error';
      errorMsg = 'Your song is uploaded, but its processing could not start.';
      canRetry = true;
    }
  }

  $effect(() => {
    const id = trackId;
    untrack(() => void start(id));
  });

  $effect(() => {
    const id = jobId;
    if (!id) return;

    const pollInterval = setInterval(async () => {
      try {
        const res = await fetch(`/api/process/${id}`);
        if (!res.ok) return;

        const job = await res.json();
        status = job.status;
        progress = job.progress;

        if (job.status === 'complete') {
          clearInterval(pollInterval);
          onComplete();
        } else if (job.status === 'error') {
          clearInterval(pollInterval);
          errorMsg = job.error ?? 'The processing failed.';
        }
      } catch {
        // Ignore poll errors, retry on next interval
      }
    }, 3000);

    return () => clearInterval(pollInterval);
  });
</script>

<GlassCard>
  <div class="processing-container">
    <div class="processing-header" role="status">
      <span class="processing-title">Processing Track</span>
      <NeonBadge color={status === 'error' ? 'amber' : 'magenta'}>
        {statusLabels[status] ?? status}
      </NeonBadge>
    </div>

    <div
      class="progress-bar"
      role="progressbar"
      aria-label="Processing progress"
      aria-valuemin="0"
      aria-valuemax="100"
      aria-valuenow={Math.round(progress)}
    >
      <div class="progress-fill" style:width="{progress}%"></div>
    </div>

    {#if errorMsg}
      <p class="error-msg" role="alert">{errorMsg}</p>
      {#if canRetry}
        <div>
          <Button variant="secondary" onclick={() => start(trackId)}>Try again</Button>
        </div>
      {/if}
    {/if}
  </div>
</GlassCard>

<style>
  .processing-container {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
  }

  .processing-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 0.5rem;
  }

  .processing-title {
    font-weight: 500;
  }

  .progress-bar {
    width: 100%;
    height: 4px;
    background: rgba(255, 255, 255, 0.08);
    border-radius: 2px;
    overflow: hidden;
  }

  .progress-fill {
    height: 100%;
    background: linear-gradient(90deg, #ff00e5, #8b5cf6);
    border-radius: 2px;
    transition: width 300ms ease;
    box-shadow: 0 0 10px rgba(255, 0, 229, 0.4);
  }

  .error-msg {
    color: #ff4466;
    font-size: 0.875rem;
  }
</style>
