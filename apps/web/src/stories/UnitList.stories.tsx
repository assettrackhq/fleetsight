// Monitoring's unit list: the two-row line at every width its steps change at, every state of it,
// the editor of its sensors and its menus. The toolbar's theme shows each in light and dark.

import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import type { Me, Sensor, Unit } from '@/api';
import { users } from '@/mock/fixtures';
import { unit as made } from '@/mock/fixtures/units';
import { CommandCheck } from '@/screens/monitoring/actions/CommandCheck';
import { UnitActions } from '@/screens/monitoring/actions/UnitActions';
import { LineEditor } from '@/screens/monitoring/LineEditor';
import { chosenChips, sensorsOnOffer } from '@/screens/monitoring/lines';
import { UnitList } from '@/screens/monitoring/UnitList';
import { Worklist } from '@/screens/monitoring/Worklist';

const meta: Meta = { title: 'Parts/Unit list' };
export default meta;

const me = { ...users[0], role: 'owner' } as unknown as Me;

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

/** The second unit has no Cargo; the third has it and no value yet. */
const READINGS = new Map<string, Sensor[]>([
  ['v1', FULL],
  ['v2', FULL.filter((s) => s.label !== 'Cargo').map((s) => ({ ...s, tone: undefined }))],
  ['v3', FULL.map((s) => (s.label === 'Cargo' ? { ...s, value: 'N/A', at: null } : s))],
  ['v4', FULL],
]);
const OFFER = sensorsOnOffer({
  units: [{ unitId: 'v1', sensors: FULL }],
  total: 1,
  page: 1,
  pageSize: 200,
});
const ORDER = ['battery', 'cargo', 'fuel', 'door', 'signal'].map((name) => `sensor:${name}`);

function List({
  width,
  sensors = 5,
  units = UNITS,
  loading = false,
}: {
  width: number;
  sensors?: number;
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
          chips: chosenChips(ORDER.slice(0, sensors), OFFER),
          readings: loading ? null : READINGS,
          error: null,
          onSensor: () => {},
          actions: (unit) => <UnitActions unit={unit} me={me} onCommand={() => {}} />,
        }}
      />
    </div>
  );
}

const at = (width: number): StoryObj<{ sensors: number }> => ({
  name: `${width} px`,
  args: { sensors: 5 },
  render: ({ sensors }) => <List width={width} sensors={sensors} />,
});
export const W280 = at(280);
export const W300 = at(300);
export const W340 = at(340);
export const W400 = at(400);
export const W460 = at(460);
export const W520 = at(520);
export const W640 = at(640);
/** The pane on a 390px phone, 12px of the map either side; a finger's targets need a touch screen. */
export const Phone: StoryObj = { name: 'Phone 390', render: () => <List width={366} /> };

/** What a list opens with: no sensor is chosen for anybody. */
export const Default: StoryObj = { render: () => <List width={340} sensors={0} /> };
export const LoadingReadings: StoryObj = { render: () => <List width={400} loading /> };

function Editor({ start }: { start: number }) {
  const [keys, setKeys] = useState(ORDER.slice(0, start));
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
          actions: () => null,
        }}
        above={<LineEditor keys={keys} onKeys={setKeys} offer={OFFER} onDone={() => {}} />}
      />
    </div>
  );
}
export const CustomizeLines: StoryObj = { render: () => <Editor start={2} /> };
/** Add is off at five, and says why. */
export const CustomizeAtTheMost: StoryObj = { render: () => <Editor start={5} /> };

/** Presses the buttons named, one after the other, wherever they are drawn. */
const press =
  (...names: string[]) =>
  async () => {
    for (const name of names) {
      await new Promise((done) => setTimeout(done, 300));
      const button = [...document.querySelectorAll('button')].find(
        // "+N" holds a text for every width, so a name is looked for anywhere in it.
        (b) => b.getAttribute('aria-label') === name || b.textContent?.includes(name),
      );
      button?.click();
    }
  };
const ACTIONS = 'Actions for Van 3';
const menu = (...names: string[]): StoryObj => ({
  render: () => (
    <div className="min-h-120">
      <List width={400} />
    </div>
  ),
  play: press(...names),
});
const picker = (error: string | null): StoryObj => ({
  render: () => (
    <div className="flex min-h-80 rounded-lg bg-card" style={{ width: 400 }}>
      <LineEditor keys={[]} onKeys={() => {}} offer={null} error={error} onDone={() => {}} />
    </div>
  ),
  play: press('Add sensor'),
});

export const PickerLoading = picker(null);
export const PickerFailed = picker('The server did not answer.');
export const MoreSensors = menu('more sensors');
export const Actions = menu(ACTIONS);
export const Commands = menu(ACTIONS, 'Commands');
export const UnitGroups = menu(ACTIONS, 'Unit groups');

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

/** The list as the screen wires it, over the demo fleet. */
export const OnTheScreen: StoryObj = {
  render: () => (
    <div className="flex" style={{ width: 400 }}>
      <UnitList
        me={me}
        className="w-full sm:w-full"
        units={UNITS}
        chosen={null}
        onPick={() => {}}
        onSensor={() => {}}
        onCommand={() => {}}
        editing={false}
        onEditing={() => {}}
      />
    </div>
  ),
};
