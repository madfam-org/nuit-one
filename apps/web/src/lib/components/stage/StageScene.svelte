<script lang="ts">
  import type { StageFrame } from '@nuit-one/stage';
  import type { Stage, StageView } from '@nuit-one/stage/three';
  import { T, useTask, useThrelte } from '@threlte/core';

  interface Props {
    stage: Stage;
    view:StageView;
    tilt:number;
    /** The song's time now, in seconds. */
    clock: (stamp: number) => number;
    /** Called when the picture changed. */
    onframe?: (frame: StageFrame, stamp: number) => void;
    /** Called when the browser takes the drawing context away, or a frame cannot be computed. */
    onlost?: (why: string) => void;
    /** False while the stage is kept but not shown: nothing is computed or drawn then. */
    shown?: boolean;
  }

  const { stage, view, tilt, clock, onframe, onlost, shown = true }: Props = $props();
  const { invalidate, size, canvas, renderer } = useThrelte();

  $effect(() => {
    const { width, height } = $size;
    if (width > 0 && height > 0) {
      stage.setView(view,tilt);
      stage.setAspect(width / height);
      invalidate();
    }
  });

  $effect(() => {
    const lost = (event: Event): void => {
      event.preventDefault();
      onlost?.('the browser took the drawing context away');
    };
    canvas.addEventListener('webglcontextlost', lost);
    return () => {
      canvas.removeEventListener('webglcontextlost', lost);
      // A browser allows only so many contexts: give this one back now, not when memory is collected.
      renderer.forceContextLoss();
    };
  });

  let broken = false;

  // The stage is drawn only when its time or its shape changed: while the song is paused, nothing is.
  useTask(
    () => {
      if (broken || !shown) return;
      const stamp = performance.now();
      try {
        if (!stage.update(clock(stamp))) return;
      } catch (error) {
        // This runs in the renderer's loop, where no boundary catches: say so once and stop.
        broken = true;
        onlost?.(error instanceof Error ? error.message : 'the frame could not be computed');
        return;
      }
      invalidate();
      onframe?.(stage.shown, stamp);
    },
    { autoInvalidate: false },
  );
</script>

<T is={stage.camera} makeDefault manual dispose={false} />
<T is={stage.object} dispose={false} />
