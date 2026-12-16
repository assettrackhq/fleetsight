// The navigation pane's second step: what one unit is doing, what is wrong with it, its video, and a row per module.
// One line for the unit and when it last spoke, where it is, then the chips a person picked for
// this unit, then the module rows they chose, each showing the value behind it.

import { useEffect, useRef, useState } from 'react';
import { type BoardCounts, type DayCounts, type Unit, useLoad } from '@/api';
import { POLL_MS } from '@/api/rhythm';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Panel } from '@/components/ui/panel';
import { CARD_META } from '@/domain/meta';
import { ofDay } from '@/domain/period';
import { todayYmd } from '@/domain/time';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';
import { CardChips } from './CardChips';
import { CardMenu, CardRows } from './CardRows';
import type { ModuleKey } from './modules';
import { useCardRows } from './rows';
import { LastMessage, Location } from './UnitFacts';
import { UNIT_LINE, UnitSummary } from './Worklist';

export function UnitCard({
  unit,
  path,
  chips,
  onChips,
  onModule,
  onBack,
  className,
}: {
  unit: Unit;
  path: { label: string; onSelect: () => void }[];
  /** The chips picked for this unit's card, in order, and changing them. */
  chips: string[];
  onChips: (next: string[]) => void;
  onModule: (key: ModuleKey) => void;
  /** Back to the units list. */
  onBack: () => void;
  className?: string;
}) {
  const [rows, setRows] = useCardRows();
  const [editing, setEditing] = useState(false);
  // Leaving editing hands focus back to the ⋯ that started it.
  const head = useRef<HTMLSpanElement>(null);
  const was = useRef(editing);
  useEffect(() => {
    if (was.current && !editing) head.current?.querySelector('button')?.focus();
    was.current = editing;
  }, [editing]);
  // The card is reused for the next unit picked, which opens out of edit mode; the ⋯ keeps no
  // focus for it, since the pick came from elsewhere.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the unit's id is the trigger
  useEffect(() => {
    was.current = false;
    setEditing(false);
  }, [unit.id]);

  // Today's trips and events: the rows say what the day holds so far.
  const today = ofDay(todayYmd());
  const { data: counts } = useLoad<DayCounts>(
    `/vehicles/${unit.id}/days?from=${todayYmd()}&to=${todayYmd()}`,
    POLL_MS.slow,
  );
  const { data: states } = useLoad<BoardCounts>(
    `/events/counts?unit=${unit.id}&from=${today.from}&to=${today.to}`,
    POLL_MS.slow,
  );
  const trips = counts?.days[0]?.trips;
  const byState = (Object.keys(CARD_META) as (keyof typeof CARD_META)[])
    .map((status) => ({ status, n: states?.[status] ?? 0 }))
    .filter((x) => x.n > 0);

  /** Each row says what is behind it, so the card is read first and opened second. */
  const values = {
    info: unit.model || unit.plate,
    timeline: !states ? (
      ''
    ) : (
      <span className="inline-flex items-center gap-1">
        {trips ? <span>{m.monitoring_text_trips_count({ count: trips })}</span> : null}
        {byState.map(({ status, n }) => (
          <Badge key={status} tone={CARD_META[status].tone}>
            {m.monitoring_badge_state_count({
              count: n,
              state: CARD_META[status].label.toLowerCase(),
            })}
          </Badge>
        ))}
        {!trips && !byState.length ? m.monitoring_text_nothing_today() : null}
      </span>
    ),
    video:
      unit.status === 'offline'
        ? m.monitoring_text_camera_unknown()
        : unit.connected
          ? m.monitoring_text_camera_online()
          : m.monitoring_text_camera_offline(),
  };

  return (
    <Panel
      title={unit.name}
      path={path}
      onBack={onBack}
      titleTo={`/units/${unit.id}`}
      expandable={false}
      menu={
        editing ? (
          <Button variant="accent" size="sm" onClick={() => setEditing(false)}>
            {m.common_button_done()}
          </Button>
        ) : (
          <span ref={head} className="contents">
            <CardMenu rows={rows} onRows={setRows} onEdit={() => setEditing(true)} />
          </span>
        )
      }
      className={className}
    >
      <div className={cn(UNIT_LINE, 'items-center pb-1')}>
        <UnitSummary unit={unit} line={false} dot>
          <LastMessage unit={unit} />
        </UnitSummary>
      </div>
      <Location unit={unit} />
      <CardChips
        unit={unit}
        chips={chips}
        onChips={onChips}
        editing={editing}
        onEditing={setEditing}
      />
      <CardRows
        rows={rows}
        onRows={setRows}
        values={values}
        editing={editing}
        onModule={onModule}
      />
    </Panel>
  );
}
