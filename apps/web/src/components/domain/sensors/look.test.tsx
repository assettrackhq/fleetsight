import { SENSOR_ICONS, SENSOR_TONES } from '@routly/contract/plain';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { setMeasurement } from '@/format';
import { SENSOR_GLYPH, SensorValue, TONE_DOT, TONE_TEXT } from './look';

const base = { key: 'k', label: 'Door', type: 'customDigital', unit: '', icon: 'door' } as const;

afterEach(() => setMeasurement({ speed: 'kmh', distance: 'km', volume: 'l', temperature: 'c' }));

describe('sensor look', () => {
  it('maps every contract icon to a glyph and every tone to its classes', () => {
    expect(Object.keys(SENSOR_GLYPH).sort()).toEqual([...SENSOR_ICONS].sort());
    expect(Object.keys(TONE_TEXT).sort()).toEqual([...SENSOR_TONES].sort());
    expect(Object.keys(TONE_DOT).sort()).toEqual([...SENSOR_TONES].sort());
    for (const tone of SENSOR_TONES) {
      expect(TONE_TEXT[tone]).toMatch(/^text-/);
      expect(TONE_DOT[tone]).toMatch(/^bg-/);
    }
    for (const icon of SENSOR_ICONS) {
      const html = renderToStaticMarkup(
        <SensorValue reading={{ ...base, icon, value: '1', at: null, state: null, raw: 1 }} />,
      );
      expect(html).toContain('lucide-');
    }
  });

  it('draws the icon and tone, and shows the state word, else N/A', () => {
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
    expect(open).toContain('lucide-door-closed');
    expect(open).toContain(TONE_TEXT.red);
    const none = renderToStaticMarkup(
      <SensorValue reading={{ ...base, value: 'N/A', at: null, state: null, raw: null }} />,
    );
    expect(none).toContain('N/A');
  });

  it('keeps the number and the time in the hover when a state word is shown', () => {
    const at = '2026-12-14T10:00:00Z';
    const state = renderToStaticMarkup(
      <SensorValue reading={{ ...base, value: '42 °C', at, tone: 'red', state: 'Hot', raw: 42 }} />,
    );
    expect(state).toContain('>Hot<');
    expect(state).toMatch(/title="42 °C\n[^"]+"/);
    const plain = renderToStaticMarkup(
      <SensorValue reading={{ ...base, value: '42 °C', at, state: null, raw: 42 }} />,
    );
    expect(plain).toContain('>42 °C<');
    expect(plain).toMatch(/title="[^"\n]+"/);
    expect(plain).not.toMatch(/title="42 °C/);
  });

  it('shows a Celsius sensor in Fahrenheit with its unit', () => {
    setMeasurement({ speed: 'kmh', distance: 'km', volume: 'l', temperature: 'f' });
    const out = renderToStaticMarkup(
      <SensorValue
        reading={{
          ...base,
          type: 'custom',
          unit: '°C',
          value: '20 °C',
          at: null,
          state: null,
          raw: 20,
        }}
      />,
    );
    expect(out).toContain('>68 °F<');
  });

  it('exposes the hover text to assistive tech and keyboard focus', () => {
    const at = '2026-12-14T10:00:00Z';
    const state = renderToStaticMarkup(
      <SensorValue reading={{ ...base, value: '42 °C', at, tone: 'red', state: 'Hot', raw: 42 }} />,
    );
    expect(state).toMatch(/tabindex="0"/);
    expect(state).toMatch(/<span class="sr-only">42 °C[\s\S]*?<\/span>/);
    const none = renderToStaticMarkup(
      <SensorValue reading={{ ...base, value: 'N/A', at: null, state: null, raw: null }} />,
    );
    expect(none).not.toMatch(/tabindex="0"/);
    expect(none).not.toContain('sr-only');
  });
});
