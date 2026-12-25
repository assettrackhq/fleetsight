import { ApiError, type Options, receive, refusal } from './client';
import type { Readable } from './schema';

export interface DownloadOptions<P extends Readable> extends Options<P, 'get'> {
  /** Receives only payload bytes: a file destination never sees transport headers or credentials. */
  write: (bytes: Uint8Array) => void | Promise<void>;
  progress?: (received: number, total: number | null) => void;
}

export interface Downloaded {
  received: number;
  total: number | null;
}

/** Streams a file outside the JSON timeout and reports bytes only after their write completes. */
export async function download<P extends Readable>(
  base: string,
  path: P,
  options: DownloadOptions<P>,
): Promise<Downloaded> {
  return receive(base, 'get', path, options, async (answer) => {
    // File routes name 200 and 206 in the contract; both are successful Response answers. Errors
    // still use the same server error shape as JSON routes.
    if (!answer.ok) throw new ApiError(answer.status, await refusal(answer));
    const length = answer.headers.get('content-length');
    const total = length !== null && /^\d+$/.test(length) ? Number(length) : null;
    let received = 0;
    const write = async (bytes: Uint8Array) => {
      await options.write(bytes);
      received += bytes.byteLength;
      options.progress?.(received, total);
    };

    const complete = () => {
      if (total !== null && received !== total) {
        throw new Error('The connection ended before the whole file arrived.');
      }
      return { received, total };
    };
    if (!answer.body) {
      const one = new Uint8Array(await answer.arrayBuffer());
      await write(one);
      return complete();
    }
    const reader = answer.body.getReader();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) return complete();
        if (value) await write(value);
      }
    } catch (reason) {
      await reader.cancel(reason).catch(() => {});
      throw reason;
    } finally {
      reader.releaseLock();
    }
  });
}
