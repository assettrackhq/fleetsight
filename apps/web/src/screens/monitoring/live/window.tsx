// One unit's window on the live wall: dragged by its bar, sized from its corner. It is taken down
// from the unit list, so the bar carries only the cameras and the recording.

import { useEffect, useRef } from 'react';
import type { Unit } from '@/api';
import type { Rec } from '@/components/domain/recording';
import { UnitLive } from '@/components/domain/video/live';
import { type Box, snap } from './place';

/** Small enough to tuck away, large enough that the bar and one picture still read. */
const MIN_W = 320;
const MIN_H = 220;

export function UnitWindow({
  unit,
  channels,
  rec,
  ended,
  mayRecord,
  full,
  paused,
  box,
  z,
  area,
  onBox,
  onFront,
  onCamera,
  onCameras,
}: {
  unit: Unit;
  channels: number[];
  rec: Rec | null;
  /** A recording of this unit that stopped and waits to be saved or discarded. */
  ended: Rec | null;
  mayRecord: boolean;
  /** The wall holds as many cameras as it may: chips that would add one are off. */
  full: boolean;
  paused: boolean;
  box: Box;
  z: number;
  /** The wall itself, so a window is never dragged out of reach. */
  area: { w: number; h: number };
  onBox: (box: Box) => void;
  onFront: () => void;
  onCamera: (channel: number) => void;
  onCameras: (channels: number[]) => void;
}) {
  const from = useRef<{ x: number; y: number; box: Box } | null>(null);
  const dragging = useRef<(() => void) | null>(null);
  useEffect(() => () => dragging.current?.(), []);

  function grab(e: React.PointerEvent, resize: boolean) {
    if ((e.target as HTMLElement).closest('button') && !resize) return;
    e.preventDefault();
    onFront();
    dragging.current?.();
    from.current = { x: e.clientX, y: e.clientY, box };
    const move = (ev: PointerEvent) => {
      const start = from.current;
      if (!start) return;
      const dx = ev.clientX - start.x;
      const dy = ev.clientY - start.y;
      const b = start.box;
      onBox(
        resize
          ? { ...b, w: snap(Math.max(MIN_W, b.w + dx)), h: snap(Math.max(MIN_H, b.h + dy)) }
          : {
              ...b,
              x: snap(Math.min(Math.max(0, b.x + dx), Math.max(0, area.w - 80))),
              y: snap(Math.min(Math.max(0, b.y + dy), Math.max(0, area.h - 40))),
            },
      );
    };
    const up = () => {
      from.current = null;
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
    };
    dragging.current = up;
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  }

  return (
    <section
      onPointerDown={onFront}
      style={{ left: box.x, top: box.y, width: box.w, height: box.h, zIndex: z }}
      className="pointer-events-auto absolute flex flex-col overflow-hidden rounded-lg border border-border bg-card shadow-pop"
    >
      <UnitLive
        unit={unit}
        channels={channels}
        rec={rec}
        ended={ended}
        mayRecord={mayRecord}
        full={full}
        paused={paused}
        fill
        named
        bar={{
          onPointerDown: (e) => grab(e, false),
          className: 'cursor-grab touch-none select-none active:cursor-grabbing',
        }}
        onCamera={onCamera}
        onCameras={onCameras}
      />
      <span
        onPointerDown={(e) => grab(e, true)}
        className="absolute right-0 bottom-0 z-10 size-4 cursor-nwse-resize touch-none after:absolute after:right-1 after:bottom-1 after:size-2 after:border-r-2 after:border-b-2 after:border-muted-foreground"
      />
    </section>
  );
}
