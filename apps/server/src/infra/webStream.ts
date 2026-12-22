import { Readable } from 'node:stream';

/// Node types `toWeb` as its own `stream/web` ReadableStream, which the DOM one `Response` takes
/// does not accept; the object is the same at runtime. A zero high-water mark means nothing is
/// read from the Node stream until a consumer asks, so a dropped body sends no request or read.
export const webStream = (node: Readable): ReadableStream =>
  Readable.toWeb(node, { strategy: { highWaterMark: 0 } }) as unknown as ReadableStream;
