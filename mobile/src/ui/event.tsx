import { memo } from 'react';
import { View } from 'react-native';
import type { EventCard } from '@/api/schema';
import { CARD_STATUS, eventIcon, eventLabel, eventTone } from '@/domain/meta';
import { time } from '@/lib/format';
import { GUTTER, SPACE } from '@/theme';
import { Card, Empty, Pill, Refusal, Row, Txt } from './base';
import { Button } from './controls';
import { Field } from './fields';
import { ListRow } from './rows';

export const EventRow = memo(function EventRow({
  card,
  zone,
  // A list filtered to one state says it once above the rows; a pill repeating it is noise.
  told = false,
  onPress,
}: {
  card: EventCard;
  zone?: string;
  told?: boolean;
  onPress?: () => void;
}) {
  const { event } = card;
  const state = CARD_STATUS[event.reviewStatus];
  return (
    <ListRow
      title={eventLabel(event.type)}
      subtitle={[
        card.vehicleName ?? 'Unclaimed camera',
        time(event.occurredAt, zone),
        card.clipId ? 'clip' : 'clip on its way',
      ]
        .filter(Boolean)
        .join(' · ')}
      onPress={onPress}
      icon={eventIcon(event.type)}
      iconTone={eventTone(event)}
      trailing={told ? null : <Pill label={state.label} tone={state.tone} icon={state.icon} />}
    />
  );
});

/** What people have said on a card, oldest first, and the field to add to it. */
export type ThreadEntry = {
  id: string;
  authorName: string;
  body: string;
  at: string;
};

export function Thread({
  zone,
  entries,
  draft,
  onDraft,
  onPost,
  busy,
  canWrite = true,
  error,
}: {
  zone?: string;
  entries: ThreadEntry[];
  draft: string;
  onDraft: (text: string) => void;
  onPost: () => void;
  busy: boolean;
  canWrite?: boolean;
  error: string | null;
}) {
  return (
    <View style={{ gap: SPACE.sm, paddingHorizontal: GUTTER }}>
      <Txt face="section" tone="muted" heading>
        Thread
      </Txt>
      {entries.length === 0 ? (
        <Card>
          <Empty icon="bubble.left">Nobody has said anything yet.</Empty>
        </Card>
      ) : (
        entries.map((entry) => (
          <Card key={entry.id} style={{ gap: SPACE.xs }}>
            <Row between>
              <Txt face="footnote" weight="600">
                {entry.authorName}
              </Txt>
              <Txt face="footnote" tone="muted" tabular>
                {time(entry.at, zone)}
              </Txt>
            </Row>
            <Txt face="subhead">{entry.body}</Txt>
          </Card>
        ))
      )}
      {canWrite ? (
        <View style={{ gap: SPACE.md, marginTop: SPACE.sm }}>
          <Field
            label="Say something"
            value={draft}
            onChangeText={onDraft}
            placeholder="What you saw in the clip"
            autoCapitalize="sentences"
            multiline
          />
          <Refusal>{error}</Refusal>
          <Button
            label="Post"
            kind="tinted"
            onPress={onPost}
            busy={busy}
            disabled={!draft.trim()}
          />
        </View>
      ) : null}
    </View>
  );
}
