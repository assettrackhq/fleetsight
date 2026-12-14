// One sensor beside the list, as a group is: its name in the head, deletion under the ⋯, then its
// sections, and what it would read over the unit's newest messages. An existing sensor keeps each
// change as it is made; a sensor not made yet is the same panel, kept on Add. A system sensor, or a
// role that may not write, reads, and is never previewed.

import {
  type Channel,
  type SensorBody,
  type SensorDef,
  type SensorPatch,
  type SensorType,
  TYPE_ICON,
} from '@fleetsight-core/contract';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { deleteItem, MoreMenu } from '@/components/ui/menu';
import { Confirm } from '@/components/ui/modal';
import { Panel, PaneSection, TitleInput } from '@/components/ui/panel';
import { m } from '@/paraglide/messages.js';
import { FormulaField } from './formula';
import { keepsFormula, PreviewList, previewOf, usePreview } from './preview';
import { IntervalsSection, LimitsSection } from './ranges';
import { isDigital, LogicSection, ReadsAsSection, ValueSection } from './sections';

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
  const [draft, setDraft] = useState(sensor as SensorBody);
  const shown = fresh ? draft : sensor;
  const [name, setName] = useState(sensor.name);
  const [formula, setFormula] = useState(sensor.formula);
  const [dropping, setDropping] = useState(false);

  const change = (patch: SensorPatch) =>
    fresh ? setDraft((d) => ({ ...d, ...patch })) : void onPatch(patch);
  const retype = (type: SensorType) => {
    if (type === shown.type) return;
    const channel = type === 'lensCovered' ? (shown.channel ?? 1) : null;
    // The server swaps what still holds the old type's defaults; a draft does the same here.
    if (!fresh) return void onPatch({ type, channel });
    setDraft((d) => ({
      ...d,
      type,
      channel,
      icon: d.icon === TYPE_ICON[d.type] ? TYPE_ICON[type] : d.icon,
    }));
  };
  const rename = () => {
    const next = name.trim();
    if (fresh) return;
    const saved = sensor.name;
    if (next && next !== saved) void onPatch({ name: next }).then((ok) => ok || setName(saved));
    else setName(saved);
  };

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

  const props = { sensor: shown, others, change, disabled: !editable };
  return (
    <Panel
      title={
        editable ? (
          <TitleInput
            value={name}
            placeholder={m.unit_title_new_sensor()}
            autoFocus={fresh}
            onChange={(e) => setName(e.currentTarget.value)}
            onBlur={rename}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur();
              if (e.key === 'Escape') setName(sensor.name);
            }}
          />
        ) : (
          sensor.name
        )
      }
      foldable={false}
      onClose={onClose}
      footer={
        onCreate ? (
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={onClose}>
              {m.common_button_cancel()}
            </Button>
            <Button
              variant="accent"
              disabled={busy || !name.trim() || !body.formula}
              onClick={() => onCreate({ ...draft, name: name.trim(), formula: body.formula })}
            >
              {m.common_button_add()}
            </Button>
          </div>
        ) : null
      }
      menu={editable && !fresh ? <MoreMenu items={[deleteItem(() => setDropping(true))]} /> : null}
    >
      <ValueSection
        {...props}
        onRetype={retype}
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
      />
      {isDigital(shown.type) ? <ReadsAsSection {...props} /> : <IntervalsSection {...props} />}
      <LimitsSection {...props} />
      <LogicSection {...props} channels={channels} />
      {preview?.points ? (
        <PaneSection title={m.unit_panel_preview()}>
          <PreviewList sensor={body} points={preview.points} />
        </PaneSection>
      ) : null}
      <Confirm
        open={dropping}
        onClose={() => setDropping(false)}
        onConfirm={() => {
          deleting.current = true;
          void onDelete().then((ok) => {
            deleting.current = ok;
          });
        }}
        title={m.common_dialog_delete_name({ name: sensor.name })}
        verb={m.common_dialog_delete_confirm()}
        danger
      />
    </Panel>
  );
}
