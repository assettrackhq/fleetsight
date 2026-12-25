import { notifyLimits as limits } from '../config/notifyLimits.js';
import { maintainTimeAlerts } from '../domain/timeAlerts/index.js';

export const timeAlertsJob = {
  name: 'time_alerts',
  every: limits.firings.timeEvery,
  run: () => maintainTimeAlerts(new Date()),
};
