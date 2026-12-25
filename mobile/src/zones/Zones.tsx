// Every zone the install keeps, narrowed to one zone group; each row opens the zone and its visits.
import { useState } from 'react';
import { View } from 'react-native';
import { readFailure } from '@/api/failure';
import { useLoad, usePoll } from '@/api/hooks';
import { zonesInGroup } from '@/domain/zones';
import { go } from '@/flows/go';
import { to } from '@/navigation/routes';
import { RADIUS, SPACE, useTheme } from '@/theme';
import { Busy, Chips, Empty, Group, ListRow, Page, Refusal } from '@/ui';

const SWATCH = 18;

function ColourDot({ colour }: { colour: string }) {
  const { c } = useTheme();
  const safe = /^#[0-9a-fA-F]{3,8}$/.test(colour) ? colour : c.quiet;
  return (
    <View
      accessible
      accessibilityLabel={`Colour ${colour}`}
      style={{ width: SWATCH, height: SWATCH, borderRadius: RADIUS.pill, backgroundColor: safe }}
    />
  );
}

export function Zones() {
  const zones = usePoll('/v1/zones');
  const groups = useLoad('/v1/zone-groups');
  const [groupId, setGroupId] = useState<string | null>(null);
  const choices = (groups.data?.groups ?? []).map((group) => ({
    value: group.id,
    label: group.name,
  }));
  const shown = zonesInGroup(zones.data?.zones ?? [], groupId, groups.data?.groups ?? []);

  if (zones.loading) return <Busy label="Asking the install for the zones…" />;
  const failure = zones.error ? readFailure(zones.error, zones.cause) : null;

  return (
    <Page>
      {failure ? <Refusal inset>{failure}</Refusal> : null}
      {groups.error ? <Refusal inset>{readFailure(groups.error, groups.cause)}</Refusal> : null}
      {choices.length > 0 ? (
        <View style={{ gap: SPACE.sm }}>
          <Chips
            label="Zone group"
            choices={choices}
            chosen={groupId}
            onChoose={(value) => setGroupId(value)}
          />
        </View>
      ) : null}
      {zones.data ? (
        <Group
          title={`Zones${groupId ? ` in ${choices.find((choice) => choice.value === groupId)?.label ?? groupId}` : ''}`}
        >
          {shown.length === 0 ? (
            <Empty>
              {groupId ? 'No zones in this zone group.' : 'No zones on this install yet.'}
            </Empty>
          ) : (
            shown.map((zone) => (
              <ListRow
                key={zone.id}
                title={zone.name}
                subtitle={zone.description ?? 'No description'}
                value={`${zone.unitsInside} inside`}
                icon="mappin.and.ellipse"
                trailing={<ColourDot colour={zone.colour} />}
                lines={2}
                onPress={go(to('zone', { id: zone.id }))}
              />
            ))
          )}
        </Group>
      ) : null}
    </Page>
  );
}
