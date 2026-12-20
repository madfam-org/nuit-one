<script lang="ts">
  import type { StageFrame } from '@nuit-one/stage';
  import type { Stage } from '@nuit-one/stage/three';
  import { T, useTask, useThrelte } from '@threlte/core';

  interface Props {
    stage: Stage;
    /** The song's time now, in seconds. */
    clock: (stamp: number) => number;
    /** Called when the picture changed. */
    onframe?: (frame: StageFrame, stamp: number) => void;
    /** Called when the browser takes the drawing context away. */
    onlost?: () => void;
  }

  const { stage, clock, onframe, onlost }: Props = $props();
  const { invalidate, size, canvas } = useThrelte();

  $effect(() => {
    const { width, height } = $size;
    if (width > 0 && height > 0) {
      stage.setAspect(width / height);
      invalidate();
    }
  });

  $effect(() => {
    const lost = (event: Event): void => {
      event.preventDefault();
      onlost?.();
    };
    canvas.addEventListener('webglcontextlost', lost);
    return () => canvas.removeEventListener('webglcontextlost', lost);
  });

  // The stage is drawn only when its time or its shape changed: while the song is paused, nothing is.
  useTask(
    () => {
      const stamp = performance.now();
      if (!stage.update(clock(stamp))) return;
      invalidate();
      onframe?.(stage.shown, stamp);
    },
    { autoInvalidate: false },
  );
</script>

<T is={stage.camera} makeDefault manual dispose={false} />
<T is={stage.object} dispose={false} />
