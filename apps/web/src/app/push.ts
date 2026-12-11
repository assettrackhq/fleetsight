// Alarms for a browser with no console tab open. The worker in public/sw.js shows them; this file
// subscribes it and tells the server where to knock.

import type { PushKey } from '@fleetsight-core/contract';
import { useSyncExternalStore } from 'react';
import { api } from '@/api';

let pushing = false;
const watching = new Set<() => void>();

function setPushing(next: boolean) {
  pushing = next;
  for (const tell of watching) tell();
}

export const pushSupported = () =>
  'serviceWorker' in navigator && 'PushManager' in window && window.isSecureContext;

/// A VAPID key arrives base64url; `subscribe` wants the bytes.
function bytesOf(key: string): Uint8Array<ArrayBuffer> {
  const base64 = key
    .replace(/-/g, '+')
    .replace(/_/g, '/')
    .padEnd(Math.ceil(key.length / 4) * 4, '=');
  return Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
}

async function worker() {
  await navigator.serviceWorker.register('/sw.js');
  return navigator.serviceWorker.ready;
}

/// On sign-in: a subscription made in an earlier session is told to the server again, since the
/// server forgets an endpoint its push service once refused and this browser would never know.
export async function resumePush() {
  if (!pushSupported()) return;
  const sub = await (await worker()).pushManager.getSubscription();
  if (!sub) return setPushing(false);
  await api.put('/push/subscription', { endpoint: sub.endpoint }).then(
    () => setPushing(true),
    () => setPushing(false),
  );
}

export async function startPush() {
  if (!pushSupported()) return;
  const registration = await worker();
  const { key } = await api.get<PushKey>('/push/key');
  const sub =
    (await registration.pushManager.getSubscription()) ??
    (await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: bytesOf(key),
    }));
  await api.put('/push/subscription', { endpoint: sub.endpoint });
  setPushing(true);
}

export async function stopPush() {
  if (!pushSupported()) return;
  const sub = await (await worker()).pushManager.getSubscription();
  setPushing(false);
  if (!sub) return;
  await api.del('/push/subscription', { endpoint: sub.endpoint }).catch(() => {});
  await sub.unsubscribe();
}

export const usePushing = () =>
  useSyncExternalStore(
    (tell) => {
      watching.add(tell);
      return () => watching.delete(tell);
    },
    () => pushing,
  );
