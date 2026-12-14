// One sensor beside the list, as a group is: its name in the head, deletion under the ⋯, then its
// sections, and what it would read over the unit's newest messages. An existing sensor keeps each
// change as it is made; a sensor not made yet is the same panel, kept on Add. A system sensor, or a
// role that may not write, reads, and is never previewed.

import type { Channel, SensorBody, SensorDef, SensorPatch } from '@fleetsight-core/contract';
import { useEffect, useRef, useState } from 'react';
import { PaneSection } from '@/components/ui/panel';
import { m } from '@/paraglide/messages.js';
import { FormulaField } from './formula';
import { keepsFormula, PreviewList, previewOf, usePreview } from './preview';
import { SensorShell, useSensorEdit } from './shell';

export function SensorPanel({
  unitId,
  sensor,
  others,
  parameters,
  channels,
  mayWrite,
  busy = false,
  onClose,
  onPatch,
  onDelete,
  onCreate,
}: {
  unitId: string;
  sensor: SensorDef | SensorBody;
  /** The unit's sensors but this one: what a formula and a validator may name. */
  others: SensorDef[];
  /** Every parameter the unit's camera has sent. */
  parameters: string[];
  /** The unit's camera channels, which a lens covered sensor watches one of. */
  channels: Channel[];
  mayWrite: boolean;
  /** A write is in flight: Add waits for it, or a second click would make a second sensor. */
  busy?: boolean;
  onClose: () => void;
  /** Resolves false when the server refused the change. */
  onPatch: (patch: SensorPatch) => Promise<boolean>;
  /** Resolves false when the server refused the deletion. */
  onDelete: () => Promise<boolean>;
  /** Given for a sensor not made yet: nothing is kept until Add. */
  onCreate?: (sensor: SensorBody) => void;
}) {
  const fresh = onCreate !== undefined;
  const editable = mayWrite && sensor.type !== 'system';
  const edit = useSensorEdit(sensor as SensorBody, fresh, onPatch);
  const { draft, shown, name } = edit;
  const [formula, setFormula] = useState(sensor.formula);

  const body = {
    ...shown,
    name: (fresh ? name.trim() : sensor.name) || m.unit_title_new_sensor(),
    formula: formula.trim(),
  };
  const preview = usePreview(unitId, previewOf(editable, body) as SensorBody | null);
  const answered = preview?.formula === body.formula ? preview : null;
  // A formula is sent once the preview has answered for it, unless the server refused it, which
  // stays on screen with its reason. A PATCH refused all the same goes back to the saved formula.
  const keep = useRef(() => {});
  // Set once deletion is confirmed: the panel then unmounts over a sensor the server no longer has.
  const deleting = useRef(false);
  keep.current = () => {
    if (deleting.current || fresh || !editable || !keepsFormula(formula, sensor.formula, preview))
      return;
    const saved = sensor.formula;
    void onPatch({ formula: formula.trim() }).then((ok) => ok || setFormula(saved));
  };
  useEffect(() => {
    if (answered) keep.current();
  }, [answered]);
  // Closing the panel or opening another before the answer keeps what is on screen, as Brand does.
  useEffect(() => () => keep.current(), []);

  return (
    <SensorShell
      edit={edit}
      saved={sensor.name}
      others={others}
      channels={channels}
      editable={editable}
      onClose={onClose}
      add={
        onCreate
          ? {
              ready: !busy && Boolean(body.formula),
              onAdd: () => onCreate({ ...draft, name: name.trim(), formula: body.formula }),
            }
          : undefined
      }
      onDelete={
        fresh
          ? undefined
          : () => {
              deleting.current = true;
              void onDelete().then((ok) => {
                deleting.current = ok;
              });
            }
      }
      formula={
        <FormulaField
          label={m.unit_field_formula()}
          value={formula}
          onChange={setFormula}
          parameters={parameters}
          names={others.map((s) => s.name)}
          error={answered?.error}
          disabled={!editable}
        />
      }
    >
      {preview?.points ? (
        <PaneSection title={m.unit_panel_preview()}>
          <PreviewList sensor={body} points={preview.points} />
        </PaneSection>
      ) : null}
    </SensorShell>
  );
}
