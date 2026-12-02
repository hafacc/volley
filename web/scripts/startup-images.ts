// Draws `static/startup/*.png`, the solid launch images an installed iPhone
// app shows until its first paint (see `src/lib/startup-images.ts`). Each is
// one color, so it is written directly as a one-bit palette PNG.
// Run with `bun run startup-images`.

import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { crc32, deflateSync } from "node:zlib";
import {
  STARTUP_COLORS,
  STARTUP_SCHEMES,
  STARTUP_SCREENS,
  startupImagePath,
} from "../src/lib/startup-images.ts";

const STATIC_DIR = new URL("../static/", import.meta.url);

function chunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, checksum]);
}

/** A `width` by `height` PNG of one `#rrggbb` color. */
function solidPng(width: number, height: number, color: string): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  // Bit depth 1, palette color, default compression, filter and interlace.
  header.set([1, 3, 0, 0, 0], 8);
  const palette = Buffer.from(color.slice(1), "hex");
  // Each row is a filter byte then all-zero pixels, index 0 in the palette.
  const rows = Buffer.alloc((1 + Math.ceil(width / 8)) * height);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("PLTE", palette),
    chunk("IDAT", deflateSync(rows, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

rmSync(new URL("startup/", STATIC_DIR), { recursive: true, force: true });
mkdirSync(new URL("startup/", STATIC_DIR));
for (const screen of STARTUP_SCREENS) {
  for (const scheme of STARTUP_SCHEMES) {
    const { width, height, ratio } = screen;
    writeFileSync(
      new URL(startupImagePath(screen, scheme), STATIC_DIR),
      solidPng(width * ratio, height * ratio, STARTUP_COLORS[scheme]),
    );
  }
}
