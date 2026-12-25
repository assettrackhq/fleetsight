import type { AlertAction, Level } from '@routly/contract';
import { LEVELS } from '@routly/contract/plain';
import { Shield } from '@/components/icons';
import { PaneSection } from '@/components/ui/panel';
import { ActionRow, PickRow, SectionRows } from '@/components/ui/setting-rows';
import { LEVEL_META } from '@/domain/meta';
import { m } from '@/paraglide/messages.js';
import { AddMenu } from './add-menu';
import type { Draft } from './model';
import { ACTION_NAME, actionOf } from './model';
import { ACTION_ICON, actionValue } from './parts';

export function AlertActions({
  edit,
  people,
  off,
  mayWrite,
  onChange,
  onOpen,
  onAdd,
}: Pick<import('./panel').AlertPanelProps, 'people'> & {
  edit: Draft;
  off: boolean;
  mayWrite: boolean;
  onChange: (patch: Partial<Draft>) => void;
  onOpen: (index: number) => void;
  onAdd: (action: Draft['actions'][number]) => void;
}) {
  return (
    <PaneSection title={m.settings_panel_alert_then()}>
      <SectionRows>
        <PickRow
          icon={Shield}
          label={m.settings_field_level()}
          value={edit.level}
          onChange={(level) => onChange({ level: level as Level })}
          options={LEVELS.map((l) => ({ value: l, label: LEVEL_META[l].label }))}
          disabled={off}
        />
        {edit.actions.map((a, index) => (
          <ActionRow
            // biome-ignore lint/suspicious/noArrayIndexKey: actions have no id; the order is the identity.
            key={index}
            icon={ACTION_ICON[a.kind]}
            label={ACTION_NAME[a.kind]()}
            value={actionValue(a, people)}
            onClick={() => onOpen(index)}
          />
        ))}
      </SectionRows>
      {mayWrite ? (
        <AddMenu
          label={m.settings_button_add_action()}
          items={(Object.keys(ACTION_ICON) as AlertAction['kind'][]).map((k) => {
            const I = ACTION_ICON[k];
            return {
              label: ACTION_NAME[k](),
              icon: <I />,
              onSelect: () => onAdd(actionOf(k)),
            };
          })}
        />
      ) : null}
    </PaneSection>
  );
}
