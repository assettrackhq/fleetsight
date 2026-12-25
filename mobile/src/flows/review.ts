// Every review surface shares one writer: only the changed key is sent and only an accepted card
// is published. The ref closes the gap before React has rendered the busy state of a first write.
import { useCallback, useRef } from 'react';
import { useSend } from '@/api/hooks';
import type { CardStatus, EventCard } from '@/api/schema';
import { CARD_ORDER, CARD_STATUS } from '@/domain/meta';
import { changedReview, type ReviewField, type ReviewValue } from '@/events/query';
import { feel } from '@/lib/feel';
import { ask, type MenuItem } from '@/ui';

export function useReview(then: (card: EventCard) => void) {
  const review = useSend('post', '/v1/events/{id}/review');
  const writing = useRef(false);

  const perform = useCallback(async <T>(write: () => Promise<T | null>): Promise<T | null> => {
    if (writing.current) return null;
    writing.current = true;
    try {
      return await write();
    } finally {
      writing.current = false;
    }
  }, []);

  const change = useCallback(
    async (card: EventCard, field: ReviewField, value: ReviewValue): Promise<EventCard | null> => {
      const body = changedReview(card.event, field, value);
      if (!body) return null;
      const went = await perform(() => review.send({ params: { id: card.event.id }, body }));
      if (went === null) {
        feel.refused();
        return null;
      }
      feel.done();
      then(went);
      return went;
    },
    [perform, review.send, then],
  );

  const move = useCallback(
    (card: EventCard, status: CardStatus) => change(card, 'status', status),
    [change],
  );

  const items = (card: EventCard): MenuItem[] =>
    CARD_ORDER.filter((status) => status !== card.event.reviewStatus).map((status) => ({
      title: CARD_STATUS[status].label,
      icon: CARD_STATUS[status].icon,
      onPress: () => void move(card, status),
    }));

  const choose = (card: EventCard) => {
    const picks = CARD_ORDER.filter((status) => status !== card.event.reviewStatus);
    ask(
      'Where it stands',
      picks.map((status) => ({ label: CARD_STATUS[status].label })),
      (at) => {
        const picked = at === null ? undefined : picks[at];
        if (picked) void move(card, picked);
      },
      `Now: ${CARD_STATUS[card.event.reviewStatus].label}. A move is written under your name.`,
    );
  };

  return { items, choose, change, perform, busy: review.busy, error: review.error };
}
