// One entry of a template, in the unit's sensor panel with a row per formula in place of the one
// formula, and nothing previewed: a template has no messages of its own to read.

import type {
  Channel,
  SensorDef,
  SensorTemplateEntry,
  SensorTemplateEntryBody,
  SensorTemplateEntryPatch,
} from '@routly/contract';
import { useEffect, useRef, useState } from 'react';
import { SensorShell, useSensorEdit } from '@/screens/unit/sensors/shell';
import { channelFor, FormulasField, formulasPatch, keptFormulas } from './formulas';

type Entry = SensorTemplateEntry | SensorTemplateEntryBody;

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
  flat = false,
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
  /** False when the server refused the change; its sentence, when one was answered. */
  onPatch: (patch: SensorTemplateEntryPatch) => Promise<boolean | string>;
  onDelete: () => Promise<boolean>;
  /** Given for an entry not made yet: nothing is kept until Add. */
  onCreate?: (entry: SensorTemplateEntryBody) => void;
  /** Flat inside the Settings window's pane. */
  flat?: boolean;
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

  // Set once deletion is confirmed: the panel then unmounts over an entry the server no longer has.
  const deleting = useRef(false);
  // The formulas of a PATCH still unanswered: leaving the row and closing the panel send once.
  const sending = useRef<string | null>(null);
  const keep = (rows: string[]) => {
    const patch = fresh || !mayWrite || deleting.current ? null : formulasPatch(entry, rows);
    const key = patch && JSON.stringify(patch.formulas);
    if (!patch || key === sending.current) return;
    sending.current = key;
    void onPatch(patch).then((ok) => {
      sending.current = null;
      // Typed since: that is newer than the refusal and is kept on the next leave.
      if (ok !== true)
        setFormulas((now) => (JSON.stringify(keptFormulas(now)) === key ? entry.formulas : now));
    });
  };
  const onLeave = useRef(() => {});
  onLeave.current = () => keep(formulas);
  // Closing the panel or stepping back before a row is left keeps what is on screen, as a sensor does.
  useEffect(() => () => onLeave.current(), []);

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
      flat={flat}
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
      onDelete={
        fresh
          ? undefined
          : () => {
              if (deleting.current) return;
              deleting.current = true;
              void onDelete().then((ok) => {
                deleting.current = ok;
              });
            }
      }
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
