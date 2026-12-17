import { describe, expect, it } from 'vitest';
import { hasFrame } from './Frames';

describe('hasFrame', () => {
  it('shows photos and clips, and leaves audio and other files without a picture', () => {
    expect(hasFrame('photo')).toBe(true);
    expect(hasFrame('clip')).toBe(true);
    expect(hasFrame('audio')).toBe(false);
    expect(hasFrame('other')).toBe(false);
  });
});
