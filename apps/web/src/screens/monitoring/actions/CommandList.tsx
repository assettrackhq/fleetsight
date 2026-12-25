// The saved commands a ⚡ menu offers. It knows neither the unit nor how one is sent, so a group's
// menu can list its own.

import type { CommandTemplate } from '@routly/contract';
import { useState } from 'react';
import { Link } from '@/components/nav';
import { Skeletons } from '@/components/ui/feedback';
import { SearchField } from '@/components/ui/field';
import { MENU_ROW } from '@/components/ui/menu';
import { Problem } from '@/components/ui/notice';
import { m } from '@/paraglide/messages.js';

/** Past this many rows a list no longer shows whole in a menu, so it gets a search. */
export const SEARCH_FROM = 8;

const NOTE = 'px-2.5 py-2 text-label text-muted-foreground';

export function CommandList({
  saved,
  error,
  manage,
  onPick,
}: {
  /** The ones that fit and may be sent; null while they load. */
  saved: CommandTemplate[] | null;
  error?: string | null;
  /** Offers the way to Settings, for a person who may change what is saved. */
  manage: boolean;
  onPick: (template: CommandTemplate) => void;
}) {
  const [find, setFind] = useState('');
  const needle = find.trim().toLowerCase();
  const shown = saved?.filter((one) => one.name.toLowerCase().includes(needle));
  return (
    <>
      {saved && saved.length > SEARCH_FROM ? (
        <SearchField
          value={find}
          onChange={(e) => setFind(e.currentTarget.value)}
          placeholder={m.commands_field_search()}
          aria-label={m.commands_field_search()}
        />
      ) : null}
      {error ? (
        <div className="px-2.5 py-2">
          <Problem error={error} />
        </div>
      ) : null}
      {!saved && !error ? <Skeletons n={2} className="my-1 h-control w-full" /> : null}
      {shown?.map((one) => (
        <button key={one.id} type="button" className={MENU_ROW} onClick={() => onPick(one)}>
          <span className="min-w-0 truncate">{one.name}</span>
        </button>
      ))}
      {shown?.length === 0 ? (
        <p className={NOTE}>
          {saved?.length ? m.common_empty_nothing_matches() : m.commands_empty_unit()}
        </p>
      ) : null}
      {manage ? (
        <div className="mt-1 border-t border-border pt-1">
          <Link to="/settings/templates/commands" className={`${MENU_ROW} text-muted-foreground`}>
            {m.commands_menu_manage()}
          </Link>
        </div>
      ) : null}
    </>
  );
}
