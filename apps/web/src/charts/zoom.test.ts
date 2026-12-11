import { describe, expect, it } from 'vitest';
import { drawn, followed, panned, wheeled, zoomed } from './zoom';

const whole = { from: 0, to: 1000_000 };

describe('panned', () => {
  it('moves the view and stops it at either edge', () => {
    expect(panned({ from: 100_000, to: 200_000 }, 50_000, whole)).toEqual({
      from: 150_000,
      to: 250_000,
    });
    expect(panned({ from: 100_000, to: 200_000 }, -500_000, whole)).toEqual({
      from: 0,
      to: 100_000,
    });
    expect(panned({ from: 800_000, to: 900_000 }, 500_000, whole)).toEqual({
      from: 900_000,
      to: 1000_000,
    });
  });
});

describe('zoomed', () => {
  it('keeps the moment under the pointer where it was', () => {
    const view = { from: 0, to: 400_000 };
    const next = zoomed(view, 0.5, 100_000, whole);
    expect(next).toEqual({ from: 50_000, to: 250_000 });
    expect((100_000 - next.from) / (next.to - next.from)).toBe(0.25);
  });

  it('stops at the narrowest view and at the whole span', () => {
    expect(zoomed({ from: 0, to: 20_000 }, 0.1, 10_000, whole, 10_000)).toEqual({
      from: 5_000,
      to: 15_000,
    });
    expect(zoomed({ from: 400_000, to: 600_000 }, 100, 500_000, whole)).toEqual(whole);
  });

  it('stops at the widest view a chart names', () => {
    expect(zoomed({ from: 400_000, to: 600_000 }, 100, 500_000, whole, 1, 300_000)).toEqual({
      from: 350_000,
      to: 650_000,
    });
  });
});

describe('wheeled', () => {
  const nav = { whole, onView: () => {}, min: 10_000 };
  const view = { from: 400_000, to: 600_000 };
  const wheel = { deltaX: 0, deltaY: 0, deltaMode: 0, shiftKey: false, ctrlKey: false };

  it('zooms in on a scroll up and out on a scroll down, around the pointer', () => {
    const inward = wheeled(view, { ...wheel, deltaY: -100 }, 0.25, 1000, nav);
    expect(inward).not.toBeNull();
    if (!inward) return;
    expect(inward.to - inward.from).toBeLessThan(200_000);
    expect(inward.from + 0.25 * (inward.to - inward.from)).toBeCloseTo(450_000);
    const outward = wheeled(view, { ...wheel, deltaY: 100 }, 0.5, 1000, nav);
    expect((outward?.to ?? 0) - (outward?.from ?? 0)).toBeGreaterThan(200_000);
  });

  it('zooms the same way on a pinch, which comes as a wheel with Ctrl', () => {
    const pinch = wheeled(view, { ...wheel, deltaY: -10, ctrlKey: true }, 0.5, 1000, nav);
    expect((pinch?.to ?? 0) - (pinch?.from ?? 0)).toBeLessThan(200_000);
  });

  it('leaves the scroll to the page at the narrowest and the widest view', () => {
    expect(wheeled({ from: 0, to: 10_000 }, { ...wheel, deltaY: -100 }, 0.5, 1000, nav)).toBeNull();
    expect(wheeled(whole, { ...wheel, deltaY: 100 }, 0.5, 1000, nav)).toBeNull();
  });

  it('pans on a sideways scroll or Shift with the wheel, stopped at the edges', () => {
    expect(wheeled(view, { ...wheel, deltaX: 100 }, 0.5, 1000, nav)).toEqual({
      from: 420_000,
      to: 620_000,
    });
    expect(wheeled(view, { ...wheel, deltaY: -100, shiftKey: true }, 0.5, 1000, nav)).toEqual({
      from: 380_000,
      to: 580_000,
    });
    const edge = { from: 800_000, to: 1000_000 };
    expect(wheeled(edge, { ...wheel, deltaX: 500 }, 0.5, 1000, nav)).toEqual(edge);
  });

  it('counts a wheel in lines as so many pixels', () => {
    expect(wheeled(view, { ...wheel, deltaX: 5, deltaMode: 1 }, 0.5, 1000, nav)).toEqual({
      from: 416_000,
      to: 616_000,
    });
  });
});

describe('followed', () => {
  const view = { from: 100_000, to: 200_000 };

  it('keeps the view while the play position is inside it', () => {
    expect(followed(view, 150_000, 190_000, whole)).toBe(view);
  });

  it('pages along when the play position leaves it', () => {
    expect(followed(view, 199_000, 201_000, whole)).toEqual({ from: 201_000, to: 301_000 });
    expect(followed(view, 101_000, 50_000, whole)).toEqual({ from: 0, to: 100_000 });
  });

  it('leaves a view somebody panned away from the play position', () => {
    expect(followed(view, 50_000, 60_000, whole)).toBe(view);
  });
});

describe('drawn', () => {
  const times = [0, 10, 20, 30, 40, 50];

  it('takes the readings inside the view and one either side', () => {
    expect(drawn(times, { from: 15, to: 35 })).toEqual([1, 5]);
    expect(drawn(times, { from: 0, to: 50 })).toEqual([0, 6]);
  });

  it('keeps the readings either side of a view between two of them or past them all', () => {
    expect(drawn(times, { from: 11, to: 19 })).toEqual([1, 3]);
    expect(drawn(times, { from: 60, to: 70 })).toEqual([5, 6]);
    expect(drawn(times, { from: -20, to: -10 })).toEqual([0, 1]);
    expect(drawn([], { from: 0, to: 10 })).toEqual([0, 0]);
  });
});
