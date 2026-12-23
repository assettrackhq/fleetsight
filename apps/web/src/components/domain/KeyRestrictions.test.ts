import { expect, it } from 'vitest';
import { rangesIn } from './KeyRestrictions';

it('reads one range a line, and a pasted list with commas or spaces', () => {
  expect(rangesIn(' 10.0.0.0/8\n\n2001:db8::/32\r\n')).toEqual(['10.0.0.0/8', '2001:db8::/32']);
  expect(rangesIn('10.0.0.1, 10.0.0.2 10.0.0.3')).toEqual(['10.0.0.1', '10.0.0.2', '10.0.0.3']);
  expect(rangesIn(' \n ')).toEqual([]);
});
