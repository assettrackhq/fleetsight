// Tells a key's owner by mail that the key was used from a country it had not been used from before.
import { wallAt } from '@routly/contract';
import { type CountryNotice, countryNotices, settleNotice } from '../access/keyCountries.js';
import { limits } from '../config/limits.js';
import { currentOrg } from '../db/org.js';
import { atomically, lockKey } from '../domain/core/index.js';
import { accountLetter, readSettings } from '../domain/settings/index.js';
import { countriesNeedCredit } from '../infra/geoip.js';
import { log } from '../infra/log.js';
import { mailConfigured, sendMail } from '../infra/mail.js';
import type { Job } from '../ports/index.js';

const regions = new Intl.DisplayNames('en', { type: 'region' });

async function letterOf({ keyName, country, at }: CountryNotice) {
  const { fleetName, timezone } = await readSettings();
  const wall = new Date(wallAt(at.getTime(), timezone));
  const time = `${wall.toISOString().replace('T', ' ').slice(0, 16)} (${timezone})`;
  const place = regions.of(country) ?? country;
  return await accountLetter({
    subject: `${fleetName}: an API key was used from a new country`,
    heading: 'An API key was used from a new country',
    blocks: [
      { text: `Your API key "${keyName}" was used from ${place} for the first time, at ${time}.` },
      {
        text: 'If this was not you, revoke the key in the console, under Account → API keys.',
      },
      ...(countriesNeedCredit() ? [{ text: 'IP Geolocation by DB-IP: https://db-ip.com' }] : []),
    ],
    button: null,
  });
}

/// Why a notice will never be sent, or null while it still may be.
function hopeless({ email, at }: CountryNotice, now: Date): string | null {
  if (!mailConfigured()) return 'mail is not configured';
  if (!email) return 'the key has no owner';
  return now.getTime() - at.getTime() > limits.api.noticeAge ? 'too old' : null;
}

/**
 * Returns how many letters went out: at most one to a person, about their oldest notice. A notice is
 * settled after its letter, so a crash in between repeats the letter rather than losing it; one the
 * relay did not take waits for the next run.
 */
export async function noticeOnce(now = new Date()): Promise<number> {
  return atomically(async () => {
    /// A second sweep waits here and then finds the notices the first settled already gone.
    await lockKey(`job:country-notice:${currentOrg()}`);
    let sent = 0;
    const tried = new Set<string>();
    for (const notice of await countryNotices()) {
      const reason = hopeless(notice, now);
      if (reason) {
        log.warn({ key: notice.keyId, country: notice.country, reason }, 'country notice dropped');
        await settleNotice(notice);
        continue;
      }
      const to = notice.email;
      if (!to || tried.has(to)) continue;
      tried.add(to);
      if (!(await sendMail({ to, ...(await letterOf(notice)) }))) continue;
      await settleNotice(notice);
      sent += 1;
    }
    return sent;
  });
}

export const keyCountryJob: Job = {
  name: 'key-countries',
  every: limits.api.noticeEvery,
  run: () => noticeOnce(),
};
