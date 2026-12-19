import { renderToStaticMarkup } from 'react-dom/server';
import type * as Router from 'react-router-dom';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, test, vi } from 'vitest';
import { useGo } from './nav';

const navigate = vi.fn();
const chunks = new Map<string, () => void>();

vi.mock('react-router-dom', async (original) => ({
  ...(await original<typeof Router>()),
  useNavigate: () => navigate,
}));
vi.mock('@/app/chunks', () => ({
  warm: (path: string) =>
    path === '/slow'
      ? new Promise<void>((done) => chunks.set(path, done))
      : Promise.resolve(undefined),
}));

afterEach(() => {
  vi.unstubAllGlobals();
  navigate.mockClear();
});

let go: ReturnType<typeof useGo> | undefined;

function Probe() {
  go = useGo();
  return null;
}

function mounted(path = '/') {
  vi.stubGlobal('document', {});
  renderToStaticMarkup(
    <MemoryRouter initialEntries={[path]}>
      <Probe />
    </MemoryRouter>,
  );
  if (!go) throw new Error('not rendered');
  return go;
}

test('a click still waiting for its chunk gives way to a later one', async () => {
  const go = mounted();
  const slow = go('/slow');
  await go('/fast');
  chunks.get('/slow')?.();
  await slow;
  expect(navigate.mock.calls.map(([to]) => to)).toEqual(['/fast']);
});

test('a query-string rewrite does not swallow a waiting click', async () => {
  const go = mounted();
  const slow = go('/slow');
  await go('?unit=1');
  chunks.get('/slow')?.();
  await slow;
  expect(navigate.mock.calls.map(([to]) => to)).toEqual(['?unit=1', '/slow']);
});

test('opening Settings carries the screen it opens over as its background', async () => {
  const go = mounted('/log/audit');
  await go('/settings/users');
  const [to, options] = navigate.mock.calls[0] ?? [];
  expect(to).toBe('/settings/users');
  expect(options?.state).toMatchObject({ backgroundLocation: { pathname: '/log/audit' } });
});
