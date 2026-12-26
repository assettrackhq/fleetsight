// Find a passage near a place. Towns, coordinates and the optional map use the same question.
import { useLocalSearchParams } from 'expo-router';
import { useRef } from 'react';
import { Linking, ScrollView, type ScrollViewInstance, View } from 'react-native';
import { readFailure } from '@/api/failure';
import { go } from '@/flows/go';
import { PlaceMap } from '@/map';
import { to } from '@/navigation/routes';
import { PassageResults } from '@/search/PassageResults';
import { parseCoordinates, RADIUS_INPUTS, RADIUS_MINUTES } from '@/search/passage';
import { usePassage } from '@/search/passageState';
import { GUTTER, SPACE } from '@/theme';
import { Busy, Button, Field, Group, Inset, ListRow, Refusal, Row, Segments, Txt } from '@/ui';

export default function Find() {
  const find = usePassage(useLocalSearchParams<{ unit?: string; state?: string }>());
  const list = useRef<ScrollViewInstance>(null);
  let point: [number, number] | null = null;
  if (find.place.isTown && find.place.lat !== null && find.place.lon !== null)
    point = [find.place.lon, find.place.lat];
  const coordinate = !find.place.isTown ? parseCoordinates(find.draft.coordinates) : null;
  if (coordinate) point = [coordinate.lon, coordinate.lat];
  const seats =
    find.units.data?.vehicles.flatMap(({ position }) =>
      position ? [[position.longitude, position.latitude] as [number, number]] : [],
    ) ?? [];
  const spreadBefore = RADIUS_MINUTES.map((value) => ({
    value: String(value),
    label: `${value}m`,
  }));
  return (
    <ScrollView
      ref={list}
      contentContainerStyle={{ paddingVertical: GUTTER, gap: SPACE.xl }}
      keyboardDismissMode="interactive"
      contentOffset={{ x: 0, y: find.scroll }}
      onScroll={find.onScroll}
      onScrollEndDrag={find.rememberScroll}
      onMomentumScrollEnd={find.rememberScroll}
      scrollEventThrottle={100}
    >
      {find.question && (find.read.pending || find.current) ? (
        <Inset>
          <Button label="Edit question" kind="tinted" onPress={find.editQuestion} />
        </Inset>
      ) : null}
      <Group
        title="Place"
        note="Coordinates are latitude, longitude. A town is located only on tap. No device position is read automatically. The map is optional."
      >
        <Segments
          label="Place entry"
          chosen={find.place.isTown ? 'town' : 'coordinates'}
          onChoose={(value) => find.choosePlace(value === 'town')}
          choices={[
            { value: 'town', label: 'Town' },
            { value: 'coordinates', label: 'Coordinates' },
          ]}
        />
        {find.place.isTown ? (
          <>
            <Field
              label="Town"
              value={find.draft.place}
              onChangeText={(value) => find.edit('place', value)}
              placeholder="Málaga, Spain"
            />
            <Button
              label="Find town"
              kind="tinted"
              busy={find.townBusy}
              onPress={find.locateTown}
            />
            {find.place.lat !== null ? (
              <Txt face="footnote" tone="success">
                Town located. You can now find passages.
              </Txt>
            ) : null}
          </>
        ) : (
          <Field
            label="Latitude, longitude"
            value={find.draft.coordinates}
            onChangeText={(value) => find.edit('coordinates', value)}
            placeholder="36.72016, -4.42034"
          />
        )}
        {find.townError ? <Refusal>{find.townError}</Refusal> : null}
        <View
          style={{ height: 210 }}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        >
          <PlaceMap
            place={point}
            radiusM={Number(find.draft.radius)}
            seats={seats}
            onPlace={([lon, lat]) => find.setPlace({ isTown: false, lat, lon })}
          />
        </View>
        <Txt
          face="footnote"
          tone="muted"
          align="center"
          onPress={() => void Linking.openURL('https://www.openstreetmap.org/copyright')}
        >
          Place search © OpenStreetMap contributors
        </Txt>
      </Group>
      <Group title="Local time and distance">
        <Segments
          label="Radius in metres"
          chosen={find.draft.radius}
          onChoose={(value) => find.edit('radius', value)}
          choices={RADIUS_INPUTS.map((value) => ({ value: String(value), label: String(value) }))}
        />
        <Field
          label="Day (YYYY-MM-DD); blank means today"
          value={find.draft.day}
          onChangeText={(value) => find.edit('day', value)}
          placeholder="2026-12-25"
        />
        <Field
          label="Local hour (0 to 23)"
          value={find.draft.hour}
          onChangeText={(value) => find.edit('hour', value)}
          placeholder="07"
        />
        <Row>
          <View style={{ flex: 1 }}>
            <Segments
              label="Minutes before"
              chosen={String(find.draft.before)}
              onChoose={(value) => find.edit('before', Number(value))}
              choices={spreadBefore}
            />
          </View>
          <View style={{ flex: 1 }}>
            <Segments
              label="Minutes after"
              chosen={String(find.draft.after)}
              onChoose={(value) => find.edit('after', Number(value))}
              choices={RADIUS_MINUTES.map((value) => ({
                value: String(value),
                label: `${value}m`,
              }))}
            />
          </View>
        </Row>
        <Txt face="footnote" tone="muted">
          The hour uses the reader time zone, including midnight and clock-change days. Server
          speeds and distances use your display units.
        </Txt>
      </Group>
      <Group
        title="Selected units"
        note="If none are selected, every unit is searched. Selection does not start a search."
      >
        {find.units.loading ? <Busy label="Loading units…" /> : null}
        {find.units.error ? (
          <Refusal>{readFailure(find.units.error, find.units.cause)}</Refusal>
        ) : null}
        {find.units.data?.vehicles.map((unit) => (
          <View key={unit.id} style={{ gap: SPACE.xs }}>
            <ListRow
              title={unit.name}
              subtitle={unit.plate ?? unit.ident}
              onPress={go(to('unit', { id: unit.id }))}
            />
            <Button
              label={`${find.selected.includes(unit.id) ? 'Deselect' : 'Select'} ${unit.name}`}
              kind={find.selected.includes(unit.id) ? 'tinted' : 'plain'}
              onPress={() => find.toggle(unit.id)}
              disabled={Boolean(find.units.error)}
            />
          </View>
        ))}
        {find.units.data?.vehicles.length === 0 ? (
          <Txt tone="muted">No units to select.</Txt>
        ) : null}
      </Group>
      <Inset>
        <Button
          label="Find passages"
          disabled={!find.canSubmit || find.read.pending}
          onPress={find.submit}
        />
        {find.validation ? <Refusal>{find.validation}</Refusal> : null}
        {!find.validation && find.cancelled ? (
          <Txt align="center" tone="muted">
            Search cancelled. Your question is still here.
          </Txt>
        ) : null}
        {!find.question && !find.cancelled && !find.validation ? (
          <Txt align="center" tone="muted">
            No search has run. The form is ready.
          </Txt>
        ) : null}
      </Inset>
      <PassageResults find={find} />
    </ScrollView>
  );
}
