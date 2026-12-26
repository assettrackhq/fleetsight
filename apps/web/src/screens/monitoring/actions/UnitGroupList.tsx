// The unit's groups as ticks: each adds the unit to one group or takes it out, and touches nobody
// else in it.
import { useState } from 'react';
import { useSend } from '@/api';
import { Skeletons } from '@/components/ui/feedback';
import { SearchField } from '@/components/ui/field';
import { MenuCheck } from '@/components/ui/menu';
import { Problem } from '@/components/ui/notice';
import { useUnitGroups } from '@/domain/unitGroups';
import { m } from '@/paraglide/messages.js';
import { SEARCH_FROM } from './CommandList';

const CAPTION = 'px-2.5 py-2 text-label text-muted-foreground';

export function UnitGroupList({ unitId }: { unitId: string }) {
  const { groups, error, put } = useUnitGroups();
  const { send, busy, error: refused } = useSend();
  const [find, setFind] = useState('');
  const needle = find.trim().toLowerCase();
  const shown = groups?.filter((group) => group.name.toLowerCase().includes(needle));
  return (
    <div className="pointer-coarse:[&_label]:min-h-11">
      {groups && groups.length > SEARCH_FROM ? (
        <SearchField
          value={find}
          onChange={(e) => setFind(e.currentTarget.value)}
          placeholder={m.objects_field_search_groups()}
          aria-label={m.objects_field_search_groups()}
        />
      ) : null}
      {!groups && !error ? <Skeletons n={3} className="my-1 h-control w-full" /> : null}
      {shown?.map((group) => (
        <MenuCheck
          key={group.id}
          label={<span className="min-w-0 truncate">{group.name}</span>}
          checked={group.unitIds.includes(unitId)}
          onChange={(on) => {
            // The box stays focusable meanwhile: a disabled one would drop the keyboard's place.
            if (!busy) void send(() => put(group.id, unitId, on));
          }}
        />
      ))}
      {groups?.length === 0 ? <p className={CAPTION}>{m.objects_empty_no_unit_groups()}</p> : null}
      {groups?.length && !shown?.length ? (
        <p className={CAPTION}>{m.common_empty_nothing_matches()}</p>
      ) : null}
      {error || refused ? (
        <div className="px-2.5 py-2">
          <Problem error={refused ?? error} />
        </div>
      ) : null}
    </div>
  );
}
