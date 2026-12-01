/**
 * Fade out and remove the first-paint splash from `app.html`. Safe to call
 * more than once, and when the splash is already gone.
 */
export function hideSplash(): void {
  const splash = document.getElementById("splash");
  if (splash === null || splash.classList.contains("splash-leaving")) return;
  splash.classList.add("splash-leaving");
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (reduced) {
    splash.remove();
  } else {
    // The fade's own end, with a fallback in case no transition runs.
    splash.addEventListener("transitionend", () => splash.remove(), {
      once: true,
    });
    setTimeout(() => splash.remove(), 400);
  }
}
