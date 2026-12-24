import { PLAIN_NOTIFYING } from '@routly/contract/plain';
import { act } from 'react';
import TestRenderer, { type ReactTestInstance } from 'react-test-renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { settings } from '@/mock/handle/settings';

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);

const put = vi.hoisted(() => vi.fn());
vi.mock('@/api', async (original) => ({
  ...(await original<typeof import('@/api')>()),
  useLoad: () => ({ data: settings, error: null, loading: false, reload: () => {} }),
  api: { put },
}));

vi.mock('@/app/push', () => ({
  pushSupported: () => false,
  startPush: async () => {},
  stopPush: async () => {},
  usePushing: () => false,
}));

vi.mock('@/domain/unitGroups', () => ({
  useUnitGroups: () => ({ groups: [], error: null, reload: () => {} }),
}));

vi.mock('@/components/ui/field/date', async (original) => {
  const React = await import('react');
  return {
    ...(await original<typeof import('@/components/ui/field/date')>()),
    TimeField: ({ value }: { value: string }) =>
      React.createElement('input', { readOnly: true, value, type: 'time' }),
  };
});

import { adoptNotifying, forgetNotifyingRow, setNotifying } from '@/app/notifying';
import { SETTLE_MS } from '@/app/settle';
import { m } from '@/paraglide/messages.js';
import { NotificationRows } from './Notifications';
import { QuietRow } from './notifying/quiet';

const starting = { ...PLAIN_NOTIFYING, desktop: true };
const night = { from: '22:00', to: '07:00', letCritical: true };

function textOf(node: ReactTestInstance): string {
  return node.children
    .map((child) => (typeof child === 'string' ? child : textOf(child as ReactTestInstance)))
    .join('');
}

function quietTrigger(renderer: TestRenderer.ReactTestRenderer): ReactTestInstance {
  const button = renderer.root
    .findByType(QuietRow)
    .findAllByType('button')
    .find((one) => one.props['aria-haspopup'] === 'dialog');
  if (!button) throw new Error('no quiet hours trigger');
  return button;
}

function rowText(renderer: TestRenderer.ReactTestRenderer): string {
  return textOf(quietTrigger(renderer));
}

async function openQuiet(renderer: TestRenderer.ReactTestRenderer): Promise<ReactTestInstance> {
  await act(async () => {
    quietTrigger(renderer).props.onClick();
  });
  const dialog = renderer.root.findByType('dialog');
  const toggle = dialog.findAllByType('input')[0];
  if (!toggle) throw new Error('no quiet switch');
  if (!toggle.props.checked) {
    await act(async () => {
      toggle.props.onChange({ currentTarget: { checked: true } });
    });
  }
  return renderer.root.findByType('dialog');
}

async function save(dialog: ReactTestInstance): Promise<void> {
  await act(async () => {
    dialog.findByType('form').props.onSubmit({ preventDefault: () => {} });
  });
}

const show = async (): Promise<TestRenderer.ReactTestRenderer> => {
  let renderer!: TestRenderer.ReactTestRenderer;
  await act(async () => {
    renderer = TestRenderer.create(<NotificationRows />);
  });
  return renderer;
};

afterEach(() => {
  forgetNotifyingRow();
  put.mockReset();
  vi.useRealTimers();
});

describe('quiet hours wait for the server', () => {
  it('keeps the dialog open with the entered hours and the row as stored when refused', async () => {
    adoptNotifying(starting);
    let refuse!: (failed: Error) => void;
    put.mockReturnValue(
      new Promise((_, reject) => {
        refuse = reject;
      }),
    );
    const renderer = await show();
    const dialog = await openQuiet(renderer);
    await save(dialog);

    expect(renderer.root.findByType('dialog').findAllByType('input')[0]?.props.checked).toBe(true);
    expect(rowText(renderer)).toContain(m.common_badge_off());
    expect(put).toHaveBeenCalledTimes(1);
    expect(put.mock.calls[0]?.[1]).toMatchObject({ ...starting, quiet: night });

    await act(async () => {
      refuse(new Error('Quiet hours are refused here.'));
      await Promise.resolve();
    });
    const still = renderer.root.findByType('dialog');
    expect(still.findAllByProps({ role: 'alert' })[0]).toBeDefined();
    expect(textOf(still)).toContain('Quiet hours are refused here.');
    expect(still.findAllByType('input')[0]?.props.checked).toBe(true);
    expect(rowText(renderer)).toContain(m.common_badge_off());
    expect(rowText(renderer)).not.toContain('22:00');
    await act(async () => renderer.unmount());
  });

  it('shows the new hours once the server accepts, and a fresh sign-in reads them back', async () => {
    adoptNotifying(starting);
    let accept!: () => void;
    put.mockReturnValue(
      new Promise<void>((resolve) => {
        accept = resolve;
      }),
    );
    const renderer = await show();
    const dialog = await openQuiet(renderer);
    await save(dialog);

    expect(renderer.root.findByType('dialog').findAllByType('input')[0]?.props.checked).toBe(true);
    expect(rowText(renderer)).toContain(m.common_badge_off());
    expect(put).toHaveBeenCalledTimes(1);

    await act(async () => {
      accept();
      await Promise.resolve();
    });
    expect(renderer.root.findAllByType('dialog')).toHaveLength(0);
    expect(rowText(renderer)).toContain('22:00–07:00');

    const saved = put.mock.calls[0]?.[1];
    await act(async () => {
      forgetNotifyingRow();
      adoptNotifying(saved as typeof PLAIN_NOTIFYING);
    });
    expect(rowText(renderer)).toContain('22:00–07:00');
    await act(async () => renderer.unmount());
  });

  it('sends the whole row again after the save so a choice made meanwhile is kept', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    adoptNotifying(starting);
    let accept!: () => void;
    const sent: unknown[] = [];
    put.mockImplementation((_path: string, body: unknown) => {
      sent.push(body);
      if (sent.length === 1) {
        return new Promise<void>((resolve) => {
          accept = resolve;
        });
      }
      return Promise.resolve({ ok: true });
    });
    const renderer = await show();
    const dialog = await openQuiet(renderer);
    await save(dialog);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ ...starting, quiet: night });

    await act(async () => setNotifying({ atLeast: 3 }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SETTLE_MS);
    });
    expect(sent).toHaveLength(2);
    expect(sent[1]).toMatchObject({ ...starting, atLeast: 3, quiet: null });

    await act(async () => {
      accept();
      await Promise.resolve();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SETTLE_MS);
    });
    expect(sent).toHaveLength(3);
    expect(sent[2]).toMatchObject({ ...starting, atLeast: 3, quiet: night });
    expect(rowText(renderer)).toContain('22:00–07:00');
    await act(async () => renderer.unmount());
  });
});
