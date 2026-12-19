// A unit's video: its cameras now, what the library kept of it, and what was asked off its card.

import { useState } from 'react';
import { can, WHY_NOT } from '@/access';
import type { Me, Unit } from '@/api';
import { DayStrip } from '@/components/domain/DayStrip';
import { LiveModule } from '@/components/domain/modules/video.js';
import { RequestsTable } from '@/components/domain/RequestsTable';
import { UnitFootage } from '@/components/domain/video/footage';
import { Download, X } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Segmented } from '@/components/ui/tabs';
import { ofDay, type When } from '@/domain/period';
import { useKeptSearchParams } from '@/lib/searchParams';
import { m } from '@/paraglide/messages.js';
import { LibraryBody } from '../video/Library/body';

const PARTS = ['live', 'library', 'requests'] as const;
type VideoPart = (typeof PARTS)[number];

export function UnitVideo({ unit, me, when }: { unit: Unit; me: Me; when: When }) {
  const [params, setParams] = useKeptSearchParams();
  const asked = params.get('video') as VideoPart | null;
  const part: VideoPart =
    asked && PARTS.includes(asked) ? asked : unit.connected ? 'live' : 'library';
  const [asking, setAsking] = useState(false);
  const mayAsk = can(me, 'sd.request');

  return (
    <>
      <div className="flex items-center gap-2">
        <Segmented<VideoPart>
          value={part}
          onChange={(next) =>
            setParams(
              (prev) => {
                const out = new URLSearchParams(prev);
                out.set('video', next);
                out.delete('open');
                return out;
              },
              { replace: true },
            )
          }
          options={[
            { value: 'live', label: m.common_badge_live() },
            { value: 'library', label: m.common_term_library() },
            { value: 'requests', label: m.common_term_requests() },
          ]}
        />
        {part === 'requests' ? (
          <Button
            variant={asking ? 'outline' : 'accent'}
            className="ml-auto"
            disabled={!mayAsk}
            title={mayAsk ? undefined : WHY_NOT}
            onClick={() => setAsking(!asking)}
          >
            {asking ? <X className="size-4" /> : <Download className="size-4" />}
            {asking ? m.common_button_close() : m.unit_button_request_footage()}
          </Button>
        ) : null}
      </div>

      {part === 'live' ? (
        // Grows only once a camera is on: until then the bar alone, not an empty black box.
        <Card className="flex min-h-0 flex-col overflow-hidden has-[>header+div]:flex-1">
          <LiveModule unit={unit} me={me} wide />
        </Card>
      ) : null}

      {part === 'library' ? (
        <LibraryBody me={me} unit={unit.id} source={null} view="gallery" fill />
      ) : null}

      {part === 'requests' ? (
        <>
          {asking ? (
            <Card className="overflow-hidden">
              <div className="border-b border-border px-4 py-1.5">
                <DayStrip
                  unitId={unit.id}
                  ymd={when.ymd}
                  onYmd={when.setYmd}
                  size={7}
                  arrows={false}
                  dots
                />
              </div>
              <div className="p-3">
                <UnitFootage unit={unit} me={me} period={ofDay(when.ymd)} onDay={when.setYmd} />
              </div>
            </Card>
          ) : null}
          <RequestsTable me={me} unit={unit.id} fill />
        </>
      ) : null}
    </>
  );
}
