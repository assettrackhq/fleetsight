// One zone: its shape in text and on the map, what it applies to, and who has visited.
import { Stack } from 'expo-router';
import { useRef } from 'react';
import { readFailure } from '@/api/failure';
import { usePoll } from '@/api/hooks';
import type { Zone as ZoneRecord } from '@/api/schema';
import { useSession } from '@/api/session';
import { zoneGroupMemberships, zoneShapeFacts, zoneUnitApplications } from '@/domain/zones';
import { shortDistance } from '@/lib/format';
import { ZoneMap } from '@/map';
import { RecordMissing } from '@/navigation/RecordMissing';
import { to } from '@/navigation/routes';
import { Busy, Group, Inset, ListRow, Page, Refusal, Txt } from '@/ui';
import { zoneShapeText } from './shape';
import { ZoneVisits } from './ZoneVisits';

function ShapeRows({ zone }: { zone: ZoneRecord }) {
  const { measurement } = useSession();
  const facts = zoneShapeFacts(zone.shape);
  return (
    <>
      <Group title="Shape">
        <ListRow
          title={facts.kind === 'circle' ? 'Circle' : facts.kind === 'line' ? 'Line' : 'Polygon'}
          value={
            facts.kind === 'circle'
              ? `Radius ${shortDistance(facts.radiusM ?? 0, measurement)}`
              : facts.kind === 'line'
                ? `Width ${shortDistance(facts.widthM ?? 0, measurement)}`
                : `${facts.areas} ${facts.areas === 1 ? 'area' : 'areas'}`
          }
          chevron={false}
        />
        {facts.kind !== 'circle' ? (
          <ListRow
            title="Points"
            value={`${facts.points} ${facts.points === 1 ? 'point' : 'points'}`}
            chevron={false}
          />
        ) : null}
        {facts.kind === 'polygon' ? (
          <ListRow
            title="Holes"
            value={`${facts.holes ?? 0} ${facts.holes === 1 ? 'hole' : 'holes'}`}
            chevron={false}
          />
        ) : null}
      </Group>
      <Inset>
        <Txt face="subhead" tone="muted">
          {zoneShapeText(zone.shape, measurement)}
        </Txt>
      </Inset>
    </>
  );
}

export function Zone({ id }: { id: string }) {
  return <ZoneDetail key={id} id={id} />;
}

function ZoneDetail({ id }: { id: string }) {
  const zone = usePoll('/v1/zones/{id}', { params: { id } });
  const units = usePoll('/v1/unit-groups');
  const groups = usePoll('/v1/zone-groups');
  // A poll keeps its previous answer while the route id changes and after that id's read fails.
  // Only a successful answer for this mounted id makes retained detail trustworthy.
  const committed = useRef<string | null>(null);
  if (!zone.pending && zone.data && !zone.error) committed.current = id;
  const held =
    !zone.pending && zone.data && (!zone.error || committed.current === id) ? zone.data : null;
  if (zone.loading || zone.pending) return <Busy label="Finding the zone…" />;
  if (!held) {
    return (
      <RecordMissing fallback={to('zones')}>
        {readFailure(zone.error ?? 'This zone is no longer available.', zone.cause)}
      </RecordMissing>
    );
  }
  const applies =
    units.loading && held.unitGroups.length > 0
      ? ['Loading unit groups…']
      : units.error && !units.data && held.unitGroups.length > 0
        ? ['Unit groups unavailable']
        : zoneUnitApplications(held, units.data?.groups ?? []);
  const belongs = groups.loading
    ? ['Loading zone groups…']
    : groups.error && !groups.data
      ? ['Zone groups unavailable']
      : zoneGroupMemberships(held, groups.data?.groups ?? []);

  return (
    <Page>
      <Stack.Screen options={{ title: held.name }} />
      {zone.error ? <Refusal inset>{readFailure(zone.error, zone.cause)}</Refusal> : null}
      {units.error ? <Refusal inset>{readFailure(units.error, units.cause)}</Refusal> : null}
      {groups.error ? <Refusal inset>{readFailure(groups.error, groups.cause)}</Refusal> : null}
      <ZoneMap
        zone={held}
        fallback={
          <Txt face="subhead" tone="muted" align="center" style={{ padding: 16 }}>
            The map is unavailable. The shape is still described below.
          </Txt>
        }
      />
      <ShapeRows zone={held} />
      <Group title="Details">
        <ListRow title="Name" value={held.name} chevron={false} />
        <ListRow title="Colour" value={held.colour} chevron={false} />
        <ListRow
          title="Description"
          value={held.description ?? 'No description'}
          lines={2}
          chevron={false}
        />
        <ListRow title="Inside now" value={`${held.unitsInside} inside`} chevron={false} />
      </Group>
      <Group title="Applies to">
        <ListRow title="Unit groups" subtitle={applies.join(', ')} lines={2} chevron={false} />
        <ListRow
          title="Zone groups"
          subtitle={belongs.length > 0 ? belongs.join(', ') : 'Not in a zone group'}
          lines={2}
          chevron={false}
        />
      </Group>
      <ZoneVisits key={id} zoneId={id} />
    </Page>
  );
}
