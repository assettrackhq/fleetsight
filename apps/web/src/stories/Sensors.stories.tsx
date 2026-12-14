import { SENSOR_ICONS, SENSOR_TONES } from '@fleetsight-core/contract';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import { SensorValue } from '@/components/domain/sensors/look';
import { IconRow, WordRow } from '@/components/domain/sensors/pickers';
import { RowGroup } from '@/components/ui/setting-rows';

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

/** A word and the tone it reads in: the menu edits the word and picks the tone from swatches. */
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
