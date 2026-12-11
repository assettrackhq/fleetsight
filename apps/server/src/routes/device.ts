// `fleetsight login`: a terminal asks for a code, a person approves it in the console, and the
// terminal's next poll is handed a key. Starting and polling answer anyone; deciding needs a
// person who may mint keys, because approving is minting one.
import { Hono } from 'hono';
import {
  approveDevice,
  collectDevice,
  type Decided,
  denyDevice,
  findDevice,
  startDevice,
  startWait,
} from '../access/device.js';
import { limits } from '../config/limits.js';
import { SECOND_MS } from '../config/time.js';
import { withOrg } from '../db/org.js';
import type { DeviceLogin } from '../db/schema.js';
import { callerIp, writeAudit } from '../infra/audit.js';
import { shown, termsOf } from './keys.js';
import { audited, bodyOf, may, type Vars } from './kit.js';

const interval = Math.ceil(limits.access.devicePoll / SECOND_MS);

const request = (row: DeviceLogin) => ({
  userCode: row.userCode,
  client: row.client,
  ip: row.ip,
  state: row.state,
  createdAt: row.createdAt,
  expiresAt: row.expiresAt,
});

const NO_CODE = { error: 'no such code, or it has run out: start `fleetsight login` again' };
const DECIDED = { error: 'this code was already approved or refused' };

export const device = new Hono<Vars>();

device.post('/', async (c) => {
  const body = await bodyOf<{ client?: unknown }>(c);
  if (body.client !== undefined && typeof body.client !== 'string') {
    return c.json({ error: 'client must be text' }, 400);
  }
  const client = (body.client ?? '').trim().slice(0, 120) || 'a terminal';
  const ip = callerIp(c);
  const wait = await startWait(ip);
  if (wait > 0) {
    return c.json({ error: 'too many sign-ins started from here' }, 429, {
      'retry-after': String(wait),
    });
  }
  const made = await startDevice({ client, ip });
  return c.json(
    {
      deviceCode: made.deviceCode,
      userCode: made.userCode,
      verifyPath: '/device',
      interval,
      expiresIn: Math.round(limits.access.deviceLife / SECOND_MS),
    },
    201,
  );
});

device.post('/token', async (c) => {
  const body = await bodyOf<{ deviceCode?: unknown }>(c);
  if (typeof body.deviceCode !== 'string' || !body.deviceCode) {
    return c.json({ error: 'send the deviceCode /v1/device answered with' }, 400);
  }
  const got = await collectDevice(body.deviceCode);
  switch (got.state) {
    case 'pending':
      return c.json({ state: 'pending' as const, interval }, 202);
    case 'denied':
      return c.json({ error: 'the sign-in was refused in the console' }, 403);
    case 'unknown':
      return c.json({ error: 'no such device code' }, 404);
    case 'expired':
      return c.json({ error: 'the code ran out before anyone approved it' }, 410);
    case 'used':
      return c.json({ error: 'this code was already used: its key went to the first poll' }, 410);
  }
  const { key, token, org, login } = got;
  /// Written as the person who approved it: they chose what the key may do, and the terminal that
  /// collected it is named in the detail.
  await withOrg(org, () =>
    writeAudit({
      actorId: login.approverId,
      actorName: login.approverName ?? undefined,
      action: 'keys.mint',
      target: key.id,
      detail: {
        via: 'device',
        client: login.client,
        name: key.name,
        role: key.role,
        prefix: key.prefix,
        actions: key.actions,
        expiresAt: key.expiresAt?.toISOString() ?? null,
      },
      ip: callerIp(c),
    }),
  );
  return c.json({ ...shown(key), secret: token }, 200);
});

device.get('/:code', may('keys.write'), async (c) => {
  const row = await findDevice(c.req.param('code'));
  return row ? c.json(request(row)) : c.json(NO_CODE, 404);
});

const decided = (got: Decided) =>
  got === 'missing'
    ? ({ refusal: NO_CODE, status: 404 } as const)
    : got === 'decided'
      ? ({ refusal: DECIDED, status: 409 } as const)
      : ({ row: got } as const);

device.post('/:code/approve', may('keys.write'), async (c) => {
  const terms = termsOf(await c.req.json().catch(() => null));
  if ('error' in terms) return c.json(terms, 400);
  const me = c.get('user');
  const out = decided(
    await approveDevice(c.req.param('code'), terms, { id: me?.id ?? '', name: me?.name ?? '' }),
  );
  if ('refusal' in out) return c.json(out.refusal, out.status);
  await audited(c, 'keys.approve', out.row.id, {
    userCode: out.row.userCode,
    client: out.row.client,
    ip: out.row.ip,
    name: terms.name,
    role: terms.role,
    actions: terms.actions,
    expiresAt: terms.expiresAt.toISOString(),
  });
  return c.json(request(out.row));
});

device.post('/:code/deny', may('keys.write'), async (c) => {
  const me = c.get('user');
  const out = decided(
    await denyDevice(c.req.param('code'), { id: me?.id ?? '', name: me?.name ?? '' }),
  );
  if ('refusal' in out) return c.json(out.refusal, out.status);
  await audited(c, 'keys.deny', out.row.id, {
    userCode: out.row.userCode,
    client: out.row.client,
    ip: out.row.ip,
  });
  return c.json({ ok: true as const });
});
