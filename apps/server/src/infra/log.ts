// One line of JSON per thing worth knowing, on stdout, where `docker compose logs` and any collector
// already look. A failure also goes to Sentry or GlitchTip when FS_SENTRY_DSN names one.
import { pino } from 'pino';
import { env } from '../config/env.js';

export const log = pino({
  level: env.logLevel,
  /// One process per container: the pid and the host name say nothing a reader needs.
  base: undefined,
  timestamp: pino.stdTimeFunctions.isoTime,
  formatters: { level: (label) => ({ level: label }) },
});

let capture: ((err: unknown, context: Record<string, unknown>) => void) | null = null;

/// Loaded only when a DSN is set, so an install that reports nowhere carries none of the SDK's
/// instrumentation in its process.
export async function startReporting(): Promise<void> {
  if (!env.sentryDsn) return;
  const sentry = await import('@sentry/node');
  sentry.init({ dsn: env.sentryDsn, tracesSampleRate: 0 });
  capture = (err, context) => sentry.captureException(err, { extra: context });
  log.info('reporting errors to the DSN in FS_SENTRY_DSN');
}

/// Something went wrong that nobody asked about directly: a sweep, a letter, a request's handler.
export function failed(what: string, err: unknown, context: Record<string, unknown> = {}): void {
  log.error({ ...context, err }, what);
  capture?.(err, { what, ...context });
}
