// Result states and the clip handoff, with only the native component and network boundaries stubbed.

import { act } from 'react';
import { create, type ReactTestRenderer } from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/api/client';
import { fixtureUnit } from '@/api/navigation.fixture';
import { PassageResults, PassRow } from './PassageResults';
import type { usePassage } from './passageState';

vi.hoisted(() => Object.assign(globalThis, { __DEV__: false, IS_REACT_ACT_ENVIRONMENT: true }));
const probe = vi.hoisted(() => ({
  pull: vi.fn(),
  navigate: vi.fn(),
  allowed: true,
  asked: false,
  actions: [] as string[],
}));
vi.mock('@/api/access', () => ({
  useAccess: () => ({
    can: (action: string) => {
      probe.actions.push(action);
      return action === 'sd.request' && probe.allowed;
    },
  }),
}));
vi.mock('@/flows/go', () => ({ go: (href: unknown) => () => probe.navigate(href) }));
vi.mock('@/media', () => ({
  PULL_LANDS: 'The clip lands under Videos › Pulled.',
  usePullClip: () => ({ pull: probe.pull, asked: probe.asked, busy: false, error: null }),
}));
vi.mock('react-native', () => ({ View: 'View', Pressable: 'Pressable', Text: 'Text' }));
vi.mock('@/ui', async () => {
  const { createElement } = await import('react');
  const { Pressable, Text, View } = await import('react-native');
  const box = (name: string) =>
    Object.assign(
      ({ children, ...props }: { children?: React.ReactNode; onPress?: () => void }) =>
        createElement(
          name === 'Button' || name === 'ListRow' ? Pressable : View,
          {
            ...props,
            accessibilityLabel: (props as Record<string, unknown>).accessibilityLabel as
              | string
              | undefined,
          },
          createElement(
            Text,
            {},
            ((props as Record<string, unknown>).label ??
              (props as Record<string, unknown>).title) as React.ReactNode,
          ),
          (props as Record<string, unknown>).subtitle
            ? createElement(
                Text,
                {},
                (props as Record<string, unknown>).subtitle as React.ReactNode,
              )
            : null,
          children,
        ),
      { displayName: name },
    );
  return {
    Busy: box('Busy'),
    Button: box('Button'),
    Empty: (props: { children: React.ReactNode }) => createElement(Text, {}, props.children),
    Group: box('Group'),
    Inset: box('Inset'),
    ListRow: box('ListRow'),
    Refusal: (props: { children?: React.ReactNode }) =>
      props.children ? createElement(Text, {}, props.children) : null,
    Txt: (props: { children: React.ReactNode }) => createElement(Text, {}, props.children),
    unitTitle: (unit: { name: string }) => unit.name,
  };
});

const unit = {
  ...fixtureUnit(1),
  channels: [
    { name: 'Front', on: true },
    { name: 'Rear', on: true },
  ],
};
const pass = {
  vehicleId: 'fixture-1',
  at: '2026-03-29T06:00:00.000Z',
  metres: 1250,
  position: { speed: 48 },
};
const units = { speed: 'kmh', distance: 'km', volume: 'l', temperature: 'c' } as const;
let tree: ReactTestRenderer | undefined;
beforeEach(() => {
  probe.pull.mockReset().mockResolvedValue({ id: 'pull-1' });
  probe.navigate.mockReset();
  probe.allowed = true;
  probe.asked = false;
  probe.actions = [];
});
async function render(row: React.ReactElement) {
  await act(async () => {
    tree = create(row);
  });
}
async function close() {
  await act(async () => tree?.unmount());
}
const text = () => JSON.stringify(tree!.toJSON());
const read = (extra: object) => ({
  data: null,
  error: null,
  cause: null,
  loading: false,
  pending: false,
  reload: vi.fn(),
  ...extra,
});
const question = {
  lat: 1,
  lon: 2,
  radiusM: 250,
  from: '2026-03-29T05:30:00Z',
  to: '2026-03-29T06:30:00Z',
};
function findWith(extra: object): ReturnType<typeof usePassage> {
  return {
    question,
    current: { passes: [pass] },
    read: read({ data: { passes: [pass] } }),
    units: read({ data: { vehicles: [unit] } }),
    measurement: units,
    readerTimezone: 'Europe/Berlin',
    ...extra,
  } as unknown as ReturnType<typeof usePassage>;
}

describe('passage result presentation', () => {
  it('shows the timestamp, distance and speed returned by the install', async () => {
    await render(<PassageResults find={findWith({})} />);
    expect(text()).toContain('1.3 km');
    expect(text()).toContain('48 km/h');
    expect(text()).toContain('Evidence vehicle 1');
    expect(text()).toContain('08:00');
    await close();
  });

  it.each([
    ['cancelled', { question: null, cancelled: true }, 'Search cancelled'],
    ['empty', { current: { passes: [] } }, 'Nobody came'],
    [
      'invalid',
      {
        current: null,
        read: read({
          error: 'BAD_REQUEST',
          cause: new ApiError(400, 'that place has no position'),
        }),
      },
      'refused this place',
    ],
    [
      'offline',
      { current: null, read: read({ error: 'network', cause: new ApiError(0, 'offline') }) },
      'could not be reached',
    ],
  ])('keeps the %s state distinct', async (_state, extra, expected) => {
    await render(<PassageResults find={findWith(extra)} />);
    expect(text()).toContain(expected);
    await close();
  });

  it('asks the real card channels for a window around the pass and provides a Pulled destination', async () => {
    await render(<PassRow unit={unit} pass={pass} units={units} zone="Europe/Berlin" />);
    await act(async () => tree!.root.findByProps({ label: 'Get clip' }).props.onPress());
    expect(probe.pull).toHaveBeenCalledWith({
      vehicleId: 'fixture-1',
      channels: [1, 2],
      from: '2026-03-29T05:59:30.000Z',
      to: '2026-03-29T06:00:30.000Z',
    });
    await close();
    probe.asked = true;
    await render(<PassageResults find={findWith({})} />);
    await act(async () => tree!.root.findByProps({ label: 'Open pulled clips' }).props.onPress());
    expect(probe.navigate).toHaveBeenCalledWith({
      pathname: '/videos',
      params: { shelf: 'pulled' },
    });
    await close();
  });

  it('repeats the displayed failed question through the shared loader', async () => {
    const reload = vi.fn();
    await render(
      <PassageResults
        find={findWith({
          current: null,
          retry: reload,
          read: read({ error: 'Position', cause: new ApiError(400, 'invalid') }),
        })}
      />,
    );
    await act(async () =>
      tree!.root
        .findAll(
          (node) =>
            node.props.label === 'Try this search again' &&
            typeof node.props.onPress === 'function',
        )[0]
        ?.props.onPress(),
    );
    expect(reload).toHaveBeenCalledTimes(1);
    await close();
  });

  it('offers no SD request without permission, even when the unit has a usable camera', async () => {
    probe.allowed = false;
    await render(<PassRow unit={unit} pass={pass} units={units} />);
    expect(tree!.root.findAllByProps({ label: 'Get clip' })).toHaveLength(0);
    expect(probe.pull).not.toHaveBeenCalled();
    expect(probe.actions).toContain('sd.request');
    await close();
  });
});
