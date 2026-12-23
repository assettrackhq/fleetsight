// The request log of API keys, as Log → API requests reads it. Owners only.

import { API_RESULTS } from '@routly/contract';
import { Hono } from 'hono';
import { limits } from '../config/limits.js';
import { listRequests } from '../domain/settings/index.js';
import { countriesNeedCredit } from '../infra/geoip.js';
import { may, pageOf, type Vars } from './kit.js';
import { readerZone } from './readerZone.js';

export const apiRequests = new Hono<Vars>();

apiRequests.get('/', may('audit.read'), async (c) => {
  const { page, pageSize } = pageOf(c, limits.pages.apiRequests);
  const filter = {
    key: c.req.query('key') || undefined,
    result: API_RESULTS.find((r) => r === c.req.query('result')),
    from: c.req.query('from'),
    to: c.req.query('to'),
    page,
    pageSize,
  };
  const { rows, total } = await listRequests(filter, await readerZone(c));
  return c.json({
    entries: rows.map((row) => ({
      id: row.id,
      at: row.at.toISOString(),
      keyId: row.keyId,
      keyName: row.keyName,
      ownerId: row.ownerId,
      ownerName: row.ownerName,
      name: row.name,
      result: row.result,
      code: row.code,
      ms: row.ms,
      ip: row.ip,
      country: row.country,
      userAgent: row.userAgent,
    })),
    total,
    page,
    pageSize,
    refusedPerMinute: limits.api.refusedRows,
    countryAttribution: countriesNeedCredit(),
  });
});
