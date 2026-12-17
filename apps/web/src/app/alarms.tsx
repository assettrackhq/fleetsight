// An alarm the server shouted turns into a notification from the browser. Mounted once, beside the
// console's own screens: a notification should arrive in the tab somebody left open on Dashboards
// as much as in the one on Events, which is why this is not a screen's business.

import { useShout } from '@/api';
import { eventName, levelMeta } from '@/domain/meta';
import { m } from '@/paraglide/messages.js';
import { useNotifying, useNotifyPermission, wantsToHear } from './notifying';
import { usePushing } from './push';

/// A notification per alarm, replacing the one before it: a camera unloading its card should leave
/// one thing on screen, not thirty. The hub caps the alarms it says in a window for the same reason.
const TAG = 'fleetsight-alarm';

export function Alarms() {
  const want = useNotifying();
  /// A browser the server pushes to hears the alarm from its worker too; one of them is enough.
  const pushing = usePushing();
  const permission = useNotifyPermission();
  const may = want.desktop && !pushing && permission === 'granted';

  useShout(may ? 'alarm' : null, (shout) => {
    if (shout.kind !== 'alarm' || !wantsToHear(shout)) return;
    const note = new Notification(shout.unit, {
      body: m.shell_text_alarm_body({
        type: eventName(shout.type),
        level: levelMeta(shout.severity).label,
      }),
      tag: TAG,
    });
    /// A whole reload rather than a router push: this is a window that may have been in the
    /// background for an hour, and the card is what the person came back for.
    note.onclick = () => {
      window.focus();
      window.location.assign(shout.id ? `/events/${shout.id}` : '/events');
    };
  });

  return null;
}
