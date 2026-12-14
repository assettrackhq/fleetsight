// One entry of a template, in the unit's sensor panel with a row per formula in place of the one
// formula, and nothing previewed: a template has no messages of its own to read.

import type {
  Channel,
  SensorDef,
  SensorTemplateEntry,
  SensorTemplateEntryBody,
  SensorTemplateEntryPatch,
} from '@fleetsight-core/contract';
import { useState } from 'react';
import { SensorShell, useSensorEdit } from '@/screens/unit/sensors/shell';
import { FormulasField, keptFormulas } from './formulas';

type Entry = SensorTemplateEntry | SensorTemplateEntryBody;

/** A lens covered entry of several formulas watches channels 1..n and names none. */
const channelFor = (entry: Entry, formulas: string[]) =>
  entry.type === 'lensCovered' && formulas.length > 1 ? null : (entry.channel ?? null);

const same = (a: string[], b: string[]) => a.length === b.length && a.every((f, i) => f === b[i]);

export function EntryPanel({
  entry,
  template,
  others,
  parameters,
  channels,
  mayWrite,
  busy = false,
  onBack,
  onClose,
  onPatch,
  onDelete,
  onCreate,
}: {
  entry: Entry;
  /** The template's name, the step back. */
  template: string;
  /** The sensors the template's other entries give a unit, then the system sensors. */
  others: SensorDef[];
  parameters: string[];
  channels: Channel[];
  mayWrite: boolean;
  busy?: boolean;
  onBack: () => void;
  onClose: () => void;
  /** Resolves false when the server refused the change. */
  onPatch: (patch: SensorTemplateEntryPatch) => Promise<boolean>;
  onDelete: () => Promise<boolean>;
  /** Given for an entry not made yet: nothing is kept until Add. */
  onCreate?: (entry: SensorTemplateEntryBody) => void;
}) {
  const fresh = onCreate !== undefined;
  const [formulas, setFormulas] = useState(entry.formulas);
  // Rows, not kept formulas: a second row, still empty, already means channels 1..n.
  const many = formulas.length > 1;
  const edit = useSensorEdit(entry, fresh, onPatch, many ? null : 1);
  const { draft, name } = edit;
  const shown = edit.shown as Entry;
  // One formula's lens covered entry with no channel named watches channel 1, and shows it.
  const lens = shown.type === 'lensCovered' && !many ? (shown.channel ?? 1) : null;

  const keep = (rows: string[]) => {
    const next = keptFormulas(rows);
    if (fresh || !mayWrite || next.length === 0 || same(next, entry.formulas)) return;
    const channel = channelFor(entry, next);
    void onPatch({
      formulas: next,
      ...(channel === (entry.channel ?? null) ? {} : { channel }),
    }).then((ok) => ok || setFormulas(entry.formulas));
  };

  return (
    <SensorShell
      edit={{ ...edit, shown: { ...shown, channel: lens } }}
      saved={entry.name}
      others={others}
      channels={channels}
      editable={mayWrite}
      onBack={onBack}
      path={[{ label: template, onSelect: onBack }]}
      onClose={onClose}
      add={
        onCreate
          ? {
              ready: !busy && keptFormulas(formulas).length > 0,
              onAdd: () => {
                const next = keptFormulas(formulas);
                onCreate({
                  ...(draft as SensorTemplateEntryBody),
                  name: name.trim(),
                  formulas: next,
                  channel: channelFor(draft as Entry, next),
                });
              },
            }
          : undefined
      }
      onDelete={fresh ? undefined : () => void onDelete()}
      formula={
        <FormulasField
          name={name.trim() || entry.name}
          value={formulas}
          onChange={setFormulas}
          onSettle={keep}
          parameters={parameters}
          names={others.map((s) => s.name)}
          disabled={!mayWrite}
        />
      }
    />
  );
}
