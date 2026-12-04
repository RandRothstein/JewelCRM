// Writes the PWA icons (public/icons/icon-192.png, icon-512.png): a white gem on the brand gold.
import { deflateSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
};

function icon(size) {
  const gold = [169, 121, 38];
  const white = [255, 253, 250];
  const facet = [233, 214, 172];
  const rows = [];
  const cx = size / 2;
  const top = size * 0.28;
  const girdle = size * 0.42;
  const bottom = size * 0.76;
  const half = size * 0.3;
  for (let y = 0; y < size; y++) {
    const row = Buffer.alloc(1 + size * 3);
    for (let x = 0; x < size; x++) {
      let color = gold;
      const dx = Math.abs(x + 0.5 - cx);
      if (y >= top && y <= girdle) {
        const w = half * (0.6 + (0.4 * (y - top)) / (girdle - top));
        if (dx <= w) color = dx < w * 0.35 ? facet : white;
      } else if (y > girdle && y <= bottom) {
        const w = half * (1 - (y - girdle) / (bottom - girdle));
        if (dx <= w) color = white;
      }
      row.set(color, 1 + x * 3);
    }
    rows.push(row);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(Buffer.concat(rows))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

mkdirSync("public/icons", { recursive: true });
for (const size of [192, 512]) writeFileSync(`public/icons/icon-${size}.png`, icon(size));
console.log("Icons written to public/icons");
