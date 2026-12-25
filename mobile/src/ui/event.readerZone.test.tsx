import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Comment, EventCard } from '@/api/schema';
import { ThemeProvider } from '@/theme';
import { EventRow, Thread } from './event';

const render = (child: ReactNode) => renderToStaticMarkup(<ThemeProvider>{child}</ThemeProvider>);

vi.mock('react-native', () => ({
  ActivityIndicator: () => null,
  Pressable: 'button',
  StyleSheet: { hairlineWidth: 1 },
  Text: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
  TextInput: 'textarea',
  useColorScheme: () => null,
  View: 'div',
}));
vi.mock('expo-symbols', () => ({ SymbolView: () => null }));
vi.mock('./controls', () => ({ Button: ({ label }: { label: string }) => <span>{label}</span> }));
vi.mock('./fields', () => ({ Field: () => null }));

const card: EventCard = {
  event: {
    id: 'event-boundary',
    ident: 'boundary',
    vehicleId: null,
    type: 'motion',
    severity: 2,
    confidence: null,
    occurredAt: '2026-06-15T23:30:00Z',
    receivedAt: '2026-06-15T23:30:00Z',
    position: { latitude: null, longitude: null, speed: null },
    channel: null,
    alarmNo: null,
    source: 'camera',
    detail: {},
    reviewStatus: 'new',
    reviewAt: null,
    assigneeId: null,
    outcome: null,
    weather: null,
    address: null,
    comments: 0,
  },
  vehicleName: 'Reader-boundary vehicle',
  vehiclePlate: null,
  clipId: null,
  clipIds: [],
};

const comment: Comment = {
  id: 'comment-boundary',
  eventId: card.event.id,
  authorId: 'reviewer',
  authorName: 'Reviewer',
  kind: 'comment',
  body: 'Reader-zone moment',
  at: card.event.occurredAt,
};

beforeEach(() => {
  const original = Intl.DateTimeFormat;
  const onPhone = class extends original {
    constructor(locales?: Intl.LocalesArgument, options?: Intl.DateTimeFormatOptions) {
      super(locales, options?.timeZone ? options : { ...options, timeZone: 'America/Los_Angeles' });
    }
  };
  vi.stubGlobal('Intl', { ...Intl, DateTimeFormat: onPhone });
});

describe('event and thread rendering', () => {
  it('uses the reader zone instead of the different phone zone', () => {
    const reader = render(<EventRow card={card} zone="Europe/Berlin" />);
    expect(reader).toContain('01:30');
    expect(reader).not.toContain('16:30');
    const thread = render(
      <Thread
        zone="Europe/Berlin"
        entries={[comment]}
        draft=""
        onDraft={() => undefined}
        onPost={() => undefined}
        busy={false}
        error={null}
      />,
    );
    expect(thread).toContain('01:30');
    expect(thread).not.toContain('16:30');
  });

  it('leaves the phone zone alone when the reader zone has not loaded', () => {
    const unsigned = render(<EventRow card={card} />);
    expect(unsigned).toContain('04:30 PM');
    expect(unsigned).not.toContain('01:30 AM');
  });
});
