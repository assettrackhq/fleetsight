// What a unit is called and which of its camera channels are watched: the fields an admin changes
// from a phone. Everything else about a unit is set up from the console.
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { ScrollView, Switch, View } from 'react-native';
import { useLoad, useSend } from '@/api/hooks';
import type { Channel, Unit } from '@/api/schema';
import { feel } from '@/lib/feel';
import { GUTTER, SPACE, useTheme } from '@/theme';
import { Busy, Button, Group, Refusal, RowField } from '@/ui';

function Form({ unit }: { unit: Unit }) {
  const { c } = useTheme();
  const save = useSend('patch', '/v1/vehicles/{id}');
  const [name, setName] = useState(unit.name);
  const [plate, setPlate] = useState(unit.plate ?? '');
  const [vin, setVin] = useState(unit.vin ?? '');
  const [channels, setChannels] = useState<Channel[]>(unit.channels);

  const change = (at: number, next: Partial<Channel>) =>
    setChannels((held) => held.map((channel, i) => (i === at ? { ...channel, ...next } : channel)));

  const done = async () => {
    const went = await save.send({
      params: { id: unit.id },
      body: { name: name.trim(), plate: plate.trim(), vin: vin.trim(), channels },
    });
    if (went === null) return feel.refused();
    feel.done();
    router.back();
  };

  return (
    <ScrollView
      contentContainerStyle={{ paddingVertical: GUTTER, gap: SPACE.xl }}
      contentInsetAdjustmentBehavior="automatic"
      keyboardDismissMode="interactive"
    >
      <Stack.Screen
        options={{
          headerRight: () => (
            <Button
              label="Save"
              kind="plain"
              busy={save.busy}
              disabled={!name.trim()}
              onPress={() => void done()}
            />
          ),
        }}
      />
      <Group>
        <RowField label="Name" value={name} onChangeText={setName} autoCapitalize="words" />
        <RowField label="Plate" value={plate} onChangeText={setPlate} autoCapitalize="characters" />
        <RowField label="VIN" value={vin} onChangeText={setVin} autoCapitalize="characters" />
      </Group>
      <Group
        title="Camera channels"
        note="Tap a name to change it. A channel switched off is not streamed, pulled or shown."
      >
        {channels.map((channel, at) => (
          <RowField
            // biome-ignore lint/suspicious/noArrayIndexKey: a channel's number is its position
            key={at}
            value={channel.name}
            placeholder={`Channel ${at + 1}`}
            accessibilityLabel={`Name of channel ${at + 1}`}
            onChangeText={(text) => change(at, { name: text })}
            autoCapitalize="words"
            trailing={
              <Switch
                value={channel.on}
                onValueChange={(on) => change(at, { on })}
                trackColor={{ true: c.success }}
                accessibilityLabel={`Watch ${channel.name}`}
              />
            }
          />
        ))}
      </Group>
      {save.error ? (
        <View style={{ paddingHorizontal: GUTTER }}>
          <Refusal>{save.error}</Refusal>
        </View>
      ) : null}
    </ScrollView>
  );
}

export default function Settings() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data: unit, error, loading } = useLoad('/v1/vehicles/{id}', { params: { id } });
  // The form is seeded once from the answer; a poll would overwrite what is being typed.
  const [held, setHeld] = useState<Unit | null>(null);
  useEffect(() => {
    if (unit && !held) setHeld(unit);
  }, [unit, held]);
  if (loading || (unit && !held)) return <Busy label="Asking the install for this unit…" />;
  if (!held) return <Refusal>{error ?? 'This unit is not on the install.'}</Refusal>;
  return <Form unit={held} />;
}
