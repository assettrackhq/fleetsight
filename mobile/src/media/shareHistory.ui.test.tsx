import type { ReactNode } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ShareLink, Shares } from '@/api/schema';
import { LIMITS } from '@/config/limits';
import { dateTime } from '@/lib/format';
import { Shared } from '../../app/(app)/(videos)/videos';

type Reading = {
  data: Shares | null;
  error: string | null;
  loading: boolean;
  pending: boolean;
  reload: ReturnType<typeof vi.fn>;
};
type Row = {
  title: string;
  subtitle?: string;
  onPress?: () => void;
  chevron?: boolean;
};
type Choice = { label: string; onPress?: () => void; destructive?: boolean };

const native = vi.hoisted(() => ({
  reading: null as unknown as Reading,
  allowed: true,
  sendError: null as string | null,
  send: vi.fn(),
  asks: [] as Array<{
    title: string;
    choices: Choice[];
    choose: (at: number | null) => void;
    note?: string;
  }>,
  rows: [] as Row[],
  buttons: [] as Array<{ label: string; onPress: () => void }>,
  notes: [] as Array<string | undefined>,
}));
const reading = (data: Shares | null, overrides: Partial<Reading> = {}): Reading => ({
  data,
  error: null,
  loading: false,
  pending: false,
  reload: vi.fn(),
  ...overrides,
});

vi.mock('expo-router', () => ({ Stack: { Screen: () => null } }));
vi.mock('@/api/hooks', () => ({
  usePoll: (path: string) =>
    path === '/v1/media/shares' ? native.reading : reading(null, { loading: false }),
  useSend: () => ({ send: native.send, busy: false, error: native.sendError }),
}));
vi.mock('@/api/access', () => ({
  useAccess: () => ({
    loading: false,
    error: null,
    answer: { role: native.allowed ? 'operator' : 'viewer', allowed: [] },
    can: (action: string) => action === 'media.share' && native.allowed,
  }),
  accessDecision: (access: { can: (action: string) => boolean }, action: string) =>
    access.can(action)
      ? { state: 'ready', message: null }
      : { state: 'denied', message: `This screen needs ${action}.` },
}));
vi.mock('@/api/session', () => ({ useSession: () => ({ readerTimezone: 'UTC' }) }));
vi.mock('@/lib/debounced', () => ({ useDebounced: (value: string) => value }));
vi.mock('@/lib/feel', () => ({
  feel: { done: vi.fn(), refused: vi.fn(), select: vi.fn(), tap: vi.fn() },
}));
vi.mock('@/flows/go', () => ({ go: () => vi.fn() }));
vi.mock('react-native', () => ({
  FlatList: () => null,
  RefreshControl: () => null,
  ScrollView: () => null,
  View: () => null,
}));
vi.mock('@/theme', () => ({
  GUTTER: 16,
  SPACE: { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 },
  useTheme: () => ({ c: { card: 'white' } }),
}));
vi.mock('@/ui', () => ({
  ask: (title: string, choices: Choice[], choose: (at: number | null) => void, note?: string) => {
    native.asks.push({ title, choices, choose, note });
  },
  Busy: () => null,
  Button: (props: { label: string; onPress: () => void }) => {
    native.buttons.push(props);
    return <button type="button">{props.label}</button>;
  },
  Empty: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  Group: ({ note, children }: { note?: string; children?: ReactNode }) => {
    native.notes.push(note);
    return <div>{children}</div>;
  },
  Icon: () => null,
  ListRow: (props: Row) => {
    native.rows.push(props);
    return <div>{props.subtitle}</div>;
  },
  Pill: () => null,
  Refusal: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  RowDivider: () => null,
  Search: () => null,
  Segments: () => null,
  Tap: () => null,
}));

const link = (
  id: string,
  mediaName: string,
  expiresAt: string,
  opens: number,
  revokedAt: string | null = null,
): ShareLink => ({
  id,
  token: `token-${id}`,
  mediaId: `media-${id}`,
  mediaIds: [`media-${id}`],
  mediaName,
  createdBy: 'Operator',
  createdAt: '2026-01-01T00:00:00Z',
  expiresAt,
  revokedAt,
  opens,
});
const live = link('live', 'Live link', '2999-01-02T03:04:05Z', 2);
const expired = link('expired', 'Expired link', '2000-01-02T03:04:05Z', 3);
const revoked = link('revoked', 'Revoked link', '2999-01-04T05:06:07Z', 5, '2000-01-03T04:05:06Z');
const answer = (
  links: ShareLink[] = [live, expired, revoked],
  overrides: Partial<Shares> = {},
): Shares => ({
  links,
  total: LIMITS.pageSize + 1,
  page: 1,
  pageSize: LIMITS.pageSize,
  active: 7,
  ...overrides,
});

let screen: ReactTestRenderer | undefined;
const mount = async () => {
  await act(async () => {
    screen = create(<Shared />);
  });
};
const markup = () => JSON.stringify(screen?.toJSON());

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  native.reading = reading(answer());
  native.allowed = true;
  native.sendError = null;
  native.send.mockResolvedValue({ ok: true });
  native.asks = [];
  native.rows = [];
  native.buttons = [];
  native.notes = [];
  vi.clearAllMocks();
});
afterEach(async () => {
  if (screen) await act(async () => screen?.unmount());
  screen = undefined;
  vi.unstubAllGlobals();
});

describe('shared video history', () => {
  it('keeps revoked and expired links in chronological order with opens and server totals', async () => {
    await mount();
    const links = native.rows.filter((row) => row.title.endsWith('link'));
    expect(links.map((row) => row.title)).toEqual(['Live link', 'Expired link', 'Revoked link']);
    expect(links.map((row) => row.subtitle)).toEqual([
      `Open until ${dateTime(live.expiresAt, 'UTC')} · opened 2×`,
      `Expired ${dateTime(expired.expiresAt, 'UTC')} · opened 3×`,
      `Revoked ${dateTime(revoked.revokedAt!, 'UTC')} · opened 5×`,
    ]);
    expect(native.rows.some((row) => row.title === '7 active of 26 links ever made')).toBe(true);
    expect(native.notes).toContain(
      "A link's password is shown once when it is made. If it is lost, it cannot be recovered. Revoked and expired links stay in this history.",
    );
    expect(native.buttons.some((button) => button.label === 'Load more')).toBe(true);
    expect(native.rows.find((row) => row.title === 'Live link')?.onPress).toBeDefined();
    expect(native.rows.find((row) => row.title === 'Expired link')?.onPress).toBeUndefined();
    expect(native.rows.find((row) => row.title === 'Revoked link')?.onPress).toBeUndefined();
  });

  it('asks to revoke only an active link, then retains the row returned as revoked', async () => {
    await mount();
    await act(async () => native.rows.find((row) => row.title === 'Live link')?.onPress?.());
    expect(native.asks.at(-1)).toMatchObject({
      title: 'Live link',
      choices: [{ label: 'Revoke the link', destructive: true }],
      note: 'Whoever has it can no longer watch.',
    });
    const initial = native.reading;
    native.reading = reading({
      ...answer([{ ...live, revokedAt: '2026-01-02T00:00:00Z' }], { active: 0 }),
      total: 1,
    });
    await act(async () => native.asks.at(-1)?.choose(0));
    expect(native.send).toHaveBeenCalledExactlyOnceWith({ params: { id: 'live' } });
    expect(initial.reload).toHaveBeenCalledOnce();
    await act(async () => {
      screen?.update(<Shared />);
    });
    const after = native.rows.filter((row) => row.title === 'Live link').at(-1);
    expect(after?.subtitle).toContain('Revoked');
    expect(after?.subtitle).toContain('opened 2×');
    expect(after?.onPress).toBeUndefined();
    expect(native.rows.some((row) => row.title === '0 active of 1 link ever made')).toBe(true);
  });

  it('gives a user without media.share no revoke control or write', async () => {
    native.allowed = false;
    await mount();
    expect(native.rows.find((row) => row.title === 'Live link')?.onPress).toBeUndefined();
    expect(native.send).not.toHaveBeenCalled();
    expect(native.asks).toHaveLength(0);
  });

  it('keeps previously read history beside a failed poll', async () => {
    await mount();
    native.reading = reading(answer(), { error: 'Install offline' });
    await act(async () => {
      screen?.update(<Shared />);
    });
    expect(markup()).toContain('Install offline');
    expect(native.rows.map((row) => row.title)).toEqual(
      expect.arrayContaining(['Live link', 'Expired link', 'Revoked link']),
    );
    expect(native.rows.some((row) => row.title === '7 active of 26 links ever made')).toBe(true);
  });

  it('keeps a failed revoke visible beside the original link', async () => {
    native.send.mockResolvedValue(null);
    native.sendError = 'Your role does not allow media.share.';
    await mount();
    await act(async () => native.rows.find((row) => row.title === 'Live link')?.onPress?.());
    await act(async () => native.asks.at(-1)?.choose(0));
    expect(native.send).toHaveBeenCalledOnce();
    expect(native.reading.reload).not.toHaveBeenCalled();
    expect(markup()).toContain('Your role does not allow media.share.');
    expect(native.rows.some((row) => row.title === 'Live link')).toBe(true);
  });
});
