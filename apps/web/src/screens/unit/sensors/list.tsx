// A unit's sensors on its Settings tab, beside the unit's own rows: the template it follows first,
// then its own sensors dragged into the order every reading shows in, added from a menu, each opened
// in the panel beside. A template's sensors lead and system sensors come last, both fixed in place
// and opened read-only.

import type { SensorBody, SensorDef, SensorKind, SensorTemplateRef } from '@routly/contract';
import {
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { say, type Unit } from '@/api';
import { sensorGlyph } from '@/components/domain/sensors/look';
import { GripVertical, Plus } from '@/components/icons';
import { FlatHost } from '@/components/layout/ContentContext';
import { SplitView } from '@/components/layout/SplitView';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { FailedState, ROW_SKELETON, Skeletons } from '@/components/ui/feedback';
import { MoreMenu } from '@/components/ui/menu';
import { RowSection } from '@/components/ui/setting-rows';
import { useRowClass } from '@/components/ui/setting-rows/base';
import { hasCamera, sensorsOf } from '@/domain/camera';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';
import { type AddChoice, addChoices, choiceName, draftOf } from './add';
import { sensorApi } from './api';
import { movable, movedBy, placed } from './order';
import { SensorPanel } from './panel';
import { afterCreate, afterDetach, type Open, onceEach } from './panel-state';
import { sensorStore } from './store';
import { TemplateRow } from './template';
import { TYPE_WORD } from './words';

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
  const [defs, setDefs] = useState<SensorDef[] | null>(null);
  const [parameters, setParameters] = useState<string[]>([]);
  const [following, setFollowing] = useState<SensorTemplateRef | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [open, setOpen] = useState<Open>(null);
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState<string | null>(null);
  const refocus = useRef<string | null>(null);
  const api = useMemo(() => sensorApi({ kind: 'unit', id: unit.id }), [unit.id]);
  const store = useMemo(
    () =>
      sensorStore(api, setDefs, say, (got) => {
        setParameters(got.parameters);
        setFollowing(got.template);
      }),
    [api],
  );

  const load = useCallback(() => {
    setFailed(null);
    store.load().catch((e: Error) => setFailed(e.message));
  }, [store]);
  useEffect(load, [load]);
  useEffect(() => {
    const id = refocus.current;
    if (!id) return;
    refocus.current = null;
    document.getElementById(`sensor-row-${id}`)?.focus();
  });

  const create = async (draft: SensorBody, n: number) => {
    setBusy(true);
    const made = await store.create(draft, m.unit_receipt_sensor_added());
    setBusy(false);
    if (made) setOpen((cur) => afterCreate(cur, n, made.id));
  };
  const follow = async (templateId: string | null) => {
    const done = templateId ? m.unit_receipt_template_applied() : m.unit_receipt_template_left();
    await store.replace(() => api.follow(templateId), done);
  };
  // The entry becomes the unit's own under new ids: the panel moves to the copy of the one open.
  const detach = useMemo(
    () =>
      onceEach(async (id: string, name: string) => {
        const got = await store.replace(() => api.detach(id), m.unit_receipt_sensor_detached());
        const copy = got?.sensors.find((c) => !c.template && c.name === name);
        if (copy) setOpen((cur) => afterDetach(cur, id, copy.id));
      }),
    [store, api],
  );
  const remove = useMemo(
    () =>
      onceEach((id: string) =>
        store.remove(id, m.unit_receipt_sensor_deleted()).then((gone) => {
          if (gone) {
            setOpen((cur) => (cur && 'id' in cur && cur.id === id ? null : cur));
          }
          return gone;
        }),
      ),
    [store],
  );

  const shownDefs = sensorsOf(unit, defs ?? []);
  const move = (id: string, step: -1 | 1) => {
    if (!defs) return;
    const next = movedBy(defs, id, step, (s) => shownDefs.includes(s));
    if (!next) return;
    refocus.current = id;
    void store.arrange(next);
  };
  const drop = (moved: string, target: string, after: boolean) => {
    const next = defs && placed(defs, moved, target, after);
    if (next) void store.arrange(next);
  };

  const shown = open && 'id' in open ? defs?.find((s) => s.id === open.id) : undefined;
  const context = {
    unitId: unit.id,
    others: (defs ?? []).filter((s) => s.id !== shown?.id),
    parameters,
    channels: unit.channels,
    camera: hasCamera(unit),
    mayWrite,
  };
  const panel = shown ? (
    <SensorPanel
      key={shown.id}
      {...context}
      sensor={shown}
      onClose={() => setOpen(null)}
      onPatch={async (change) => {
        const ok = await store.patch(shown.id, change);
        return ok ? true : (store.refusal() ?? false);
      }}
      onDelete={() => remove(shown.id)}
      onDetach={() => void detach(shown.id, shown.name)}
    />
  ) : open && 'draft' in open ? (
    <SensorPanel
      key={`new-${open.n}`}
      {...context}
      sensor={open.draft}
      busy={busy}
      onClose={() => setOpen(null)}
      onPatch={async () => true}
      onDelete={async () => false}
      onCreate={(draft) => void create(draft, open.n)}
    />
  ) : null;

  // Offered once the list is read: the choices depend on the sensors the unit already has.
  const add =
    mayWrite && defs && !failed ? (
      <AddSensorMenu
        have={defs.map((s) => s.type)}
        camera={hasCamera(unit)}
        onPick={(c) => setOpen({ draft: draftOf(c), n: Date.now() })}
      />
    ) : null;

  return (
    <SplitView editor aside={panel}>
      <div className="flex flex-col items-start gap-3 lg:flex-row">
        <div className="w-full min-w-0 lg:max-w-md lg:flex-1">{children}</div>
        <div className="w-full min-w-0 lg:max-w-xl lg:flex-[1.3]">
          <RowSection title={m.common_term_sensors()} action={add}>
            {failed ? (
              <FailedState title={m.common_error_unreachable()} error={failed} onRetry={load} />
            ) : null}
            {!defs && !failed ? <Skeletons n={3} className={ROW_SKELETON} /> : null}
            <ul className="contents">
              {defs ? (
                <TemplateRow
                  defs={defs}
                  following={following}
                  mayWrite={mayWrite}
                  onFollow={(id) => void follow(id)}
                />
              ) : null}
              {shownDefs.map((s) => (
                <SensorRow
                  key={s.id}
                  sensor={s}
                  active={shown?.id === s.id}
                  movable={mayWrite && movable(s)}
                  onOpen={() => setOpen({ id: s.id })}
                  onMove={(step) => move(s.id, step)}
                  onDragStart={() => setDragging(s.id)}
                  onDragEnd={() => setDragging(null)}
                  onDrop={(after) => {
                    if (dragging) drop(dragging, s.id, after);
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

/** Every type and preset, a type a unit holds one of greyed once `have` holds it. */
export function AddSensorMenu({
  have,
  camera = true,
  onPick,
  defaultOpen = false,
}: {
  have: SensorKind[];
  /** False for a unit without one: no type that reads its card or lens. */
  camera?: boolean;
  onPick: (choice: AddChoice) => void;
  defaultOpen?: boolean;
}) {
  return (
    <MoreMenu
      defaultOpen={defaultOpen}
      trigger={
        <Button variant="outline" size="sm">
          <Plus className="size-4" />
          {m.unit_button_add_sensor()}
        </Button>
      }
      items={addChoices(have, camera).map((c) => {
        const Glyph = sensorGlyph(c.icon);
        return {
          label: choiceName(c),
          icon: <Glyph />,
          disabled: c.disabled,
          group: c.preset ? m.unit_select_group_presets() : m.unit_select_group_types(),
          onSelect: () => onPick(c),
        };
      })}
    />
  );
}

export function SensorRow({
  sensor,
  active,
  movable,
  onOpen,
  onMove,
  onDragStart,
  onDragEnd,
  onDrop,
}: {
  sensor: Pick<SensorDef, 'id' | 'name' | 'type' | 'icon' | 'shown' | 'formula'> & {
    template?: SensorTemplateRef | null;
  };
  active: boolean;
  movable: boolean;
  onOpen: () => void;
  onMove?: (step: -1 | 1) => void;
  onDragStart: () => void;
  onDragEnd: () => void;
  onDrop: (after: boolean) => void;
}) {
  const Glyph = sensorGlyph(sensor.icon);
  const flat = useContext(FlatHost);
  return (
    <li
      draggable={movable}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onDragOver={(e) => {
        if (movable) e.preventDefault();
      }}
      onDrop={(e) => {
        e.preventDefault();
        const rect = e.currentTarget.getBoundingClientRect();
        onDrop(e.clientY > rect.top + rect.height / 2);
      }}
      aria-current={active || undefined}
      className={cn(useRowClass(), 'gap-2', !flat && 'pl-2', active && 'bg-muted even:bg-muted')}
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
        id={`sensor-row-${sensor.id}`}
        onClick={onOpen}
        onKeyDown={(e) => {
          if (!movable || !onMove || e.altKey || e.ctrlKey || e.metaKey) return;
          if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
          e.preventDefault();
          onMove(e.key === 'ArrowUp' ? -1 : 1);
        }}
        className="flex h-full min-w-0 flex-1 items-center gap-2.5 text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
      >
        <Glyph className="size-4 shrink-0 text-muted-foreground" />
        <span className={cn('min-w-0 truncate', !sensor.shown && 'text-muted-foreground')}>
          {sensor.name}
        </span>
        {sensor.shown ? null : <Badge>{m.unit_badge_hidden()}</Badge>}
        <span className="min-w-0 shrink truncate text-muted-foreground">
          {sensor.template?.name ?? TYPE_WORD[sensor.type]()}
        </span>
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
