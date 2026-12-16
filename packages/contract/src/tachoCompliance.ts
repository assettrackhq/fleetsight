// What a driver's card files say against the EU driving and rest rules (561/2006 Art. 6–8). The
// reading is indicative: compensation of reduced weekly rests, ferry and train interruptions and
// national derogations are not weighed, and a day no file covers is a gap, never a rest.
import { z } from 'zod';
import { answer, apiError } from './primitives.js';
import type { Route } from './route.js';

export const TACHO_INFRINGEMENT_RULES = [
  'continuous_driving',
  'daily_driving',
  'weekly_driving',
  'two_week_driving',
  'daily_rest',
  'daily_rest_reduced_limit',
  'weekly_rest',
  'weekly_rest_reduced_consecutive',
] as const;
export const TACHO_SEVERITIES = ['minor', 'serious', 'very_serious'] as const;
export type TachoInfringementRule = (typeof TACHO_INFRINGEMENT_RULES)[number];

const day = z.iso.date();
const minutes = z.number().int().nonnegative();

export const tachoComplianceQuery = z
  .object({ from: day, to: day })
  .meta({ id: 'TachoComplianceQuery' });

export const tachoInfringement = answer({
  rule: z.enum(TACHO_INFRINGEMENT_RULES),
  severity: z.enum(TACHO_SEVERITIES).describe('The band of Annex I to 2016/403.'),
  start: z.iso.datetime(),
  end: z.iso.datetime(),
  measuredMinutes: minutes,
  limitMinutes: minutes,
  message: z.string(),
}).meta({ id: 'TachoInfringement' });
export type TachoInfringement = z.infer<typeof tachoInfringement>;

export const tachoDayTotals = answer({
  date: day,
  driving: minutes,
  work: minutes,
  availability: minutes,
  rest: minutes,
  unknown: minutes.describe('No card in the slot, or nothing recorded inside a recorded day.'),
}).meta({ id: 'TachoDayTotals' });

export const tachoGap = answer({ from: day, to: day }).meta({ id: 'TachoGap' });

export const tachoCompliance = answer({
  driverId: z.string(),
  from: day,
  to: day,
  timeZone: z.string().describe("The install's time zone, which days and weeks are counted in."),
  files: z.number().int().nonnegative().describe('Card files read, the days before `from` too.'),
  infringements: z.array(tachoInfringement),
  days: z.array(tachoDayTotals),
  gaps: z.array(tachoGap).describe('Runs of days in the period no card file covers.'),
}).meta({ id: 'TachoCompliance' });
export type TachoCompliance = z.infer<typeof tachoCompliance>;

export const TACHO_COMPLIANCE_ROUTES: Route[] = [
  {
    /**
     * The driver's card files are merged day by day, the newest download winning a day two files
     * hold, and read with the weeks before `from` as context, so a weekly limit that a period
     * starts inside of is still counted. Opening it leaves a view row.
     */
    method: 'get',
    path: '/v1/tacho/drivers/{id}/compliance',
    summary: "A driver's indicative infringements and daily totals over a period.",
    action: 'tacho.read',
    query: tachoComplianceQuery,
    answers: {
      200: tachoCompliance,
      400: apiError,
      401: apiError,
      403: apiError,
      404: apiError,
    },
  },
];
