import { useState } from 'react';
import { useSession } from '@/api/session';
import { Button, Refusal, Txt } from '@/ui';

/** A sign-out the install has not confirmed, and the way to stop asking it. */
export function PendingSignOut() {
  const { signOutStalled, abandonSignOut } = useSession();
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  if (!signOutStalled) return null;

  const abandon = async () => {
    if (busy) return;
    setBusy(true);
    setRefusal(null);
    try {
      await abandonSignOut();
    } catch (reason) {
      setRefusal(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Txt>
        You are signed out on this phone, but the install has not confirmed it. The app asks again
        each time it starts.
      </Txt>
      <Refusal>{refusal}</Refusal>
      <Button label="Stop asking" busy={busy} onPress={() => void abandon()} />
    </>
  );
}
