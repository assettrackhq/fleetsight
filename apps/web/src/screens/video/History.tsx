// Everything anyone asked a camera for, newest first under a heading per month: footage pulled
// off the card, live recordings, event uploads and photos, how far each got, and who asked.

import type { Me, Units } from '@/api';
import { useLoad } from '@/api';
import { FindBar } from '@/components/domain/FindBar';
import { RequestsTable } from '@/components/domain/RequestsTable';
import { LensLive } from '@/components/icons';
import { Page } from '@/components/layout/Page';
import { useSavedView } from '@/lib/savedView';
import { useUrlFilters } from '@/lib/useUrlFilters';
import { m } from '@/paraglide/messages.js';
import { VideoTabs } from './tabs';

export function History({ me }: { me: Me }) {
  const { params, set } = useUrlFilters();
  useSavedView('requests', ['unit']);
  const { data: units } = useLoad<Units>('/vehicles');
  const unit = params.get('unit');
  const unitName = units?.vehicles.find((u) => u.id === unit)?.name ?? unit;
  return (
    <Page
      narrow
      icon={LensLive}
      title={m.common_term_video()}
      tabs={<VideoTabs />}
      filters={
        <FindBar
          placeholder={m.video_field_search()}
          chips={
            unit ? [{ key: 'unit', label: unitName ?? '', onRemove: () => set('unit', null) }] : []
          }
          picks={(units?.vehicles ?? []).map((u) => ({
            group: m.common_term_unit(),
            label: u.name,
            also: `${u.plate} ${u.ident}`,
            pick: () => set('unit', u.id),
          }))}
        />
      }
    >
      <RequestsTable me={me} unit={unit} />
    </Page>
  );
}
