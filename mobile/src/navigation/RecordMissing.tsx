import type { Href } from 'expo-router';
import type { ReactNode } from 'react';
import { Button, Inset, Page, Refusal } from '@/ui';
import { useBack } from './back';

/** A refused or missing record keeps an ordinary, working way out even in a cold link. */
export function RecordMissing({ children, fallback }: { children: ReactNode; fallback: Href }) {
  const back = useBack(fallback);
  return (
    <Page>
      <Refusal inset>{children}</Refusal>
      <Inset>
        <Button label="Back" icon="chevron.left" onPress={back} />
      </Inset>
    </Page>
  );
}
