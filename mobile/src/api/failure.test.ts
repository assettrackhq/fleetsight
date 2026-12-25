import { describe, expect, test } from 'vitest';
import { ApiError } from './client';
import { readFailure } from './failure';

describe('safe read failure', () => {
  test.each([
    [new ApiError(401, 'private cookie'), 'Your session has ended. Sign in again.'],
    [new ApiError(403, 'secret role policy'), 'Your role does not allow this record.'],
    [new ApiError(404, '/var/lib/routly/unit'), 'This record is no longer available.'],
    [
      new ApiError(410, 'postgres gone detail'),
      'This media has expired and is no longer available.',
    ],
    [new ApiError(413, 'body too large'), 'The install could not be reached. Try again.'],
    [
      new Error('https://internal.example/key=secret'),
      'The install could not be reached. Try again.',
    ],
  ])('keeps implementation detail out of the screen', (error, expected) => {
    expect(readFailure(error)).toBe(expected);
  });

  test('keeps the typed status when the shared reader exposes its message separately', () => {
    expect(readFailure('secret unit name', new ApiError(404, 'secret unit name'))).toBe(
      'This record is no longer available.',
    );
  });
});
