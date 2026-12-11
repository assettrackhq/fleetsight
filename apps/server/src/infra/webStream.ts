import { Readable } from 'node:stream';

/// Node types `toWeb` as its own `stream/web` ReadableStream, which the DOM one `Response` takes
/// does not accept; the object is the same at runtime.
export const webStream = (node: Readable): ReadableStream =>
  Readable.toWeb(node) as unknown as ReadableStream;
