// Monitoring's live view: the units whose camera is online over the map, and their windows on
// top. A click on a unit puts its window up or takes it down; a window is moved and sized by hand.
// Every stream costs the SIM, so the wall stops itself on a hidden tab and after ten minutes.

import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { can } from '@/access';
import {
  api,
  type Layout,
  type Layouts,
  type Me,
  type Unit,
  useLoad,
  useSend,
  type Zone,
} from '@/api';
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
import { hasCamera } from '@/domain/camera';
import { m } from '@/paraglide/messages.js';
import { DockPane, useDock } from '../dock';
import { Worklist } from '../Worklist';
import { LayoutBar } from './layout-bar';
import { type Box, fitBox, nextBox } from './place';
import { SaveLayoutDialog } from './save-layout-dialog';
import { ASK_AFTER_MS, type Cam, onWallOf, tilesOf } from './wall';
import { UnitWindow } from './window';

export function LiveView({
  me,
  units: listed,
  fleet,
  asked,
  title,
  menu,
  zones,
}: {
  me: Me;
  /** The units of the list, by its status filter. */
  units: Unit[] | null;
  /** Every unit: what is watched counts whether the list has it or not. */
  fleet: Unit[] | null;
  /** The unit with a camera the address names, once the units have loaded. */
  asked?: string | null;
  title?: string;
  menu?: ReactNode;
  zones?: Zone[];
}) {
  const units = listed?.filter(hasCamera) ?? null;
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
  const layoutsLoad = useLoad<Layouts>('/live/layouts');
  const {
    send: saveLayoutRequest,
    busy: savingLayout,
    error: layoutError,
    clear: clearLayoutError,
  } = useSend();
  const [savingOpen, setSavingOpen] = useState(false);
  const [layoutName, setLayoutName] = useState('');
  const [chosenLayout, setChosenLayout] = useState('');
  const running = (id: string) => recs.find((r) => r.unitId === id && r.endedAt === null) ?? null;

  useEffect(() => {
    const el = wall.current;
    if (!el) return;
    const seen = new ResizeObserver(() => setArea({ w: el.clientWidth, h: el.clientHeight }));
    seen.observe(el);
    return () => seen.disconnect();
  }, []);

  // A unit's pane hands it over by address: it comes up on the wall.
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

  const onWall = onWallOf(boxes, fleet);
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

  const closeSave = () => {
    setSavingOpen(false);
    clearLayoutError();
  };

  const stopAll = useCallback(() => {
    setAsking(false);
    // A recording orders its camera's stream itself, so pausing the tiles alone stops nothing.
    halted.current = pauseAll();
    setPaused(true);
  }, []);

  const wallTiles = onWall.flatMap((id) => tilesOf(id, camsOf(id), boxes[id]));

  async function saveLayout() {
    if (wallTiles.length === 0) return;
    const made = await saveLayoutRequest(
      () =>
        api.post<Layout>('/live/layouts', {
          name: layoutName.trim() || m.monitoring_text_default_layout(),
          tiles: wallTiles,
        }),
      m.monitoring_receipt_layout_saved(),
    );
    if (!made) return;
    setSavingOpen(false);
    setLayoutName('');
    setChosenLayout(made.id);
    layoutsLoad.reload();
  }

  async function removeLayout() {
    if (!chosenLayout) return;
    const gone = await saveLayoutRequest(async () => {
      await api.del(`/live/layouts/${chosenLayout}`);
      return true;
    }, m.monitoring_receipt_layout_deleted());
    if (!gone) return;
    setChosenLayout('');
    layoutsLoad.reload();
  }

  function applyLayout(layout: Layout) {
    const grouped = new Map<string, { channels: number[]; span: 1 | 2 }>();
    for (const tile of layout.tiles) {
      const group = grouped.get(tile.vehicleId) ?? { channels: [], span: 1 };
      if (!group.channels.includes(tile.channel)) group.channels.push(tile.channel);
      if (tile.span > group.span) group.span = tile.span;
      grouped.set(tile.vehicleId, group);
    }
    for (const id of Object.keys(boxes)) {
      const rec = running(id);
      if (rec) stop(rec.key);
    }
    const byId = new Map((units ?? []).map((unit) => [unit.id, unit]));
    const nextBoxes: Record<string, Box> = {};
    const nextOrder: string[] = [];
    const nextWatched: Cam[] = [];
    const nextRecords: { unit: Unit; channels: number[] }[] = [];
    let taken: Box[] = [];
    for (const [id, group] of grouped) {
      const unit = byId.get(id);
      if (!unit) continue;
      const box = nextBox(taken, area.w, group.span);
      taken = [...taken, box];
      nextBoxes[id] = box;
      nextOrder.push(id);
      if (mayRecord) nextRecords.push({ unit, channels: group.channels });
      else for (const channel of group.channels) nextWatched.push({ vehicleId: id, channel });
    }
    setBoxes(nextBoxes);
    setOrder(nextOrder);
    setWatched(nextWatched);
    for (const { unit, channels } of nextRecords) record(unit, channels);
    wake();
  }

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
              empty={m.monitoring_empty_no_camera_online()}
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
      <LayoutBar
        layouts={layoutsLoad.data?.layouts ?? []}
        chosen={chosenLayout}
        error={layoutsLoad.error ?? layoutError}
        canSave={wallTiles.length > 0}
        busy={savingLayout}
        onChoose={(id) => {
          setChosenLayout(id);
          const layout = layoutsLoad.data?.layouts.find((one) => one.id === id);
          if (layout) applyLayout(layout);
        }}
        onSave={() => {
          clearLayoutError();
          setLayoutName('');
          setSavingOpen(true);
        }}
        onDelete={() => void removeLayout()}
      />
      <SaveLayoutDialog
        open={savingOpen}
        name={layoutName}
        busy={savingLayout}
        disabled={wallTiles.length === 0}
        onName={setLayoutName}
        onClose={closeSave}
        onConfirm={() => void saveLayout()}
      />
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
