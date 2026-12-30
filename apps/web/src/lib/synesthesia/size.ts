// Defer breakpoint-driven DOM changes to the next animation frame.
// Updating controls while ResizeObserver is delivering can re-enter layout.
export function measure(el: HTMLElement, apply: (width: number, height: number) => void) {
  let pending = 0;
  function update() {
    pending = 0;
    apply(el.clientWidth, el.clientHeight);
  }
  const observer = new ResizeObserver(() => {
    if (!pending) pending = requestAnimationFrame(update);
  });
  observer.observe(el);
  update();
  return {
    destroy: () => {
      observer.disconnect();
      cancelAnimationFrame(pending);
    },
  };
}
