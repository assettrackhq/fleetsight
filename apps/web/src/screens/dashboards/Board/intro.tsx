// A first visit with nothing saved: the catalogue, and a way past it to an empty grid.

import type { Me } from '@/api';
import { Tiles } from '@/components/icons';
import { Page } from '@/components/layout/Page';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/feedback';
import { m } from '@/paraglide/messages.js';
import { TemplateList } from '../Templates.tsx';

/** `onNew` is absent for a person who may not save a dashboard. */
export function BoardIntro({ me, onNew }: { me: Me; onNew?: () => void }) {
  return (
    <Page icon={Tiles} title={m.common_term_dashboards()}>
      <div className="mx-auto w-full max-w-3xl space-y-6 py-6">
        <EmptyState
          framed
          icon={<Tiles />}
          title={m.dashboards_empty_none_yet()}
          text={m.dashboards_text_none_yet()}
          action={
            onNew ? (
              <Button variant="accent" onClick={onNew}>
                {m.dashboards_button_new()}
              </Button>
            ) : undefined
          }
        />
        <TemplateList me={me} />
      </div>
    </Page>
  );
}
