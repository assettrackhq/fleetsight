// A link for somebody outside the install, handed to the phone's own share sheet. The password is
// shown once by the server, so it travels in the same message as the link.
import { useCallback } from 'react';
import { Share } from 'react-native';
import { useSend } from '@/api/hooks';
import { LIMITS } from '@/config/limits';
import { feel } from '@/lib/feel';
import { ask } from '@/ui';

// UIKit refuses to present a view controller while another is still being dismissed, and says
// nothing: the share sheet asked for during the action sheet's exit animation never appears.
const SHEET_EXIT_MS = 400;

const SPANS = [1, LIMITS.shareDays, 30].filter((days, at, all) => all.indexOf(days) === at);

export function useShareLink() {
  const made = useSend('post', '/v1/media/{id}/share');

  const share = useCallback(
    (ids: string[], title: string) => {
      const [first] = ids;
      if (!first) return;
      ask(
        'Share a link',
        SPANS.map((days) => ({ label: days === 1 ? 'Open for a day' : `Open for ${days} days` })),
        async (at) => {
          const days = at === null ? undefined : SPANS[at];
          if (days === undefined) return;
          const link = await made.send({
            params: { id: first },
            body: ids.length > 1 ? { days, ids } : { days },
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
        'Anyone with the link and its password can watch until it closes.',
      );
    },
    [made.send],
  );

  return { share, busy: made.busy, error: made.error };
}
