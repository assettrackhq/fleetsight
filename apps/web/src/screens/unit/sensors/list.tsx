// A unit's sensors on its Settings tab, beside the unit's own rows: dragged into the order every
// reading shows in, added from a menu, each opened in the panel beside. System sensors come last,
// fixed in place, and open read-only.

import type { SensorBody, SensorDef, SensorPatch } from '@fleetsight-core/contract';
import { type ReactNode, useEffect, useState } from 'react';
import { say, type Unit } from '@/api';
import { sensorGlyph } from '@/components/domain/sensors/look';
import { GripVertical, Plus } from '@/components/icons';
import { SplitView } from '@/components/layout/SplitView';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { MoreMenu } from '@/components/ui/menu';
import { RowSection } from '@/components/ui/setting-rows';
import { useRowClass } from '@/components/ui/setting-rows/base';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';
import { addChoices, choiceName, draftOf } from './add';
import { sensorApi } from './api';
import { SensorPanel } from './panel';
import { TYPE_WORD } from './words';

type Open = { id: string } | { draft: SensorBody; n: number } | null;

const systemLast = (all: SensorDef[]) => [
  ...all.filter((s) => s.type !== 'system'),
  ...all.filter((s) => s.type === 'system'),
];

/** The list with `moved` put in the place of `target`, system sensors kept at the end. */
export function movedBefore(all: SensorDef[], moved: string, target: string): SensorDef[] {
  const one = all.find((s) => s.id === moved);
  if (!one || moved === target) return all;
  const rest = all.filter((s) => s.id !== moved);
  rest.splice(
    rest.findIndex((s) => s.id === target),
    0,
    one,
  );
  return systemLast(rest);
}

export function SensorsSection({
  unit,
  mayWrite,
  children,
}: {
  unit: Unit;
  mayWrite: boolean;
  /** What sits before the sensors on the tab: the unit's own rows. */
  children: ReactNode;
}) {
  const queue = sensorApi(unit.id);
  const [defs, setDefs] = useState<SensorDef[] | null>(null);
  const [open, setOpen] = useState<Open>(null);
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState<string | null>(null);

  const load = () =>
    queue.load().then(
      (got) => setDefs(systemLast(got.sensors)),
      (e: Error) => say(e.message),
    );
  // biome-ignore lint/correctness/useExhaustiveDependencies: loads once per unit; the tab is keyed by it.
  useEffect(() => void load(), [unit.id]);

  // A refusal is said and the list reloaded from what the server keeps, unless a write still waits.
  async function write<T>(run: () => Promise<T>, done?: string) {
    try {
      const answer = await run();
      if (done) say(done);
      return answer;
    } catch (e) {
      say((e as Error).message);
      if (queue.idle()) void load();
      return undefined;
    }
  }

  // An answer for one sensor or for the whole list is taken only when no write waits behind it:
  // until then what the list shows is newer than what the server has said.
  const patch = async (id: string, change: SensorPatch) => {
    setDefs((all) => all?.map((s) => (s.id === id ? { ...s, ...change } : s)) ?? all);
    const got = await write(() => queue.patch(id, change));
    if (got && queue.idle()) setDefs((all) => all?.map((s) => (s.id === id ? got : s)) ?? all);
  };
  const reorder = async (moved: string, target: string) => {
    if (!defs) return;
    const next = movedBefore(defs, moved, target);
    setDefs(next);
    const got = await write(() => queue.order(next.map((s) => s.id)));
    if (got && queue.idle()) setDefs(systemLast(got.sensors));
  };
  const create = async (draft: SensorBody) => {
    setBusy(true);
    const made = await write(() => queue.create(draft), m.unit_receipt_sensor_added());
    setBusy(false);
    if (!made) return;
    setDefs((all) => systemLast([...(all ?? []), made]));
    setOpen({ id: made.id });
  };
  const remove = async (id: string) => {
    const gone = await write(() => queue.remove(id), m.unit_receipt_sensor_deleted());
    if (!gone) return;
    setDefs((all) => all?.filter((s) => s.id !== id) ?? all);
    setOpen(null);
  };

  const shown = open && 'id' in open ? defs?.find((s) => s.id === open.id) : undefined;
  const panel = shown ? (
    <SensorPanel
      key={shown.id}
      sensor={shown}
      mayWrite={mayWrite}
      onClose={() => setOpen(null)}
      onPatch={(change) => void patch(shown.id, change)}
      onDelete={() => void remove(shown.id)}
    />
  ) : open && 'draft' in open ? (
    <SensorPanel
      key={`new-${open.n}`}
      sensor={open.draft}
      mayWrite={mayWrite}
      busy={busy}
      onClose={() => setOpen(null)}
      onPatch={() => undefined}
      onDelete={() => undefined}
      onCreate={(draft) => void create(draft)}
    />
  ) : null;

  const add = mayWrite ? (
    <MoreMenu
      trigger={
        <Button variant="outline" size="sm">
          <Plus className="size-4" />
          {m.unit_button_add_sensor()}
        </Button>
      }
      items={addChoices(defs?.map((s) => s.type) ?? []).map((c) => {
        const Glyph = sensorGlyph(c.icon);
        return {
          label: choiceName(c),
          icon: <Glyph />,
          disabled: c.disabled,
          group: c.preset ? m.unit_select_group_presets() : m.unit_select_group_types(),
          onSelect: () => setOpen({ draft: draftOf(c), n: Date.now() }),
        };
      })}
    />
  ) : null;

  return (
    <SplitView editor aside={panel}>
      <div className="flex flex-col items-start gap-3 lg:flex-row">
        <div className="w-full min-w-0 lg:max-w-md lg:flex-1">{children}</div>
        <div className="w-full min-w-0 lg:max-w-xl lg:flex-[1.3]">
          <RowSection title={m.common_term_sensors()} action={add}>
            <ul className="contents">
              {(defs ?? []).map((s) => (
                <SensorRow
                  key={s.id}
                  sensor={s}
                  active={shown?.id === s.id}
                  movable={mayWrite && s.type !== 'system'}
                  onOpen={() => setOpen({ id: s.id })}
                  onDragStart={() => setDragging(s.id)}
                  onDragEnd={() => setDragging(null)}
                  onDrop={() => {
                    if (dragging && s.type !== 'system') void reorder(dragging, s.id);
                  }}
                />
              ))}
            </ul>
          </RowSection>
        </div>
      </div>
    </SplitView>
  );
}

function SensorRow({
  sensor,
  active,
  movable,
  onOpen,
  onDragStart,
  onDragEnd,
  onDrop,
}: {
  sensor: SensorDef;
  active: boolean;
  movable: boolean;
  onOpen: () => void;
  onDragStart: () => void;
  onDragEnd: () => void;
  onDrop: () => void;
}) {
  const Glyph = sensorGlyph(sensor.icon);
  return (
    <li
      draggable={movable}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onDragOver={(e) => {
        if (movable) e.preventDefault();
      }}
      onDrop={onDrop}
      aria-current={active || undefined}
      className={cn(useRowClass(), 'gap-2 pl-2', active && 'bg-muted even:bg-muted')}
    >
      <GripVertical
        className={cn(
          'size-3.5 shrink-0 text-muted-foreground',
          movable ? 'cursor-grab' : 'opacity-0',
        )}
        aria-hidden
      />
      <button
        type="button"
        onClick={onOpen}
        className="flex h-full min-w-0 flex-1 items-center gap-2.5 text-left outline-none"
      >
        <Glyph className="size-4 shrink-0 text-muted-foreground" />
        <span className={cn('min-w-0 truncate', !sensor.shown && 'text-muted-foreground')}>
          {sensor.name}
        </span>
        {sensor.shown ? null : <Badge>{m.unit_badge_hidden()}</Badge>}
        <span className="shrink-0 text-muted-foreground">{TYPE_WORD[sensor.type]()}</span>
        <span
          className="ml-auto min-w-0 max-w-[45%] truncate font-mono text-caption text-muted-foreground"
          title={sensor.formula}
        >
          {sensor.formula}
        </span>
      </button>
    </li>
  );
}
