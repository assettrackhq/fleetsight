// The units one person reads speeds, distances, volumes and temperatures in. Beside `appearance`
// and for the same reason: they belong to the reader, not to the install, so they ride on `me`.
// The conversions themselves live in plain/measurement.ts so the console can read them before it
// has parsed anything.

import { z } from 'zod';
import { DISTANCES, SPEEDS, TEMPERATURES, VOLUMES } from './plain/measurement.js';
import { answer } from './primitives.js';

export const measurement = answer({
  speed: z.enum(SPEEDS).describe('km/h or mph.'),
  distance: z.enum(DISTANCES).describe('Kilometres or miles.'),
  volume: z.enum(VOLUMES).describe('Litres or US gallons.'),
  temperature: z.enum(TEMPERATURES).describe('Degrees Celsius or Fahrenheit.'),
}).meta({ id: 'Measurement' });
