// Who is signed in, where their alarms reach them, and the way out. The install keeps the rest of
// the preferences; the body sent back is the whole set with the one field a phone changes.

import { useState } from 'react';
import { AccountSecurity } from '@/account/AccountSecurity';
import { useSend } from '@/api/hooks';
import type { Notifying } from '@/api/schema';
import { useSession } from '@/api/session';
import { LEVEL, LEVEL_ORDER, ROLE_LABEL } from '@/domain/meta';
import { go } from '@/flows/go';
import { feel } from '@/lib/feel';
import { to } from '@/navigation/routes';
import { SPACE } from '@/theme';
import { ask, Group, ListRow, Page, Refusal, Segments } from '@/ui';

const UNSET: Notifying = {
  desktop: true,
  atLeast: 0,
  types: [],
  groups: [],
  quiet: null,
  mutes: [],
};

const LEVELS = LEVEL_ORDER.map((level) => ({
  value: String(LEVEL[level].floor),
  label: LEVEL[level].label,
}));

export default function Account() {
  const { me, base, signOut, amend } = useSession();
  const put = useSend('put', '/v1/auth/notifying');
  const [notifying, setNotifying] = useState<Notifying>(me?.notifying ?? UNSET);
  const theme = me?.appearance?.theme ?? 'system';
  const themeLabel = theme === 'system' ? 'System' : theme === 'dark' ? 'Dark' : 'Light';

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
    <Page>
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
      <Group title="You">
        <ListRow
          title="Profile"
          subtitle="First and last name"
          icon="person"
          onPress={go(to('profile'))}
        />
        <ListRow
          title="Password"
          subtitle="Change the password you sign in with"
          icon="lock"
          onPress={go(to('password'))}
        />
        <ListRow
          title="Email address"
          subtitle="Change the address you sign in with"
          icon="envelope"
          onPress={go(to('email'))}
        />
        <ListRow
          title="Units"
          subtitle="Speed, distance, volume and temperature"
          icon="ruler"
          onPress={go(to('units'))}
        />
        <ListRow
          title="Appearance"
          value={themeLabel}
          icon="paintbrush"
          onPress={go(to('appearance'))}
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
      <Refusal inset>{put.error}</Refusal>
      <AccountSecurity />
      <Group>
        <ListRow title="Sign out" tone="danger" onPress={leave} chevron={false} />
      </Group>
    </Page>
  );
}
