// What the map draws for the picked unit: the period's or the picked trip's line.
import type { Track, TrackPoint, Trips, Unit } from '@/api';
import { useLoad } from '@/api';
import type { When } from '@/domain/period';
import type { MonitoringUrl } from './url';

/** A new array every render would refire the map's draw on every poll. */
export const NO_TRACK: TrackPoint[] = [];

export function useMapOverlay(chosen: Unit | null, url: MonitoringUrl, when: When) {
  const { module, tripBegin } = url;
  // Trips are asked for by the moment they begin in, so the one that begins there is the one.
  const picked = useLoad<Trips>(
    chosen && tripBegin
      ? `/vehicles/${chosen.id}/trips?from=${encodeURIComponent(tripBegin)}&to=${encodeURIComponent(tripBegin)}`
      : null,
  );
  const trip = (tripBegin && picked.data?.trips.find((t) => t.begin === tripBegin)) || null;

  // The period's line is drawn while trips are open; picking a trip narrows it to that trip.
  // On the timeline only a picked trip is drawn.
  const wanted =
    chosen !== null &&
    (module === 'trips' || trip !== null || (module === 'video' && url.videoHistory));
  const range = trip ? { from: trip.begin, to: trip.end } : when.period;
  const { data: line } = useLoad<Track>(
    wanted && chosen ? `/vehicles/${chosen.id}/track?from=${range.from}&to=${range.to}` : null,
  );
  const points = wanted ? (line?.points ?? NO_TRACK) : NO_TRACK;

  return { trip, reloadTrip: picked.reload, points };
}
