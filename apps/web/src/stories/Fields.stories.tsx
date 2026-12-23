// The kit's form controls, each working, in the states a screen puts them in. Flip the Controls
// panel's switches to see disabled and the other props live.
import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import { PeriodField } from '@/components/domain/PeriodField';
import {
  Input,
  Label,
  MultiSelect,
  Row,
  SearchField,
  Select,
  Textarea,
} from '@/components/ui/field';
import { DateField, TimeField } from '@/components/ui/field/date';
import { Problem } from '@/components/ui/notice';
import { TitleInput } from '@/components/ui/panel';
import { type Period, PRESETS, type PresetKey, resolve } from '@/domain/period';
import { m } from '@/paraglide/messages.js';

const meta: Meta = { title: 'Kit/Fields' };
export default meta;

const Grid = ({ children }: { children: React.ReactNode }) => (
  <div className="grid max-w-md gap-5">{children}</div>
);

type TextArgs = { placeholder: string; disabled: boolean };

function TextDemo({ placeholder, disabled }: TextArgs) {
  const [name, setName] = useState('');
  const [plate, setPlate] = useState('ABC 123');
  const [note, setNote] = useState('');
  const [find, setFind] = useState('');
  return (
    <Grid>
      <Row label={m.common_term_name()}>
        <Input
          value={name}
          placeholder={placeholder}
          disabled={disabled}
          onChange={(e) => setName(e.currentTarget.value)}
        />
      </Row>
      <Row label={m.common_term_plate()}>
        <Input
          value={plate}
          disabled={disabled}
          onChange={(e) => setPlate(e.currentTarget.value)}
        />
      </Row>
      <div className="grid gap-1.5">
        <Label htmlFor="story-email">{m.common_term_email()}</Label>
        <Input id="story-email" type="email" defaultValue="name@" disabled={disabled} />
        <Problem error={m.common_error_unreachable()} />
      </div>
      <Row label={m.common_term_note()}>
        <Textarea
          value={note}
          disabled={disabled}
          onChange={(e) => setNote(e.currentTarget.value)}
        />
      </Row>
      <SearchField
        aria-label={m.common_button_search()}
        placeholder={m.monitoring_field_find_unit()}
        value={find}
        disabled={disabled}
        onChange={(e) => setFind(e.currentTarget.value)}
      />
    </Grid>
  );
}
export const Text: StoryObj<TextArgs> = {
  name: 'Input, Textarea, SearchField, Label',
  args: { placeholder: m.settings_field_unit_name_placeholder(), disabled: false },
  render: (args) => <TextDemo {...args} />,
};

function TitleDemo() {
  const [title, setTitle] = useState('Van 12');
  return (
    <div className="max-w-xs text-title font-semibold">
      <TitleInput value={title} onChange={(e) => setTitle(e.currentTarget.value)} />
    </div>
  );
}
export const Title: StoryObj = { name: 'TitleInput', render: () => <TitleDemo /> };

type SelectArgs = { disabled: boolean; empty: boolean };

const UNITS = ['Van 12', 'Truck 4', 'Van 7', 'Car 2', 'Truck 9'];

function SelectDemo({ disabled, empty }: SelectArgs) {
  const [unit, setUnit] = useState(empty ? '' : 'Van 12');
  const [units, setUnits] = useState<string[]>(empty ? [] : ['Van 12', 'Car 2']);
  const [order, setOrder] = useState('asc');
  return (
    <Grid>
      <Row label={m.common_term_unit()}>
        <Select value={unit} disabled={disabled} onChange={(e) => setUnit(e.currentTarget.value)}>
          <option value="">{m.common_select_all()}</option>
          {UNITS.map((u) => (
            <option key={u} value={u}>
              {u}
            </option>
          ))}
        </Select>
      </Row>
      <Row label={m.reports_field_order()}>
        <Select value={order} disabled={disabled} onChange={(e) => setOrder(e.currentTarget.value)}>
          <option value="asc">{m.reports_select_oldest_first()}</option>
          <option value="desc">{m.reports_select_newest_first()}</option>
          <option value="none" disabled>
            {m.common_badge_none()}
          </option>
        </Select>
      </Row>
      <div>
        <MultiSelect
          label={m.common_term_units()}
          summary={
            units.length === 0
              ? m.common_select_all()
              : m.common_select_shown_of({ shown: units.length, all: UNITS.length })
          }
          options={UNITS.map((u) => ({ value: u, label: u }))}
          value={units}
          onChange={setUnits}
          clearLabel={m.common_select_all()}
        />
      </div>
    </Grid>
  );
}
export const Selects: StoryObj<SelectArgs> = {
  name: 'Select and MultiSelect',
  args: { disabled: false, empty: false },
  render: (args) => <SelectDemo key={String(args.empty)} {...args} />,
};

type DateArgs = { disabled: boolean; clearable: boolean; iconOnly: boolean; empty: boolean };

const today = new Date();
const ymd = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const daysAgo = (n: number) =>
  ymd(new Date(today.getFullYear(), today.getMonth(), today.getDate() - n));

function DateDemo({ disabled, clearable, iconOnly, empty }: DateArgs) {
  const [day, setDay] = useState(empty ? '' : daysAgo(2));
  const [time, setTime] = useState('08:30');
  return (
    <Grid>
      <Row label={m.common_term_day()}>
        <DateField
          value={day}
          max={ymd(today)}
          disabled={disabled}
          clearable={clearable}
          iconOnly={iconOnly}
          marked={new Set([daysAgo(1), daysAgo(3), daysAgo(6)])}
          onChange={(e) => setDay(e.currentTarget.value)}
          className={iconOnly ? 'w-auto' : undefined}
        />
      </Row>
      <Row label={m.common_term_time()}>
        <TimeField value={time} onChange={(e) => setTime(e.currentTarget.value)} />
      </Row>
    </Grid>
  );
}
export const Dates: StoryObj<DateArgs> = {
  name: 'DateField and TimeField',
  args: { disabled: false, clearable: true, iconOnly: false, empty: false },
  render: (args) => <DateDemo key={String(args.empty)} {...args} />,
};

type PeriodArgs = { off: boolean; clearable: boolean; mostDays: number };

const PERIOD_PRESETS = PRESETS.map((p) => ({ ...p, period: resolve(p.key) }));

function PeriodDemo({ off, clearable, mostDays }: PeriodArgs) {
  const [key, setKey] = useState<PresetKey | null>('7d');
  const [period, setPeriod] = useState<Period>(resolve('7d'));
  const [on, setOn] = useState(!off);
  const [compareKey, setCompareKey] = useState<PresetKey | null>(null);
  const [compare, setCompare] = useState<Period>(resolve('30d'));
  return (
    <div className="flex flex-wrap items-center gap-2">
      <PeriodField
        value={period}
        presetKey={key}
        presets={PERIOD_PRESETS}
        mostDays={mostDays || undefined}
        onChange={(k, p) => {
          setKey(k);
          setPeriod(p);
        }}
      />
      <PeriodField
        label={m.unit_field_compare()}
        off={!on}
        onClear={clearable ? () => setOn(false) : undefined}
        custom={m.unit_select_custom()}
        value={compare}
        presetKey={compareKey}
        presets={PERIOD_PRESETS.filter((p) => p.key !== 'all')}
        mostDays={mostDays || undefined}
        onChange={(k, p) => {
          setOn(true);
          setCompareKey(k);
          setCompare(p);
        }}
      />
    </div>
  );
}
export const Periods: StoryObj<PeriodArgs> = {
  name: 'PeriodField',
  args: { off: true, clearable: true, mostDays: 31 },
  argTypes: { mostDays: { control: { type: 'number', min: 0, max: 365 } } },
  render: (args) => <PeriodDemo key={String(args.off)} {...args} />,
};
