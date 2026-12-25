// PNG evidence must be a real, non-uniform frame. File size alone accepts a blank simulator frame.
import { inflateSync } from 'node:zlib';

const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
export function inspectPng(bytes) {
  if (!bytes.subarray(0, 8).equals(signature)) throw new Error('Not a PNG image.');
  let at = 8;
  let header;
  const data = [];
  while (at + 12 <= bytes.length) {
    const size = bytes.readUInt32BE(at);
    if (at + size + 12 > bytes.length) throw new Error('Truncated PNG chunk.');
    const kind = bytes.toString('ascii', at + 4, at + 8);
    const part = bytes.subarray(at + 8, at + 8 + size);
    if (kind === 'IHDR') header = part;
    if (kind === 'IDAT') data.push(part);
    at += size + 12;
    if (kind === 'IEND') break;
  }
  if (header?.length !== 13 || data.length === 0) throw new Error('PNG has no complete picture.');
  const width = header.readUInt32BE(0);
  const height = header.readUInt32BE(4);
  const depth = header[8];
  const color = header[9];
  if (
    depth !== 8 ||
    ![2, 6].includes(color) ||
    header[10] !== 0 ||
    header[11] !== 0 ||
    header[12] !== 0 ||
    width < 1 ||
    height < 1
  )
    throw new Error('PNG must be ordinary RGB/RGBA pixels.');
  const channels = color === 6 ? 4 : 3;
  const stride = width * channels;
  const inflated = inflateSync(Buffer.concat(data));
  if (inflated.length !== (stride + 1) * height)
    throw new Error('Unexpected PNG frame dimensions.');
  const pixels = Buffer.allocUnsafe(stride * height);
  for (let y = 0; y < height; y++) {
    const from = y * (stride + 1);
    const filter = inflated[from];
    if (filter > 4) throw new Error('PNG uses an unknown scanline filter.');
    for (let x = 0; x < stride; x++) {
      const value = inflated[from + 1 + x];
      const left = x >= channels ? pixels[y * stride + x - channels] : 0;
      const up = y > 0 ? pixels[(y - 1) * stride + x] : 0;
      const corner = y > 0 && x >= channels ? pixels[(y - 1) * stride + x - channels] : 0;
      let change = left;
      if (filter === 2) change = up;
      if (filter === 3) change = Math.floor((left + up) / 2);
      if (filter === 4) {
        const estimate = left + up - corner;
        const a = Math.abs(estimate - left),
          b = Math.abs(estimate - up),
          c = Math.abs(estimate - corner);
        change = a <= b && a <= c ? left : b <= c ? up : corner;
      }
      pixels[y * stride + x] = (value + (filter === 0 ? 0 : change)) & 255;
    }
  }
  // Ignore transparent padding: a transparent image is white and still has to contain visible pixels.
  const comparable = (at, channel) =>
    channels === 4 && pixels[at + 3] === 0 ? 255 : pixels[at + channel];
  const first = [0, 1, 2].map((channel) => comparable(0, channel));
  let different = 0;
  for (let at = channels; at < pixels.length; at += channels) {
    if ([0, 1, 2].some((channel) => Math.abs(comparable(at, channel) - first[channel]) > 3)) {
      different++;
    }
  }
  if (different < Math.max(100, (width * height) / 1000))
    throw new Error('Blank or effectively blank image.');
  return { width, height, differentPixels: different };
}
