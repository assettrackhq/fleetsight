import type { Measurement, Trip } from '@/api/schema';
import { dateTime, distance, duration, speed } from '@/lib/format';
import { Group, ListRow, Segments } from '@/ui';

export const PURPOSE_CHOICES = [
  { value: 'unset', label: 'Not set' },
  { value: 'business', label: 'Business' },
  { value: 'private', label: 'Private' },
] as const;

export type PurposeChoice = (typeof PURPOSE_CHOICES)[number]['value'];

export const purposeChoice = (purpose: Trip['purpose']): PurposeChoice => purpose ?? 'unset';

export function TripFacts({
  trip,
  zone,
  units,
  purpose,
  canWrite,
  onPurpose,
}: {
  trip: Trip;
  zone?: string;
  units: Measurement;
  purpose: Trip['purpose'];
  canWrite: boolean;
  onPurpose: (choice: PurposeChoice) => void;
}) {
  return (
    <>
      <Group title="Trip">
        <ListRow title="Begins" value={dateTime(trip.begin, zone)} chevron={false} />
        <ListRow title="Ends" value={dateTime(trip.end, zone)} chevron={false} />
        <ListRow title="Distance" value={distance(trip.distanceKm, units)} chevron={false} />
        <ListRow title="Average speed" value={speed(trip.avgSpeedKmh, units)} chevron={false} />
        <ListRow title="Maximum speed" value={speed(trip.maxSpeedKmh, units)} chevron={false} />
        <ListRow title="Idle time" value={duration(trip.idleMs)} chevron={false} />
        <ListRow title="Estimated CO₂" value={`${trip.co2Kg.toFixed(1)} kg`} chevron={false} />
      </Group>
      <Group title="Journey">
        <ListRow title="From" value={trip.startAddress ?? 'Unknown'} lines={2} chevron={false} />
        <ListRow title="To" value={trip.endAddress ?? 'Unknown'} lines={2} chevron={false} />
        <ListRow title="Driver" value={trip.driver?.name ?? 'Unknown'} chevron={false} />
      </Group>
      <Group
        title="Purpose"
        note={
          canWrite ? 'Business, private, or no stated purpose.' : 'Read only without card.write.'
        }
      >
        {canWrite ? (
          <Segments
            label="Trip purpose"
            choices={[...PURPOSE_CHOICES]}
            chosen={purposeChoice(purpose)}
            onChoose={onPurpose}
          />
        ) : (
          <ListRow title="Purpose" value={purpose ?? 'Not set'} chevron={false} />
        )}
      </Group>
    </>
  );
}
