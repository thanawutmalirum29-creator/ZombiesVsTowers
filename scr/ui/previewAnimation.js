// One 25fps clock for visible, unobscured inventory canvases.
// A hidden tab or inert modal below another dialog does not need rendering.
const draws = new WeakMap();
const visible = new Set();
let observer, scheduled = false, lastFrame = 0, watched = false;
const canDraw = canvas => canvas.isConnected && !canvas.closest("[inert], [hidden]") && !document.hidden;

function frame(time) {
  scheduled = false;
  if (document.hidden) return;
  const redraw = time - lastFrame >= 40;
  if (redraw) lastFrame = time;
  let active = false;
  for (const canvas of visible) {
    if (!canvas.isConnected) {
      visible.delete(canvas);
      observer?.unobserve(canvas);
      continue;
    }
    if (!canDraw(canvas)) continue;
    active = true;
    if (redraw) draws.get(canvas)?.();
  }
  if (active) schedule();
}
function schedule() {
  if (scheduled || document.hidden) return;
  scheduled = true;
  requestAnimationFrame(frame);
}
function watchVisibility() {
  if (watched) return;
  watched = true;
  // Opening/closing the existing dialog stack toggles inert on the app or
  // an underlying menu. Restart only when an interactive preview is visible.
  const resume = () => {
    if ([...visible].some(canDraw)) schedule();
  };
  document.addEventListener("visibilitychange", resume);
  new MutationObserver(resume).observe(document.body, {
    subtree: true, attributes: true, attributeFilter: ["inert"],
  });
}
export function animateVisible(canvas, draw, artReady, { animate = true } = {}) {
  draws.set(canvas, draw);
  draw();
  // Decode failure retains the existing renderer fallback; it must not
  // create an unhandled rejected promise or leave a static preview blank.
  Promise.resolve(artReady).then(() => {
    if (canvas.isConnected && draws.get(canvas) === draw) draw();
  }, () => {});
  if (!animate || matchMedia("(prefers-reduced-motion: reduce)").matches) {
    visible.delete(canvas);
    observer?.unobserve(canvas);
    return;
  }
  watchVisibility();
  observer ??= new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (entry.isIntersecting && entry.target.isConnected) visible.add(entry.target);
      else visible.delete(entry.target);
      if (!entry.target.isConnected) observer.unobserve(entry.target);
    }
    if ([...visible].some(canDraw)) schedule();
  });
  observer.observe(canvas);
}
