// One sensor beside the list, as a group is: its name in the head, deletion under the ⋯, then its
// sections, and what it would read over the unit's newest messages. An existing sensor keeps each
// change as it is made; a sensor not made yet is the same panel, kept on Add. A system sensor, a
// template's sensor, or a role that may not write, reads, and is never previewed; a template's
// sensor has Detach and the way to its template under the ⋯ instead.

import type { Channel, SensorBody, SensorDef, SensorPatch } from '@routly/contract';
import { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, Split } from '@/components/icons';
import { useGo } from '@/components/nav';
import type { MenuItem } from '@/components/ui/menu';
import { PaneSection } from '@/components/ui/panel';
import { rememberReturn } from '@/lib/back';
import { m } from '@/paraglide/messages.js';
import { templatePath } from '../../settings/paths';
import { FormulaField } from './formula';
import {
  keepsFormula,
  PreviewList,
  previewBody,
  previewOf,
  revertedFormula,
  usePreview,
} from './preview';
import { SensorShell, useSensorEdit } from './shell';

export function SensorPanel({
  unitId,
  sensor,
  others,
  parameters,
  channels,
  camera = true,
  mayWrite,
  busy = false,
  onClose,
  onPatch,
  onDelete,
  onCreate,
  onDetach,
}: {
  unitId: string;
  sensor: SensorDef | SensorBody;
  /** The unit's sensors but this one: what a formula and a validator may name. */
  others: SensorDef[];
  /** Every parameter the unit's camera has sent. */
  parameters: string[];
  /** The unit's camera channels, which a lens covered sensor watches one of. */
  channels: Channel[];
  /** False for a unit without one: no type that reads its card or lens. */
  camera?: boolean;
  mayWrite: boolean;
  /** A write is in flight: Add waits for it, or a second click would make a second sensor. */
  busy?: boolean;
  onClose: () => void;
  /** False when the server refused the change; its sentence, when one was answered. */
  onPatch: (patch: SensorPatch) => Promise<boolean | string>;
  /** Resolves false when the server refused the deletion. */
  onDelete: () => Promise<boolean>;
  /** Given for a sensor not made yet: nothing is kept until Add. */
  onCreate?: (sensor: SensorBody) => void;
  /** Makes a template's sensor the unit's own. */
  onDetach?: () => void;
}) {
  const go = useGo();
  const fresh = onCreate !== undefined;
  const template = 'template' in sensor ? sensor.template : null;
  const editable = mayWrite && sensor.type !== 'system' && !template;
  const items: MenuItem[] = template
    ? [
        ...(mayWrite && onDetach
          ? [{ label: m.unit_menu_detach(), icon: <Split />, onSelect: onDetach }]
          : []),
        {
          label: m.unit_menu_open_template(),
          icon: <ArrowUpRight />,
          onSelect: () => {
            rememberReturn();
            void go(templatePath('sensors', template.id));
          },
        },
      ]
    : [];
  const edit = useSensorEdit(sensor as SensorBody, fresh, onPatch);
  const { draft, shown, name } = edit;
  const [formula, setFormula] = useState(sensor.formula);

  const body = {
    ...previewBody(shown),
    name: (fresh ? name.trim() : sensor.name) || m.unit_title_new_sensor(),
    formula: formula.trim(),
  };
  const { answered, last } = usePreview(unitId, previewOf(editable, body) as SensorBody | null);
  // A formula is sent once the preview has answered for it, unless the server refused it, which
  // stays on screen with its reason. A PATCH refused all the same goes back to the saved formula.
  const confirmed = useRef(sensor.formula);
  const keep = useRef(() => {});
  // Kept by formula: editing another field clears the answer but not the refusal.
  const refused = useRef<string | null>(null);
  if (last) {
    if (last.error !== null) refused.current = last.formula;
    else if (refused.current === last.formula) refused.current = null;
  }
  // Set once deletion is confirmed: the panel then unmounts over a sensor the server no longer has.
  const deleting = useRef(false);
  keep.current = () => {
    if (deleting.current || fresh || !editable || refused.current === formula.trim()) return;
    if (!keepsFormula(formula, sensor.formula, answered)) return;
    const attempted = formula.trim();
    const before = confirmed.current;
    void onPatch({ formula: attempted }).then((ok) => {
      if (ok === true) confirmed.current = attempted;
      else setFormula((cur) => revertedFormula(cur, attempted, before));
    });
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
      camera={camera}
      editable={editable}
      items={items}
      onClose={onClose}
      add={
        onCreate
          ? {
              // Judged by the formula alone, so that typing the name does not put Add out.
              ready: !busy && last?.formula === body.formula && last.error === null,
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
      {last?.points ? (
        <PaneSection title={m.unit_panel_preview()}>
          <PreviewList sensor={body} points={last.points} />
        </PaneSection>
      ) : null}
    </SensorShell>
  );
}
