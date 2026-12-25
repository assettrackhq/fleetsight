import { useEffect, useState } from 'react';
import type { EventCard, EventReview, People, User } from '@/api/schema';
import { useSession } from '@/api/session';
import { ask, Button, Field, Group, ListRow, Refusal } from '@/ui';
import { changedReview, type ReviewField } from './query';

export function ReviewControls({
  card,
  people,
  canWrite,
  busy,
  error,
  onEdit,
}: {
  card: EventCard;
  people: People | null;
  canWrite: boolean;
  busy: boolean;
  error: string | null;
  onEdit: (body: EventReview) => void;
}) {
  const { me } = useSession();
  const [outcome, setOutcome] = useState(card.event.outcome ?? '');
  useEffect(() => setOutcome(card.event.outcome ?? ''), [card.event.outcome]);
  const everyone = people?.users ?? [];
  const current = everyone.find((user) => user.id === card.event.assigneeId);
  const selfFromList = me ? everyone.find((user) => user.id === me.id) : undefined;
  if (!canWrite) {
    return (
      <Group title="Review">
        <ListRow
          title="Assignee"
          value={
            current?.name ??
            (me?.id === card.event.assigneeId ? me.name : (card.event.assigneeId ?? 'Unassigned'))
          }
          chevron={false}
        />
        <ListRow title="Outcome" value={card.event.outcome ?? 'None'} lines={3} chevron={false} />
      </Group>
    );
  }
  const self = selfFromList ?? me;
  const edit = (field: ReviewField, value: EventReview[ReviewField]) => {
    const body = changedReview(card.event, field, value);
    if (body) onEdit(body);
  };
  const assign = () => {
    if (busy) return;
    const choices: { label: string; user: Pick<User, 'id' | 'name'> | null }[] = [
      ...(card.event.assigneeId !== null ? [{ label: 'Unassign', user: null }] : []),
      ...(self ? [{ label: `${self.name} (you)`, user: self }] : []),
      ...everyone
        .filter((user) => user.id !== self?.id)
        .map((user) => ({ label: user.name, user })),
    ];
    ask('Assign this event', choices, (at) => {
      const picked = at === null ? undefined : choices[at];
      if (picked) edit('assigneeId', picked.user?.id ?? null);
    });
  };
  return (
    <Group
      title="Review"
      note={
        people
          ? undefined
          : 'The people list has not loaded yet; you can still assign this event to yourself.'
      }
    >
      <ListRow
        title="Assignee"
        value={
          current?.name ??
          (self?.id === card.event.assigneeId ? self.name : (card.event.assigneeId ?? 'Unassigned'))
        }
        onPress={busy ? undefined : assign}
        chevron={!busy}
      />
      <ListRow title="Outcome" value={card.event.outcome ?? 'None'} lines={3} chevron={false} />
      <Field
        label="What came of it"
        value={outcome}
        onChangeText={setOutcome}
        placeholder="Record the outcome"
        multiline
        autoCapitalize="sentences"
      />
      <Button
        label="Save outcome"
        busy={busy}
        disabled={!outcome.trim() || outcome.trim() === card.event.outcome}
        onPress={() => edit('outcome', outcome.trim())}
      />
      {card.event.outcome !== null ? (
        <Button
          label="Clear outcome"
          kind="plain"
          disabled={busy}
          onPress={() => edit('outcome', null)}
        />
      ) : null}
      <Refusal>{error}</Refusal>
    </Group>
  );
}
