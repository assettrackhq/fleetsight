// The browser-only install demonstrates the same fixed letters and occurrence evidence as the server.
import { type TimeAlert, type TimeOccurrence, timeAlertBody } from '@routly/contract';
import { instantsOf, wallAt } from '@routly/contract/plain';
import { page } from '../query';
import type { Body } from './index.js';

const at = '2026-03-18T11:00:00.000Z';
function nextTime(alert: Pick<TimeAlert, 'wallTime' | 'days' | 'zone' | 'enabled'>) {
  if (!alert.enabled) return null;
  const start = Date.parse(at);
  for (let days = 0; days <= 8; days += 1) {
    const wall = new Date(wallAt(start, alert.zone) + days * 86400000);
    if (!alert.days.includes(wall.getUTCDay() || 7)) continue;
    const instant = instantsOf(
      Date.parse(`${wall.toISOString().slice(0, 10)}T${alert.wallTime}:00.000Z`),
      alert.zone,
    ).find((one) => one > start);
    if (instant !== undefined) return new Date(instant).toISOString();
  }
  return null;
}
export const clocks: TimeAlert[] = [
  {
    id: 'weekly-note',
    name: 'Monday office note',
    wallTime: '09:00',
    days: [1, 3, 5],
    zone: 'America/New_York',
    subject: 'Monday office note',
    body: 'The office opens at 09:00. {unit} is literal text, not a measurement.',
    recipientIds: ['u1', 'u2'],
    enabled: true,
    nextAt: '2026-03-18T13:00:00.000Z',
    lastAt: '2026-03-16T13:00:00.000Z',
    createdBy: 'u1',
    createdAt: '2026-03-02T13:00:00.000Z',
    updatedAt: '2026-03-16T13:00:00.000Z',
  },
];
export const occurrences: TimeOccurrence[] = [
  {
    id: 'weekly-note-gap',
    alertId: 'weekly-note',
    alertName: 'Monday office note',
    wall: '2026-03-08T02:30',
    zone: 'America/New_York',
    scheduledAt: null,
    subject: 'Monday office note',
    body: 'The office opens at 09:00. {unit} is literal text, not a measurement.',
    recipients: [
      {
        userId: 'u1',
        name: 'Alex Berg',
        email: 'alex@example.com',
        role: 'owner',
        status: 'pending',
      },
      {
        userId: 'u2',
        name: 'Sam Lind',
        email: 'sam@example.com',
        role: 'operator',
        status: 'pending',
      },
    ],
    status: 'missed',
    result:
      'This wall time did not occur during the daylight-saving transition. No mail was sent; retry explicitly to use this exact saved letter.',
    tries: 0,
    createdAt: at,
    updatedAt: at,
  },
  {
    id: 'weekly-note-partial',
    alertId: 'weekly-note',
    alertName: 'Monday office note',
    wall: '2026-03-16T09:00',
    zone: 'America/New_York',
    scheduledAt: '2026-03-16T13:00:00.000Z',
    subject: 'Monday office note',
    body: 'The office opens at 09:00. {unit} is literal text, not a measurement.',
    recipients: [
      { userId: 'u1', name: 'Alex Berg', email: 'alex@example.com', role: 'owner', status: 'sent' },
      {
        userId: 'u2',
        name: 'Sam Lind',
        email: 'sam@example.com',
        role: 'operator',
        status: 'failed',
        error: 'Relay unavailable. Retry this recipient.',
      },
    ],
    status: 'partial',
    result:
      'Sent to Alex Berg. Not sent to Sam Lind. Retry only the unfinished recipient using the exact saved subject and body.',
    tries: 1,
    createdAt: at,
    updatedAt: at,
  },
];
const fail = (error: string, status = 400) =>
  new Response(JSON.stringify({ error }), {
    status,
    headers: { 'content-type': 'application/json' },
  });

export function handleTimeAlerts(
  root: string | undefined,
  method: string,
  one: string | undefined,
  _two: string | undefined,
  query: URLSearchParams,
  body: Body,
  seg: string[],
): unknown {
  if (root !== 'time-alerts') return undefined;
  if (!one && method === 'GET') return { alerts: clocks };
  if (one === 'history') return page(occurrences, query, 'occurrences');
  if (!one && method === 'POST') {
    const parsed = timeAlertBody.strict().safeParse(body);
    if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? 'Invalid clock alert.');
    const made: TimeAlert = {
      id: `clock-${clocks.length + 1}`,
      ...parsed.data,
      zone: 'America/New_York',
      nextAt: nextTime({ ...parsed.data, zone: 'America/New_York' }),
      lastAt: null,
      createdBy: 'u1',
      createdAt: at,
      updatedAt: at,
    };
    clocks.push(made);
    return made;
  }
  const found = clocks.find((clock) => clock.id === one);
  if (!found) return fail('Not found.', 404);
  if (seg[2] === 'occurrences' && seg[4] === 'retry' && method === 'POST') {
    const row = occurrences.find((one) => one.id === seg[3] && one.alertId === found.id);
    if (!row) return fail('Not found.', 404);
    if (row.status === 'sent') return { ...row };
    if (!['missed', 'failed', 'partial'].includes(row.status)) return fail('Not retryable.', 409);
    const done: TimeOccurrence = {
      ...row,
      recipients: row.recipients.map((one) => ({ ...one, status: 'sent', error: undefined })),
      status: 'sent',
      result: 'Sent with the exact saved subject and body.',
      tries: row.tries + 1,
      updatedAt: at,
    };
    const index = occurrences.indexOf(row);
    occurrences[index] = done;
    return { ...done };
  }
  if (seg[2] === 'occurrences')
    return page(
      occurrences.filter((row) => row.alertId === found.id),
      query,
      'occurrences',
    );
  if (method === 'PUT') {
    const parsed = timeAlertBody.strict().safeParse(body);
    if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? 'Invalid clock alert.');
    Object.assign(found, parsed.data, {
      nextAt: nextTime({ ...parsed.data, zone: 'America/New_York' }),
      updatedAt: at,
    });
  }
  return { ...found };
}
