// The outputs a device drives. Switching one can stop a vehicle, so the dialog makes the person type
// the unit's name and says out loud when the vehicle is moving or will get the order later.
import { OUTPUT_COUNT } from '@routly/contract';
import { useId, useState } from 'react';
import type { Me, Unit } from '@/api';
import { Power, TriangleExclamationPoint } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Card, CardHead } from '@/components/ui/card';
import { Row } from '@/components/ui/field/row';
import { Input } from '@/components/ui/field/text';
import { Modal } from '@/components/ui/modal';
import { Problem } from '@/components/ui/notice';
import { speed } from '@/format';
import { m } from '@/paraglide/messages.js';
import { refusal } from './meta';
import type { Commands } from './send';

const INDEXES = Array.from({ length: OUTPUT_COUNT }, (_, i) => i + 1);

export function OutputsCard({ unit, me, commands }: { unit: Unit; me: Me; commands: Commands }) {
  const [asked, setAsked] = useState<{ index: number; on: boolean } | null>(null);
  const why = refusal(me, unit, 'output.set');
  const whyId = useId();

  return (
    <Card>
      <CardHead title={m.commands_panel_outputs()} />
      <p className="px-4 pt-2.5 text-label text-muted-foreground">{m.commands_text_outputs()}</p>
      {why ? (
        <span id={whyId} className="sr-only">
          {why}
        </span>
      ) : null}
      <ul className="divide-y divide-border">
        {INDEXES.map((index) => (
          <li key={index} className="flex items-center gap-3 px-4 py-2.5">
            <Power className="size-4 text-muted-foreground" />
            <span className="text-body">{m.commands_term_output({ index: String(index) })}</span>
            <span className="ml-auto flex gap-1.5" title={why ?? undefined}>
              {[true, false].map((on) => (
                <Button
                  key={String(on)}
                  size="sm"
                  variant="outline"
                  disabled={why !== null}
                  aria-label={
                    on
                      ? m.commands_text_output_on({ index: String(index) })
                      : m.commands_text_output_off({ index: String(index) })
                  }
                  aria-describedby={why ? whyId : undefined}
                  onClick={() => {
                    commands.clear();
                    setAsked({ index, on });
                  }}
                >
                  {on ? m.commands_button_on() : m.commands_button_off()}
                </Button>
              ))}
            </span>
          </li>
        ))}
      </ul>
      {asked ? (
        <OutputDialog
          unit={unit}
          index={asked.index}
          on={asked.on}
          commands={commands}
          onClose={() => {
            commands.clear();
            setAsked(null);
          }}
        />
      ) : null}
    </Card>
  );
}

/** Asks for the unit's name before an output switches; `commands.order` is what then sends it. */
export function OutputDialog({
  unit,
  index,
  on,
  commands,
  onClose,
}: {
  unit: Unit;
  index: number;
  on: boolean;
  commands: Pick<Commands, 'busy' | 'error' | 'order'>;
  onClose: () => void;
}) {
  const [typed, setTyped] = useState('');
  const named = typed.trim() === unit.name.trim();
  const moving = (unit.position.speed ?? 0) > 0;
  const say = { index: String(index), name: unit.name };

  const go = async () => {
    if (await commands.order({ name: 'output.set', properties: { index, on } })) onClose();
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={on ? m.commands_dialog_output_on(say) : m.commands_dialog_output_off(say)}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} data-autofocus>
            {m.common_button_cancel()}
          </Button>
          <Button variant="danger" disabled={!named || commands.busy} onClick={go}>
            {commands.busy
              ? m.common_badge_working()
              : unit.connected
                ? m.commands_button_send()
                : m.commands_button_queue()}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <p className="text-body text-muted-foreground">{m.commands_dialog_output_body()}</p>
        {moving || !unit.connected ? (
          <p className="flex gap-2 rounded-md bg-warning/15 px-3 py-2 text-body text-warning">
            <TriangleExclamationPoint className="mt-0.5 size-4 shrink-0" />
            {moving
              ? m.commands_dialog_moving({ name: unit.name, speed: speed(unit.position.speed) })
              : m.commands_dialog_offline({ name: unit.name })}
          </p>
        ) : null}
        <Row label={m.commands_field_type_name({ name: unit.name })}>
          <Input
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            autoComplete="off"
            spellCheck={false}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && named && !commands.busy) go();
            }}
          />
        </Row>
        <Problem error={commands.error} />
      </div>
    </Modal>
  );
}
