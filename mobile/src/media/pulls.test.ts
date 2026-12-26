import { describe, expect, it } from 'vitest';
import {
  firstPullMedia,
  pullFilterKey,
  pullRequestQuery,
  type PullRequestFilters,
} from './pulls';

const chosen: PullRequestFilters = {
  units: ['unit-2', 'unit-1', 'unit-2'],
  groups: ['group-1', ' group-2 '],
};

describe('SD pull request filters', () => {
  it('encodes each selection as one comma-separated query string without duplicates', () => {
    expect(pullRequestQuery(chosen, 2, 50)).toEqual({
      units: 'unit-2,unit-1',
      groups: 'group-1,group-2',
      page: '2',
      pageSize: '50',
    });
  });

  it('omits empty selections and keeps every request on its asked page', () => {
    expect(pullRequestQuery({}, 1, 50)).toEqual({ page: '1', pageSize: '50' });
    expect(pullRequestQuery({ units: [], groups: [' ', ''] }, 3, 25)).toEqual({
      page: '3',
      pageSize: '25',
    });
  });

  it('changes the list identity only when its normalized selections change', () => {
    expect(pullFilterKey(chosen)).toBe(
      pullFilterKey({ units: ['unit-2', 'unit-1'], groups: ['group-1', 'group-2'] }),
    );
    expect(pullFilterKey(chosen)).not.toBe(pullFilterKey({ ...chosen, units: ['unit-2'] }));
    expect(pullFilterKey(chosen)).not.toBe(pullFilterKey({ ...chosen, groups: [] }));
  });
});

describe('completed SD pull media', () => {
  it('opens the first stored item only when one exists', () => {
    expect(firstPullMedia({ mediaIds: ['media-1', 'media-2'] })).toBe('media-1');
    expect(firstPullMedia({ mediaIds: [] })).toBeNull();
  });
});
