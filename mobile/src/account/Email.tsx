// A new sign-in address is asked for with proof and changed only when the link mailed to it is
// opened. Until then the address on the account row is still the old one.
import { useState } from 'react';
import { refreshMe, useAccountWrite } from '@/api/account';
import { useSession } from '@/api/session';
import { feel } from '@/lib/feel';
import { GUTTER } from '@/theme';
import { Button, Field, Group, ListRow, Page, Refusal, Txt } from '@/ui';

export default function Email() {
  const { me, base, amend } = useSession();
  const request = useAccountWrite('post', '/v1/auth/email');
  const confirm = useAccountWrite('post', '/v1/auth/email/confirm');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [token, setToken] = useState('');
  const [sent, setSent] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const twoStep = Boolean(me?.twoFactor);
  const mails = me?.limits.mailsLinks !== false;
  const ready =
    mails &&
    email.trim().includes('@') &&
    password.length > 0 &&
    (!twoStep || code.trim().length > 0);

  const ask = async () => {
    setSent(false);
    const saved = await request.send({
      body: {
        email: email.trim().toLowerCase(),
        password,
        ...(twoStep && code.trim() ? { code: code.trim() } : {}),
      },
    });
    // Secrets clear; the address being tried stays so a typo can be fixed.
    setPassword('');
    setCode('');
    if (saved === null) return feel.refused();
    feel.done();
    setEmail('');
    setSent(true);
  };

  const finish = async () => {
    setConfirmed(false);
    const tried = token.trim();
    const saved = await confirm.send({ body: { token: tried } });
    setToken('');
    if (saved === null) return feel.refused();
    feel.done();
    try {
      const fresh = await refreshMe(base);
      amend(fresh);
      setConfirmed(true);
    } catch {
      // The address is changed either way; the next refresh reads it if this one did not.
      setConfirmed(false);
    }
  };

  return (
    <Page>
      <Group note="Your sign-in address stays this until the link in the letter is opened and confirmed.">
        <ListRow title="Sign-in address" value={me?.email ?? ''} chevron={false} />
      </Group>
      {!mails ? (
        <Refusal inset>
          This install sends no mail, so no confirmation link can be sent. Ask an owner to change
          your sign-in address.
        </Refusal>
      ) : (
        <>
          <Group
            title="New address"
            note="We send a link to the new address; your address changes only after the link in the letter is opened."
          >
            <Field
              label="New email"
              value={email}
              onChangeText={setEmail}
              keyboard="email-address"
              placeholder="you@example.com"
              fill="emailAddress"
            />
            <Field
              label="Current password"
              value={password}
              onChangeText={setPassword}
              secure
              fill="password"
            />
            {twoStep ? (
              <Field
                label="Six-digit code"
                value={code}
                onChangeText={setCode}
                keyboard="number-pad"
                secure
                placeholder="000000"
                fill="oneTimeCode"
              />
            ) : null}
          </Group>
          {sent ? (
            <Txt face="subhead" tone="success" style={{ marginHorizontal: GUTTER }}>
              Check the new mailbox for a link. Your address changes only after the link in the
              letter is opened.
            </Txt>
          ) : null}
          <Refusal inset>{request.error}</Refusal>
          <Button
            label="Send confirmation link"
            onPress={() => void ask()}
            busy={request.busy}
            disabled={!ready}
            style={{ marginHorizontal: GUTTER }}
          />
        </>
      )}
      <Group
        title="Confirm new address"
        note="Open the link in the letter, then paste its code here to finish the change."
      >
        <Field
          label="Confirmation token"
          value={token}
          onChangeText={setToken}
          secure
          placeholder="Paste the code from the link"
        />
      </Group>
      {confirmed ? (
        <Txt face="subhead" tone="success" style={{ marginHorizontal: GUTTER }}>
          Your sign-in address has been changed.
        </Txt>
      ) : null}
      <Refusal inset>{confirm.error}</Refusal>
      <Button
        label="Confirm new address"
        onPress={() => void finish()}
        busy={confirm.busy}
        disabled={token.trim().length === 0}
        style={{ marginHorizontal: GUTTER }}
      />
    </Page>
  );
}
