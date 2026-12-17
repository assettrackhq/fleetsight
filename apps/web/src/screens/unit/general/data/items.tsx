// Any set of labelled values, drawn as a list, a label beside each value as on the map's unit card,
// or as figures.

import { useLayoutEffect, useState } from 'react';
import { Fact } from '@/components/ui/card';
import { ScrollArea } from '@/components/ui/scroll';
import type { Item } from './model';
import { STACK_MIN } from './number';

export function Items({ items }: { items: Item[] }) {
  return (
    <ScrollArea className="h-full">
      <dl className="text-body">
        {items.map((item) => (
          <Fact key={item.key} label={item.label} value={item.value} />
        ))}
      </dl>
    </ScrollArea>
  );
}

/**
 * Each field as a figure of its own, its name small above it, as many to a row as fit. A card one
 * row tall sets each name beside its figure on a single line, and drops the ones that do not fit.
 */
export function Figures({ items }: { items: Item[] }) {
  const [box, setBox] = useState<HTMLElement | null>(null);
  const [height, setHeight] = useState<number | null>(null);
  // Measure before paint: a post-paint observer would draw a short card tall first and remount it.
  useLayoutEffect(() => {
    if (!box) return;
    setHeight(box.clientHeight);
    const seen = new ResizeObserver(() => setHeight(box.clientHeight));
    seen.observe(box);
    return () => seen.disconnect();
  }, [box]);
  const short = height === null || height < STACK_MIN;
  return short ? (
    <dl ref={setBox} className="flex h-full flex-wrap content-start gap-x-4 overflow-hidden">
      {items.map((item) => (
        <div key={item.key} className="flex min-w-0 items-baseline gap-1.5 whitespace-nowrap">
          <dt className="text-label text-muted-foreground">{item.label}</dt>
          <dd className="truncate text-figure leading-5 font-semibold tabular-nums">
            {item.value}
          </dd>
        </div>
      ))}
    </dl>
  ) : (
    <ScrollArea ref={setBox} className="h-full">
      <dl className="grid grid-cols-[repeat(auto-fill,minmax(7.5rem,1fr))] gap-x-4 gap-y-3">
        {items.map((item) => (
          <div key={item.key} className="flex min-w-0 flex-col gap-1.5">
            <dt className="truncate text-label text-muted-foreground">{item.label}</dt>
            <dd className="truncate text-figure-lg leading-tight font-semibold tabular-nums">
              {item.value}
            </dd>
          </div>
        ))}
      </dl>
    </ScrollArea>
  );
}
