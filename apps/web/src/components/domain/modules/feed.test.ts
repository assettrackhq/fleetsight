import { describe, expect, it } from 'vitest';
import { nextTimelineCount, TIMELINE_DAYS } from './feed';

describe('the timeline scroll cap', () => {
  it('clamps the last step to the timeline reach', () => {
    expect(nextTimelineCount(4)).toBe(7);
    expect(nextTimelineCount(TIMELINE_DAYS - 2)).toBe(TIMELINE_DAYS);
    expect(nextTimelineCount(TIMELINE_DAYS)).toBe(TIMELINE_DAYS);
  });
});
