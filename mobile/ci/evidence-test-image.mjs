// Small valid PNGs for validation and the hosted deliberate-blank proof, not application images.
import { deflateSync } from 'node:zlib';

const checksum = (data) => {
  let value = 0xffffffff;
  for (const byte of data) {
    value ^= byte;
    for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0);
  }
  return (value ^ 0xffffffff) >>> 0;
};
const chunk = (kind, data) => {
  const header = Buffer.alloc(8);
  header.writeUInt32BE(data.length);
  header.write(kind, 4, 'ascii');
  const sum = Buffer.alloc(4);
  sum.writeUInt32BE(checksum(Buffer.concat([header.subarray(4), data])));
  return Buffer.concat([header, data, sum]);
};
export function testPng(different = false) {
  const width = 100,
    height = 100;
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  const pixels = Buffer.alloc((width * 3 + 1) * height);
  if (different) {
    // RGB-major check. Exercise the PNG Sub filter as well as successful decompression.
    for (let row = 0; row < height; row++) {
      const at = row * (width * 3 + 1);
      pixels[at] = 1;
      for (let pixel = 1; pixel <= row; pixel++) pixels[at + pixel * 3] = 10;
    }
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(pixels)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}
