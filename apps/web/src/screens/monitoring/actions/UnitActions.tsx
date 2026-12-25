// A unit line's ⚡: the saved commands that fit it, and its groups. Picking a command closes the
// menu and sends nothing: the screen asks first.

import type { CommandTemplate, CommandTemplates } from '@routly/contract';
import { useRef } from 'react';
import { can } from '@/access';
import { allPages, type Me, type Unit, useLoad } from '@/api';
import { PAGE_SIZE } from '@/api/rhythm';
import { Boxes, Send } from '@/components/icons';
import { m } from '@/paraglide/messages.js';
import { templateRefusal } from '@/screens/unit/commands/templates';
import { type ActionEntry, ActionMenu } from './ActionMenu';
import { CommandList } from './CommandList';
import type { Asked } from './SavedCommand';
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

export function UnitActions({
  unit,
  me,
  onCommand,
}: {
  unit: Unit;
  me: Me;
  /** A command was picked: the screen asks whether to send it. */
  onCommand: (asked: Asked) => void;
}) {
  const button = useRef<HTMLButtonElement>(null);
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
            onCommand({ unit, template, from: button.current });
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
    <ActionMenu
      label={m.monitoring_menu_actions({ name: unit.name })}
      triggerRef={button}
      entries={entries}
    />
  );
}
