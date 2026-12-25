// The one sentence that says what a zone's drawn shape is, beside the map.
import type { Measurement, Zone } from '@/api/schema';
import { zoneShapeFacts } from '@/domain/zones';
import { shortDistance } from '@/lib/format';

export function zoneShapeText(shape: Zone['shape'], units: Measurement): string {
  const facts = zoneShapeFacts(shape);
  if (facts.kind === 'circle') {
    return `Circle, radius ${shortDistance(facts.radiusM ?? 0, units)}`;
  }
  if (facts.kind === 'line') {
    return `Line, ${shortDistance(facts.widthM ?? 0, units)} wide, ${facts.points} ${facts.points === 1 ? 'point' : 'points'}`;
  }
  const areas = `${facts.areas ?? 0} ${facts.areas === 1 ? 'area' : 'areas'}`;
  const holes = `${facts.holes ?? 0} ${facts.holes === 1 ? 'hole' : 'holes'}`;
  return `Polygon, ${areas}, ${holes}, ${facts.points} ${facts.points === 1 ? 'point' : 'points'}`;
}
