import { BASE_PATH } from "#lib/base.ts";

// Nothing here is prefixed for us (`start_url`, `scope` and every icon path
// are taken literally), so a build under a base path adds it itself.
const MANIFEST = {
  // A fixed identity, so an installed app stays the same app if `start_url`
  // ever changes.
  id: `${BASE_PATH}/`,
  name: "volley",
  short_name: "volley",
  description: "A turn-based chat app for two people.",
  start_url: `${BASE_PATH}/`,
  scope: `${BASE_PATH}/`,
  display: "standalone",
  background_color: "#f6eef0",
  theme_color: "#f6eef0",
  icons: [
    { src: `${BASE_PATH}/icon-192.png`, sizes: "192x192", type: "image/png" },
    { src: `${BASE_PATH}/icon-512.png`, sizes: "512x512", type: "image/png" },
    // Full-bleed, with the mark inside the safe circle, since Android crops a
    // maskable icon to its launcher's shape.
    {
      src: `${BASE_PATH}/icon-maskable-512.png`,
      sizes: "512x512",
      type: "image/png",
      purpose: "maskable",
    },
  ],
};

// A static export has no request to vary on.
export const prerender = true;
// The root layout asks for a directory per page; this is a file.
export const trailingSlash = "never";

/** Serve the web app manifest that Home Screen and install read. */
export function GET(): Response {
  return new Response(JSON.stringify(MANIFEST), {
    headers: { "content-type": "application/manifest+json" },
  });
}
