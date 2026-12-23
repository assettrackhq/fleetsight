import { WEATHER_CREDITS } from '@routly/contract';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it } from 'vitest';
import { setMeasurement } from '@/format';
import { WeatherLine } from './weather';

const credit = WEATHER_CREDITS['met-norway'];
const weather = {
  at: '2026-12-20T10:00:00.000Z',
  temperature: -2,
  precipitation: 0.4,
  iceRisk: true,
  credit,
};
const metric = { speed: 'kmh', distance: 'km', volume: 'l', temperature: 'c' } as const;

afterEach(() => setMeasurement(metric));

it('shows the values in the reader’s unit, the ice risk and both links of the credit', () => {
  setMeasurement({ ...metric, temperature: 'f' });
  const html = renderToStaticMarkup(<WeatherLine weather={weather} />);
  expect(html).toContain('28.4 °F, 0.4 mm');
  expect(html).toContain('Ice risk');
  expect(html).toContain(credit.text);
  expect(html).toContain(`href="${credit.source}"`);
  expect(html).toContain(`href="${credit.licence}"`);
});

it('has no badge without the risk, and says when the weather is not known', () => {
  const dry = renderToStaticMarkup(<WeatherLine weather={{ ...weather, iceRisk: false }} />);
  expect(dry).not.toContain('Ice risk');
  const unknown = renderToStaticMarkup(<WeatherLine weather={null} />);
  expect(unknown).toContain('Weather not known');
  expect(unknown).not.toContain(credit.text);
});
