import { describe, expect, it } from 'vitest';
import { delimiterOf, toCsv } from './csv';

describe('toCsv', () => {
  it('defuses a formula unless the cell is a negative number', () => {
    expect(toCsv([['+1', '\t1', '=1+1', '-1.5']])).toBe(`"'+1","'\t1","'=1+1","-1.5"`);
  });
});

describe('delimiterOf', () => {
  it('ignores delimiters inside quoted cells', () => {
    expect(delimiterOf('"A;B",C')).toBe(',');
    expect(delimiterOf('"A,B";C')).toBe(';');
  });
});
