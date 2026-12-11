// Any set of labelled values, drawn as a list: a label beside each value, as on the map's unit card.

import { Fact } from '@/components/ui/card';
import { ScrollArea } from '@/components/ui/scroll';
import type { Item } from './model';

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
