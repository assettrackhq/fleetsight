import { limits } from '../config/limits.js';
import { maintainReportSchedules } from '../domain/dashboards/index.js';

export const reportSchedulesJob = {
  name: 'report_schedules',
  every: limits.reports.schedule.every,
  run: (signal: AbortSignal) => maintainReportSchedules(new Date(), signal),
};
