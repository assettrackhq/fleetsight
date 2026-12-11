// Footage pulled from a unit's lane, as a unit's History pulls it: a stretch dragged on the lane,
// then one write that pulls it off the card and makes a card on the board at its start.

import { useState } from 'react';
import { api, type Quality, type SdRequest, type Unit, useSend } from '@/api';
import type { Span } from '@/charts/zoom';
import { RequestControls } from '@/components/domain/video/footage/controls';
import { minuteAround } from '@/components/domain/video/selection';
import { X } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/field';
import { Problem } from '@/components/ui/notice';
import { usableChannels } from '@/domain/channels';
import { iso } from '@/domain/time';
import { m } from '@/paraglide/messages.js';

/** The stretch being picked on a unit's lane, and the moment it was asked at, where the card goes. */
export type Picking = { unitId: string; at: number; selection: Span };

/** A minute around the moment, inside the span, as a click on History's timeline makes. */
export function pickAround(unitId: string, at: number, whole: Span): Picking {
  return { unitId, at, selection: minuteAround(at, whole) };
}

export function FootageBar({
  unit,
  at,
  selection,
  online,
  onCancel,
  onMade,
}: {
  unit: Unit;
  at: number;
  selection: Span;
  /** An offline camera is asked once it is back, as on a unit's footage. */
  online: boolean;
  onCancel: () => void;
  onMade: (eventId: string | null) => void;
}) {
  const lanes = usableChannels(unit).map(({ n, name }) => ({ n, name }));
  const [off, setOff] = useState<number[]>([]);
  const [quality, setQuality] = useState<Quality>('sd');
  const [note, setNote] = useState('');
  const { send, busy, error } = useSend();
  const channels = lanes.map((l) => l.n).filter((n) => !off.includes(n));

  async function ask() {
    const made = await send(
      () =>
        api.post<SdRequest>('/sd/requests', {
          vehicleId: unit.id,
          channels,
          from: iso(selection.from),
          to: iso(selection.to),
          mode: online ? 'now' : 'when_online',
          quality,
          card: {
            at: iso(Math.min(selection.to, Math.max(selection.from, at))),
            ...(note.trim() ? { note: note.trim() } : {}),
          },
        }),
      m.monitoring_receipt_task_created(),
    );
    if (made) onMade(made.eventId);
  }

  return (
    <div className="w-full space-y-1.5">
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1">
          <RequestControls
            compact={false}
            selection={selection}
            // The bar only shows the times: the lane's grips move them.
            moveFrom={() => {}}
            moveTo={() => {}}
            estimate={0}
            lanes={lanes}
            off={off}
            setOff={setOff}
            online={online}
            mayAsk
            busy={busy}
            channels={channels}
            ask={ask}
            quality={quality}
            setQuality={setQuality}
            extra={
              <Input
                aria-label={m.common_term_note()}
                placeholder={m.common_term_note()}
                value={note}
                onChange={(e) => setNote(e.currentTarget.value)}
                className="w-48"
              />
            }
          />
        </div>
        <Button
          variant="ghost"
          size="icon"
          aria-label={m.common_button_cancel()}
          title={m.common_button_cancel()}
          onClick={onCancel}
        >
          <X className="size-4" />
        </Button>
      </div>
      <Problem error={error} />
    </div>
  );
}
