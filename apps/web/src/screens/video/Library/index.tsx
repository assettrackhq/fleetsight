// Everything the server kept — event clips, live recordings, pulls off the SD card.
// Sharing makes a link with a password shown once, and a list of links you can revoke.

import { type Me, type Units, useLoad } from '@/api';
import { FindBar, Setting } from '@/components/domain/FindBar';
import { ShareDefaults } from '@/components/domain/media/sharing';
import { LensLive, List, Tiles } from '@/components/icons';
import { Page } from '@/components/layout/Page';
import { Segmented } from '@/components/ui/tabs';
import { SOURCE_META } from '@/domain/meta';
import { useSavedView } from '@/lib/savedView';
import { useUrlFilters } from '@/lib/useUrlFilters';
import { m } from '@/paraglide/messages.js';
import { VideoTabs } from '../tabs';
import { LibraryBody } from './body';

export function Library({ me }: { me: Me }) {
  const { params, set, setMany } = useUrlFilters();
  useSavedView('library', ['unit', 'source', 'view']);
  const { data: units } = useLoad<Units>('/vehicles');
  const unit = params.get('unit');
  const source = params.get('source');
  const view = params.get('view') === 'list' ? 'list' : 'gallery';
  return (
    <Page
      icon={LensLive}
      title={m.common_term_video()}
      tabs={<VideoTabs />}
      filters={
        <FindBar
          placeholder={m.video_field_search()}
          chips={[
            ...(params.get('unit')
              ? [
                  {
                    key: 'unit',
                    label:
                      units?.vehicles.find((u) => u.id === params.get('unit'))?.name ??
                      (params.get('unit') as string),
                    onRemove: () => set('unit', null),
                  },
                ]
              : []),
            ...(params.get('source')
              ? [
                  {
                    key: 'source',
                    label:
                      SOURCE_META[params.get('source') as keyof typeof SOURCE_META]?.label ??
                      (params.get('source') as string),
                    onRemove: () => set('source', null),
                  },
                ]
              : []),
          ]}
          picks={[
            ...(units?.vehicles ?? []).map((u) => ({
              group: m.common_term_unit(),
              label: u.name,
              also: `${u.plate} ${u.ident}`,
              pick: () => set('unit', u.id),
            })),
            ...Object.entries(SOURCE_META).map(([value, meta]) => ({
              group: m.common_term_source(),
              label: meta.label,
              pick: () => set('source', value),
            })),
          ]}
          settings={
            <>
              <Setting label={m.common_term_layout()}>
                <Segmented<'gallery' | 'list'>
                  value={view}
                  onChange={(next) => set('view', next === 'gallery' ? '' : next)}
                  options={[
                    {
                      value: 'gallery',
                      label: m.video_select_gallery(),
                      icon: <Tiles className="size-3.5" />,
                    },
                    {
                      value: 'list',
                      label: m.common_term_list(),
                      icon: <List className="size-3.5" />,
                    },
                  ]}
                />
              </Setting>
              <ShareDefaults me={me} />
            </>
          }
        />
      }
    >
      <LibraryBody
        me={me}
        unit={unit}
        source={source}
        view={view}
        onClear={
          unit || source ? () => setMany({ unit: null, source: null, kind: null }) : undefined
        }
      />
    </Page>
  );
}
