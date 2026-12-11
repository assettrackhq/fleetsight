// Moving a card: the same four states from a long press on a row and from the card itself.
import { useCallback } from 'react';
import { useSend } from '@/api/hooks';
import type { CardStatus } from '@/api/schema';
import { CARD_ORDER, CARD_STATUS } from '@/domain/meta';
import { feel } from '@/lib/feel';
import { ask, type MenuItem } from '@/ui';

export function useReview(then: () => void) {
  const review = useSend('post', '/v1/events/{id}/review');

  const move = useCallback(
    async (id: string, status: CardStatus) => {
      const went = await review.send({ params: { id }, body: { status } });
      if (went === null) return feel.refused();
      feel.done();
      then();
    },
    [review.send, then],
  );

  const elsewhere = (now: CardStatus) => CARD_ORDER.filter((status) => status !== now);

  /** The system menu's entries for a row that is long-pressed. */
  const items = (id: string, now: CardStatus): MenuItem[] =>
    elsewhere(now).map((status) => ({
      title: CARD_STATUS[status].label,
      icon: CARD_STATUS[status].icon,
      onPress: () => void move(id, status),
    }));

  /** The action sheet for the card that is open. */
  const choose = (id: string, now: CardStatus) => {
    const picks = elsewhere(now);
    ask(
      'Where it stands',
      picks.map((status) => ({ label: CARD_STATUS[status].label })),
      (at) => {
        const picked = at === null ? undefined : picks[at];
        if (picked) void move(id, picked);
      },
      `Now: ${CARD_STATUS[now].label}. A move is written to the audit log under your name.`,
    );
  };

  return { items, choose, busy: review.busy, error: review.error };
}
