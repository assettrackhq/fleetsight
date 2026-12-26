// Real Pulled composition: selection, page identity, retained rows, and an absent playback target.
import { createElement, type ReactNode } from 'react';
import { act, create } from 'react-test-renderer';
import { expect, it, vi } from 'vitest';
import type { SdRequest, Units } from '@/api/schema';
import { LIMITS } from '@/config/limits';
import { Pulled } from '../../app/(app)/(videos)/Pulled';

vi.hoisted(() => Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true }));
const probe = vi.hoisted(() => ({
  polls: [] as { path: string; options?: { query?: unknown } }[],
  rows: [] as { title?: string; subtitle?: string; onPress?: () => void }[],
  ask: vi.fn(),
}));
const unit = (id: string, name: string) => ({ id, name, plate: name }) as Units['vehicles'][number];
const request: Pick<
  SdRequest,
  | 'id'
  | 'vehicleId'
  | 'vehicleName'
  | 'from'
  | 'to'
  | 'channels'
  | 'status'
  | 'error'
  | 'mediaIds'
  | 'progress'
> = {
  id: 'pull-1',
  vehicleName: 'Pulled van',
  vehicleId: 'unit-1',
  from: '2026-12-24T10:00:00Z',
  to: '2026-12-24T10:05:00Z',
  channels: [1],
  status: 'done',
  error: null,
  mediaIds: [],
  progress: 1,
};
const reading = (data: unknown = null) => ({
  data,
  error: null,
  loading: false,
  pending: false,
  reload: vi.fn(),
});
const pullAnswers = new Map<string, ReturnType<typeof reading>>();
const pullReading = (options?: { query?: unknown }) => {
  const key = JSON.stringify(options?.query);
  if (!pullAnswers.has(key)) {
    pullAnswers.set(
      key,
      reading({ requests: [request], page: 1, pageSize: LIMITS.pageSize, total: 1 }),
    );
  }
  return pullAnswers.get(key)!;
};
vi.mock('@/api/hooks', () => ({
  usePoll: (path: string, options?: { query?: unknown }) => {
    probe.polls.push({ path, options });
    return path === '/v1/sd/requests'
      ? pullReading(options)
      : reading(
          path === '/v1/vehicles'
            ? { vehicles: [unit('unit-1', 'Van One'), unit('unit-2', 'Van Two')] }
            : { groups: [] },
        );
  },
  useSend: () => ({ send: vi.fn(), error: null }),
}));
vi.mock('@/api/session', () => ({ useSession: () => ({ readerTimezone: 'UTC' }) }));
vi.mock('@/flows/go', () => ({ go: vi.fn() }));
vi.mock('@/lib/format', () => ({
  dateTime: (value: string) => value,
  time: (value: string) => value,
}));
vi.mock('@/lib/feel', () => ({ feel: { refused: vi.fn(), done: vi.fn() } }));
vi.mock('@/ui', () => ({
  Group: ({ children }: { children?: ReactNode }) => createElement('section', null, children),
  ListRow: (props: { title?: string; onPress?: () => void }) => {
    probe.rows.push(props);
    return createElement('row', null, props.title);
  },
  Refusal: () => null,
  Busy: () => null,
  Button: () => null,
  Empty: () => null,
  ask: probe.ask,
}));

it('uses an actual unit id in a new page-one query and does not offer absent media', async () => {
  await act(async () => {
    create(<Pulled />);
  });
  expect(probe.polls.find((poll) => poll.path === '/v1/sd/requests')?.options?.query).toEqual({
    page: '1',
    pageSize: String(LIMITS.pageSize),
  });

  const selected = probe.rows.find((row) => row.title === 'Van Two');
  probe.polls = [];
  await act(async () => selected?.onPress?.());
  expect(probe.polls.find((poll) => poll.path === '/v1/sd/requests')?.options?.query).toEqual({
    units: 'unit-2',
    page: '1',
    pageSize: String(LIMITS.pageSize),
  });

  const pulled = probe.rows.filter((row) => row.title === 'Pulled van').at(-1);
  expect(pulled).toBeDefined();
  await act(async () => pulled?.onPress?.());
  expect(probe.ask).toHaveBeenCalledWith(
    'Pulled van',
    [expect.objectContaining({ label: 'Remove from the list' })],
    expect.any(Function),
    'No stored media is attached yet; this pull cannot be watched.',
  );
});
