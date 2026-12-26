// What a unit was sent, a page at a time, and sending more: read once for the unit's page and for
// its pane on Monitoring, which draw the same history.
import { COMMAND_ACTION } from '@routly/contract';
import { useCallback, useEffect, useRef, useState } from 'react';
import { can } from '@/access';
import { type UnitCommands as List, type Me, type Unit, useLoad } from '@/api';
import { POLL_MS } from '@/api/rhythm';
import { Problem } from '@/components/ui/notice';
import { PAGE_SIZE, Pager } from '@/components/ui/pager';
import { CommandHistory } from './history';
import { isOpen } from './meta';
import { pageView } from './paging';
import { commandsPath, useCommands } from './send';

export function useCommandLog(unit: Unit, me: Me, narrow = false) {
  // Asked often only while something is on its way, so a quiet history costs no traffic.
  const [waiting, setWaiting] = useState(false);
  const [page, setPage] = useState(1);
  const { data, error, reload } = useLoad<List>(
    `${commandsPath(unit)}?page=${page}&pageSize=${PAGE_SIZE}`,
    waiting ? POLL_MS.live : POLL_MS.near,
  );
  const { pages, shownPage, rows, loading, clampTo } = pageView(data, page, error);
  useEffect(() => {
    if (clampTo !== null) setPage(clampTo);
  }, [clampTo]);
  const open = data?.commands.filter(isOpen).length ?? 0;
  useEffect(() => setWaiting(open > 0), [open]);
  // An answer can come after the page was turned, so what it refreshes is the page shown by then.
  const latest = useRef(() => {});
  latest.current = () => (page === 1 ? reload() : setPage(1));
  /** Back to the newest, where a command just sent is. */
  const refresh = useCallback(() => latest.current(), []);
  const commands = useCommands(unit, refresh);
  return {
    /** How many are still on their way. */
    open,
    commands,
    refresh,
    history: (
      <>
        <Problem error={error} />
        <Problem error={commands.error} />
        <CommandHistory
          narrow={narrow}
          commands={rows}
          loading={loading}
          mayWithdraw={(c) => can(me, COMMAND_ACTION[c.name])}
          onWithdraw={commands.withdraw}
          busy={commands.busy}
          pager={
            <Pager
              className="border-t border-border px-4 py-2.5"
              page={shownPage}
              pages={pages}
              onPage={setPage}
            />
          }
        />
      </>
    ),
  };
}
