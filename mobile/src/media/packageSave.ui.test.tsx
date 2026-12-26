import { createElement, type ReactNode } from 'react';
import { act, create } from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/api/client';
import { LINKED_FILE } from './media.fixtures';
import { PackageSave } from './packageSave';

const native = vi.hoisted(() => ({
  prepare: vi.fn(),
  lost: vi.fn(),
}));
vi.mock('@/api/session', () => ({
  useSession: () => ({ base: 'https://fleet.example.com', lost: native.lost }),
}));
vi.mock('@/lib/feel', () => ({ feel: { refused: vi.fn() } }));
vi.mock('react-native', () => ({
  Platform: { OS: 'ios', select: ({ ios }: { ios: unknown }) => ios },
  StyleSheet: { hairlineWidth: 0.5 },
  useColorScheme: () => 'light',
}));
vi.mock('expo-file-system', () => ({ File: vi.fn(), Paths: { cache: {} } }));
vi.mock('expo-sharing', () => ({ isAvailableAsync: vi.fn(), shareAsync: vi.fn() }));
vi.mock('@/lib/format', () => ({ bytes: (count: number) => `${count} B` }));
vi.mock('@/theme', () => ({ GUTTER: 16, SPACE: { sm: 8 } }));
vi.mock('./package', () => ({
  preparePackage: native.prepare,
  packageFailure: (reason: unknown) =>
    `${reason instanceof Error ? reason.message : String(reason)} Nothing was saved or shared.`,
}));
vi.mock('@/ui', () => ({
  Group: ({ children, note }: { children: ReactNode; note: string }) =>
    createElement('group', { note }, children),
  ListRow: ({
    title,
    subtitle,
    onPress,
  }: {
    title: string;
    subtitle?: string;
    onPress?: () => void;
  }) => createElement('button', { type: 'button', onPress }, title, subtitle),
  Refusal: ({ children }: { children: ReactNode }) => createElement('refusal', null, children),
  Txt: ({ children }: { children: ReactNode }) => createElement('outcome', null, children),
}));

const mount = async () => {
  let screen: ReturnType<typeof create>;
  await act(async () => {
    screen = create(<PackageSave file={LINKED_FILE} />);
  });
  return screen!;
};

const press = (screen: ReturnType<typeof create>) => {
  act(() => {
    screen.root.findByType('button').props.onPress();
  });
};

beforeEach(() => {
  native.prepare.mockReset();
  native.lost.mockReset();
});

describe('package save control', () => {
  it('uses the current selection and reports only sheet handoff after a return to the app', async () => {
    let openSheet!: () => void;
    let settle!: (received: number) => void;
    native.prepare.mockImplementation((_base, _id, _signal, _progress, handoff: () => void) => {
      openSheet = handoff;
      return new Promise<number>((resolve) => {
        settle = resolve;
      });
    });
    const screen = await mount();
    press(screen);
    await vi.waitFor(() => expect(native.prepare).toHaveBeenCalledOnce());
    expect(native.prepare).toHaveBeenCalledWith(
      'https://fleet.example.com',
      LINKED_FILE.id,
      expect.any(AbortSignal),
      expect.any(Function),
      expect.any(Function),
    );
    await act(async () => openSheet());
    expect(JSON.stringify(screen.toJSON())).toContain('Save or share package in the system sheet');
    await act(async () => settle(1234));
    const markup = JSON.stringify(screen.toJSON());
    expect(markup).toContain('The whole 1234 B archive reached the system save/share sheet');
    expect(markup).toContain('does not tell Routly whether a copy was saved or shared');
    expect(markup).not.toContain('Archive saved');
    expect(markup).not.toContain('Package saved');
  });

  it('ends the session on 401, keeps the selected id, and shows no positive outcome', async () => {
    native.prepare.mockRejectedValue(new ApiError(401, 'Not signed in'));
    const screen = await mount();
    press(screen);
    await vi.waitFor(() => expect(native.lost).toHaveBeenCalledOnce());
    expect(native.lost).toHaveBeenCalledOnce();
    expect(native.prepare.mock.calls[0]?.[1]).toBe(LINKED_FILE.id);
    const markup = JSON.stringify(screen.toJSON());
    expect(markup).toContain('Not signed in Nothing was saved or shared.');
    expect(markup).not.toContain('reached the system save/share sheet');
    expect(markup).toContain('Save evidence package');
  });
});
