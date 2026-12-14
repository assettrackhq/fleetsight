// What narrows a list: the find bar with its chips and offers, the units chip, a unit's days and
// the chips that say when and with what. Each keeps its state here, so it works as on a screen.
import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import { CameraChip, GroupChips, WhenChips, ZoneChips } from '@/components/domain/chips';
import { type DayMetric, DayStrip } from '@/components/domain/DayStrip';
import { type Chip, FindBar, type Pick, Setting } from '@/components/domain/FindBar';
import { UnitsField, type UnitsPick } from '@/components/domain/UnitsField';
import { Segmented } from '@/components/ui/tabs';
import { eventName } from '@/domain/meta';
import { back, events, HOUR, MIN, TYPES, unitGroups, units, ymd, zones } from '@/mock/fixtures';
import { m } from '@/paraglide/messages.js';

const meta: Meta = { title: 'Parts/Filters' };
export default meta;

type FindArgs = { placeholder: string; settings: boolean; create: boolean; picked: boolean };

function FindDemo({ placeholder, settings, create, picked }: FindArgs) {
  const [taken, setTaken] = useState<{ key: string; label: string }[]>(
    picked
      ? [
          { key: 'unit:v1', label: units[0]?.name ?? '' },
          { key: `type:${TYPES[0]}`, label: eventName(TYPES[0] ?? '') },
        ]
      : [],
  );
  const [view, setView] = useState<'list' | 'map'>('list');
  const take = (key: string, label: string) =>
    setTaken((was) => (was.some((c) => c.key === key) ? was : [...was, { key, label }]));
  const picks: Pick[] = [
    ...units.map((u) => ({
      group: m.common_term_unit(),
      label: u.name,
      also: u.plate,
      pick: () => take(`unit:${u.id}`, u.name),
    })),
    ...unitGroups.map((g) => ({
      group: m.common_term_groups(),
      label: g.name,
      pick: () => take(`group:${g.id}`, g.name),
    })),
    ...TYPES.map((t) => ({
      group: m.common_term_type(),
      label: eventName(t),
      pick: () => take(`type:${t}`, eventName(t)),
    })),
  ];
  const chips: Chip[] = taken.map((c) => ({
    ...c,
    onRemove: () => setTaken((was) => was.filter((x) => x.key !== c.key)),
  }));
  return (
    <div className="max-w-3xl space-y-3">
      <FindBar
        chips={chips}
        picks={picks}
        placeholder={placeholder}
        onText={(text) => take(`text:${text}`, m.common_text_quoted({ text }))}
        settings={
          settings ? (
            <Setting label={m.common_term_layout()}>
              <Segmented
                value={view}
                onChange={setView}
                options={[
                  { value: 'list', label: m.common_term_list() },
                  { value: 'map', label: m.common_term_map() },
                ]}
              />
            </Setting>
          ) : undefined
        }
        create={create ? { label: m.reports_menu_new(), onSelect: () => {} } : undefined}
      />
    </div>
  );
}

export const Find: StoryObj<FindArgs> = {
  name: 'FindBar',
  args: {
    placeholder: m.events_field_search(),
    settings: true,
    create: true,
    picked: true,
  },
  render: (args) => <FindDemo key={String(args.picked)} {...args} />,
};

function UnitsDemo({ one, groups }: { one: boolean; groups: boolean }) {
  const [value, setValue] = useState<UnitsPick>({ unitIds: [], groupIds: [] });
  return (
    <UnitsField
      units={units}
      groups={groups ? unitGroups : []}
      value={value}
      onChange={setValue}
      one={one}
    />
  );
}

export const Units: StoryObj<{ one: boolean; groups: boolean }> = {
  name: 'UnitsField',
  args: { one: false, groups: true },
  render: (args) => <UnitsDemo key={String(args.one)} {...args} />,
};

type DayArgs = {
  metric: DayMetric | 'none';
  size: number;
  arrows: boolean;
  dots: boolean;
};

function DayDemo({ metric, size, arrows, dots }: DayArgs) {
  const [day, setDay] = useState(ymd(0));
  return (
    <div className="max-w-xl rounded-md border border-border bg-card p-2">
      <DayStrip
        unitId="v1"
        ymd={day}
        onYmd={setDay}
        metric={metric === 'none' ? undefined : metric}
        size={size}
        arrows={arrows}
        dots={dots}
      />
    </div>
  );
}

export const Days: StoryObj<DayArgs> = {
  name: 'DayStrip',
  args: { metric: 'messages', size: 7, arrows: true, dots: false },
  argTypes: {
    metric: { control: 'select', options: ['none', 'messages', 'trips', 'events', 'media'] },
    size: { control: { type: 'range', min: 3, max: 14 } },
  },
  render: (args) => <DayDemo {...args} />,
};

export const Chips: StoryObj<{ compact: boolean; range: boolean }> = {
  name: 'WhenChips, CameraChip, GroupChips, ZoneChips',
  args: { compact: false, range: true },
  render: ({ compact, range }) => {
    const from = events[0]?.event.occurredAt ?? back(HOUR);
    const to = range ? new Date(Date.parse(from) + 4 * MIN).toISOString() : from;
    return (
      <div className="flex flex-wrap items-center gap-1.5">
        <WhenChips from={from} to={to} compact={compact} />
        <CameraChip names={(units[2]?.channels ?? []).map((c) => c.name)} />
        <GroupChips groups={unitGroups.filter((g) => g.unitIds.includes('v1'))} />
        <ZoneChips zones={zones} />
      </div>
    );
  },
};
