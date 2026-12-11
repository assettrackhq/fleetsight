/** What a `Range` header asks of a file of `size` bytes, as RFC 9110 §14 reads it. */
export type ByteRange =
  | { kind: 'whole' }
  | { kind: 'part'; start: number; end: number }
  | { kind: 'unsatisfiable' };

/**
 * One range only: a player asks for one, and multipart answers are a format no client here reads.
 * An end past the file is clamped rather than refused, `bytes=-N` is the last N bytes, and a header
 * that does not parse is ignored, so the whole file goes out.
 */
export function parseRange(header: string | undefined, size: number): ByteRange {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header ?? '');
  if (!match) return { kind: 'whole' };
  const [, rawStart, rawEnd] = match;
  if (!rawStart && !rawEnd) return { kind: 'whole' };
  if (size === 0) return { kind: 'unsatisfiable' };
  if (!rawStart) {
    const suffix = Number(rawEnd);
    if (suffix === 0) return { kind: 'unsatisfiable' };
    return { kind: 'part', start: Math.max(0, size - suffix), end: size - 1 };
  }
  const start = Number(rawStart);
  const end = rawEnd ? Math.min(Number(rawEnd), size - 1) : size - 1;
  if (start >= size || start > end) return { kind: 'unsatisfiable' };
  return { kind: 'part', start, end };
}
