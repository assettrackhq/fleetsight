// Who is signed in, where their alarms reach them, and the way out. The install keeps the rest of
// the preferences; the body sent back is the whole set with the two fields a phone changes.
import { useState } from 'react';
import { ScrollView } from 'react-native';
import { useSend } from '@/api/hooks';
import type { Notifying } from '@/api/schema';
import { useSession } from '@/api/session';
import { ROLE_LABEL } from '@/domain/meta';
import { feel } from '@/lib/feel';
import { GUTTER, SPACE } from '@/theme';
import { ask, Group, ListRow, Refusal, Segments } from '@/ui';

const UNSET: Notifying = {
  desktop: true,
  mail: 'digest',
  atLeast: 0,
  types: [],
  groups: [],
  quiet: null,
  mutes: [],
};

const MAIL = [
  { value: 'off' as const, label: 'Off' },
  { value: 'digest' as const, label: 'Digest' },
  { value: 'urgent' as const, label: 'Urgent' },
];

// The severities the console names: an alarm at this level or above reaches the person.
const LEVELS = [
  { value: '0', label: 'Low' },
  { value: '3', label: 'Medium' },
  { value: '5', label: 'High' },
  { value: '7', label: 'Critical' },
];

export default function Account() {
  const { me, base, signOut, amend } = useSession();
  const put = useSend('put', '/v1/auth/notifying');
  const [notifying, setNotifying] = useState<Notifying>(me?.notifying ?? UNSET);

  const change = async (next: Partial<Notifying>) => {
    const was = notifying;
    const body = { ...notifying, ...next };
    setNotifying(body);
    if ((await put.send({ body })) === null) {
      feel.refused();
      setNotifying(was);
      return;
    }
    amend({ notifying: body });
  };

  const leave = () =>
    ask('Sign out of this install?', [{ label: 'Sign out', destructive: true }], (at) => {
      if (at === 0) void signOut();
    });

  return (
    <ScrollView
      contentContainerStyle={{ paddingVertical: GUTTER, gap: SPACE.xl }}
      contentInsetAdjustmentBehavior="automatic"
    >
      <Group>
        <ListRow
          title={me?.name ?? 'Signed in'}
          subtitle={me?.email}
          icon="person.crop.circle.fill"
          iconTone="info"
          value={me ? ROLE_LABEL[me.role] : undefined}
          chevron={false}
        />
        <ListRow
          title="Install"
          value={base.replace(/^https?:\/\//, '')}
          chevron={false}
          lines={1}
        />
      </Group>
      <Group title="Mail" note="Digest is once a day; urgent mails each alarm as it lands.">
        <Segments
          choices={MAIL}
          chosen={notifying.mail}
          onChoose={(mail) => void change({ mail })}
          label="Mail"
          style={{ margin: SPACE.md }}
        />
      </Group>
      <Group
        title="Alarms from"
        note="Anything below this level stays in the queue without a word."
      >
        <Segments
          choices={LEVELS}
          chosen={String(
            LEVELS.findLast((level) => Number(level.value) <= notifying.atLeast)?.value ?? '0',
          )}
          onChoose={(level) => void change({ atLeast: Number(level) })}
          label="Lowest severity that alerts"
          style={{ margin: SPACE.md }}
        />
      </Group>
      {put.error ? <Refusal>{put.error}</Refusal> : null}
      <Group>
        <ListRow title="Sign out" tone="danger" onPress={leave} chevron={false} />
      </Group>
    </ScrollView>
  );
}
