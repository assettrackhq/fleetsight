// Shows an alarm pushed while no console tab is open. The push carries nothing: the worker asks the
// server for the newest alarm this person wants, with the session cookie, so nothing about the fleet
// passes through the browser maker's push service. It sits outside the bundle and cannot read the
// console's messages, so its few words are English.

const TAG = 'fleetsight-alarm';

const words = (type) => {
  const plain = type.replace(/_/g, ' ');
  return plain.charAt(0).toUpperCase() + plain.slice(1);
};

async function show() {
  let alarm = null;
  try {
    const res = await fetch('/v1/push/latest', { credentials: 'same-origin' });
    if (res.ok) alarm = (await res.json()).alarm;
  } catch {}
  // A browser revokes the subscription of a worker that is woken and shows nothing, so a push with
  // no alarm behind it (one already read, or a session that ended) still says something.
  if (!alarm) {
    return self.registration.showNotification('FleetSight', { body: 'A new alarm', tag: TAG });
  }
  return self.registration.showNotification(alarm.unit, {
    body: words(alarm.type),
    tag: TAG,
    timestamp: Date.parse(alarm.at),
    data: { id: alarm.id },
  });
}

self.addEventListener('push', (event) => event.waitUntil(show()));

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const id = event.notification.data?.id;
  const url = id ? `/events/${id}` : '/events';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((tabs) => {
      const tab = tabs.find((one) => new URL(one.url).origin === self.location.origin);
      if (tab) return tab.focus().then(() => tab.navigate(url));
      return self.clients.openWindow(url);
    }),
  );
});
