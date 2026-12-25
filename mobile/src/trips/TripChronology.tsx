import { router } from 'expo-router';
import type { Comment, TripThread } from '@/api/schema';
import { eventIcon, eventLabel } from '@/domain/meta';
import { time } from '@/lib/format';
import { to } from '@/navigation/routes';
import { GUTTER } from '@/theme';
import { Button, Empty, Field, Group, Inset, ListRow, Refusal } from '@/ui';
import { chronologyOf } from './chronology';
import { PURPOSE_CHOICES } from './TripFacts';

const lineTitle = (line: Comment) => {
  if (line.kind !== 'purpose') return line.body;
  if (!line.body.trim()) return 'Purpose cleared';
  const label = PURPOSE_CHOICES.find((choice) => choice.value === line.body)?.label ?? line.body;
  return `Purpose changed to ${label}`;
};

export function TripChronology({
  answer,
  zone,
  canWrite,
  draft,
  onDraft,
  onPost,
  busy,
  error,
}: {
  answer: TripThread;
  zone?: string;
  canWrite: boolean;
  draft: string;
  onDraft: (text: string) => void;
  onPost: () => void;
  busy: boolean;
  error: string | null;
}) {
  const entries = chronologyOf(answer);
  return (
    <>
      <Group title="Chronology">
        {entries.length === 0 ? (
          <Empty icon="clock">No notes or cards happened during this trip.</Empty>
        ) : (
          entries.map((entry) =>
            entry.kind === 'event' ? (
              <ListRow
                key={entry.key}
                title={eventLabel(entry.event.type)}
                subtitle={time(entry.at, zone)}
                icon={eventIcon(entry.event.type)}
                iconTone="info"
                onPress={() => router.push(to('event', { id: entry.event.id }))}
              />
            ) : (
              <ListRow
                key={entry.key}
                title={lineTitle(entry.line)}
                subtitle={`${entry.line.authorName || 'Unknown person'} · ${time(entry.at, zone)}`}
                icon={entry.line.kind === 'purpose' ? 'arrow.triangle.2.circlepath' : 'bubble.left'}
                lines={4}
                untruncated={entry.line.kind === 'comment'}
                chevron={false}
              />
            ),
          )
        )}
      </Group>
      {canWrite ? (
        <Inset gap={GUTTER}>
          <Field
            label="Trip comment"
            value={draft}
            onChangeText={onDraft}
            placeholder="Add a note about this trip"
            autoCapitalize="sentences"
            multiline
          />
          <Refusal>{error}</Refusal>
          <Button
            label="Add comment"
            kind="tinted"
            onPress={onPost}
            busy={busy}
            disabled={!draft.trim()}
          />
        </Inset>
      ) : null}
    </>
  );
}
