// Tachograph download reminders: one letter a sweep to everyone who may upload the files, naming
// each unit and driver whose download is soon or overdue and has had no reminder for that due date.
import { can, type TachoDue } from '@routly/contract';
import { limits } from '../config/limits.js';
import { currentOrg } from '../db/org.js';
import { atomically, lockKey } from '../domain/core/index.js';
import { listPeople } from '../domain/people/index.js';
import { envelope, readSettings } from '../domain/settings/index.js';
import { markReminded, unreminded } from '../domain/tacho/index.js';
import { mailConfigured, sendMail } from '../infra/mail.js';
import type { Job } from '../ports/index.js';

const line = (d: TachoDue) =>
  `${d.subject === 'vehicle' ? 'Vehicle' : 'Driver card'} ${d.name}: ${
    d.state === 'overdue' ? 'overdue, was due by' : 'due by'
  } ${d.dueOn}${d.coveredThrough ? '' : ' (no download yet)'}`;

/** Returns how many subjects the letters named; nothing is marked unless a letter went out. */
export async function remindOnce(now = new Date()): Promise<number> {
  if (!mailConfigured()) return 0;
  return atomically(async () => {
    /// A second sweep waits here and then sees the due rows the first marked.
    await lockKey(`job:tacho-due:${currentOrg()}`);
    const due = await unreminded(now);
    if (due.length === 0) return 0;
    const readers = (await listPeople()).filter((one) => can(one.role, 'tacho.upload'));
    if (readers.length === 0) return 0;
    const settings = await readSettings();
    const text = [
      'These tachograph downloads are due. The dates are estimates, counted in calendar days.',
      '',
      ...due.map(line),
    ].join('\n');
    const subject = `${settings.fleetName}: ${due.length} tachograph download${due.length === 1 ? '' : 's'} due`;
    let sent = false;
    for (const reader of readers)
      if (await sendMail({ to: [reader.email], subject, text, ...envelope(settings.letters) }))
        sent = true;
    if (!sent) return 0;
    await markReminded(due);
    return due.length;
  });
}

export const tachoDueJob: Job = {
  name: 'tacho-due',
  every: limits.tacho.dueSweepEvery,
  run: () => remindOnce(),
};
