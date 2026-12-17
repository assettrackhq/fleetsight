import type { PointerEvent as ReactPointerEvent, RefObject } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { Span } from '@/charts/zoom';
import { RangeFrame, useRangeDrag } from './selection';

const view = { from: 0, to: 100_000 };

function Grab({
  box,
  selection,
  onSelection,
  longest,
  captured,
}: {
  box: RefObject<HTMLElement | null>;
  selection: Span;
  onSelection: (next: Span) => void;
  longest?: number;
  captured: { drag?: ReturnType<typeof useRangeDrag> };
}) {
  captured.drag = useRangeDrag(box, view, selection, onSelection, longest);
  return null;
}

function setup(selection: Span, onSelection = vi.fn(), longest?: number) {
  const box = {
    current: {
      getBoundingClientRect: () => ({ left: 0, width: 1000 }),
    },
  } as unknown as RefObject<HTMLElement | null>;
  const captured: { drag?: ReturnType<typeof useRangeDrag> } = {};
  renderToStaticMarkup(
    <Grab
      box={box}
      selection={selection}
      onSelection={onSelection}
      longest={longest}
      captured={captured}
    />,
  );
  if (!captured.drag) throw new Error('hook did not render');
  return { drag: captured.drag, onSelection };
}

function pointer(overrides: {
  button?: number;
  isPrimary?: boolean;
  pointerId?: number;
  clientX?: number;
}) {
  const setPointerCapture = vi.fn();
  const stopPropagation = vi.fn();
  const event = {
    button: 0,
    isPrimary: true,
    pointerId: 1,
    clientX: 0,
    stopPropagation,
    currentTarget: { setPointerCapture },
    ...overrides,
  };
  return {
    event: event as unknown as ReactPointerEvent<HTMLElement>,
    setPointerCapture,
    stopPropagation,
  };
}

describe('useRangeDrag', () => {
  it('ignores non-primary buttons, so a right click leaves the selection alone', () => {
    const { drag, onSelection } = setup({ from: 100, to: 200 });
    const down = pointer({ button: 2, clientX: 500 });
    drag.down('new')(down.event);
    expect(down.setPointerCapture).not.toHaveBeenCalled();
    drag.up(pointer({ clientX: 500 }).event);
    expect(onSelection).not.toHaveBeenCalled();
  });

  it('tracks one pointer and ignores a second touch', () => {
    const { drag, onSelection } = setup({ from: 100, to: 200 });
    drag.down('new')(pointer({ pointerId: 1, clientX: 100 }).event);
    drag.down('new')(pointer({ pointerId: 2, isPrimary: false, clientX: 500 }).event);
    drag.move(pointer({ pointerId: 2, clientX: 700 }).event);
    drag.up(pointer({ pointerId: 2, clientX: 700 }).event);
    expect(onSelection).not.toHaveBeenCalled();
    drag.move(pointer({ pointerId: 1, clientX: 300 }).event);
    expect(onSelection).toHaveBeenLastCalledWith({ from: 10_000, to: 30_000 });
    drag.up(pointer({ pointerId: 1, clientX: 300 }).event);
    drag.move(pointer({ pointerId: 1, clientX: 400 }).event);
    expect(onSelection).toHaveBeenLastCalledWith({ from: 10_000, to: 30_000 });
  });

  it('ignores a second primary pointer while a drag is in progress', () => {
    const { drag, onSelection } = setup({ from: 100, to: 200 });
    drag.down('new')(pointer({ pointerId: 1, clientX: 100 }).event);
    drag.down('new')(pointer({ pointerId: 2, clientX: 500 }).event);
    drag.move(pointer({ pointerId: 1, clientX: 300 }).event);
    expect(onSelection).toHaveBeenCalledWith({ from: 10_000, to: 30_000 });
  });

  it('stops dragging when the pointer is cancelled', () => {
    const { drag, onSelection } = setup({ from: 100, to: 200 });
    drag.down('new')(pointer({ pointerId: 1, clientX: 100 }).event);
    drag.cancel(pointer({ pointerId: 1, clientX: 100 }).event);
    drag.move(pointer({ pointerId: 1, clientX: 300 }).event);
    drag.up(pointer({ pointerId: 1, clientX: 300 }).event);
    expect(onSelection).not.toHaveBeenCalled();
  });

  it('keeps dragging when another pointer is cancelled', () => {
    const { drag, onSelection } = setup({ from: 100, to: 200 });
    drag.down('new')(pointer({ pointerId: 1, clientX: 100 }).event);
    drag.cancel(pointer({ pointerId: 2, clientX: 100 }).event);
    drag.move(pointer({ pointerId: 1, clientX: 300 }).event);
    expect(onSelection).toHaveBeenCalledWith({ from: 10_000, to: 30_000 });
  });
});

function frame(selection: Span) {
  const { drag } = setup(selection);
  const html = renderToStaticMarkup(
    <RangeFrame view={view} selection={selection} down={drag.down} />,
  );
  const handles = [...html.matchAll(/<span class="([^"]*)" style="left:([^"]*)"/g)].map(
    (match) => ({ className: match[1] ?? '', left: match[2] ?? '' }),
  );
  const move = html.match(/class="([^"]*border-y-2[^"]*)"/)?.[1] ?? '';
  return { handles, move };
}

describe('RangeFrame', () => {
  it('keeps both grips in reach at the view edges and lets a full selection start a new drag', () => {
    const { handles, move } = frame(view);
    expect(handles).toHaveLength(2);
    expect(handles[0]?.className).not.toContain('-translate-x-full');
    expect(handles[0]?.left).toBe('0.000%');
    expect(handles[1]?.className).toContain('-translate-x-full');
    expect(handles[1]?.left).toBe('100.000%');
    expect(move).toContain('pointer-events-none');
  });

  it('faces outward for a selection inside the view', () => {
    const { handles, move } = frame({ from: 25_000, to: 75_000 });
    expect(handles[0]?.className).toContain('-translate-x-full');
    expect(handles[0]?.left).toBe('25.000%');
    expect(handles[1]?.className).not.toContain('-translate-x-full');
    expect(handles[1]?.left).toBe('75.000%');
    expect(move).toContain('pointer-events-auto');
  });

  it('clamps a selection wider than the view to its edges', () => {
    const { handles, move } = frame({ from: -50_000, to: 150_000 });
    expect(handles[0]?.left).toBe('0.000%');
    expect(handles[0]?.className).not.toContain('-translate-x-full');
    expect(handles[1]?.left).toBe('100.000%');
    expect(handles[1]?.className).toContain('-translate-x-full');
    expect(move).toContain('pointer-events-none');
  });
});
