// The catalogue: six questions an install asks on its first day, with a couple of screens
// behind each. Taking one leaves you a copy of your own on the builder, not a subscription
// to somebody else's screen — an empty builder is useless on the morning it is installed.

import { can } from '@/access';
import {
  api,
  type Dashboard,
  type Me,
  type TemplateCard,
  type TemplateCatalog,
  useLoad,
  useSend,
} from '@/api';
import { ArrowRight, Tiles } from '@/components/icons';
import { Page } from '@/components/layout/Page';
import { useGo } from '@/components/nav';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState, Skeletons } from '@/components/ui/feedback';
import { Problem } from '@/components/ui/notice';
import { viewLabel } from '@/domain/dashboards';
import { m } from '@/paraglide/messages.js';
import { Thumbnail } from './Thumbnail';

export function Templates({ me }: { me: Me }) {
  return (
    <Page
      narrow
      icon={Tiles}
      title={m.dashboards_title_templates()}
      back={{ to: '/dashboards', label: m.common_term_dashboards() }}
    >
      <TemplateList me={me} />
    </Page>
  );
}

/** The catalogue itself, so an empty dashboards page can offer it without sending anyone away. */
export function TemplateList({ me }: { me: Me }) {
  const { data, error: failed, loading } = useLoad<TemplateCatalog>('/dashboards/templates');
  const { send, busy, error } = useSend();
  const go = useGo();
  const maySave = can(me, 'report.save');

  async function take(one: TemplateCard) {
    const made = await send(() => api.post<Dashboard>(`/dashboards/templates/${one.id}`, {}));
    if (made) go(`/dashboards/${made.id}`);
  }

  const groups = data?.groups ?? [];

  return (
    <>
      <Problem error={error ?? failed} />

      {loading ? (
        <div className="grid gap-2 sm:grid-cols-2">
          <Skeletons n={4} className="h-28" />
        </div>
      ) : !data ? null : groups.length === 0 ? (
        <EmptyState icon={<Tiles />} title={m.dashboards_empty_no_templates()} />
      ) : (
        <div className="space-y-6">
          {groups.map((group) => {
            const ours = (data?.templates ?? []).filter((one) => one.group === group.key);
            if (ours.length === 0) return null;
            return (
              <section key={group.key} className="space-y-2">
                <h2 className="text-field font-semibold">{group.label}</h2>
                <div className="grid gap-2 sm:grid-cols-2">
                  {ours.map((one) => (
                    <Card key={one.id} className="flex flex-col gap-2 p-3">
                      <Thumbnail tiles={one.tiles} />
                      <div className="min-w-0 text-field font-medium">{one.name}</div>
                      <div className="mt-auto flex flex-wrap items-center gap-3">
                        <span className="text-label text-muted-foreground">
                          {one.days === 1
                            ? m.dashboards_text_template_today({
                                widgets: one.widgets,
                                views: one.views.map(viewLabel).join(', '),
                              })
                            : m.dashboards_text_template_days({
                                widgets: one.widgets,
                                views: one.views.map(viewLabel).join(', '),
                                days: one.days,
                              })}
                        </span>
                        <Button
                          variant="outline"
                          size="sm"
                          className="ml-auto"
                          disabled={!maySave || busy}
                          onClick={() => void take(one)}
                        >
                          {m.dashboards_button_use_it()} <ArrowRight className="size-4" />
                        </Button>
                      </div>
                    </Card>
                  ))}
                </div>
              </section>
            );
          })}
        </div>
      )}
    </>
  );
}
