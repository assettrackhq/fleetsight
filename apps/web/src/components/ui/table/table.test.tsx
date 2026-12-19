import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { FlatHost } from '@/components/layout/ContentContext';
import { type Column, compare, DataTable } from './table';

describe('compare', () => {
  it('orders numbers as numbers and text naturally', () => {
    expect([10, 9, 100].sort(compare)).toEqual([9, 10, 100]);
    expect(['Van 12', 'Van 3', 'Truck 1'].sort(compare)).toEqual(['Truck 1', 'Van 3', 'Van 12']);
  });
  it('puts empty values last', () => {
    expect([null, 2, 1].sort(compare)).toEqual([1, 2, null]);
  });
});

type Row = { id: string; name: string; count: number };
const ROWS: Row[] = [{ id: 'a', name: 'Van 3', count: 2 }];
const COLUMNS: Column<Row>[] = [
  { key: 'name', header: 'Name', cell: (row) => row.name },
  { key: 'count', header: 'Count', align: 'right', cell: (row) => row.count },
];

const table = (flat: boolean) => {
  const table = <DataTable rows={ROWS} columns={COLUMNS} onRowClick={() => {}} active="a" />;
  return renderToStaticMarkup(flat ? <FlatHost.Provider value>{table}</FlatHost.Provider> : table);
};

describe('DataTable', () => {
  it('draws rounded inset rows and a trailing chevron inside a flat settings host', () => {
    const html = table(true);
    expect(html).toContain('-mx-3');
    expect(html).toContain('border-separate');
    expect(html).toContain('first:rounded-l-lg');
    expect(html).toContain('first:pl-3');
    expect(html).toContain('lucide-chevron-right');
  });

  it('leaves tables outside a flat host unchanged', () => {
    const html = table(false);
    expect(html).not.toContain('-mx-3');
    expect(html).not.toContain('border-separate');
    expect(html).not.toContain('lucide-chevron-right');
  });
});
