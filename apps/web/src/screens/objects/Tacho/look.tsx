import type { TachoDue, TachoFile } from '@/api';
import { Badge } from '@/components/ui/badge';
import type { Tone } from '@/components/ui/tone';
import { m } from '@/paraglide/messages.js';

const STATE: Record<TachoDue['state'], [Tone, () => string]> = {
  overdue: ['danger', m.tacho_badge_overdue],
  soon: ['warning', m.tacho_badge_soon],
  ok: ['success', m.tacho_badge_ok],
};

export function DueState({ due }: { due: TachoDue }) {
  const [tone, name] = STATE[due.state];
  return <Badge tone={tone}>{name()}</Badge>;
}

const COMPLETENESS: Record<TachoFile['completeness'], [Tone, () => string]> = {
  full: ['neutral', m.tacho_badge_full],
  partial: ['info', m.tacho_badge_partial],
  overview_only: ['warning', m.tacho_badge_overview_only],
  damaged: ['danger', m.tacho_badge_damaged],
};

const SIGNATURE: Record<TachoFile['signature'], [Tone, () => string]> = {
  valid: ['success', m.tacho_badge_valid],
  invalid: ['danger', m.tacho_badge_invalid],
  chain_incomplete: ['warning', m.tacho_badge_chain_incomplete],
  unchecked: ['neutral', m.tacho_badge_unchecked],
};

export function Completeness({ file }: { file: TachoFile }) {
  const [tone, name] = COMPLETENESS[file.completeness];
  return <Badge tone={tone}>{name()}</Badge>;
}

export function Signature({ file }: { file: TachoFile }) {
  const [tone, name] = SIGNATURE[file.signature];
  return <Badge tone={tone}>{name()}</Badge>;
}

export const kindName = (kind: TachoFile['kind']): string =>
  kind === 'vu' ? m.tacho_badge_vu() : m.tacho_badge_card();

/** What the file says it belongs to, as written in it. */
export function identityOf(file: TachoFile): string {
  const { vin, plate, cardNumber, cardNation } = file.identity;
  if (file.kind === 'card') return [cardNation, cardNumber].filter(Boolean).join(' ');
  return [vin, plate].filter(Boolean).join(' · ');
}
