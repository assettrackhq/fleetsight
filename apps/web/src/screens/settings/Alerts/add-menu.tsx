// The button that adds an action or a filter, in its menu of kinds.

import { useContext } from 'react';
import { Plus } from '@/components/icons';
import { FlatHost } from '@/components/layout/ContentContext';
import { Button } from '@/components/ui/button';
import { type MenuItem, MoreMenu } from '@/components/ui/menu';

export function AddMenu({ label, items }: { label: string; items: MenuItem[] }) {
  const flat = useContext(FlatHost);
  return (
    <div className={flat ? 'pb-3' : 'px-4 pb-3'}>
      <MoreMenu
        trigger={
          <Button variant="outline" size="sm">
            <Plus className="size-4" />
            {label}
          </Button>
        }
        items={items}
      />
    </div>
  );
}
