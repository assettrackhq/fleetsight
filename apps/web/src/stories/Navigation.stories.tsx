// Moving between views and through lists: the toolbar's tab strip, the pager, the rows a menu is
// made of, and the table's column picker. Each one works.
import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import { Copy, Download, Pencil, Trash2 } from '@/components/icons';
import { Card } from '@/components/ui/card';
import { MENU_ROW, MenuCheck } from '@/components/ui/menu';
import { Pager } from '@/components/ui/pager';
import { type Column, ColumnPicker, DataTable } from '@/components/ui/table';
import { TabStrip } from '@/components/ui/tabs';
import { dist, speed } from '@/format';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';

const meta: Meta = { title: 'Kit/Navigation' };
export default meta;

type StripArgs = { tabs: number; width: number };

const NAMES = [
  'Overview',
  'Fuel',
  'Drivers',
  'Night shift',
  'North depot',
  'Cameras',
  'Idle',
  'Trips',
];

function StripDemo({ tabs, width }: StripArgs) {
  const options = NAMES.slice(0, tabs).map((label, i) => ({ value: String(i), label }));
  const [value, setValue] = useState('0');
  return (
    <div
      className="flex items-center gap-2 rounded-lg border border-border bg-card p-2"
      style={{ width }}
    >
      <TabStrip value={value} onChange={setValue} options={options} />
    </div>
  );
}
export const Strip: StoryObj<StripArgs> = {
  name: 'TabStrip',
  args: { tabs: 8, width: 520 },
  argTypes: {
    tabs: { control: { type: 'range', min: 0, max: 8 } },
    width: { control: { type: 'range', min: 240, max: 1100, step: 20 } },
  },
  render: (args) => <StripDemo {...args} />,
};

type PagerArgs = { pages: number };

function PagerDemo({ pages }: PagerArgs) {
  const [page, setPage] = useState(1);
  return (
    <div className="max-w-md">
      <Pager page={Math.min(page, pages)} pages={pages} onPage={setPage} />
    </div>
  );
}
export const Paging: StoryObj<PagerArgs> = {
  name: 'Pager',
  args: { pages: 5 },
  argTypes: { pages: { control: { type: 'range', min: 1, max: 20 } } },
  render: (args) => <PagerDemo {...args} />,
};

type MenuArgs = { disabled: boolean };

function MenuDemo({ disabled }: MenuArgs) {
  const [grid, setGrid] = useState(true);
  const [marks, setMarks] = useState(false);
  return (
    // The same box MoreMenu opens, held open, so its rows can be looked at side by side.
    <div className="w-48 rounded-md border border-border bg-card p-1 shadow-pop">
      {[
        { label: m.common_button_edit(), icon: <Pencil /> },
        { label: m.common_button_duplicate(), icon: <Copy /> },
        { label: m.common_button_download(), icon: <Download /> },
      ].map((row) => (
        <button
          key={row.label}
          type="button"
          disabled={disabled}
          className={cn(MENU_ROW, '[&_svg]:text-muted-foreground')}
        >
          {row.icon}
          {row.label}
        </button>
      ))}
      <MenuCheck
        checked={grid}
        onChange={setGrid}
        label={m.common_term_columns()}
        disabled={disabled}
      />
      <MenuCheck
        checked={marks}
        onChange={setMarks}
        label={m.common_term_details()}
        disabled={disabled}
      />
      <button type="button" disabled={disabled} className={cn(MENU_ROW, 'text-danger')}>
        <Trash2 />
        {m.common_button_delete()}
      </button>
    </div>
  );
}
export const MenuRows: StoryObj<MenuArgs> = {
  name: 'MENU_ROW and MenuCheck',
  args: { disabled: false },
  render: (args) => <MenuDemo {...args} />,
};

type Line = {
  id: string;
  unit: string;
  distance: number;
  speed: number;
  fuel: number;
  idle: number;
};
const LINES: Line[] = [
  { id: '1', unit: 'Van 12', distance: 182.4, speed: 96, fuel: 21.4, idle: 34 },
  { id: '2', unit: 'Truck 4', distance: 64.1, speed: 81, fuel: 18.0, idle: 12 },
  { id: '3', unit: 'Van 7', distance: 12.9, speed: 54, fuel: 2.2, idle: 3 },
  { id: '4', unit: 'Car 2', distance: 233.0, speed: 112, fuel: 16.7, idle: 48 },
];
const COLUMNS: Column<Line>[] = [
  { key: 'unit', header: m.common_term_unit(), cell: (l) => l.unit, fixed: true },
  {
    key: 'distance',
    header: m.common_term_distance(),
    align: 'right',
    group: m.common_term_trips(),
    cell: (l) => dist(l.distance),
  },
  {
    key: 'speed',
    header: m.common_term_max_speed(),
    align: 'right',
    group: m.common_term_trips(),
    cell: (l) => speed(l.speed),
  },
  {
    key: 'fuel',
    header: m.common_term_fuel(),
    align: 'right',
    group: m.common_term_sensors(),
    cell: (l) => `${l.fuel} l`,
  },
  {
    key: 'idle',
    header: m.common_term_idle(),
    align: 'right',
    group: m.common_term_sensors(),
    cell: (l) => `${l.idle} min`,
  },
];

function PickerDemo() {
  const [chosen, setChosen] = useState(['distance', 'speed']);
  const shown = COLUMNS.filter((c) => c.fixed || chosen.includes(c.key));
  return (
    <Card className="max-w-2xl overflow-hidden p-0">
      <DataTable
        rows={LINES}
        columns={shown}
        chooser={<ColumnPicker columns={COLUMNS} chosen={chosen} onChoose={setChosen} />}
      />
    </Card>
  );
}
export const Columns: StoryObj = {
  name: 'ColumnPicker',
  render: () => <PickerDemo />,
};
