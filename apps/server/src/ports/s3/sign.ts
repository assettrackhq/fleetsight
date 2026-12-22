// AWS Signature V4 for S3, header form: a fixed canonical request and four HMAC steps, as the
// gateway's `internal/media/sigv4.go` does, so the server and the gateway sign the same requests.
import { createHash, createHmac } from 'node:crypto';

const ALGORITHM = 'AWS4-HMAC-SHA256';

export function sha256Hex(data: Uint8Array | string): string {
  return createHash('sha256').update(data).digest('hex');
}

export const EMPTY_SHA256 = sha256Hex(new Uint8Array());

function hmac(key: Uint8Array | string, data: string): Buffer {
  return createHmac('sha256', key).update(data).digest();
}

/** Percent-encode an object key once, keeping the slashes between segments. */
export function escapeKey(key: string): string {
  let out = '';
  for (const byte of Buffer.from(key, 'utf8')) {
    const unreserved =
      (byte >= 0x41 && byte <= 0x5a) ||
      (byte >= 0x61 && byte <= 0x7a) ||
      (byte >= 0x30 && byte <= 0x39) ||
      byte === 0x2d ||
      byte === 0x5f ||
      byte === 0x2e ||
      byte === 0x7e ||
      byte === 0x2f;
    out += unreserved
      ? String.fromCharCode(byte)
      : `%${byte.toString(16).toUpperCase().padStart(2, '0')}`;
  }
  return out;
}

function canonicalQuery(raw: string): string {
  if (!raw) return '';
  const pairs = raw.split('&').map((pair) => (pair.includes('=') ? pair : `${pair}=`));
  pairs.sort((a, b) => {
    const [ak, av = ''] = a.split('=');
    const [bk, bv = ''] = b.split('=');
    return ak === bk ? (av < bv ? -1 : av > bv ? 1 : 0) : (ak ?? '') < (bk ?? '') ? -1 : 1;
  });
  return pairs.join('&');
}

function canonicalHeaders(
  headers: Record<string, string>,
  url: URL,
): { signed: string; canonical: string } {
  const values: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers)) {
    const lower = name.toLowerCase();
    if (lower === 'content-type' || lower === 'range' || lower.startsWith('x-amz-')) {
      values[lower] = value.trim();
    }
  }
  values.host = url.host;
  const names = Object.keys(values).sort();
  return {
    signed: names.join(';'),
    canonical: names.map((name) => `${name}:${values[name]}\n`).join(''),
  };
}

/** Signs a request the way the gateway's SigV4 does, including a Range header when present. */
export function signS3(
  method: string,
  url: URL,
  headers: Record<string, string>,
  payloadHash: string,
  region: string,
  accessKey: string,
  secret: string,
  at: Date = new Date(),
): Record<string, string> {
  const amzDate = at
    .toISOString()
    .replace(/\.\d{3}Z$/, 'Z')
    .replace(/[-:]/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const input: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers)) input[name.toLowerCase()] = value;
  input['x-amz-date'] = amzDate;
  input['x-amz-content-sha256'] = payloadHash;

  const canonical = canonicalHeaders(input, url);
  const canonicalRequest = [
    method.toUpperCase(),
    url.pathname || '/',
    canonicalQuery(url.search.slice(1)),
    canonical.canonical,
    canonical.signed,
    payloadHash,
  ].join('\n');
  const scope = `${dateStamp}/${region}/s3/aws4_request`;
  const stringToSign = [ALGORITHM, amzDate, scope, sha256Hex(canonicalRequest)].join('\n');
  let signingKey = hmac(`AWS4${secret}`, dateStamp);
  signingKey = hmac(signingKey, region);
  signingKey = hmac(signingKey, 's3');
  signingKey = hmac(signingKey, 'aws4_request');
  const signature = createHmac('sha256', signingKey).update(stringToSign).digest('hex');

  return {
    ...headers,
    'x-amz-date': amzDate,
    'x-amz-content-sha256': payloadHash,
    authorization: `${ALGORITHM} Credential=${accessKey}/${scope},SignedHeaders=${canonical.signed},Signature=${signature}`,
  };
}
