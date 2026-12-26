import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { expect, it } from 'vitest';
import { useMonitoringUrl } from './url';

function Probe() {
  const url = useMonitoringUrl();
  return <>{url.group ?? 'all'}</>;
}

const at = (entry: string) =>
  renderToStaticMarkup(
    <MemoryRouter initialEntries={[entry]}>
      <Probe />
    </MemoryRouter>,
  );

it('opens all units from an old state filter or camera link', () => {
  expect(at('/?status=cameras')).toBe('all');
  expect(at('/?status=moving')).toBe('all');
  expect(at('/?status=offline&view=map')).toBe('all');
});

it('reads the group filter from the address', () => {
  expect(at('/?group=g1')).toBe('g1');
  expect(at('/?view=live&group=g2')).toBe('g2');
});
