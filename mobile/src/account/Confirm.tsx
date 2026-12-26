// The far end of "change my email": the link's token proves the new address, and opening it puts
// the new address on the account so the next read of `me` shows it.
import { router } from 'expo-router';
import { useState } from 'react';
import { refreshMe, useAccountWrite } from '@/api/account';
import { useSession } from '@/api/session';
import { feel } from '@/lib/feel';
import { to } from '@/navigation/routes';
import { GUTTER } from '@/theme';
import { Button, Group, Page, Refusal, Txt } from '@/ui';

export default function Confirm({ initialToken = '' }: { initialToken?: string }) {
  const { base, amend } = useSession();
  const confirm = useAccountWrite('post', '/v1/auth/email/confirm');
  const [done, setDone] = useState(false);

  const submit = async () => {
    const token = initialToken.trim();
    const saved = await confirm.send({ body: { token } });
    if (saved === null) return feel.refused();
    feel.done();
    try {
      amend(await refreshMe(base));
    } catch {
      // The link worked; the next refresh reads the new address if the answer did not arrive.
    }
    setDone(true);
  };

  return (
    <Page>
      <Group
        title="Confirm new email"
        note="The link can be opened once and expires after a while. Until it is opened the account keeps its old address."
      >
        {done ? (
          <Txt face="subhead" tone="success" style={{ marginHorizontal: GUTTER }}>
            Your sign-in address has been changed.
          </Txt>
        ) : null}
      </Group>
      <Refusal inset>{confirm.error}</Refusal>
      {done ? (
        <Button
          label="Back to account"
          onPress={() => router.replace(to('account'))}
          style={{ marginHorizontal: GUTTER }}
        />
      ) : (
        <Button
          label="Confirm new email"
          onPress={() => void submit()}
          busy={confirm.busy}
          disabled={initialToken.trim().length === 0}
          style={{ marginHorizontal: GUTTER }}
        />
      )}
    </Page>
  );
}
