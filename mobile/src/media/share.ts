// A link for somebody outside the install, handed to the phone's own share sheet. The password is
// shown once by the server, so it travels in the same message as the link and is never retained.
import { useCallback } from 'react';
import { Share } from 'react-native';
import { useSend } from '@/api/hooks';
import type { ShareBody } from '@/api/schema';
import { LIMITS } from '@/config/limits';
import { feel } from '@/lib/feel';
import { ask } from '@/ui';

// UIKit refuses to present a view controller while another is still being dismissed, and says
// nothing: the share sheet asked for during the action sheet's exit animation never appears.
const SHEET_EXIT_MS = 400;
const SPANS = [1, LIMITS.shareDays, 30].filter((days, at, all) => all.indexOf(days) === at);

export interface SharePreferences {
  map: boolean;
  sensors: boolean;
  until?: string;
}

export const shareRequestBody = (
  ids: string[],
  days: number | undefined,
  preferences: SharePreferences,
): ShareBody => ({
  ids,
  map: preferences.map,
  sensors: preferences.sensors,
  ...(preferences.until ? { until: preferences.until } : { days }),
});

export function useShareLink() {
  const made = useSend('post', '/v1/media/{id}/share');

  const present = useCallback(
    async (
      ids: string[],
      title: string,
      days: number | undefined,
      preferences: SharePreferences,
    ) => {
      const [first] = ids;
      if (!first) return;
      const link = await made.send({
        params: { id: first },
        body: shareRequestBody(ids, days, preferences),
      });
      if (!link) {
        feel.refused();
        return;
      }
      feel.done();
      await new Promise((settle) => setTimeout(settle, SHEET_EXIT_MS));
      try {
        await Share.share({
          url: link.url,
          message: `${title}\n${link.url}\nPassword: ${link.password}`,
        });
      } catch {
        feel.refused();
      }
    },
    [made.send],
  );

  const share = useCallback(
    (
      ids: string[],
      title: string,
      preferences: SharePreferences = { map: false, sensors: false },
    ) => {
      if (!ids[0]) return;
      if (preferences.until) {
        void present(ids, title, undefined, preferences);
        return;
      }
      ask(
        'Share a link',
        SPANS.map((days) => ({ label: days === 1 ? 'Open for a day' : `Open for ${days} days` })),
        (at) => {
          const days = at === null ? undefined : SPANS[at];
          if (days !== undefined) void present(ids, title, days, preferences);
        },
        'Anyone with the link and its password can watch until it closes.',
      );
    },
    [present],
  );

  return { share, busy: made.busy, error: made.error };
}
