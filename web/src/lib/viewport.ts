/**
 * Mirror the visual viewport (what is actually visible above the on-screen
 * keyboard) into `--app-height` and `--app-top` on `<html>`, and set
 * `data-keyboard` there while a keyboard takes up the screen, until the
 * returned function is called.
 *
 * Android Chrome already shrinks the layout for the keyboard
 * (`interactive-widget=resizes-content` in app.html); iOS Safari only shrinks
 * the visual viewport and pans it to the focused field, so a fixed column
 * sized and shifted by these two values is exactly what's on screen there.
 */
export function trackViewport(): () => void {
  const viewport = window.visualViewport;
  const root = document.documentElement;
  if (!viewport) return () => {};
  let frame = 0;
  const apply = () => {
    frame = 0;
    // Pinch zoom also shrinks the visual viewport; the column stays put.
    if (viewport.scale > 1.01) return;
    root.style.setProperty("--app-height", `${viewport.height}px`);
    root.style.setProperty("--app-top", `${viewport.offsetTop}px`);
    root.toggleAttribute(
      "data-keyboard",
      window.innerHeight - viewport.height > 120,
    );
  };
  const schedule = () => {
    if (frame === 0) frame = requestAnimationFrame(apply);
  };
  // iOS 26 sometimes reports no resize once the keyboard closes, leaving a
  // band under the composer; looking again after a blur catches it.
  let lateCheck: ReturnType<typeof setTimeout> | undefined;
  const late = () => {
    clearTimeout(lateCheck);
    lateCheck = setTimeout(schedule, 300);
  };
  viewport.addEventListener("resize", schedule);
  viewport.addEventListener("scroll", schedule);
  window.addEventListener("focusout", late);
  window.addEventListener("pageshow", schedule);
  apply();
  return () => {
    cancelAnimationFrame(frame);
    clearTimeout(lateCheck);
    viewport.removeEventListener("resize", schedule);
    viewport.removeEventListener("scroll", schedule);
    window.removeEventListener("focusout", late);
    window.removeEventListener("pageshow", schedule);
    root.style.removeProperty("--app-height");
    root.style.removeProperty("--app-top");
    root.removeAttribute("data-keyboard");
  };
}
