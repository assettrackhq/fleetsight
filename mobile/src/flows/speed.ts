// The speed either side of a moment, as the bars an event's chart draws.
import { useMemo } from 'react';
import { useLoad } from '@/api/hooks';
import { LIMITS } from '@/config/limits';
import { around } from '@/domain/find';

export function useSpeedAround(vehicleId: string | null, at: string) {
  const span = useMemo(() => around(at, LIMITS.chartPadS), [at]);
  const track = useLoad('/v1/vehicles/{id}/track', {
    params: { id: vehicleId ?? '' },
    query: span,
    skip: !vehicleId,
  });
  return useMemo(() => {
    const points = track.data?.points ?? [];
    const moment = new Date(at).getTime();
    let mark: number | null = null;
    let nearest = Number.POSITIVE_INFINITY;
    points.forEach((point, index) => {
      const gap = Math.abs(new Date(point.at).getTime() - moment);
      if (gap < nearest) {
        nearest = gap;
        mark = index;
      }
    });
    return { values: points.map((point) => point.position.speed), mark, error: track.error };
  }, [track.data, track.error, at]);
}
