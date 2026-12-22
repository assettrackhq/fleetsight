// Media in S3-compatible object storage, signed by hand: AWS Signature V4 over fetch.
// The gateway writes the same keys to the same path-style URL; this is how the server reads,
// writes and deletes them, with no SDK between the server and the bucket.
import type { Media } from './index.js';
import { holdsKey, responseCode } from './s3/errors.js';
import { openS3 } from './s3/open.js';
import { createS3Client, type S3Options } from './s3/send.js';
import { escapeKey, signS3 } from './s3/sign.js';

export type { S3Options };
export { escapeKey, signS3 };

export function s3Media(options: S3Options): Media {
  const client = createS3Client(options);

  const fail = async (method: string, key: string, res: Response): Promise<never> => {
    throw client.statusError(method, key, res.status, await responseCode(res));
  };
  const wrong = (res: Response) => res.status < 200 || res.status >= 300;
  const cancel = async (res: Response) => {
    await res.body?.cancel().catch(() => {});
  };

  return {
    holds: holdsKey,
    async size(key) {
      if (!holdsKey(key)) return null;
      const res = await client.send('HEAD', key);
      if (res.status === 404) {
        // HEAD carries no error body to tell a missing bucket from a missing object, so 404 is null.
        await cancel(res);
        return null;
      }
      if (wrong(res)) await fail('HEAD', key, res);
      const raw = res.headers.get('content-length');
      const length = raw === null ? Number.NaN : Number(raw);
      if (!Number.isFinite(length) || length < 0) {
        throw new Error(client.clean(`s3: HEAD ${key}: ${res.status}: missing content-length`));
      }
      return length;
    },
    async read(key) {
      if (!holdsKey(key)) return null;
      const res = await client.send('GET', key);
      if (res.status === 404) {
        const code = await responseCode(res);
        if (code === 'NoSuchBucket') throw client.statusError('GET', key, res.status, code);
        return null;
      }
      if (wrong(res)) await fail('GET', key, res);
      return Buffer.from(await res.arrayBuffer());
    },
    open(key, range) {
      if (!holdsKey(key)) throw new Error(`refused storage key ${key}`);
      return openS3(key, range, client);
    },
    async write(key, bytes) {
      if (!holdsKey(key)) throw new Error(`refused storage key ${key}`);
      const res = await client.send('PUT', key, { body: bytes });
      if (wrong(res)) await fail('PUT', key, res);
      await res.arrayBuffer().catch(() => {});
    },
    async remove(key) {
      if (!holdsKey(key)) return;
      const res = await client.send('DELETE', key);
      if (res.status === 404) {
        const code = await responseCode(res);
        if (code === 'NoSuchBucket') throw client.statusError('DELETE', key, res.status, code);
        return;
      }
      if (wrong(res)) await fail('DELETE', key, res);
      await res.arrayBuffer().catch(() => {});
    },
  };
}
