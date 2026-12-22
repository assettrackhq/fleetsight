// The console's building blocks side by side, in both themes (the toolbar's Theme switch), so a
// change to one shows everywhere it is used. The sample words are the console's own messages.
import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import { Copy, Download, Pencil, Plus, Report, Trash2 } from '@/components/icons';
import { Badge, Delta, Dot } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardHead, Fact, Tile } from '@/components/ui/card';
import { ChipButton, InfoChip } from '@/components/ui/chip';
import { EmptyState, Progress, Skeletons } from '@/components/ui/feedback';
import { Check, Switch } from '@/components/ui/field';
import { GearMenu, type MenuItem, MoreMenu } from '@/components/ui/menu';
import { Confirm, Modal } from '@/components/ui/modal';
import { type Column, DataTable } from '@/components/ui/table';
import { LineTabs, Segmented } from '@/components/ui/tabs';
import type { Tone } from '@/components/ui/tone';
import { dist, speed } from '@/format';
import { m } from '@/paraglide/messages.js';

const TONES: Tone[] = ['neutral', 'info', 'success', 'warning', 'danger', 'accent'];
const Row = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <section className="mb-6">
    <h3 className="mb-2 text-label font-semibold text-muted-foreground">{title}</h3>
    <div className="flex flex-wrap items-center gap-2">{children}</div>
  </section>
);

const meta: Meta = { title: 'Kit' };
export default meta;
type Story = StoryObj;

export const Buttons: Story = {
  render: () => (
    <>
      {(['primary', 'accent', 'outline', 'ghost', 'danger'] as const).map((variant) => (
        <Row key={variant} title={variant}>
          <Button variant={variant}>{m.common_button_save()}</Button>
          <Button variant={variant} icon={<Plus />}>
            {m.reports_menu_new()}
          </Button>
          <Button variant={variant} size="sm">
            {m.common_button_cancel()}
          </Button>
          <Button variant={variant} size="icon" aria-label={m.common_button_download()}>
            <Download />
          </Button>
          <Button variant={variant} disabled>
            {m.common_button_delete()}
          </Button>
        </Row>
      ))}
    </>
  ),
};

export const BadgesAndChips: Story = {
  name: 'Badges and chips',
  render: () => (
    <>
      <Row title="Badge">
        {TONES.map((tone) => (
          <Badge key={tone} tone={tone}>
            {tone}
          </Badge>
        ))}
      </Row>
      <Row title="Dot">
        {TONES.map((tone) => (
          <Dot key={tone} tone={tone} />
        ))}
      </Row>
      <Row title="Delta">
        <Delta value={12} suffix="%" />
        <Delta value={-4} suffix="%" />
        <Delta value={0} />
      </Row>
      <Row title="InfoChip and ChipButton">
        <InfoChip title={m.common_term_speed()}>{speed(54)}</InfoChip>
        <InfoChip title={m.common_term_status()} tone="success">
          {m.common_badge_live()}
        </InfoChip>
        <ChipButton>{m.common_term_unit()}</ChipButton>
      </Row>
      <Row title="Tile">
        {TONES.map((tone) => (
          <Tile key={tone} tone={tone}>
            <Report />
          </Tile>
        ))}
      </Row>
    </>
  ),
};

function TabsDemo() {
  const [seg, setSeg] = useState<'list' | 'map'>('list');
  const [tab, setTab] = useState<'trips' | 'events'>('trips');
  return (
    <>
      <Row title="Segmented">
        <Segmented
          value={seg}
          onChange={setSeg}
          options={[
            { value: 'list', label: m.common_term_list() },
            { value: 'map', label: m.common_term_map() },
          ]}
        />
      </Row>
      <Row title="LineTabs">
        <LineTabs
          value={tab}
          onChange={setTab}
          tabs={[
            { key: 'trips', label: m.common_term_trips(), count: 12 },
            { key: 'events', label: m.common_term_events(), count: 3 },
          ]}
        />
      </Row>
    </>
  );
}
export const Tabs: Story = { render: () => <TabsDemo /> };

function TogglesDemo() {
  const [on, setOn] = useState(true);
  const [checked, setChecked] = useState(false);
  return (
    <Row title="Switch and Check">
      <Switch checked={on} onChange={setOn} label={m.common_term_ignition()} />
      <Check checked={checked} onChange={setChecked} label={m.common_term_sensors()} />
    </Row>
  );
}
export const Toggles: Story = { render: () => <TogglesDemo /> };

const MENU: MenuItem[] = [
  { label: m.reports_menu_new(), icon: <Plus />, onSelect: () => {} },
  { label: m.reports_menu_edit(), icon: <Pencil />, onSelect: () => {} },
  { label: m.common_button_duplicate(), icon: <Copy />, onSelect: () => {} },
  { label: m.common_button_delete(), icon: <Trash2 />, onSelect: () => {}, danger: true },
];
/** Rows under captions, one disabled: the Add sensor menu's shape. */
const GROUPED: MenuItem[] = [
  { label: m.common_term_ignition(), onSelect: () => {}, disabled: true },
  { label: m.unit_select_sensor_fuel_level(), onSelect: () => {} },
  { label: m.unit_select_sensor_custom(), onSelect: () => {} },
  { label: m.unit_select_preset_temperature(), onSelect: () => {} },
  { label: m.unit_select_preset_door(), onSelect: () => {} },
].map((item, i) => ({
  ...item,
  group: i < 3 ? m.unit_select_group_types() : m.unit_select_group_presets(),
}));
export const Menus: Story = {
  render: () => (
    <Row title="GearMenu and MoreMenu">
      <GearMenu items={MENU} />
      <MoreMenu items={MENU} />
      <MoreMenu
        items={GROUPED}
        trigger={
          <Button size="sm">
            <Plus className="size-4" />
            {m.unit_button_add_sensor()}
          </Button>
        }
      />
    </Row>
  ),
};

function DialogsDemo() {
  const [open, setOpen] = useState<'modal' | 'confirm' | null>(null);
  return (
    <Row title="Modal and Confirm">
      <Button onClick={() => setOpen('modal')}>Modal</Button>
      <Button variant="danger" onClick={() => setOpen('confirm')}>
        Confirm
      </Button>
      <Modal
        open={open === 'modal'}
        onClose={() => setOpen(null)}
        title={m.reports_menu_edit()}
        footer={<Button onClick={() => setOpen(null)}>{m.common_button_close()}</Button>}
      >
        <p className="text-body">{m.reports_empty_not_run()}</p>
      </Modal>
      <Confirm
        open={open === 'confirm'}
        onClose={() => setOpen(null)}
        onConfirm={() => setOpen(null)}
        title={m.reports_dialog_delete_title()}
        verb={m.common_dialog_delete_confirm()}
        danger
      />
    </Row>
  );
}
export const Dialogs: Story = { render: () => <DialogsDemo /> };

export const CardsAndStates: Story = {
  name: 'Cards and states',
  render: () => (
    <div className="grid max-w-3xl gap-4 sm:grid-cols-2">
      <Card>
        <CardHead title={m.common_term_info()} />
        <dl>
          <Fact label={m.common_term_plate()} value="ABC 123" />
          <Fact label={m.common_term_odometer()} value="48 210 km" />
          <Fact label={m.common_term_last_seen()} value="2 min ago" />
        </dl>
      </Card>
      <EmptyState
        framed
        icon={<Report />}
        title={m.reports_empty_none_yet()}
        text={m.reports_text_none_yet()}
        action={
          <Button variant="outline" size="sm">
            {m.reports_menu_new()}
          </Button>
        }
      />
      <Card className="space-y-3 p-4">
        <Progress value={0.4} />
        <Skeletons n={3} className="h-6" />
      </Card>
    </div>
  ),
};

type Line = { id: string; unit: string; distance: number; speed: number };
const LINES: Line[] = [
  { id: '1', unit: 'Van 12', distance: 182.4, speed: 96 },
  { id: '2', unit: 'Truck 4', distance: 64.1, speed: 81 },
  { id: '3', unit: 'Van 7', distance: 12.9, speed: 54 },
  { id: '4', unit: 'Car 2', distance: 233.0, speed: 112 },
];
const COLUMNS: Column<Line>[] = [
  { key: 'unit', header: m.common_term_unit(), cell: (l) => l.unit },
  {
    key: 'distance',
    header: m.common_term_distance(),
    align: 'right',
    cell: (l) => dist(l.distance),
  },
  {
    key: 'speed',
    header: m.common_term_max_speed(),
    align: 'right',
    cell: (l) => speed(l.speed),
  },
];
export const Table: Story = {
  render: () => (
    <Card className="max-w-2xl overflow-hidden p-0">
      <DataTable rows={LINES} columns={COLUMNS} />
    </Card>
  ),
};
export const TableStates: Story = {
  name: 'Table loading and empty',
  render: () => (
    <div className="grid max-w-2xl gap-4">
      <Card className="overflow-hidden p-0">
        <DataTable rows={undefined} loading columns={COLUMNS} />
      </Card>
      <Card className="overflow-hidden p-0">
        <DataTable
          rows={[]}
          columns={COLUMNS}
          empty={
            <EmptyState
              title={m.common_empty_nothing_matches()}
              text={m.common_text_nothing_matches()}
              action={
                <Button variant="outline" size="sm">
                  {m.common_button_clear_filters()}
                </Button>
              }
            />
          }
        />
      </Card>
    </div>
  ),
};
