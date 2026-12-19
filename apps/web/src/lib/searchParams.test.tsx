import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useKeptSearchParams } from './searchParams';

const mocks = vi.hoisted(() => ({
  set: vi.fn(),
  location: { state: { backgroundLocation: { pathname: '/events' } } },
}));

vi.mock('react-router-dom', () => ({
  useLocation: () => mocks.location,
  useSearchParams: () => [new URLSearchParams(), mocks.set],
}));

let setter: ReturnType<typeof useKeptSearchParams>[1] | undefined;

function Probe() {
  const [, set] = useKeptSearchParams();
  setter = set;
  return null;
}

beforeEach(() => {
  mocks.set.mockClear();
  setter = undefined;
});

describe('useKeptSearchParams', () => {
  it('keeps location.state when a query string is rewritten', () => {
    renderToStaticMarkup(<Probe />);
    setter?.(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.set('q', 'ann');
        return next;
      },
      { replace: true },
    );
    expect(mocks.set).toHaveBeenCalledWith(expect.any(Function), {
      replace: true,
      state: mocks.location.state,
    });
  });
});
