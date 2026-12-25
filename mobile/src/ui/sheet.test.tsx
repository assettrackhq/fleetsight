import { act, type ReactNode } from 'react';
import { create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const native = vi.hoisted(() => ({
  action: vi.fn(),
  alert: vi.fn(),
  platform: 'android',
}));
const elements = vi.hoisted(() => ({
  Modal: ({ children }: { children?: ReactNode }) => children,
  ScrollView: ({ children }: { children?: ReactNode }) => children,
}));

vi.hoisted(() => Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true }));
vi.mock('react-native', () => ({
  ActionSheetIOS: { showActionSheetWithOptions: native.action },
  Alert: { alert: native.alert },
  Modal: elements.Modal,
  Platform: {
    get OS() {
      return native.platform;
    },
  },
  Pressable: 'pressable',
  ScrollView: elements.ScrollView,
  View: 'view',
}));
vi.mock('@/lib/feel', () => ({ feel: { tap: vi.fn() } }));
vi.mock('@/theme', () => ({
  GUTTER: 16,
  RADIUS: { lg: 16 },
  SPACE: { md: 12 },
  useTheme: () => ({ c: { background: 'background' } }),
}));
vi.mock('./controls', () => ({ Button: () => null }));
vi.mock('./rows', () => ({
  Group: ({ children }: { children: ReactNode }) => <>{children}</>,
  ListRow: () => null,
}));

import { Button } from './controls';
import { ListRow } from './rows';
import { ask, type Pick, SheetHost } from './sheet';

let host: ReactTestRenderer | undefined;

const mount = () => {
  act(() => {
    host = create(<SheetHost />);
  });
};
const show = (title: string, picks: Pick[], then: (at: number | null) => void, message?: string) =>
  act(() => ask(title, picks, then, message));
const modals = () => host?.root.findAllByType(elements.Modal) ?? [];
const rows = () => host?.root.findAllByType(ListRow) ?? [];
const cancel = () => host?.root.findByType(Button);

beforeEach(() => {
  native.platform = 'android';
  vi.clearAllMocks();
  mount();
});
afterEach(() => {
  if (host) act(() => host?.unmount());
  host = undefined;
});

describe('hosted Android choices', () => {
  it('scrolls every choice, answers with the last index once, and never claims an Alert', () => {
    const then = vi.fn();
    const picks = Array.from({ length: 20 }, (_, at) => ({ label: `Choice ${at + 1}` }));
    show('Assign event', picks, then, 'Every person remains reachable');
    expect(native.alert).not.toHaveBeenCalled();
    expect(modals()).toHaveLength(1);
    expect(host?.root.findAllByType(elements.ScrollView)).toHaveLength(1);
    expect(rows().map((row) => row.props.title)).toEqual(picks.map((pick) => pick.label));
    const last = rows().at(-1);
    const stale = last?.props.onPress;
    act(() => stale?.());
    expect(then).toHaveBeenCalledOnce();
    expect(then).toHaveBeenCalledWith(19);
    expect(modals()).toHaveLength(0);
    stale?.();
    expect(then).toHaveBeenCalledOnce();
  });

  it('keeps explicit Cancel reachable and clears the host before answering null', () => {
    const then = vi.fn();
    show('Filter', [{ label: 'Any' }, { label: 'Critical' }], then);
    const stale = cancel()?.props.onPress;
    act(() => stale?.());
    expect(then).toHaveBeenCalledExactlyOnceWith(null);
    expect(modals()).toHaveLength(0);
    stale?.();
    expect(then).toHaveBeenCalledOnce();
  });

  it.each(['back', 'outside'])('dismisses without a write on Android %s', (where) => {
    const then = vi.fn();
    show('State', [{ label: 'In progress' }, { label: 'Done', destructive: true }], then);
    const dismiss =
      where === 'back'
        ? modals()[0]?.props.onRequestClose
        : host?.root.findByProps({ testID: 'sheet-dismiss' }).props.onPress;
    expect(dismiss).toBeTypeOf('function');
    act(() => dismiss?.());
    expect(then).toHaveBeenCalledExactlyOnceWith(null);
    expect(modals()).toHaveLength(0);
  });

  it('keeps destructive tone and ignores a stale row after a nested ask', () => {
    const nested = vi.fn();
    const first = vi.fn(() =>
      ask('Nested', [{ label: 'Same' }, { label: 'Same' }], nested, 'New request'),
    );
    show('Remove', [{ label: 'Delete', destructive: true }, { label: 'Keep' }], first);
    const staleRow = rows()[0];
    const stale = staleRow?.props.onPress;
    expect(staleRow?.props.tone).toBe('danger');
    act(() => stale?.());
    expect(first).toHaveBeenCalledExactlyOnceWith(0);
    expect(rows().map((row) => row.props.title)).toEqual(['Same', 'Same']);
    act(() => stale?.());
    expect(first).toHaveBeenCalledOnce();
    expect(nested).not.toHaveBeenCalled();
    act(() => rows()[1]?.props.onPress());
    expect(nested).toHaveBeenCalledExactlyOnceWith(1);
    expect(modals()).toHaveLength(0);
  });

  it('makes retained rows inert after unmount and starts the next host empty', () => {
    const then = vi.fn();
    show('Assignee', [{ label: 'Ada' }], then);
    const stale = rows()[0]?.props.onPress;
    act(() => host?.unmount());
    host = undefined;
    stale?.();
    expect(then).not.toHaveBeenCalled();
    mount();
    expect(modals()).toHaveLength(0);
  });
});

describe('native iOS choices', () => {
  it('preserves ActionSheet indices, title, message, Cancel and destructive behavior', () => {
    native.platform = 'ios';
    const then = vi.fn();
    show(
      'Review',
      [{ label: 'In progress' }, { label: 'Reject', destructive: true }, { label: 'Done' }],
      then,
      'Currently pending',
    );
    expect(native.alert).not.toHaveBeenCalled();
    expect(modals()).toHaveLength(0);
    expect(native.action).toHaveBeenCalledOnce();
    expect(native.action.mock.calls[0]?.[0]).toEqual({
      title: 'Review',
      message: 'Currently pending',
      options: ['In progress', 'Reject', 'Done', 'Cancel'],
      cancelButtonIndex: 3,
      destructiveButtonIndex: 1,
    });
    native.action.mock.calls[0]?.[1](3);
    expect(then).toHaveBeenCalledExactlyOnceWith(null);
    show('Review', [{ label: 'Done' }], then);
    expect(native.action.mock.calls[1]?.[0].destructiveButtonIndex).toBeUndefined();
    native.action.mock.calls[1]?.[1](0);
    expect(then).toHaveBeenNthCalledWith(2, 0);
  });
});
