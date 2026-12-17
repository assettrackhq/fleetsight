// One template beside the list: its name in the head, deletion under the ⋯, and its entries as the
// unit's Sensors card lists sensors, dragged into order and added from the same menu. An entry opens
// in its own panel one step down, with the template's name as the way back.

import {
  type Channel,
  type SensorDef,
  type SensorTemplate,
  type SensorTemplateEntryBody,
  templateSensors,
} from '@fleetsight/contract';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { say } from '@/api';
import { FailedState } from '@/components/ui/feedback';
import { deleteItem, MoreMenu } from '@/components/ui/menu';
import { Confirm } from '@/components/ui/modal';
import { Panel, PaneSection, TitleInput } from '@/components/ui/panel';
import { m } from '@/paraglide/messages.js';
import { draftOf } from '@/screens/unit/sensors/add';
import { sensorApi } from '@/screens/unit/sensors/api';
import { AddSensorMenu, SensorRow } from '@/screens/unit/sensors/list';
import { sensorStore } from '@/screens/unit/sensors/store';
import { EntryPanel } from './entry';

type Entry = SensorTemplate['entries'][number];
type Open = { id: string } | { draft: SensorTemplateEntryBody; n: number } | null;

export function TemplatePanel({
  template,
  system,
  parameters,
  channels,
  mayWrite,
  onClose,
  onRename,
  onDelete,
}: {
  template: SensorTemplate;
  /** The system sensors every unit has, which an entry may read. */
  system: SensorDef[];
  /** The parameters a unit of the fleet has sent: what a formula is offered. */
  parameters: string[];
  /** The most camera channels a unit of the fleet has: what a lens covered entry may watch. */
  channels: Channel[];
  mayWrite: boolean;
  onClose: () => void;
  onRename: (name: string) => Promise<unknown>;
  onDelete: () => Promise<void>;
}) {
  const [entries, setEntries] = useState<Entry[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [open, setOpen] = useState<Open>(null);
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState<string | null>(null);
  const [name, setName] = useState(template.name);
  const [dropping, setDropping] = useState(false);
  const store = useMemo(
    () => sensorStore(sensorApi({ kind: 'template', id: template.id }), setEntries, say),
    [template.id],
  );

  const load = useCallback(() => {
    setFailed(null);
    store.load().catch((e: Error) => setFailed(e.message));
  }, [store]);
  useEffect(load, [load]);

  const rename = () => {
    const next = name.trim();
    if (!next || next === template.name) return setName(template.name);
    setName(next);
    void onRename(next).then((done) => done || setName(template.name));
  };
  const create = async (draft: SensorTemplateEntryBody) => {
    setBusy(true);
    const made = await store.create(draft, m.unit_receipt_sensor_added());
    setBusy(false);
    if (made) setOpen({ id: made.id });
  };

  const all = entries ?? [];
  const shown = open && 'id' in open ? all.find((e) => e.id === open.id) : undefined;
  const othersOf = (id?: string) => [
    ...templateSensors({ ...template, entries: all.filter((e) => e.id !== id) }, { detached: [] }),
    ...system,
  ];
  const context = {
    template: template.name,
    parameters,
    channels,
    mayWrite,
    onBack: () => setOpen(null),
    onClose,
  };
  if (shown)
    return (
      <EntryPanel
        key={shown.id}
        {...context}
        entry={shown}
        others={othersOf(shown.id)}
        onPatch={(change) => store.patch(shown.id, change)}
        onDelete={async () => {
          const gone = await store.remove(shown.id, m.unit_receipt_sensor_deleted());
          if (gone) setOpen(null);
          return gone;
        }}
      />
    );
  if (open && 'draft' in open)
    return (
      <EntryPanel
        key={`new-${open.n}`}
        {...context}
        entry={open.draft}
        others={othersOf()}
        busy={busy}
        onPatch={async () => true}
        onDelete={async () => false}
        onCreate={(draft) => void create(draft)}
      />
    );

  return (
    <Panel
      title={
        mayWrite ? (
          <TitleInput
            value={name}
            onChange={(e) => setName(e.currentTarget.value)}
            onBlur={rename}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur();
              if (e.key === 'Escape') setName(template.name);
            }}
          />
        ) : (
          template.name
        )
      }
      foldable={false}
      onClose={onClose}
      menu={mayWrite ? <MoreMenu items={[deleteItem(() => setDropping(true))]} /> : null}
    >
      <PaneSection title={m.common_term_sensors()} count={entries ? all.length : undefined}>
        {failed ? (
          <FailedState title={m.common_error_unreachable()} error={failed} onRetry={load} />
        ) : null}
        <ul className="grid grid-cols-1 px-2 py-2">
          {all.map((e) => (
            <SensorRow
              key={e.id}
              sensor={{ ...e, formula: e.formulas.join(', ') }}
              active={false}
              movable={mayWrite}
              onOpen={() => setOpen({ id: e.id })}
              onDragStart={() => setDragging(e.id)}
              onDragEnd={() => setDragging(null)}
              onDrop={() => {
                if (dragging) void store.reorder(dragging, e.id);
              }}
            />
          ))}
        </ul>
        {mayWrite && entries && !failed ? (
          <div className="px-4 pb-3">
            <AddSensorMenu
              have={all.map((e) => e.type)}
              onPick={(c) => {
                const { formula: _, ...fields } = draftOf(c);
                setOpen({ draft: { ...fields, formulas: [''] }, n: Date.now() });
              }}
            />
          </div>
        ) : null}
      </PaneSection>
      <Confirm
        open={dropping}
        onClose={() => setDropping(false)}
        onConfirm={() => {
          // Closed first: a second press would delete again, and the dialog hides a refusal.
          setDropping(false);
          void onDelete();
        }}
        title={m.common_dialog_delete_name({ name: template.name })}
        verb={m.common_dialog_delete_confirm()}
        danger
      />
    </Panel>
  );
}
