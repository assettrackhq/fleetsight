// Which object keys the store accepts, and what an S3 failure says without ever quoting the
// credentials or a signature.

/** A key is inside the store when it is relative, not a folder, and never climbs out of the root. */
export function holdsKey(key: string): boolean {
  if (key === '' || key.startsWith('/') || key.endsWith('/')) return false;
  const parts: string[] = [];
  for (const segment of key.split('/')) {
    if (segment === '' || segment === '.') continue;
    if (segment === '..') {
      if (parts.length === 0) return false;
      parts.pop();
      continue;
    }
    parts.push(segment);
  }
  return parts.length > 0;
}

function cleanCode(found: string | null | undefined): string {
  if (!found) return 'UnknownError';
  const decoded = found
    .trim()
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
  return /^[A-Za-z0-9._-]{1,64}$/.test(decoded) ? decoded : 'UnknownError';
}

export function errorCode(body: string): string {
  return cleanCode(/<Code>([^<]*)<\/Code>/.exec(body)?.[1]);
}

export async function responseCode(res: Response): Promise<string> {
  const named = res.headers.get('x-amz-error-code');
  if (named) return cleanCode(named);
  try {
    return errorCode(await res.text());
  } catch {
    return 'UnknownError';
  }
}
