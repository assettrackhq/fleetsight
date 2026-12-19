// Monitoring's live view: the units whose camera is online over the map, and their windows on
// top. A click on a unit puts its window up or takes it down; a window is moved and sized by hand.
// Every stream costs the SIM, so the wall stops itself on a hidden tab and after ten minutes.

import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { can } from '@/access';
import type { Me, Unit, Zone } from '@/api';
import { limits } from '@/app/limits';
import { FleetMap } from '@/components/domain/maps';
import {
  addChannel,
  dropChannel,
  pauseAll,
  record,
  resume,
  stop,
  useRecordings,
} from '@/components/domain/recording';
import { Button } from '@/components/ui/button';
import { Confirm } from '@/components/ui/modal';
import { MINUTE_MS } from '@/domain/time';
import { m } from '@/paraglide/messages.js';
import { DockPane, useDock } from '../dock';
import { Worklist } from '../Worklist';
import { type Box, fitBox, nextBox } from './place';
import { UnitWindow } from './window';

/** Ten minutes of watching, then the wall asks whether anyone is still there. */
const ASK_AFTER_MS = 10 * MINUTE_MS;

type Cam = { vehicleId: string; channel: number };

export function LiveView({
  me,
  units,
  title,
  menu,
  zones,
}: {
  me: Me;
  units: Unit[] | null;
  title?: string;
  menu?: ReactNode;
  zones?: Zone[];
}) {
  const mayRecord = can(me, 'video.record');
  const recs = useRecordings();
  const [boxes, setBoxes] = useState<Record<string, Box>>({});
  const [order, setOrder] = useState<string[]>([]);
  const [watched, setWatched] = useState<Cam[]>([]);
  const [paused, setPaused] = useState(false);
  const [asking, setAsking] = useState(false);
  const row = useRef<HTMLDivElement>(null);
  const dock = useDock(row);
  const wall = useRef<HTMLDivElement>(null);
  /** The recordings the wall paused when it stopped, and so resumes when it starts again. */
  const halted = useRef<number[]>([]);
  const [area, setArea] = useState({ w: 1000, h: 600 });
  const running = (id: string) => recs.find((r) => r.unitId === id && r.endedAt === null) ?? null;

  useEffect(() => {
    const el = wall.current;
    if (!el) return;
    const seen = new ResizeObserver(() => setArea({ w: el.clientWidth, h: el.clientHeight }));
    seen.observe(el);
    return () => seen.disconnect();
  }, []);

  // A unit's pane hands it over by address: it comes up on the wall.
  const [params] = useSearchParams();
  const asked = params.get('unit');
  // biome-ignore lint/correctness/useExhaustiveDependencies: only the address arriving puts it up
  useEffect(() => {
    if (asked && !boxes[asked]) put(asked);
  }, [asked]);

  // A recording started elsewhere, on the unit's own pane say, comes onto the wall too.
  const recIds = mayRecord ? recs.filter((r) => r.endedAt === null).map((r) => r.unitId) : [];
  useEffect(() => {
    for (const id of recIds) if (!boxes[id]) put(id);
  });

  function put(id: string) {
    setBoxes((all) => (all[id] ? all : { ...all, [id]: nextBox(Object.values(all), area.w) }));
    setOrder((all) => [...all.filter((x) => x !== id), id]);
  }

  const onWall = Object.keys(boxes);
  // A camera that is not online cannot be asked for a picture, so it is not offered; one that was
  // being watched stays in the list, marked Offline, until it is taken down.
  const live = units?.filter((u) => u.connected || boxes[u.id]) ?? null;
  const camsOf = (id: string) =>
    mayRecord
      ? (running(id)?.channels ?? [])
      : watched.filter((c) => c.vehicleId === id).map((c) => c.channel);
  const total = onWall.reduce((n, id) => n + camsOf(id).length, 0);

  function camera(unit: Unit, channel: number) {
    const on = camsOf(unit.id).includes(channel);
    if (!on && total >= limits().liveTilesMost) return;
    wake();
    if (!mayRecord)
      return setWatched((all) =>
        on
          ? all.filter((c) => !(c.vehicleId === unit.id && c.channel === channel))
          : [...all, { vehicleId: unit.id, channel }],
      );
    const rec = running(unit.id);
    if (on) dropChannel(unit.id, channel);
    else if (rec) addChannel(unit, channel);
    else record(unit, [channel]);
  }

  /** Several picked at once, for someone who may record: one recording of them all, as room allows. */
  function cameras(unit: Unit, channels: number[]) {
    wake();
    record(unit, channels.slice(0, Math.max(0, limits().liveTilesMost - total)));
  }

  function wake() {
    for (const key of halted.current) resume(key);
    halted.current = [];
    setPaused(false);
  }

  /** Off the wall; a recording stops, and the sidebar asks whether to save it. */
  function remove(id: string) {
    const rec = running(id);
    if (rec) stop(rec.key);
    setBoxes(({ [id]: _, ...rest }) => rest);
    setWatched((all) => all.filter((c) => c.vehicleId !== id));
  }
  const toggle = (id: string) => (boxes[id] ? remove(id) : put(id));

  // The tab going away is the commonest way a stream is left running for an hour.
  useEffect(() => {
    const onHidden = () => {
      if (document.hidden) setPaused(true);
    };
    document.addEventListener('visibilitychange', onHidden);
    return () => document.removeEventListener('visibilitychange', onHidden);
  }, []);

  // Watching has a deadline: a wall left open overnight spends the whole data plan.
  useEffect(() => {
    if (paused || asking || total === 0) return;
    const timer = window.setTimeout(() => setAsking(true), ASK_AFTER_MS);
    return () => window.clearTimeout(timer);
  }, [paused, total, asking]);

  const stopAll = useCallback(() => {
    setAsking(false);
    // A recording orders its camera's stream itself, so pausing the tiles alone stops nothing.
    halted.current = pauseAll();
    setPaused(true);
  }, []);

  return (
    <>
      <FleetMap units={live ?? []} onSelect={toggle} zones={zones} className="absolute inset-0" />
      <div ref={row} className="pointer-events-none absolute inset-0 flex items-start gap-3 p-3">
        <DockPane dock={dock}>
          {(className) => (
            <Worklist
              className={className}
              units={live}
              chosen={null}
              onPick={toggle}
              picked={onWall}
              bare
              title={title}
              menu={menu}
            />
          )}
        </DockPane>
        <div ref={wall} className="relative min-w-0 flex-1 self-stretch">
          {onWall.map((id) => {
            const unit = units?.find((u) => u.id === id);
            const box = boxes[id];
            if (!unit || !box) return null;
            return (
              <UnitWindow
                key={id}
                unit={unit}
                channels={camsOf(id)}
                rec={mayRecord ? running(id) : null}
                ended={recs.find((r) => r.unitId === id && r.endedAt !== null) ?? null}
                mayRecord={mayRecord}
                full={total >= limits().liveTilesMost}
                paused={paused}
                box={fitBox(box, area.w)}
                z={order.indexOf(id) + 1}
                area={area}
                onBox={(next) => setBoxes((all) => ({ ...all, [id]: next }))}
                onFront={() =>
                  setOrder((all) =>
                    all[all.length - 1] === id ? all : [...all.filter((x) => x !== id), id],
                  )
                }
                onCamera={(n) => camera(unit, n)}
                onCameras={(ns) => cameras(unit, ns)}
              />
            );
          })}
        </div>
      </div>
      {paused && total > 0 ? (
        <Button
          variant="accent"
          size="sm"
          onClick={wake}
          className="absolute bottom-4 left-1/2 z-50 -translate-x-1/2 shadow-pop"
        >
          {m.monitoring_button_resume()}
        </Button>
      ) : null}
      <Confirm
        open={asking}
        onClose={stopAll}
        onConfirm={() => setAsking(false)}
        title={m.monitoring_dialog_still_watching()}
        verb={m.monitoring_dialog_keep_watching()}
        cancel={m.monitoring_dialog_stop_watching()}
      />
    </>
  );
}
