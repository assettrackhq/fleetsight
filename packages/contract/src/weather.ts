// The weather kept on an event, and the credit its source's licence asks for wherever it is shown.
import { z } from 'zod';
import { answer, isoDate } from './primitives.js';

export const dataCredit = answer({
  text: z.string(),
  source: z.string().describe('The address of whose data it is.'),
  licence: z.string().describe('The address of the licence the data is under.'),
})
  .describe('Shown, with both links, wherever the data it came with is shown.')
  .meta({ id: 'DataCredit' });
export type DataCredit = z.infer<typeof dataCredit>;

/// Whose weather an event may hold. The source's key is what the event row stores.
export const WEATHER_SOURCES = ['met-norway'] as const;
export type WeatherSource = (typeof WEATHER_SOURCES)[number];

/// "Based on" because the values are processed: one step of a forecast, and a flag worked out from it.
export const WEATHER_CREDITS: Record<WeatherSource, DataCredit> = {
  'met-norway': {
    text: 'Based on data from MET Norway',
    source: 'https://www.met.no/en',
    licence: 'https://creativecommons.org/licenses/by/4.0/',
  },
};

export const eventWeather = answer({
  at: isoDate.describe('The start of the hour the values are for.'),
  temperature: z.number().describe('°C, 2 m above the ground.'),
  precipitation: z.number().describe('mm in the hour from `at`.'),
  iceRisk: z
    .boolean()
    .describe(
      'Near 0 °C with precipitation: worked out from a forecast, not measured on the road.',
    ),
  credit: dataCredit,
}).meta({ id: 'EventWeather' });
export type EventWeather = z.infer<typeof eventWeather>;
