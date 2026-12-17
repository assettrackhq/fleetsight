import { describe, expect, it, vi } from 'vitest';
import type { EventPage } from '@/api';
import { allEvents, latch } from './load';

const page = (ids: string[], total: number) =>
  ({
    events: ids.map((id) => ({
      event: { id, occurredAt: `2026-12-03T10:0${id}:00Z` },
    })),
    total,
  }) as unknown as EventPage;

describe('allEvents', () => {
  it('reads until the total, keeps a moved row once and sorts newest first', async () => {
    const pages = [page(['3', '2'], 5), page(['2', '1'], 5), page(['0'], 5)];
    const asked: string[] = [];
    const got = await allEvents('/events?unit=v1', async (where) => {
      asked.push(where);
      return pages[asked.length - 1] ?? page([], 5);
    });
    expect(got.map((row) => row.event.id)).toEqual(['3', '2', '1', '0']);
    expect(asked[0]).toBe('/events?unit=v1&page=1');
  });

  it('stops on an empty page', async () => {
    let asked = 0;
    const got = await allEvents('/events', async () => {
      asked += 1;
      return page([], 4);
    });
    expect([got, asked]).toEqual([[], 1]);
  });
});

describe('latch', () => {
  it('holds reloads asked while a request is out and makes one after the answer', () => {
    const fire = vi.fn();
    const gate = latch(fire);
    gate.reload();
    expect(fire).toHaveBeenCalledTimes(1);
    gate.sent();
    gate.reload();
    gate.reload();
    expect(fire).toHaveBeenCalledTimes(1);
    gate.answered();
    expect(fire).toHaveBeenCalledTimes(2);
    gate.sent();
    gate.answered();
    expect(fire).toHaveBeenCalledTimes(2);
  });

  it('forgets what was asked after a path that is gone', () => {
    const fire = vi.fn();
    const gate = latch(fire);
    gate.sent();
    gate.reload();
    gate.dropped();
    gate.sent();
    gate.answered();
    expect(fire).not.toHaveBeenCalled();
  });
});
