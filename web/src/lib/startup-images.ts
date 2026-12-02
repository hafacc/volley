// What an installed iPhone app shows while it launches. iOS paints a Home
// Screen web app white until the page's first paint unless a startup image's
// media query matches the screen exactly, so each screen size gets its own,
// in the page's background color, light and dark. `scripts/startup-images.ts`
// draws them; the root layout links them.

/** An iPhone screen in portrait, in CSS pixels. */
export interface StartupScreen {
  /** The screen's width. */
  readonly width: number;
  /** The screen's height. */
  readonly height: number;
  /** Device pixels per CSS pixel. */
  readonly ratio: 2 | 3;
}

/** The color scheme a startup image is drawn for. */
export type StartupScheme = "light" | "dark";

/** Both schemes, light first. */
export const STARTUP_SCHEMES: readonly StartupScheme[] = ["light", "dark"];

/** Every iPhone screen size since the iPhone SE, largest first. */
export const STARTUP_SCREENS: readonly StartupScreen[] = [
  { width: 440, height: 956, ratio: 3 },
  { width: 430, height: 932, ratio: 3 },
  { width: 428, height: 926, ratio: 3 },
  { width: 420, height: 912, ratio: 3 },
  { width: 414, height: 896, ratio: 3 },
  { width: 414, height: 896, ratio: 2 },
  { width: 414, height: 736, ratio: 3 },
  { width: 402, height: 874, ratio: 3 },
  { width: 393, height: 852, ratio: 3 },
  { width: 390, height: 844, ratio: 3 },
  { width: 375, height: 812, ratio: 3 },
  { width: 375, height: 667, ratio: 2 },
  { width: 320, height: 568, ratio: 2 },
];

/** `--color-bg` from app.css in each scheme, which the splash also uses. */
export const STARTUP_COLORS: Readonly<Record<StartupScheme, string>> = {
  light: "#f6eef0",
  dark: "#1b1020",
};

/** The image's path under `static/`. */
export function startupImagePath(
  screen: StartupScreen,
  scheme: StartupScheme,
): string {
  const { width, height, ratio } = screen;
  return `startup/${width}x${height}@${ratio}x-${scheme}.png`;
}

/** The media query that picks the image on exactly this screen and scheme. */
export function startupImageMedia(
  screen: StartupScreen,
  scheme: StartupScheme,
): string {
  const { width, height, ratio } = screen;
  return `(device-width: ${width}px) and (device-height: ${height}px) and (-webkit-device-pixel-ratio: ${ratio}) and (orientation: portrait) and (prefers-color-scheme: ${scheme})`;
}
