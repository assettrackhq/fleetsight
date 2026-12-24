// One template beside the list: its name in the head, deletion under the ⋯, and its entries as the
// unit's Sensors card lists sensors, dragged into order and added from the same menu. An entry opens
// in its own panel one step down, with the template's name as the way back.

import {
  type Channel,
  type SensorDef,
  type SensorTemplate,
  type SensorTemplateEntryBody,
  templateSensors,
} from '@routly/contract';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { say } from '@/api';
import { Copy, Gauge, Tag } from '@/components/icons';
import { EmptyState, FailedState, ROW_SKELETON, Skeletons } from '@/components/ui/feedback';
import { deleteItem, MoreMenu } from '@/components/ui/menu';
import { Confirm } from '@/components/ui/modal';
import { Panel, PaneSection } from '@/components/ui/panel';
import { SectionRows, TextRow } from '@/components/ui/setting-rows';
import { m } from '@/paraglide/messages.js';
import { draftOf } from '@/screens/unit/sensors/add';
import { sensorApi } from '@/screens/unit/sensors/api';
import { AddSensorMenu, SensorRow } from '@/screens/unit/sensors/list';
import { sensorStore } from '@/screens/unit/sensors/store';
import { ApplyToGroup } from './apply';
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
  onApplied,
  initialEntries,
  autoFocusName = false,
  openAdd = false,
  flat = false,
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
  /** A unit group was put on this template. */
  onApplied: () => void;
  /** Entries already in hand for a template just made, shown before the list answers. */
  initialEntries?: Entry[];
  /** Focus the name field once on arrival, for a template just made from its name. */
  autoFocusName?: boolean;
  /** Open the add-sensor menu once on arrival, when making the template was its trigger. */
  openAdd?: boolean;
  /** Flat inside the Settings window's pane rather than a side panel. */
  flat?: boolean;
}) {
  const [entries, setEntries] = useState<Entry[] | null>(initialEntries ?? null);
  const [failed, setFailed] = useState<string | null>(null);
  const [open, setOpen] = useState<Open>(null);
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState<string | null>(null);
  const [name, setName] = useState(template.name);
  const [applying, setApplying] = useState(false);
  const [dropping, setDropping] = useState(false);
  const startName = useRef(autoFocusName);
  const startAdd = useRef(openAdd);
  useEffect(() => {
    startName.current = false;
    startAdd.current = false;
  }, []);
  const store = useMemo(
    () => sensorStore(sensorApi({ kind: 'template', id: template.id }), setEntries, say),
    [template.id],
  );

  const load = useCallback(() => {
    setFailed(null);
    store.load().catch((e: Error) => setFailed(e.message));
  }, [store]);
  useEffect(load, [load]);

  const shownName = mayWrite ? name : template.name;
  const keepName = async (typed: string): Promise<boolean> => {
    const next = typed.trim();
    if (!next || next === template.name) {
      setName(template.name);
      return false;
    }
    const done = await onRename(next);
    if (done === false) return false;
    setName(next);
    return true;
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
    onClose: () => setOpen(null),
    flat,
  };
  if (shown)
    return (
      <EntryPanel
        key={shown.id}
        {...context}
        entry={shown}
        others={othersOf(shown.id)}
        onPatch={async (change) => {
          const ok = await store.patch(shown.id, change);
          return ok ? true : (store.refusal() ?? false);
        }}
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
      title={shownName}
      foldable={false}
      onBack={flat ? onClose : undefined}
      onClose={onClose}
      flat={flat}
      menu={
        mayWrite ? (
          <MoreMenu
            items={[
              {
                icon: <Copy />,
                label: m.settings_menu_apply_template_group(),
                onSelect: () => setApplying(true),
              },
              deleteItem(() => setDropping(true)),
            ]}
          />
        ) : null
      }
    >
      <PaneSection>
        <SectionRows>
          <TextRow
            icon={Tag}
            label={m.common_term_name()}
            placeholder={m.common_term_name()}
            value={shownName}
            disabled={!mayWrite}
            blank={false}
            autoFocus={startName.current}
            onChange={keepName}
          />
        </SectionRows>
      </PaneSection>
      <PaneSection title={m.common_term_sensors()} count={entries ? all.length : undefined}>
        {failed ? (
          <FailedState title={m.common_error_unreachable()} error={failed} onRetry={load} />
        ) : null}
        {!entries && !failed ? <Skeletons n={3} className={ROW_SKELETON} /> : null}
        {entries && entries.length === 0 ? (
          <EmptyState icon={<Gauge />} title={m.settings_empty_no_template_sensors()} />
        ) : null}
        {all.length > 0 ? (
          <SectionRows>
            <ul className="grid grid-cols-1">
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
          </SectionRows>
        ) : null}
        {applying ? (
          <ApplyToGroup
            template={template}
            onApplied={onApplied}
            onClose={() => setApplying(false)}
          />
        ) : null}
        {mayWrite && entries && !failed ? (
          <div className={flat ? 'pb-3' : 'px-4 pb-3'}>
            <AddSensorMenu
              have={all.map((e) => e.type)}
              defaultOpen={startAdd.current}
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
