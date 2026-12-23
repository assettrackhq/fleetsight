import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Media } from '@/api';
import { me } from '@/mock/fixtures/people';
import { StoryPanel } from './panel';

type Tabs = {
  value: string;
  onChange: (next: string) => void;
  tabs: { key: string; label: string; count?: number }[];
};

const state = vi.hoisted(() => ({
  params: new URLSearchParams(),
  set: vi.fn(),
  looked: null as { total: number } | null,
  tabs: undefined as Tabs | undefined,
}));

vi.mock('react-router-dom', async (actual) => ({
  ...(await actual<typeof import('react-router-dom')>()),
  useLocation: () => ({ state: null }),
  useSearchParams: () => [state.params, state.set],
}));
vi.mock('@/components/ui/panel', () => ({
  Panel: ({ children }: { children?: ReactNode }) => <>{children}</>,
}));
vi.mock('@/components/ui/tabs', () => ({
  LineTabs: (props: Tabs) => {
    state.tabs = props;
    return null;
  },
}));
vi.mock('@/components/domain/event', () => ({
  Footage: () => null,
  useEventClock: () => ({}),
  useMessages: () => [],
}));
vi.mock('@/components/domain/media/actions', () => ({
  useStoryActions: () => ({
    share: null,
    event: null,
    lock: null,
    drop: null,
    error: null,
    dialogs: null,
  }),
}));
vi.mock('@/components/domain/media/chips', () => ({
  EventChip: () => null,
  StoryChips: () => null,
  StoryWhen: () => null,
}));
vi.mock('@/components/domain/PaneTitle', () => ({ PaneTitle: () => null }));
vi.mock('@/components/domain/story-media', () => ({
  filesOf: () => [],
  spanOf: () => ({ from: 0, to: 0 }),
  storyIcon: () => null,
}));
vi.mock('@/components/domain/WhoLooked', () => ({
  useLooks: () => state.looked,
  WhoLooked: () => null,
}));
vi.mock('./comments', () => ({ StoryThread: () => null }));
vi.mock('./name', () => ({ StoryName: () => null }));
vi.mock('./timeline', () => ({ StoryTimeline: () => null }));

const item = { id: 'm1', kind: 'clip', status: 'ready', eventId: null } as unknown as Media;
const show = () =>
  renderToStaticMarkup(
    <StoryPanel item={item} unit={null} me={me} onClose={() => {}} onChanged={() => {}} />,
  );

beforeEach(() => {
  state.params = new URLSearchParams();
  state.tabs = undefined;
  state.looked = { total: 0 };
  state.set.mockReset();
  state.set.mockImplementation(
    (next: URLSearchParams | ((prev: URLSearchParams) => URLSearchParams)) => {
      state.params =
        typeof next === 'function'
          ? next(new URLSearchParams(state.params))
          : new URLSearchParams(next);
    },
  );
});

describe('StoryPanel URL tab', () => {
  it('reads the open tab from the address and defaults to comments', () => {
    state.params = new URLSearchParams('storyTab=activity');
    show();
    expect(state.tabs?.value).toBe('activity');

    state.params = new URLSearchParams('storyTab=looked');
    show();
    expect(state.tabs?.value).toBe('looked');

    state.params = new URLSearchParams();
    show();
    expect(state.tabs?.value).toBe('comments');
  });

  it('writes a picked tab to the address and keeps comments out of the URL', () => {
    state.params = new URLSearchParams('page=4');
    show();
    expect(state.tabs?.value).toBe('comments');

    state.tabs?.onChange('activity');
    expect(state.params.get('storyTab')).toBe('activity');
    expect(state.params.get('page')).toBeNull();
    show();
    expect(state.tabs?.value).toBe('activity');

    state.tabs?.onChange('comments');
    expect(state.params.has('storyTab')).toBe(false);
    show();
    expect(state.tabs?.value).toBe('comments');
  });

  it('ignores the looked tab when the role may not read the audit', () => {
    state.looked = null;
    state.params = new URLSearchParams('storyTab=looked');
    show();
    expect(state.tabs?.value).toBe('comments');
    expect(state.tabs?.tabs.map((t) => t.key)).toEqual(['comments', 'activity']);
  });
});
