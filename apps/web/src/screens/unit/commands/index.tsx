// A unit's commands: whether the device would hear one now, what may be sent, and what was.
import type { Me, Unit } from '@/api';
import { Dot } from '@/components/ui/badge';
import { ago } from '@/format';
import { m } from '@/paraglide/messages.js';
import { ActionsCard } from './actions';
import { useCommandLog } from './log';
import { offered } from './meta';
import { OutputsCard } from './outputs';
import { UnitTemplates } from './templates';

export function UnitCommands({ unit, me }: { unit: Unit; me: Me }) {
  // A different unit starts from the first page with every dialog, form and error closed.
  return <CommandsForUnit key={unit.id} unit={unit} me={me} />;
}

function CommandsForUnit({ unit, me }: { unit: Unit; me: Me }) {
  const { open, commands, history } = useCommandLog(unit, me);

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
      {history}
    </div>
  );
}
