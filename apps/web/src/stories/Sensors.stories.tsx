import { SENSOR_ICONS, SENSOR_TONES } from '@fleetsight-core/contract';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { SensorValue } from '@/components/domain/sensors/look';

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
