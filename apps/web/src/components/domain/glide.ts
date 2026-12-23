// A marker given a new fix slides to it rather than jumping. Fixes arrive every few seconds, and a
// vehicle that teleports between them reads as a fault, not a drive. Each slide lasts as long as
// the wait since the marker's last fix, at an even pace, so the next one picks up where it ends
// and the vehicle never stands still between them while it drives.
import { SECOND_MS } from '@routly/contract/plain';
import type * as maplibregl from 'maplibre-gl';
import { stillness } from '@/app/appearance';

/** Slides shorter than this snap; longer waits (a tab left in the background) slide no longer. */
const MIN_MS = 300;
const MAX_MS = 5 * SECOND_MS;
/** Further than this in degrees (a few km) is a unit seen again after a gap: it lands at once. */
const FAR_DEG = 0.05;

const frames = new WeakMap<maplibregl.Marker, number>();
const lastFix = new WeakMap<maplibregl.Marker, { at: number; to: [number, number] }>();

export function glide(marker: maplibregl.Marker, to: [number, number]): void {
  // The map repaints with the same fix more than once; only a new fix starts a slide, or the
  // repeat, coming moments later, would cut the slide short and snap the marker to its end.
  const last = lastFix.get(marker);
  if (last && last.to[0] === to[0] && last.to[1] === to[1]) return;
  const now = performance.now();
  const ms = last ? Math.min(now - last.at, MAX_MS) : 0;
  lastFix.set(marker, { at: now, to });
  const from = marker.getLngLat();
  const [dLon, dLat] = [to[0] - from.lng, to[1] - from.lat];
  cancelAnimationFrame(frames.get(marker) ?? 0);
  if (ms < MIN_MS || Math.hypot(dLon, dLat) > FAR_DEG || stillness()) {
    marker.setLngLat(to);
    return;
  }
  const step = (t: number) => {
    const f = Math.min((t - now) / ms, 1);
    marker.setLngLat([from.lng + dLon * f, from.lat + dLat * f]);
    if (f < 1) frames.set(marker, requestAnimationFrame(step));
  };
  frames.set(marker, requestAnimationFrame(step));
}
