import type { ReactNode } from 'react';
import { UnitsField } from '@/components/domain/UnitsField';
import type { PickGroup, PickUnit, UnitsPick } from '@/components/domain/unitPick';
import { Button } from '@/components/ui/button';
import { m } from '@/paraglide/messages.js';
import { UnitPeriod } from '../../unit/period';

/** The row above the cards: tabs, the units and period, Cancel and Save while editing, else the ⚙. */
export function BoardBar({
  tabs,
  units,
  groups,
  value,
  onPick,
  editing,
  fresh,
  busy,
  onCancel,
  onSave,
  more,
}: {
  tabs: ReactNode;
  units: PickUnit[];
  groups: PickGroup[];
  value: UnitsPick;
  onPick: (next: UnitsPick) => void;
  editing: boolean;
  fresh: boolean;
  busy: boolean;
  onCancel: () => void;
  onSave: () => void;
  /** The ⚙ menu; a dashboard not kept yet or being edited has none. */
  more: ReactNode;
}) {
  return (
    <>
      {tabs}
      <div className="ml-auto flex flex-wrap items-center gap-2">
        <UnitsField units={units} groups={groups} value={value} onChange={onPick} />
        <UnitPeriod compare />
      </div>
      {editing ? (
        <>
          <Button variant="ghost" disabled={busy} onClick={onCancel}>
            {m.common_button_cancel()}
          </Button>
          <Button variant="accent" disabled={busy} onClick={onSave}>
            {m.common_button_save()}
          </Button>
        </>
      ) : null}
      {fresh || editing ? null : more}
    </>
  );
}
