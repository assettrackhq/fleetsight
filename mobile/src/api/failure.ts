// A failure safe to put on screen: server detail can contain an internal path or driver wording.
import { ApiError } from '@/api/client';

export function readFailure(reason: unknown, cause: unknown = reason): string {
  if (cause instanceof ApiError) {
    if (cause.status === 401) return 'Your session has ended. Sign in again.';
    if (cause.status === 403) return 'Your role does not allow this record.';
    if (cause.status === 404) return 'This record is no longer available.';
    if (cause.status === 410) return 'This media has expired and is no longer available.';
    if (cause.status === 413) return 'The install could not answer in time. Try again.';
    if (cause.cancelled) return 'The request was interrupted. Try again.';
  }
  return 'The install could not be reached. Try again.';
}
