// What makes a unit worth a look before the rest of the fleet: the reason, in the words a row shows.
// The order of the checks is the order of the harm: a unit that is not heard from records nothing,
// a card that fails stops recording, a dead lens loses one view, an idling engine burns fuel.
import type { Unit } from '@/api/schema';
import { LIMITS } from '@/config/limits';
import { duration, since } from '@/lib/format';

export const attentionOf = (unit: Unit): string | null => {
  if (unit.status === 'offline') return `Offline · last seen ${since(unit.lastSeenAt)}`;
  if (unit.cameraSd === 'failing') return 'SD card failing · recording may stop';
  if (unit.cameraSd === 'missing') return 'No SD card · nothing is recorded';
  if (!unit.cameraOnline) return 'Camera not answering';
  const lost = unit.cameraLostChannels[0];
  if (lost !== undefined) {
    const name = unit.channels[lost - 1]?.name ?? `Camera ${lost}`;
    return `${name} not recording`;
  }
  if (unit.cameraObstructed) return 'Lens covered';
  if (unit.status === 'idle' && unit.stateMs >= LIMITS.idleAttentionMs)
    return `Idle, engine on · ${duration(unit.stateMs)}`;
  return null;
};

export interface FleetSection {
  key: string;
  title: string;
  warn: boolean;
  data: Unit[];
}

/** Units needing a look first, then the rest by what they are doing, in the order given. */
export const fleetSections = (units: Unit[], statusTitle: (s: Unit['status']) => string) => {
  const attention: Unit[] = [];
  const rest: Unit[] = [];
  for (const unit of units) (attentionOf(unit) ? attention : rest).push(unit);
  const sections: FleetSection[] = [];
  if (attention.length > 0)
    sections.push({ key: 'attention', title: 'Needs attention', warn: true, data: attention });
  for (const status of ['moving', 'idle', 'stopped', 'offline'] as const) {
    const data = rest.filter((unit) => unit.status === status);
    if (data.length > 0)
      sections.push({ key: status, title: statusTitle(status), warn: false, data });
  }
  return sections;
};
