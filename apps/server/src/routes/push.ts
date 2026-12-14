// Waking a browser with no console tab open. A person subscribes their own browser and reads their
// own latest alarm; nothing here reaches anybody else's.
import { Hono } from 'hono';
import { limits } from '../config/limits.js';
import { latestAlertAlarm } from '../domain/alerts/index.js';
import {
  dropPushEndpoint,
  findCard,
  latestAlarmFor,
  savePushEndpoint,
} from '../domain/events/index.js';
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

/// The card, unless an alert push was kept after the card landed: a late firing pushed just now is
/// what the browser was woken for, however long ago it happened.
push.get('/latest', signedIn, async (c) => {
  const me = c.get('user')!.id;
  const card = await latestAlarmFor(me);
  const landed = card?.id ? (await findCard(card.id))?.event.ingestedAt : null;
  /// `latestAlertAlarm` looks back `FS_PUSH_LATEST_MINUTES` from the moment it is given, so that
  /// far past the card's landing it answers only an alert push kept after it.
  const alert = await latestAlertAlarm(
    me,
    landed ? new Date(landed.getTime() + limits.push.latest) : undefined,
  );
  return c.json({ alarm: alert ?? card });
});
