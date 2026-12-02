// Draws `static/og.png`, the 1200 by 630 link-preview image, in the installed
// Chrome with the app's own fonts. Everything sits in the middle 630 px, so
// a square crop (WhatsApp's small preview) keeps all of it.
// Run with `bun run og`, which also shrinks the PNG.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

// Inlined, since a page set from a string may not load local files.
const fontUrl = (path: string): string =>
  `data:font/woff2;base64,${readFileSync(new URL(`../node_modules/${path}`, import.meta.url)).toString("base64")}`;

const html = `<!doctype html>
<style>
  @font-face {
    font-family: "Young Serif";
    src: url("${fontUrl("@fontsource/young-serif/files/young-serif-latin-400-normal.woff2")}");
  }
  @font-face {
    font-family: "Figtree";
    font-weight: 300 900;
    src: url("${fontUrl("@fontsource-variable/figtree/files/figtree-latin-wght-normal.woff2")}");
  }
  html, body { margin: 0; }
  body {
    width: 1200px;
    height: 630px;
    background: #f6eef0;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 28px;
  }
  .bars { display: flex; align-items: flex-end; gap: 22px; height: 132px; }
  .bar { width: 34px; border-radius: 17px; }
  .theirs { height: 40%; background: #a993a6; }
  .mine { height: 100%; background: #c92c56; }
  .word {
    font: 400 168px/1 "Young Serif";
    color: #2a1730;
    letter-spacing: -0.01em;
  }
  .tagline { font: 500 40px/1.2 "Figtree"; color: #7a6478; }
</style>
<div class="bars"><div class="bar theirs"></div><div class="bar mine"></div></div>
<div class="word">volley</div>
<div class="tagline">Take turns. One message each.</div>`;

const browser = await chromium.launch({ channel: "chrome" });
try {
  const page = await browser.newPage({
    viewport: { width: 1200, height: 630 },
  });
  await page.setContent(html);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({
    path: fileURLToPath(new URL("../static/og.png", import.meta.url)),
  });
} finally {
  await browser.close();
}
