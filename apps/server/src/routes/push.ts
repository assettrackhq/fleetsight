// Waking a browser with no console tab open. A person subscribes their own browser and reads their
// own latest alarm; nothing here reaches anybody else's.
import { Hono } from 'hono';
import { dropPushEndpoint, latestAlarmFor, savePushEndpoint } from '../domain/events/index.js';
import { isPushService, vapid } from '../infra/push.js';
import { audited, bodyOf, signedIn, type Vars } from './kit.js';

export const push = new Hono<Vars>();

push.get('/key', signedIn, async (c) => c.json({ key: (await vapid()).publicKey }));

push.put('/subscription', signedIn, async (c) => {
  const me = c.get('user')!;
  const { endpoint } = await bodyOf<{ endpoint?: unknown }>(c);
  if (typeof endpoint !== 'string' || !isPushService(endpoint)) {
    return c.json({ error: 'not a push service this install sends to' }, 400);
  }
  await savePushEndpoint(me.id, endpoint);
  await audited(c, 'push.subscribe', me.id, { host: new URL(endpoint).hostname });
  return c.json({ ok: true });
});

push.delete('/subscription', signedIn, async (c) => {
  const me = c.get('user')!;
  const { endpoint } = await bodyOf<{ endpoint?: unknown }>(c);
  if (typeof endpoint === 'string') {
    await dropPushEndpoint(me.id, endpoint);
    await audited(c, 'push.unsubscribe', me.id);
  }
  return c.json({ ok: true });
});

push.get('/latest', signedIn, async (c) =>
  c.json({ alarm: await latestAlarmFor(c.get('user')!.id) }),
);
