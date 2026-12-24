import type { SensorBody, SensorPatch } from '@routly/contract';
import { SENSOR_ICONS, SENSOR_TONES } from '@routly/contract/plain';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import { SensorValue } from '@/components/domain/sensors/look';
import { IconRow, WordRow } from '@/components/domain/sensors/pickers';
import { RowGroup } from '@/components/ui/setting-rows';
import { FormulasField } from '@/screens/settings/SensorTemplates/formulas';
import { IntervalsSection, LimitsSection } from '@/screens/unit/sensors/ranges';

const meta: Meta = { title: 'Parts/Sensor value' };
export default meta;

const NOW = new Date().toISOString();

export const Tones: StoryObj = {
  render: () => (
    <div className="flex flex-col gap-2 text-body">
      {SENSOR_TONES.map((tone, i) => (
        <SensorValue
          key={tone}
          reading={{
            key: tone,
            label: tone,
            type: 'custom',
            unit: '',
            icon: SENSOR_ICONS[i] ?? 'dot',
            value: tone,
            state: tone,
            at: NOW,
            raw: i,
            ...(tone === 'neutral' ? {} : { tone }),
          }}
        />
      ))}
      <SensorValue
        reading={{
          key: 'n',
          label: 'None',
          type: 'custom',
          unit: '',
          icon: 'dot',
          value: 'N/A',
          state: null,
          at: null,
          raw: null,
        }}
      />
    </div>
  ),
};

/** A sensor's icon, picked from every glyph at once. */
function IconPicker() {
  const [icon, setIcon] = useState<(typeof SENSOR_ICONS)[number]>('thermometer');
  return (
    <div className="w-80 rounded-lg border border-border bg-card">
      <RowGroup title="Value">
        <IconRow label="Icon" value={icon} onChange={setIcon} />
        <IconRow label="Icon" value="door" onChange={() => undefined} disabled />
      </RowGroup>
    </div>
  );
}

export const Icon: StoryObj = { render: () => <IconPicker /> };

/** A word and the tone it reads in: the dialog edits the word and picks the tone from swatches. */
function WordPicker() {
  const [on, setOn] = useState({ word: 'Open', tone: 'orange' as (typeof SENSOR_TONES)[number] });
  const [off, setOff] = useState({
    word: 'Closed',
    tone: 'neutral' as (typeof SENSOR_TONES)[number],
  });
  return (
    <div className="w-80 rounded-lg border border-border bg-card">
      <RowGroup title="Reads as">
        <WordRow label="On" value={on} onChange={setOn} />
        <WordRow label="Off" value={off} onChange={setOff} />
        <WordRow label="On" value={on} onChange={() => undefined} disabled />
      </RowGroup>
    </div>
  );
}

export const Word: StoryObj = { render: () => <WordPicker /> };

/** A number sensor's tables, edited in place: intervals, then bounds and calibration. */
function Tables({ disabled = false }: { disabled?: boolean }) {
  const [sensor, setSensor] = useState<SensorBody>({
    name: 'Fuel',
    type: 'fuelLevel',
    formula: 'ain.0',
    min: 0,
    max: null,
    calibration: [
      { x: 0, y: 0 },
      { x: 1024, y: 60 },
      { x: 4095, y: 240 },
    ],
    intervals: [
      { from: null, to: 20, word: 'Low', tone: 'orange' },
      { from: 20, to: null, word: 'Fine', tone: 'neutral' },
    ],
  });
  const props = {
    sensor,
    others: [],
    change: (patch: SensorPatch) => setSensor((s) => ({ ...s, ...patch })),
    disabled,
    form: false,
  };
  return (
    <div className="w-80 rounded-lg border border-border bg-card">
      <IntervalsSection {...props} />
      <LimitsSection {...props} />
    </div>
  );
}

export const EditTables: StoryObj = { render: () => <Tables /> };
export const EditTablesReadOnly: StoryObj = { render: () => <Tables disabled /> };

/** A template entry's formulas, a row each: one names the sensor as the entry, several number it. */
function Formulas({ disabled = false }: { disabled?: boolean }) {
  const [rows, setRows] = useState(['ain.0', 'ain.1']);
  return (
    <div className="w-[400px] rounded-lg border border-border bg-card px-2 py-2">
      <FormulasField
        name="Seat"
        value={rows}
        onChange={setRows}
        onSettle={() => undefined}
        parameters={['ain.0', 'ain.1', 'ain.2', 'gsm.signal.level']}
        names={['Speed', 'Ignition']}
        disabled={disabled}
      />
    </div>
  );
}

export const FormulasList: StoryObj = { render: () => <Formulas /> };
export const FormulasListReadOnly: StoryObj = { render: () => <Formulas disabled /> };
