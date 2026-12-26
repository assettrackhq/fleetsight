// The parameter bar for a saved dashboard. Nothing here edits or stores its definition.

import { readFailure } from '@/api/failure';
import { useLoad } from '@/api/hooks';
import type { ScreenParameters, Unit, UnitGroup } from '@/api/schema';
import { useSession } from '@/api/session';
import { dayStamp } from '@/lib/readerTime';
import { Button, Field, Group, Inset, ListRow, Refusal, Segments, unitTitle } from '@/ui';
import { toggleId } from '../reports/body';
import { COMPARE_CHOICES, GROUP_CHOICES, RANGE_CHOICES } from './params';

const PERIOD_MODES = [
  { value: 'named', label: 'Named range' },
  { value: 'custom', label: 'Custom dates' },
] as const;

export function DashboardParameters({
  value,
  onChange,
  onRun,
  busy,
}: {
  value: ScreenParameters;
  onChange: (next: ScreenParameters) => void;
  onRun: () => void;
  busy: boolean;
}) {
  const { readerTimezone } = useSession();
  const fleet = useLoad('/v1/vehicles');
  const groups = useLoad('/v1/unit-groups');
  const today = dayStamp(0, readerTimezone ?? undefined);
  const named = value.range !== undefined;
  const compare = value.compare ?? 'off';
  const units = fleet.data?.vehicles ?? [];
  const unitGroups = groups.data?.groups ?? [];

  const choosePeriod = (mode: 'named' | 'custom') => {
    if (mode === 'named') {
      onChange({ ...value, range: value.range ?? '7d', from: undefined, to: undefined });
    } else {
      onChange({
        ...value,
        range: undefined,
        from: value.from ?? today,
        to: value.to ?? today,
      });
    }
  };

  const chooseCompare = (next: 'off' | NonNullable<ScreenParameters['compare']>) => {
    onChange({
      ...value,
      compare: next === 'off' ? undefined : next,
      compareFrom: next === 'custom' ? value.compareFrom : undefined,
      compareTo: next === 'custom' ? value.compareTo : undefined,
    });
  };

  const unitRow = (unit: Unit) => {
    const picked = value.unitIds ?? [];
    const on = picked.includes(unit.id);
    return (
      <ListRow
        key={unit.id}
        title={unitTitle(unit)}
        icon={on ? 'checkmark.circle' : 'car'}
        selected={on}
        onPress={() => onChange({ ...value, unitIds: toggleId(picked, unit.id, !on) })}
      />
    );
  };

  const groupRow = (group: UnitGroup) => {
    const picked = value.groupIds ?? [];
    const on = picked.includes(group.id);
    return (
      <ListRow
        key={group.id}
        title={group.name}
        subtitle={`${group.unitIds.length} units`}
        icon={on ? 'checkmark.circle' : 'person.2'}
        selected={on}
        onPress={() => onChange({ ...value, groupIds: toggleId(picked, group.id, !on) })}
      />
    );
  };

  return (
    <>
      <Inset>
        <Segments
          choices={[...PERIOD_MODES]}
          chosen={named ? 'named' : 'custom'}
          label="Dashboard period"
          onChoose={choosePeriod}
        />
      </Inset>
      {named ? (
        <Inset>
          <Segments
            choices={[...RANGE_CHOICES]}
            chosen={value.range ?? '7d'}
            label="Named dashboard range"
            onChoose={(range) => onChange({ ...value, range })}
          />
        </Inset>
      ) : (
        <Inset>
          <Field
            label="From day"
            value={value.from ?? ''}
            placeholder="YYYY-MM-DD"
            onChangeText={(from) => onChange({ ...value, from })}
          />
          <Field
            label="To day"
            value={value.to ?? ''}
            placeholder="YYYY-MM-DD"
            onChangeText={(to) => onChange({ ...value, to })}
          />
        </Inset>
      )}
      <Group title="Group time by" note="Each time-based chart draws one point per chosen stretch.">
        <Inset>
          <Segments
            choices={[...GROUP_CHOICES]}
            chosen={value.groupBy ?? 'day'}
            label="Dashboard time grouping"
            onChoose={(groupBy) => onChange({ ...value, groupBy })}
          />
        </Inset>
      </Group>
      <Group title="Comparison" note="Compare every card with the same earlier period, or none.">
        <Inset>
          <Segments
            choices={[...COMPARE_CHOICES]}
            chosen={compare}
            label="Dashboard comparison"
            onChoose={chooseCompare}
          />
        </Inset>
      </Group>
      {compare === 'custom' ? (
        <Inset>
          <Field
            label="Comparison from"
            value={value.compareFrom ?? ''}
            placeholder="YYYY-MM-DD"
            onChangeText={(compareFrom) => onChange({ ...value, compareFrom })}
          />
          <Field
            label="Comparison to"
            value={value.compareTo ?? ''}
            placeholder="YYYY-MM-DD"
            onChangeText={(compareTo) => onChange({ ...value, compareTo })}
          />
        </Inset>
      ) : null}
      {fleet.error ? <Refusal inset>{readFailure(fleet.error, fleet.cause)}</Refusal> : null}
      {groups.error ? <Refusal inset>{readFailure(groups.error, groups.cause)}</Refusal> : null}
      <Group title="Unit groups" note="Read as their members and joined with the picked units.">
        {groups.loading ? (
          <ListRow title="Reading unit groups…" chevron={false} />
        ) : unitGroups.length === 0 ? (
          <ListRow title="No unit groups on this install." chevron={false} />
        ) : (
          unitGroups.map(groupRow)
        )}
      </Group>
      <Group title="Units" note="No picked units or groups runs every unit.">
        {fleet.loading ? (
          <ListRow title="Reading units…" chevron={false} />
        ) : units.length === 0 ? (
          <ListRow title="No units on this install." chevron={false} />
        ) : (
          units.map(unitRow)
        )}
      </Group>
      <Inset>
        <Button label="Run dashboard" icon="arrow.clockwise" busy={busy} onPress={onRun} />
      </Inset>
    </>
  );
}
