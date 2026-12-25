// A unit line's ⚡: the saved commands that fit it, and its groups. Picking a command closes the
// menu and always asks whether to send it.

import type { CommandTemplate, CommandTemplates } from '@routly/contract';
import { useRef, useState } from 'react';
import { can } from '@/access';
import { allPages, type Me, say, type Unit, useLoad, useSend } from '@/api';
import { PAGE_SIZE } from '@/api/rhythm';
import { Boxes, Send, TriangleExclamationPoint } from '@/components/icons';
import { m } from '@/paraglide/messages.js';
import { COMMAND_LABEL, carried } from '@/screens/unit/commands/meta';
import { OutputDialog } from '@/screens/unit/commands/outputs';
import { templateRefusal } from '@/screens/unit/commands/templates';
import { type ActionEntry, ActionMenu } from './ActionMenu';
import { CommandCheck } from './CommandCheck';
import { CommandList } from './CommandList';
import { runSaved } from './run';
import { UnitGroupList } from './UnitGroupList';

const allTemplates = allPages<CommandTemplates>('templates');

/** The commands level: read when it opens, whole, so one saved past the first page is there too. */
function UnitCommandList({
  unit,
  me,
  onPick,
}: {
  unit: Unit;
  me: Me;
  onPick: (template: CommandTemplate) => void;
}) {
  const { data, error } = useLoad<CommandTemplates>(
    `/commands/templates?pageSize=${PAGE_SIZE.strip}`,
    undefined,
    undefined,
    allTemplates,
  );
  return (
    <CommandList
      saved={data?.templates.filter((one) => templateRefusal(me, unit, one) === null) ?? null}
      error={error}
      manage={can(me, 'commands.template.write')}
      onPick={onPick}
    />
  );
}

export function UnitActions({ unit, me }: { unit: Unit; me: Me }) {
  const button = useRef<HTMLButtonElement>(null);
  /** The command waiting for a yes. */
  const [picked, setPicked] = useState<CommandTemplate | null>(null);
  const { send, busy, error, clear } = useSend();

  const close = () => {
    setPicked(null);
    clear();
    // The dialog took the focus the menu had given back to the line.
    requestAnimationFrame(() => button.current?.focus());
  };
  const confirm = async () => {
    if (!picked) return false;
    const state = await send(() => runSaved(unit.id, picked));
    if (state === undefined) return false;
    say(state === 'queued' ? m.commands_receipt_queued() : m.commands_receipt_sent());
    close();
    return true;
  };

  const entries: ActionEntry[] = [];
  if (can(me, 'unit.control'))
    entries.push({
      key: 'commands',
      label: m.commands_tab_commands(),
      icon: Send,
      body: (shut) => (
        <UnitCommandList
          unit={unit}
          me={me}
          onPick={(template) => {
            shut();
            setPicked(template);
          }}
        />
      ),
    });
  if (can(me, 'settings.write'))
    entries.push({
      key: 'groups',
      label: m.monitoring_menu_unit_groups(),
      icon: Boxes,
      body: () => <UnitGroupList unitId={unit.id} />,
    });

  return (
    <>
      <ActionMenu
        label={m.monitoring_menu_actions({ name: unit.name })}
        triggerRef={button}
        entries={entries}
      />
      {picked?.command === 'output.set' ? (
        // An output can stop a vehicle, saved or not: it asks for the unit's name, as its page does.
        <OutputDialog
          unit={unit}
          {...(picked.properties as { index: number; on: boolean })}
          commands={{ busy, error, order: confirm }}
          onClose={close}
        />
      ) : picked ? (
        <CommandCheck
          title={m.commands_dialog_confirm({ command: picked.name, name: unit.name })}
          text={COMMAND_LABEL[picked.command]()}
          values={carried({
            name: picked.command,
            properties: picked.properties ?? {},
          })}
          verb={unit.connected ? m.commands_button_send() : m.commands_button_queue()}
          busy={busy}
          error={error}
          onSend={() => void confirm()}
          onClose={close}
        >
          {unit.connected ? null : (
            <p className="flex gap-2 rounded-md bg-warning/15 px-3 py-2 text-warning">
              <TriangleExclamationPoint className="mt-0.5 size-4 shrink-0" />
              {m.commands_dialog_offline({ name: unit.name })}
            </p>
          )}
        </CommandCheck>
      ) : null}
    </>
  );
}
