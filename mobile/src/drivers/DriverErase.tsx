// Erasure is irreversible, so it asks before sending and sends only on the destructive choice.
import { useRef } from 'react';
import { useSend } from '@/api/hooks';
import type { Driver } from '@/api/schema';
import { feel } from '@/lib/feel';
import { ask, Button, Group, Inset, Refusal } from '@/ui';

export function DriverErase({
  driver,
  onErased,
}: {
  driver: Driver;
  onErased: (driver: Driver) => void;
}) {
  const erase = useSend('post', '/v1/drivers/{id}/erase');
  const running = useRef(false);

  const run = async () => {
    if (running.current) return;
    running.current = true;
    try {
      const answer = await erase.send({ params: { id: driver.id } });
      if (answer === null) {
        feel.refused();
        return;
      }
      feel.done();
      onErased(answer);
    } finally {
      running.current = false;
    }
  };

  const confirm = () => {
    ask(
      'Erase this driver’s personal details?',
      [{ label: 'Erase personal details', destructive: true }],
      (at) => {
        if (at === 0) void run();
      },
      'The name and employee number are replaced, identifiers are removed and the driver is marked as left. This cannot be undone.',
    );
  };

  if (driver.erasedAt) return null;
  return (
    <>
      <Group title="Erasure" note="Erasing personal details cannot be undone.">
        <Inset>
          <Button
            label="Erase personal details"
            kind="danger"
            busy={erase.busy}
            onPress={confirm}
          />
        </Inset>
      </Group>
      <Refusal inset>{erase.error}</Refusal>
    </>
  );
}
