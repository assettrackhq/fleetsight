import { describe, expect, it } from 'vitest';
import { compare } from './table';

describe('compare', () => {
  it('orders numbers as numbers and text naturally', () => {
    expect([10, 9, 100].sort(compare)).toEqual([9, 10, 100]);
    expect(['Van 12', 'Van 3', 'Truck 1'].sort(compare)).toEqual(['Truck 1', 'Van 3', 'Van 12']);
  });
  it('puts empty values last', () => {
    expect([null, 2, 1].sort(compare)).toEqual([1, 2, null]);
  });
});
