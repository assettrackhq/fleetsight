// Every setting row inside a Panel, the way a unit's or a person's settings read beside a list,
// and the same rows in a settings page's full-width section.
// Each row works: pick, tick, type, copy, click.
import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import { say } from '@/api';
import {
  Boxes,
  Clock,
  Fingerprint,
  Hash,
  KeyRound,
  Mail,
  Palette,
  Ruler,
  ShieldCheck,
  Tag,
  Trash2,
  Type,
  UserRound,
  VehicleFront,
  Video,
} from '@/components/icons';
import { FlatHost } from '@/components/layout/ContentContext';
import { MenuCheck, MoreMenu } from '@/components/ui/menu';
import { Receipt } from '@/components/ui/notice';
import { Panel, TitleInput } from '@/components/ui/panel';
import {
  ActionRow,
  FieldRow,
  MenuRow,
  PickManyRow,
  PickRow,
  RowGroup,
  RowSection,
  TextEdit,
  TextRow,
  ValueRow,
} from '@/components/ui/setting-rows';
import { m } from '@/paraglide/messages.js';

const meta: Meta = { title: 'Kit/Setting rows' };
export default meta;

type Args = { disabled: boolean; danger: boolean; empty: boolean };

const UNITS = [
  'Van 3',
  'Van 7',
  'Van 12',
  'Truck 4',
  'Truck 9',
  'Car 2',
  'Car 5',
  'Bus 1',
  'Bus 6',
  'Trailer 8',
].map((name) => ({
  value: name,
  label: name,
  group: name.startsWith('Van') || name.startsWith('Truck') ? 'Delivery' : 'Pool',
}));

const KEEP = [
  { value: '7', label: m.settings_select_a_week() },
  { value: '30', label: m.settings_select_a_month() },
  { value: '90', label: m.settings_select_three_months() },
  { value: '365', label: m.settings_select_a_year() },
];

function SettingsPanel({ disabled, danger, empty }: Args) {
  const [title, setTitle] = useState('Van 12');
  const [plate, setPlate] = useState(empty ? '' : 'ABC 123');
  const [email, setEmail] = useState(empty ? '' : 'kim@company.com');
  const [keep, setKeep] = useState('30');
  const [distance, setDistance] = useState('km');
  const [units, setUnits] = useState<string[]>(empty ? [] : ['Van 12', 'Truck 4']);
  const [channels, setChannels] = useState([true, true, false]);
  const [label, setLabel] = useState('Front');
  const [workshop, setWorkshop] = useState('North yard');
  const [twoStep, setTwoStep] = useState(true);
  return (
    <div className="@container h-[760px] w-[1200px]">
      <Panel
        title={<TitleInput value={title} onChange={(e) => setTitle(e.currentTarget.value)} />}
        foldable={false}
        onClose={() => {}}
        menu={
          <MoreMenu
            items={[
              {
                label: m.common_button_remove(),
                icon: <Trash2 />,
                onSelect: () => {},
                danger: true,
              },
            ]}
          />
        }
      >
        <RowGroup title={m.common_term_unit()}>
          <TextRow
            icon={Tag}
            label={m.common_term_plate()}
            value={plate}
            placeholder={m.settings_field_plate_placeholder()}
            disabled={disabled}
            onChange={setPlate}
          />
          <ValueRow icon={Fingerprint} label={m.common_term_device_id()} value="865 432 107" />
          <FieldRow
            icon={Tag}
            label={m.settings_panel_organization()}
            value={workshop}
            disabled={disabled}
            onCommit={setWorkshop}
          />
          <ValueRow
            icon={Hash}
            label={m.common_term_vin()}
            value="WDB9066331S123456"
            copy="WDB9066331S123456"
          />
          <PickManyRow
            icon={Boxes}
            label={m.common_term_units()}
            options={UNITS}
            value={units}
            onChange={setUnits}
          />
        </RowGroup>
        <RowGroup title={m.common_term_camera()}>
          <MenuRow
            icon={Video}
            label={m.common_term_channels()}
            disabled={disabled}
            value={m.common_text_channels({ count: channels.filter(Boolean).length })}
          >
            {() =>
              channels.map((on, i) => (
                <MenuCheck
                  // biome-ignore lint/suspicious/noArrayIndexKey: a channel is its number
                  key={i}
                  checked={on}
                  label={m.settings_field_channel_name({ n: i + 1 })}
                  onChange={(next) => setChannels(channels.map((c, n) => (n === i ? next : c)))}
                />
              ))
            }
          </MenuRow>
          <MenuRow
            icon={Type}
            label={m.common_term_name()}
            value={label}
            className="w-72 p-2"
            look="editor"
          >
            {(close) => (
              <TextEdit
                label={m.common_term_name()}
                value={label}
                onChange={setLabel}
                close={close}
              />
            )}
          </MenuRow>
          <PickRow
            icon={Clock}
            label={m.settings_field_keep_footage_for()}
            options={KEEP}
            value={keep}
            disabled={disabled}
            onChange={setKeep}
          />
        </RowGroup>
        <RowGroup title={m.common_term_profile()}>
          <TextRow
            icon={Mail}
            label={m.common_term_email()}
            type="email"
            value={email}
            placeholder={m.settings_field_email_placeholder()}
            disabled={disabled}
            onChange={setEmail}
          />
          <TextRow
            icon={KeyRound}
            label={m.settings_term_key()}
            value="fs_live_4f9a"
            mono
            onChange={() => {}}
          />
          <ValueRow icon={UserRound} label={m.settings_term_role()} value="Operator" />
          <PickRow
            icon={Ruler}
            label={m.common_term_distance()}
            options={[
              { value: 'km', label: m.settings_select_kilometres() },
              { value: 'mi', label: m.settings_select_miles() },
            ]}
            value={distance}
            onChange={setDistance}
          />
          <PickRow
            icon={Palette}
            label={m.settings_field_time_zone()}
            options={[{ value: 'Europe/Stockholm', label: 'Europe/Stockholm' }]}
            value="Europe/Stockholm"
            disabled
            onChange={() => {}}
          />
          <ActionRow
            icon={ShieldCheck}
            label={m.settings_field_two_step()}
            value={twoStep ? m.common_badge_on() : m.common_badge_off()}
            disabled={disabled || !twoStep}
            danger={danger}
            onClick={() => {
              setTwoStep(false);
              say(m.settings_receipt_two_step_off());
            }}
          />
          <ActionRow
            icon={VehicleFront}
            label={m.common_button_open_unit_page()}
            onClick={() => {}}
          />
        </RowGroup>
      </Panel>
      <Receipt />
    </div>
  );
}

type Story = StoryObj<Args>;

export const InAPanel: Story = {
  name: 'Every row in a panel',
  args: { disabled: false, danger: true, empty: false },
  render: (args) => <SettingsPanel key={String(args.empty)} {...args} />,
};

function SettingsSection() {
  const [distance, setDistance] = useState('km');
  const [keep, setKeep] = useState('30');
  return (
    <div className="grid gap-3 p-3">
      <RowSection title={m.settings_panel_units_and_time()}>
        <ValueRow icon={Hash} label={m.settings_field_port()} value="7611" copy="7611" />
        <PickRow
          icon={Ruler}
          label={m.common_term_distance()}
          options={[
            { value: 'km', label: m.settings_select_kilometres() },
            { value: 'mi', label: m.settings_select_miles() },
          ]}
          value={distance}
          onChange={setDistance}
        />
        <PickRow
          icon={Clock}
          label={m.settings_field_keep_footage_for()}
          options={KEEP}
          value={keep}
          onChange={setKeep}
        />
        <ActionRow
          icon={KeyRound}
          label={m.common_term_password()}
          value={m.settings_button_change()}
          onClick={() => {}}
        />
      </RowSection>
    </div>
  );
}

export const InASection: Story = {
  name: 'Rows in a page section',
  render: () => <SettingsSection />,
};

/** The same section as the Settings window draws it: no card, rows divided by a rule. */
export const InSettings: Story = {
  name: 'Rows in the Settings window',
  render: () => (
    <div className="bg-card p-4">
      <FlatHost.Provider value>
        <SettingsSection />
      </FlatHost.Provider>
    </div>
  ),
};
