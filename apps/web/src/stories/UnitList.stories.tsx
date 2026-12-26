// Monitoring's unit list: the two-row line at every width its steps change at, every state of it,
// the badges editor, and the unit card and commands pane the list leads to. The toolbar's theme
// shows each in light and dark.

import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import type { Sensor, Unit } from '@/api';
import { useDay } from '@/domain/period';
import { me, units } from '@/mock/fixtures';
import { unit as made } from '@/mock/fixtures/units';
import { CommandCheck } from '@/screens/monitoring/actions/CommandCheck';
import { BadgeEditor } from '@/screens/monitoring/BadgeEditor';
import { chosenChips, sensorsOnOffer } from '@/screens/monitoring/badges';
import { DEFAULT_CHIPS } from '@/screens/monitoring/chips';
import { ModuleCard } from '@/screens/monitoring/modules';
import { UnitCard } from '@/screens/monitoring/UnitCard';
import { UnitList } from '@/screens/monitoring/UnitList';
import { Worklist } from '@/screens/monitoring/Worklist';

const meta: Meta = { title: 'Parts/Unit list' };
export default meta;

const UNITS: Unit[] = [
  made('v1', 'Van 3', 'ABC 101', 'moving', {
    address: '1300 NW 22nd St, Miami',
    openEvents: 3,
    position: { speed: 54 },
  }),
  made('v2', 'Refrigerated truck with a long name', 'ABC 102', 'idle', {
    icon: 'truck',
    address: 'I-95 northbound, North Miami',
    openEvents: 12,
  }),
  made('v3', 'Tracker 2', 'ABC 103', 'stopped', {
    icon: 'car',
    address: '901 Brickell Ave, Miami',
    cameraChannels: null,
    channels: [],
    openEvents: 0,
  }),
  made('v4', 'Van 12', 'ABC 104', 'offline', {
    address: '2001 Biscayne Blvd, Miami',
    openEvents: 1,
  }),
  made('v5', 'Car 9', 'ABC 105', 'idle', {
    icon: 'car',
    address: null,
    openEvents: 0,
  }),
];

const reading = (
  label: string,
  icon: Sensor['icon'],
  value: string,
  over: Partial<Sensor> = {},
): Sensor => ({
  key: label,
  label,
  icon,
  value,
  at: '2026-01-12T09:00:00.000Z',
  type: 'custom',
  unit: '',
  state: null,
  raw: null,
  ...over,
});

const FULL = [
  reading('Battery', 'battery', '12.6 V'),
  reading('Cargo', 'thermometer', '-18 °C', { tone: 'blue' }),
  reading('Fuel', 'fuel', '64 %', { tone: 'green' }),
  reading('Door', 'door', '1', { state: 'Open', tone: 'red' }),
  reading('Signal', 'signal', '24'),
];

const RED_CARGO = FULL.map((s) => (s.label === 'Cargo' ? { ...s, tone: 'red' as const } : s));

/**
 * The first unit's Cargo is in danger, the second has none, the third has it and no value yet,
 * and the fifth has no address.
 */
const READINGS = new Map<string, Sensor[]>([
  ['v1', RED_CARGO],
  ['v2', FULL.filter((s) => s.label !== 'Cargo').map((s) => ({ ...s, tone: undefined }))],
  ['v3', FULL.map((s) => (s.label === 'Cargo' ? { ...s, value: 'N/A', at: null } : s))],
  ['v4', FULL],
  ['v5', FULL],
]);
const OFFER = sensorsOnOffer({
  units: [{ unitId: 'v1', sensors: FULL }],
  total: 1,
  page: 1,
  pageSize: 200,
});
const BADGES = ['open_tasks', 'sensor:cargo', 'sensor:battery'];

function List({
  width,
  badges = BADGES,
  units = UNITS,
  loading = false,
}: {
  width: number;
  badges?: string[];
  units?: Unit[];
  loading?: boolean;
}) {
  return (
    <div className="flex" style={{ width }}>
      <Worklist
        className="w-full sm:w-full"
        units={units}
        chosen="v3"
        onPick={() => {}}
        lines={{
          chips: chosenChips(badges, OFFER),
          readings: loading ? null : READINGS,
          error: null,
          onSensor: () => {},
        }}
      />
    </div>
  );
}

const at = (width: number): StoryObj => ({
  name: `${width} px`,
  render: () => <List width={width} />,
});
export const W280 = at(280);
export const W340 = at(340);
export const W400 = at(400);
export const W520 = at(520);
export const W640 = at(640);
/** The pane on a 390px phone, 12px of the map either side; a finger's targets need a touch screen. */
export const Phone: StoryObj = { name: 'Phone 390', render: () => <List width={366} /> };

/** What a list opens with: the Events badge alone. */
export const Default: StoryObj = { render: () => <List width={340} badges={['open_tasks']} /> };
export const LoadingReadings: StoryObj = { render: () => <List width={400} loading /> };

function Editor({ keys: start }: { keys: string[] }) {
  const [keys, setKeys] = useState(start);
  return (
    <div className="flex" style={{ width: 400 }}>
      <Worklist
        className="w-full sm:w-full"
        units={UNITS}
        chosen={null}
        onPick={() => {}}
        lines={{
          chips: chosenChips(keys, OFFER),
          readings: READINGS,
          error: null,
          onSensor: () => {},
        }}
        above={<BadgeEditor keys={keys} onKeys={setKeys} offer={OFFER} onDone={() => {}} />}
      />
    </div>
  );
}
export const BadgesEditor: StoryObj = { render: () => <Editor keys={BADGES.slice(0, 2)} /> };
/** Add is off at three, and says why. */
export const BadgesAtTheMost: StoryObj = { render: () => <Editor keys={BADGES} /> };

/** Presses the buttons named, one after the other, wherever they are drawn. One that never comes
 *  fails the story, so a renamed button is not passed over. */
const press =
  (...names: string[]) =>
  async ({ canvasElement }: { canvasElement: HTMLElement }) => {
    const page = canvasElement.ownerDocument;
    for (const name of names) {
      const find = () =>
        [...page.querySelectorAll('button')].find(
          (b) => b.getAttribute('aria-label')?.endsWith(name) || b.textContent?.includes(name),
        );
      for (let tries = 0; !find() && tries < 20; tries += 1)
        await new Promise((done) => setTimeout(done, 100));
      const button = find();
      if (!button) throw new Error(`No button is named ${name}`);
      button.click();
    }
  };

export const BadgesWithoutEvents: StoryObj = {
  render: () => <Editor keys={['sensor:cargo']} />,
  play: press('Add a badge'),
};

const picker = (error: string | null): StoryObj => ({
  render: () => (
    <div className="flex min-h-80 rounded-lg bg-card" style={{ width: 400 }}>
      <BadgeEditor keys={[]} onKeys={() => {}} offer={null} error={error} onDone={() => {}} />
    </div>
  ),
  play: press('Add a badge'),
});

export const PickerLoading = picker(null);
export const PickerFailed = picker('The server did not answer.');

const check = { busy: false, error: null, onSend: () => {}, onClose: () => {} };
export const Confirmation: StoryObj<{ busy: boolean; error: string }> = {
  args: { busy: false, error: '' },
  render: ({ busy, error }) => (
    <CommandCheck
      {...check}
      busy={busy}
      error={error || null}
      title="Ask for its position on Van 3?"
      text="The device sends where it is now, outside its usual rhythm."
      verb="Send"
    />
  ),
};

function CardDemo() {
  const first = units[0]!;
  return (
    <div className="flex" style={{ width: 340 }}>
      <UnitCard
        className="w-full sm:w-full"
        unit={first}
        me={me}
        path={[{ label: 'Units', onSelect: () => {} }]}
        chips={DEFAULT_CHIPS}
        onChips={() => {}}
        onModule={() => {}}
        onBack={() => {}}
      />
    </div>
  );
}
export const Card: StoryObj = { render: () => <CardDemo /> };
export const CardUnitGroups: StoryObj = {
  render: () => <CardDemo />,
  play: press('More', 'Unit groups'),
};

function CommandsDemo({ offline = false }: { offline?: boolean }) {
  const when = useDay();
  const first = units[0]!;
  const unit = offline ? { ...first, connected: false } : first;
  return (
    <div className="flex" style={{ width: 340 }}>
      <ModuleCard
        className="w-full sm:w-full"
        unit={unit}
        path={[
          { label: 'Units', onSelect: () => {} },
          { label: unit.name, onSelect: () => {} },
        ]}
        me={me}
        module="commands"
        when={when}
        trip={null}
        onTrip={() => {}}
        event={null}
        onEvent={() => {}}
        sensor={[]}
        onSensor={() => {}}
        onCursor={() => {}}
        media={null}
        onMedia={() => {}}
        onClose={() => {}}
        onBack={() => {}}
      />
    </div>
  );
}
export const CommandsPane: StoryObj = { render: () => <CommandsDemo /> };
export const CommandsPaneOffline: StoryObj = { render: () => <CommandsDemo offline /> };
export const CommandsPaneConfirm: StoryObj = {
  render: () => <CommandsDemo />,
  play: press('— Send'),
};

/** The list as the screen wires it, over the demo fleet. */
export const OnTheScreen: StoryObj = {
  render: () => (
    <div className="flex" style={{ width: 400 }}>
      <UnitList
        className="w-full sm:w-full"
        units={UNITS}
        chosen={null}
        onPick={() => {}}
        onSensor={() => {}}
        editing={false}
        onEditing={() => {}}
      />
    </div>
  ),
};
