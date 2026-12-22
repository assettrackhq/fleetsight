import { afterEach, describe, expect, it } from 'vitest';
import { setMeasurement, setThousands } from '@/format';
import { sensorText } from './measure';

afterEach(() => {
  setMeasurement({ speed: 'kmh', distance: 'km', volume: 'l', temperature: 'c' });
  setThousands('none');
});

describe('sensorText', () => {
  it('writes a converted reading in the same number style as the unconverted text', () => {
    setMeasurement({ speed: 'mph', distance: 'mi', volume: 'l', temperature: 'f' });
    setThousands('comma');
    expect(sensorText(58432.123456, 'km', '58432 km', 'mileage')).toBe('36308 mi');
    expect(sensorText(58432.123456, 'mi', '58432 mi', 'mileage')).toBe('58432 mi');
    expect(sensorText(37, '°C', '37 °C', 'custom')).toBe('98.6 °F');
    expect(sensorText(20, '°C', '20 °C', 'custom')).toBe('68 °F');
  });
});
