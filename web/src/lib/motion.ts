import { cubicOut } from "svelte/easing";
import { prefersReducedMotion } from "svelte/motion";
import { fade, slide, type TransitionConfig } from "svelte/transition";

// Svelte runs transitions through `element.animate()`, which the
// reduced-motion rule in app.css doesn't reach, so each one checks here.

/** A duration in milliseconds, or 0 when the person asks for reduced motion. */
export function calm(milliseconds: number): number {
  return prefersReducedMotion.current ? 0 : milliseconds;
}

/** Fade in or out. */
export function soften(
  node: Element,
  { duration = 160, delay = 0 }: { duration?: number; delay?: number } = {},
): TransitionConfig {
  return fade(node, { duration: calm(duration), delay });
}

/** Open or close vertically while fading, so nothing around it jumps. */
export function unfold(
  node: Element,
  { duration = 220 }: { duration?: number } = {},
): TransitionConfig {
  const base = slide(node, { duration: calm(duration), easing: cubicOut });
  return {
    ...base,
    css: (progress, remaining) =>
      `${base.css?.(progress, remaining) ?? ""};opacity:${progress}`,
  };
}

/** Arrive from slightly below; `enabled: false` shows it at once. */
export function rise(
  _node: Element,
  {
    duration = 200,
    enabled = true,
  }: { duration?: number; enabled?: boolean } = {},
): TransitionConfig {
  return {
    duration: enabled ? calm(duration) : 0,
    easing: cubicOut,
    css: (progress, remaining) =>
      `opacity:${progress};transform:translateY(${remaining * 8}px)`,
  };
}
