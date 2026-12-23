// A GET object as a Node Readable: the request starts on the first read, the body streams with
// backpressure, and destroying the stream aborts the request.
import { Readable } from 'node:stream';
import { responseCode } from './errors.js';
import type { S3Client } from './send.js';

export function openS3(
  key: string,
  range: { start: number; end: number } | undefined,
  client: S3Client,
): Readable {
  const headers = range ? { range: `bytes=${range.start}-${range.end}` } : undefined;
  const abort = new AbortController();

  async function* chunks(): AsyncGenerator<Buffer> {
    let res: Response;
    try {
      res = await client.send('GET', key, { headers, signal: abort.signal });
    } catch (err) {
      if (abort.signal.aborted) return;
      throw err;
    }
    if (res.status !== 200 && res.status !== 206) {
      throw client.statusError('GET', key, res.status, await responseCode(res));
    }
    if (range && res.status !== 206) {
      await res.body?.cancel().catch(() => {});
      throw new Error(
        client.clean(`s3: GET ${key}: ${res.status}: expected 206 for a range request`),
      );
    }
    if (!range && res.status !== 200) {
      await res.body?.cancel().catch(() => {});
      throw new Error(client.clean(`s3: GET ${key}: ${res.status}: unexpected status`));
    }
    if (!res.body) return;
    const reader = res.body.getReader();
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) return;
        if (value?.byteLength) yield Buffer.from(value.buffer, value.byteOffset, value.byteLength);
      }
    } catch (err) {
      if (abort.signal.aborted) return;
      throw client.connectionError('GET', key, err);
    } finally {
      void reader.cancel().catch(() => {});
    }
  }

  const stream = Readable.from(chunks(), { objectMode: false });
  const destroy = stream._destroy.bind(stream);
  stream._destroy = (err, callback) => {
    abort.abort();
    destroy(err, callback);
  };
  return stream;
}
