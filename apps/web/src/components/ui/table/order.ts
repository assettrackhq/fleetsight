import { useMemo, useState } from 'react';
import { readLocal, writeLocal } from '@/lib/persist';
import type { Column } from './cell';
import { type Order, sortRows } from './sort';

/** The table's own sort, unless the caller holds it (`held` and `onOrder`). */
export function useTableOrder<T>({
  rows,
  columns,
  sortKey,
  pinLast,
  held,
  onOrder,
}: {
  rows: T[] | undefined;
  columns: Column<T>[];
  sortKey?: string;
  pinLast?: boolean;
  held?: Order;
  onOrder?: (order: Order) => void;
}) {
  const [own, setOwn] = useState<Order>(() => {
    const saved = sortKey ? readLocal(sortKey, '') : '';
    const at = saved.lastIndexOf(':');
    return at > 0
      ? { key: saved.slice(0, at), dir: saved.slice(at + 1) === 'desc' ? 'desc' : 'asc' }
      : null;
  });
  const order = onOrder ? (held ?? null) : own;
  const sortBy = order ? columns.find((c) => c.key === order.key)?.sort : undefined;
  const view = useMemo(() => {
    if (!rows || !order || !sortBy) return rows;
    const body = pinLast ? rows.slice(0, -1) : rows;
    return [...sortRows(body, sortBy, order.dir), ...rows.slice(body.length)];
  }, [rows, order, sortBy, pinLast]);
  const cycle = (key: string) => {
    const next: Order =
      order?.key !== key ? { key, dir: 'asc' } : order.dir === 'asc' ? { key, dir: 'desc' } : null;
    if (onOrder) return onOrder(next);
    setOwn(next);
    if (sortKey) writeLocal(sortKey, next ? `${next.key}:${next.dir}` : '');
  };
  return { order, sortBy, view, cycle };
}
