// The weather of new events; what one run does is domain/events/weather.ts.
import { limits } from '../config/limits.js';
import { fillWeather } from '../domain/events/index.js';
import type { Job } from '../ports/index.js';

export const weatherJob: Job = {
  name: 'weather',
  every: limits.weather.every,
  run: (signal) => fillWeather(signal),
};
