import { describe, expect, it } from 'vitest';
import {
  changedReview,
  countsQuery,
  type EventFilters,
  eventFilters,
  filterParams,
  inThreadOrder,
  wireParams,
} from './query';

const card = { reviewStatus: 'new', assigneeId: null, outcome: 'Old result' } as const;
const filters: EventFilters = {
  review: 'in_review',
  type: 'camera_status_heartbeat',
  unit: 'u1',
  groups: 'g1',
  from: '2026-12-01T00:00:00Z',
};

describe('event query and review contract', () => {
  it('converts all declared filters, rejects an unaccepted status and preserves multi-unit input', () => {
    expect(
      eventFilters({ units: ['u1', 'u2'], review: 'resolved', q: 'position invalid' }),
    ).toEqual({ units: 'u1,u2', q: 'position invalid', review: 'new' });
    expect(
      eventFilters({
        type: 'camera_status_heartbeat',
        unit: 'u1',
        groups: 'g1',
        review: 'action_needed',
      }),
    ).toEqual({
      type: 'camera_status_heartbeat',
      unit: 'u1',
      groups: 'g1',
      review: 'action_needed',
    });
  });

  it('keeps authoritative counts and preserves relevant deep-link filters', () => {
    expect(countsQuery({ ...filters, q: 'overdue', assignee: 'self' })).toEqual({
      type: 'camera_status_heartbeat',
      unit: 'u1',
      groups: 'g1',
      from: '2026-12-01T00:00:00Z',
      q: 'overdue',
    });
    expect(filterParams(filters)).toEqual({
      type: 'camera_status_heartbeat',
      unit: ['u1'],
      groups: ['g1'],
      from: '2026-12-01T00:00:00Z',
      review: 'in_review',
    });
    expect(wireParams({ ...filters, assignee: 'self' }, 'ours')).toEqual({
      type: 'camera_status_heartbeat',
      unit: 'u1',
      groups: 'g1',
      from: '2026-12-01T00:00:00Z',
      review: 'in_review',
      assignee: 'ours',
    });
    expect(filterParams(filters, true)).toEqual({
      type: undefined,
      unit: undefined,
      groups: undefined,
      from: undefined,
      review: 'in_review',
    });
  });

  it('posts only a changed review field, including explicit null clears', () => {
    expect(changedReview(card, 'status', 'done')).toEqual({ status: 'done' });
    expect(changedReview(card, 'assigneeId', 'u1')).toEqual({ assigneeId: 'u1' });
    expect(changedReview(card, 'outcome', null)).toEqual({ outcome: null });
    expect(changedReview(card, 'assigneeId', null)).toBeNull();
    expect(changedReview(card, 'status', 'unaccepted')).toBeNull();
    expect(changedReview(card, 'outcome', 'Old result')).toBeNull();
    expect(changedReview({ ...card, assigneeId: 'u1', outcome: null }, 'assigneeId', null)).toEqual(
      { assigneeId: null },
    );
  });

  it('keeps self and unknown out of assignment writes', () => {
    expect(wireParams({ review: 'new', assignee: 'self' }).assignee).toBeUndefined();
    expect(changedReview(card, 'assigneeId', 'self')).toBeNull();
    expect(changedReview(card, 'assigneeId', 'unknown')).toBeNull();
  });

  it('repairs server thread order without repeating a refreshed entry', () => {
    expect(
      inThreadOrder([
        { id: 'comment', at: '2026-12-25T12:00:00Z' },
        { id: 'status', at: '2026-12-25T10:00:00Z' },
        { id: 'comment', at: '2026-12-25T12:00:00Z' },
      ]).map((entry) => entry.id),
    ).toEqual(['status', 'comment']);
  });
});
