// The board's columns, in the order a card moves through them. Kept apart from ./meta because
// reading it imports the contract's event schemas, which the shell's meta must not pull in.
import { CARD_STATUS } from '@routly/contract';
import type { CardStatus } from '@/api';

export const CARD_ORDER: CardStatus[] = [...CARD_STATUS];
