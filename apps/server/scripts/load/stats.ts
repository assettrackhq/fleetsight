// Percentiles and memory for the load report. Nearest rank: the p-th percentile is the smallest
// sample at or above p/100 of the sorted list, which needs no interpolation and no statistics
// library for a handful of samples.

export interface Summary {
  n: number;
  meanMs: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  maxMs: number;
}

const round = (value: number): number => Math.round(value * 10) / 10;

export function summarize(samples: number[]): Summary {
  if (samples.length === 0) return { n: 0, meanMs: 0, p50Ms: 0, p95Ms: 0, p99Ms: 0, maxMs: 0 };
  const sorted = [...samples].sort((a, b) => a - b);
  const at = (p: number): number => {
    const index = Math.min(
      sorted.length - 1,
      Math.max(0, Math.ceil((p / 100) * sorted.length) - 1),
    );
    return sorted[index] ?? 0;
  };
  const sum = sorted.reduce((total, value) => total + value, 0);
  return {
    n: sorted.length,
    meanMs: round(sum / sorted.length),
    p50Ms: round(at(50)),
    p95Ms: round(at(95)),
    p99Ms: round(at(99)),
    maxMs: round(sorted[sorted.length - 1] ?? 0),
  };
}

/// The kernel's high-water mark for this process, in bytes. Linux reports KiB in `maxRSS`, macOS
/// reports bytes; every platform this load is documented for is Linux.
export function peakRssBytes(): number {
  const max = process.resourceUsage().maxRSS;
  return process.platform === 'darwin' ? max : max * 1024;
}

export const mib = (bytes: number): number => round(bytes / (1024 * 1024));
