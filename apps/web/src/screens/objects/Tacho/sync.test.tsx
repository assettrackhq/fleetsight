// Sync now starts the import and the dialog waits for the next state that carries its new result.
import { act, type ReactNode } from 'react';
import TestRenderer from 'react-test-renderer';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { say, type TachoSyncState, useReceipt } from '@/api';
import { POLL_MS } from '@/api/rhythm';
import { at } from '@/format';
import { SyncDialog } from './sync';

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);

vi.mock('@/components/ui/modal', () => ({
  Modal: ({ children, footer }: { children: ReactNode; footer: ReactNode }) => (
    <div>
      {children}
      {footer}
    </div>
  ),
}));

const OLD = '2026-12-01T08:00:00.000Z';
const NEW = '2026-12-01T09:00:00.000Z';

const before: TachoSyncState = {
  configured: true,
  company: { id: 'company-1', name: 'Haulage' },
  canStore: true,
  checkpoint: null,
  lastRunAt: OLD,
  lastError: null,
  imported: 2,
};

const finished: TachoSyncState = {
  ...before,
  lastRunAt: NEW,
  lastError: 'vu files: timed out',
  imported: 7,
};

const answer = (body: unknown) =>
  ({
    ok: true,
    status: 200,
    statusText: 'OK',
    text: async () => JSON.stringify(body),
  }) as Response;

const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
};

const textOf = (node: TestRenderer.ReactTestInstance): string =>
  node.children.map((child) => (typeof child === 'string' ? child : textOf(child))).join('');

const flush = async () => {
  for (let i = 0; i < 12; i += 1) await Promise.resolve();
};

const page = {
  visibilityState: 'visible' as DocumentVisibilityState,
  addEventListener: vi.fn(),
  removeEventListener: vi.fn(),
};

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(OLD) });
  vi.stubGlobal('document', page);
  page.addEventListener.mockClear();
  page.removeEventListener.mockClear();
  say(null);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  say(null);
});

function ReceiptText() {
  const said = useReceipt();
  return <i>{said?.text ?? ''}</i>;
}

it('waits for a deferred import to end before showing its result and reloading files', async () => {
  let gets = 0;
  let holdNext = false;
  let held: ReturnType<typeof deferred<Response>> | null = null;
  const calls: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input);
      const method = init?.method ?? 'GET';
      calls.push(`${method} ${path}`);
      if (path === '/v1/tacho/sync' && method === 'GET') {
        gets += 1;
        if (holdNext) {
          holdNext = false;
          held = deferred<Response>();
          return held.promise;
        }
        return Promise.resolve(answer(gets === 1 ? before : finished));
      }
      if (path === '/v1/tacho/sync/run' && method === 'POST') {
        return Promise.resolve(answer(before));
      }
      return Promise.reject(new Error(`unexpected ${method} ${path}`));
    }),
  );

  const onImported = vi.fn();
  let renderer!: TestRenderer.ReactTestRenderer;
  await act(async () => {
    renderer = TestRenderer.create(
      <>
        <SyncDialog onClose={() => {}} onImported={onImported} />
        <ReceiptText />
      </>,
    );
    await flush();
  });

  const shown = () => JSON.stringify(renderer.toJSON());
  const button = (label: string) => {
    const found = renderer.root.findAllByType('button').find((node) => textOf(node) === label);
    if (!found) throw new Error(`no button labelled ${label}`);
    return found;
  };

  expect(shown()).toContain(`Last import ${at(OLD)}`);
  expect(shown()).toContain('2 files imported');
  expect(shown()).not.toContain('Import finished');

  await act(async () => {
    button('Import now').props.onClick();
    await flush();
  });

  expect(calls.filter((call) => call === 'POST /v1/tacho/sync/run')).toHaveLength(1);
  expect(shown()).toContain('Import started');
  expect(shown()).not.toContain('Import finished');
  expect(button('Working…').props.disabled).toBe(true);
  expect(onImported).not.toHaveBeenCalled();

  holdNext = true;
  await act(async () => {
    await vi.advanceTimersByTimeAsync(POLL_MS.live);
  });

  expect(gets).toBe(2);
  expect(held).not.toBeNull();
  expect(shown()).toContain(`Last import ${at(OLD)}`);
  expect(shown()).not.toContain(at(NEW));
  expect(shown()).not.toContain('7 files imported');
  expect(shown()).not.toContain('vu files: timed out');
  expect(shown()).not.toContain('Import finished');
  expect(onImported).not.toHaveBeenCalled();

  await act(async () => {
    held?.resolve(answer(finished));
    await flush();
  });

  expect(onImported).toHaveBeenCalledTimes(1);
  expect(shown()).toContain('Import finished');
  expect(shown()).toContain(`Last import ${at(NEW)}`);
  expect(shown()).toContain('7 files imported');
  expect(shown()).toContain('vu files: timed out');
  expect(shown()).not.toContain(`Last import ${at(OLD)}`);
  expect(button('Import now').props.disabled).toBeFalsy();

  const answered = calls.length;
  await act(async () => {
    await vi.advanceTimersByTimeAsync(POLL_MS.live * 3);
  });
  expect(calls.length).toBe(answered);
  expect(page.removeEventListener).toHaveBeenCalledWith('visibilitychange', expect.any(Function));

  await act(async () => renderer.unmount());
});
