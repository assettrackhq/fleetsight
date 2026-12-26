// The saved commands that may be sent, each with its button. It knows neither to whom nor how one is
// sent, so a group can list its own.

import type { CommandTemplate } from '@routly/contract';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Skeletons } from '@/components/ui/feedback';
import { SearchField } from '@/components/ui/field';
import { Problem } from '@/components/ui/notice';
import { m } from '@/paraglide/messages.js';

/** Past this many rows a list takes a search. */
export const SEARCH_FROM = 8;

export function CommandList({
  saved,
  error,
  verb,
  onPick,
}: {
  /** The ones that fit and may be sent; null while they load. */
  saved: CommandTemplate[] | null;
  error?: string | null;
  /** Send, or Queue where the device is not there to take it. */
  verb: string;
  /** One was picked, by the button that gets the focus back. */
  onPick: (template: CommandTemplate, from: HTMLElement) => void;
}) {
  const [find, setFind] = useState('');
  const needle = find.trim().toLowerCase();
  const shown = saved?.filter((one) => one.name.toLowerCase().includes(needle));
  return (
    <div className="grid gap-2">
      {saved && saved.length > SEARCH_FROM ? (
        <SearchField
          value={find}
          onChange={(e) => setFind(e.currentTarget.value)}
          placeholder={m.commands_field_search()}
          aria-label={m.commands_field_search()}
        />
      ) : null}
      <Problem error={error ?? null} />
      {!saved && !error ? <Skeletons n={2} className="h-control w-full" /> : null}
      {shown?.length ? (
        <ul className="divide-y divide-border">
          {shown.map((one) => (
            <li key={one.id} className="flex items-center gap-3 py-1.5">
              <span className="min-w-0 flex-1 truncate text-body" title={one.name}>
                {one.name}
              </span>
              <Button
                size="sm"
                variant="outline"
                className="pointer-coarse:min-h-11 pointer-coarse:min-w-11"
                aria-label={m.commands_button_order_label({ command: one.name, verb })}
                onClick={(e) => onPick(one, e.currentTarget)}
              >
                {verb}
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
      {shown?.length === 0 ? (
        <p className="text-label text-muted-foreground">
          {saved?.length ? m.common_empty_nothing_matches() : m.commands_empty_unit()}
        </p>
      ) : null}
    </div>
  );
}
