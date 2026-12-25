// A unit's commands: whether the device would hear one now, what may be sent, and what was.
import { COMMAND_ACTION } from '@routly/contract';
import { useEffect, useState } from 'react';
import { can } from '@/access';
import { type UnitCommands as List, type Me, type Unit, useLoad } from '@/api';
import { POLL_MS } from '@/api/rhythm';
import { Dot } from '@/components/ui/badge';
import { Problem } from '@/components/ui/notice';
import { PAGE_SIZE, Pager } from '@/components/ui/pager';
import { ago } from '@/format';
import { m } from '@/paraglide/messages.js';
import { ActionsCard } from './actions';
import { CommandHistory } from './history';
import { isOpen, offered } from './meta';
import { OutputsCard } from './outputs';
import { pageView } from './paging';
import { commandsPath, useCommands } from './send';
import { UnitTemplates } from './templates';

export function UnitCommands({ unit, me }: { unit: Unit; me: Me }) {
  // A different unit starts from the first page with every dialog, form and error closed.
  return <CommandsForUnit key={unit.id} unit={unit} me={me} />;
}

function CommandsForUnit({ unit, me }: { unit: Unit; me: Me }) {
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
  const commands = useCommands(unit, () => (page === 1 ? reload() : setPage(1)));

  return (
    <div className="flex flex-col gap-4">
      <p className="text-body text-muted-foreground">
        <Dot tone={unit.connected ? 'success' : 'neutral'} className="mr-2 align-middle" />
        {unit.connected
          ? m.commands_text_online()
          : unit.lastSeenAt
            ? m.commands_text_offline({ ago: ago(unit.lastSeenAt) })
            : m.commands_text_never()}
        {open ? (
          <span className="font-medium text-foreground">
            {' '}
            {m.commands_text_queued_count({ count: open })}
          </span>
        ) : null}
      </p>
      <div className="grid gap-4 lg:grid-cols-2">
        <ActionsCard unit={unit} me={me} commands={commands} />
        <UnitTemplates unit={unit} me={me} />
        {offered(unit).includes('output.set') ? (
          <OutputsCard unit={unit} me={me} commands={commands} />
        ) : null}
      </div>
      <Problem error={error} />
      <Problem error={commands.error} />
      <CommandHistory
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
    </div>
  );
}
