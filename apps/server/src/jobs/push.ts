// An alarm wakes the browsers of whoever wants it, quiet hours permitting. The service worker then
// asks what to show; see infra/push.ts for why the push itself carries nothing.
import { type Alarm, breaksQuiet, hears, isQuiet } from '@fleetsight-core/contract';
import { forgetPushEndpoints, pushReaders } from '../domain/events/index.js';
import { push } from '../infra/push.js';

export async function pushAlarm(alarm: Alarm, now = new Date()): Promise<number> {
  const readers = (await pushReaders()).filter(
    (reader) =>
      hears(reader.wants, alarm, now) &&
      (!isQuiet(reader.wants.quiet, now) || breaksQuiet(reader.wants, alarm.severity)),
  );
  const endpoints = readers.flatMap((reader) => reader.endpoints);
  const results = await Promise.all(endpoints.map((one) => push(one)));
  await forgetPushEndpoints(endpoints.filter((_, i) => results[i] === 'gone'));
  return results.filter((one) => one === 'sent').length;
}
