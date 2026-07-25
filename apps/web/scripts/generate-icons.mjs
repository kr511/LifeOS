/**
 * Generates the PWA PNG icons.
 *
 * A tiny hand-rolled PNG encoder rather than a native image dependency:
 * `sharp` and friends pull prebuilt binaries per platform, and the icon is a
 * flat gradient with a glyph — nothing that warrants a native build step in a
 * project whose premise is "no mandatory cost, no heavy toolchain".
 *
 *   node scripts/generate-icons.mjs
 */
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '../public/icons');

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const typeBytes = Buffer.from(type, 'ascii');
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBytes, data])), 0);
  return Buffer.concat([length, typeBytes, data, crc]);
}

function encodePng(width, height, pixels) {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // colour type: RGBA
  ihdr[10] = 0; // deflate
  ihdr[11] = 0; // adaptive filtering
  ihdr[12] = 0; // no interlace

  // Each scanline is prefixed with filter type 0 (None).
  const raw = Buffer.alloc((width * 4 + 1) * height);
  let offset = 0;
  for (let y = 0; y < height; y += 1) {
    raw[offset] = 0;
    offset += 1;
    pixels.copy(raw, offset, y * width * 4, (y + 1) * width * 4);
    offset += width * 4;
  }

  return Buffer.concat([
    signature,
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function mix(a, b, t) {
  return Math.round(a + (b - a) * t);
}

/** Signed distance to a rounded rectangle, used for the icon silhouette. */
function roundedRectDistance(x, y, halfWidth, halfHeight, radius) {
  const dx = Math.abs(x) - halfWidth + radius;
  const dy = Math.abs(y) - halfHeight + radius;
  const outside = Math.hypot(Math.max(dx, 0), Math.max(dy, 0));
  return outside + Math.min(Math.max(dx, dy), 0) - radius;
}

function drawIcon(size, { maskable = false } = {}) {
  const pixels = Buffer.alloc(size * size * 4);
  const center = size / 2;
  // Maskable icons must survive a circular crop, so the artwork is inset.
  const padding = maskable ? size * 0.18 : size * 0.04;
  const half = center - padding;
  const radius = maskable ? half : size * 0.22;

  // Glyph: a stroked "L" plus a dot, matching favicon.svg.
  const stroke = size * 0.085;
  const glyphLeft = center - size * 0.19;
  const glyphTop = center - size * 0.25;
  const glyphBottom = center + size * 0.16;
  const glyphRight = center + size * 0.07;
  const dotX = center + size * 0.18;
  const dotY = center - size * 0.16;
  const dotRadius = size * 0.08;

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const index = (y * size + x) * 4;
      const px = x + 0.5 - center;
      const py = y + 0.5 - center;

      const distance = roundedRectDistance(px, py, half, half, radius);
      // 1px feather keeps the edge from looking jagged without antialiasing.
      const coverage = Math.max(0, Math.min(1, 0.5 - distance));
      if (coverage <= 0) {
        pixels[index + 3] = 0;
        continue;
      }

      const t = (x / size) * 0.5 + (y / size) * 0.5;
      let r = mix(0x7c, 0x4c, t);
      let g = mix(0x9c, 0x5f, t);
      let b = mix(0xff, 0xd6, t);

      const absX = x + 0.5;
      const absY = y + 0.5;
      const onVertical =
        absX >= glyphLeft && absX <= glyphLeft + stroke && absY >= glyphTop && absY <= glyphBottom;
      const onHorizontal =
        absY >= glyphBottom - stroke &&
        absY <= glyphBottom &&
        absX >= glyphLeft &&
        absX <= glyphRight;
      const onDot = Math.hypot(absX - dotX, absY - dotY) <= dotRadius;

      if (onVertical || onHorizontal || onDot) {
        r = 0xff;
        g = 0xff;
        b = 0xff;
      }

      pixels[index] = r;
      pixels[index + 1] = g;
      pixels[index + 2] = b;
      pixels[index + 3] = Math.round(coverage * 255);
    }
  }

  return encodePng(size, size, pixels);
}

mkdirSync(OUT_DIR, { recursive: true });

const outputs = [
  ['icon-192.png', drawIcon(192)],
  ['icon-512.png', drawIcon(512)],
  ['icon-maskable-512.png', drawIcon(512, { maskable: true })],
];

for (const [name, data] of outputs) {
  writeFileSync(resolve(OUT_DIR, name), data);
  console.log(`✓ ${name} (${data.length} bytes)`);
}
