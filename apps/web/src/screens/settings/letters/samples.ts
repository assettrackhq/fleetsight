import type { LetterEvent } from '@fleetsight/contract';
import { speed } from '@/format';
import { m } from '@/paraglide/messages.js';

/// Three events, so the digest shows its lines and, past the preview's cut, what `more` writes.
export function samples(origin: string): LetterEvent[] {
  const link = (id: string) => (origin ? `${origin}/events/${id}` : '');
  return [
    {
      unit: m.settings_text_sample_unit_a(),
      type: 'phone_use',
      severity: 7,
      time: '2026-03-04 08:14',
      speed: speed(54),
      link: link('e1'),
    },
    {
      unit: m.settings_text_sample_unit_b(),
      type: 'harsh_brake',
      severity: 4,
      time: '2026-03-04 09:02',
      speed: speed(38),
      link: link('e2'),
    },
    {
      unit: m.settings_text_sample_unit_a(),
      type: 'overspeed',
      severity: 3,
      time: '2026-03-04 11:40',
      speed: speed(96),
      link: link('e3'),
    },
  ];
}

/// Two lines shown of three, so the preview also shows what `more` writes.
export const PREVIEW_MOST = 2;
