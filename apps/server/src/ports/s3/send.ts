// One signed S3 request, tried up to three times: 500, 503, 429 and connection failures are
// retried, a header timeout bounds the wait and also a stalled error body, and an outside
// AbortSignal cancels the request when a reader goes away.
import { limits } from '../../config/limits.js';
import { EMPTY_SHA256, escapeKey, sha256Hex, signS3 } from './sign.js';

const MAX_ATTEMPTS = 3;
const RETRY_STATUS = new Set([429, 500, 503]);
const DEFAULT_REGION = 'eu-central-1';
/// The slowest link a PUT's body is assumed to travel over when sizing its timeout.
const UPLOAD_BYTES_PER_SECOND = 128 * 1024;

export interface S3Options {
  endpoint: string;
  bucket: string;
  region?: string;
  key: string;
  secret: string;
  /** Test seams; an install leaves them at the limits and clock. */
  headerTimeoutMs?: number;
  backoffMs?: number;
  now?: () => Date;
}

export interface SendOptions {
  body?: Uint8Array;
  headers?: Record<string, string>;
  signal?: AbortSignal;
}

export interface S3Client {
  send(method: string, key: string, options?: SendOptions): Promise<Response>;
  clean(text: string): string;
  statusError(method: string, key: string, status: number, code: string): Error;
  connectionError(method: string, key: string, err: unknown): Error;
}

function aborted(reason: unknown): Error {
  return reason instanceof Error ? reason : new Error('request aborted');
}

function wait(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.reject(aborted(signal.reason));
  return new Promise((done, fail) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      done();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      fail(aborted(signal?.reason));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export function createS3Client(options: S3Options): S3Client {
  const endpoint = options.endpoint.replace(/\/+$/, '');
  if (!endpoint || !options.bucket || !options.key || !options.secret) {
    throw new Error('s3: endpoint, bucket, key and secret are required');
  }
  const bucket = options.bucket;
  const region = options.region || DEFAULT_REGION;
  const accessKey = options.key;
  const secret = options.secret;
  const headerTimeoutMs = options.headerTimeoutMs ?? limits.media.s3HeaderTimeout;
  const backoffMs = options.backoffMs ?? 500;
  const now = options.now ?? (() => new Date());
  const clean = (text: string) => {
    let out = text;
    for (const value of [accessKey, secret]) {
      if (value.length >= 6) out = out.split(value).join('[redacted]');
    }
    return out;
  };
  const statusError = (method: string, key: string, status: number, code: string) =>
    new Error(clean(`s3: ${method} ${key}: ${status} ${code}`));
  const connectionError = (method: string, key: string, err: unknown) => {
    const reason = err instanceof Error ? err.message : String(err);
    return new Error(clean(`s3: ${method} ${key}: connection error: ${reason}`));
  };
  const urlFor = (key: string) => new URL(`${endpoint}/${bucket}/${escapeKey(key)}`);

  async function send(method: string, key: string, options: SendOptions = {}): Promise<Response> {
    const url = urlFor(key);
    const body = options.body;
    const payloadHash = body ? sha256Hex(body) : EMPTY_SHA256;
    const extra: Record<string, string> = {};
    if (method === 'GET' || method === 'HEAD') extra['accept-encoding'] = 'identity';
    Object.assign(extra, options.headers ?? {});
    const external = options.signal;
    const uploadMs = body ? Math.ceil((body.byteLength / UPLOAD_BYTES_PER_SECOND) * 1000) : 0;
    const timeoutMs = headerTimeoutMs + uploadMs;
    let last: Error | undefined;

    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      if (attempt > 1) await wait(backoffMs * (attempt - 1), external);
      const headers = signS3(method, url, extra, payloadHash, region, accessKey, secret, now());
      const abort = new AbortController();
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        abort.abort();
      }, timeoutMs);
      timer.unref?.();
      const onAbort = () => abort.abort(external?.reason);
      if (external?.aborted) abort.abort(external.reason);
      else external?.addEventListener('abort', onAbort, { once: true });
      let keepLink = false;
      try {
        let res: Response;
        try {
          res = await fetch(url, {
            method,
            headers,
            body,
            signal: abort.signal,
            redirect: 'manual',
          });
        } catch (err) {
          if (external?.aborted) throw aborted(external.reason);
          last = connectionError(
            method,
            key,
            timedOut ? new Error('timed out waiting for response') : err,
          );
          continue;
        }
        if (res.status < 300) {
          clearTimeout(timer);
          keepLink = true;
          return res;
        }
        let bytes = new Uint8Array();
        try {
          bytes = new Uint8Array(await res.arrayBuffer());
        } catch (err) {
          if (external?.aborted) throw aborted(external.reason);
          if (RETRY_STATUS.has(res.status)) {
            last = connectionError(
              method,
              key,
              timedOut ? new Error('timed out waiting for response') : err,
            );
            continue;
          }
        }
        const buffered = new Response(bytes.byteLength > 0 ? bytes : null, {
          status: res.status,
          statusText: res.statusText,
          headers: res.headers,
        });
        if (RETRY_STATUS.has(res.status) && attempt < MAX_ATTEMPTS) continue;
        return buffered;
      } finally {
        clearTimeout(timer);
        if (!keepLink) external?.removeEventListener('abort', onAbort);
      }
    }
    throw last ?? connectionError(method, key, new Error('storage unavailable'));
  }

  return { send, clean, statusError, connectionError };
}
