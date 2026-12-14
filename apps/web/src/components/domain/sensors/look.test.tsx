import { SENSOR_ICONS, SENSOR_TONES } from '@fleetsight-core/contract';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { SENSOR_GLYPH, SensorValue, TONE_DOT, TONE_TEXT } from './look';

const base = { key: 'k', label: 'Door', type: 'customDigital', unit: '', icon: 'door' } as const;

describe('sensor look', () => {
  it('has a glyph for every icon and a class for every tone', () => {
    for (const name of SENSOR_ICONS) expect(SENSOR_GLYPH[name]).toBeTruthy();
    for (const tone of SENSOR_TONES) {
      expect(TONE_TEXT[tone]).toBeTypeOf('string');
      expect(TONE_DOT[tone]).toBeTypeOf('string');
    }
  });

  it('shows the state word, else the value, and N/A for none', () => {
    const open = renderToStaticMarkup(
      <SensorValue
        reading={{
          ...base,
          value: 'Open',
          at: '2026-12-14T10:00:00Z',
          tone: 'red',
          state: 'Open',
          raw: 1,
        }}
      />,
    );
    expect(open).toContain('Open');
    expect(open).toContain(TONE_TEXT.red);
    const none = renderToStaticMarkup(
      <SensorValue reading={{ ...base, value: 'N/A', at: null, state: null, raw: null }} />,
    );
    expect(none).toContain('N/A');
  });
});
