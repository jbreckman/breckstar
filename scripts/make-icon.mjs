// Draws build/icon.png (1024x1024): a dark screen with "WS" in the VGA
// character set, a reverse-video status bar and a cursor.
import { readFileSync, writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";

const glyphs = JSON.parse(readFileSync(new URL("../src/screen/glyphs.json", import.meta.url), "utf8")).vga9x16;
const N = 1024;
const img = new Uint8Array(N * N * 4);
const px = (x, y, [r, g, b, a = 255]) => {
  if (x < 0 || y < 0 || x >= N || y >= N) return;
  const i = (y * N + x) * 4;
  img.set([r, g, b, a], i);
};
const rect = (x0, y0, w, h, c, radius = 0) => {
  for (let y = y0; y < y0 + h; y++)
    for (let x = x0; x < x0 + w; x++) {
      if (radius) {
        const dx = Math.max(x0 + radius - x, 0, x - (x0 + w - 1 - radius));
        const dy = Math.max(y0 + radius - y, 0, y - (y0 + h - 1 - radius));
        if (dx * dx + dy * dy > radius * radius) continue;
      }
      px(x, y, c);
    }
};
const glyph = (code, x0, y0, s, c) => {
  const rows = glyphs.glyphs[code];
  for (let y = 0; y < 16; y++)
    for (let x = 0; x < 9; x++) if (rows[y] & (1 << (8 - x))) rect(x0 + x * s, y0 + y * s, s, s, c);
};
// Bezel and screen (macOS-style rounded square with margin).
rect(100, 100, 824, 824, [52, 52, 56], 180);
rect(150, 150, 724, 724, [6, 8, 7], 120);
// Status bar.
rect(150, 272, 724, 50, [170, 170, 170]);
// "WS" large, light grey, plus a bright underline cursor.
const s = 28;
glyph(87, 512 - 9 * s, 356, s, [215, 215, 215]); // W
glyph(83, 512, 356, s, [215, 215, 215]); // S
rect(512 - 9 * s + 20, 356 + 16 * s + 10, 2 * 9 * s - 40, 26, [255, 255, 255]);

// PNG encode.
const raw = Buffer.alloc((N * 4 + 1) * N);
for (let y = 0; y < N; y++) {
  raw[y * (N * 4 + 1)] = 0;
  Buffer.from(img.buffer, y * N * 4, N * 4).copy(raw, y * (N * 4 + 1) + 1);
}
const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const c = Buffer.alloc(4);
  c.writeUInt32BE(crc(td));
  return Buffer.concat([len, td, c]);
};
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(N, 0);
ihdr.writeUInt32BE(N, 4);
ihdr[8] = 8;
ihdr[9] = 6;
const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
writeFileSync(new URL("../build/icon.png", import.meta.url), png);
console.log("build/icon.png written");
