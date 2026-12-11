// One event as a task card: its chips, footage, then its trip's purpose and the tabs, beside the
// footage once the page is wide enough. Others' changes appear by themselves.

import { useParams } from 'react-router-dom';
import { type EventDetails, type Me, useLoad } from '@/api';
import {
  EVENT_REFRESH_MS,
  EventActions,
  EventBody,
  EventTitle,
  SectionsMenu,
  useEventSections,
} from '@/components/domain/event';
import { ClipStack } from '@/components/icons';
import { Page } from '@/components/layout/Page';
import { Skeleton } from '@/components/ui/feedback';
import { Problem } from '@/components/ui/notice';
import { m } from '@/paraglide/messages.js';

export function EventDetail({ me }: { me: Me }) {
  const { id = '' } = useParams();
  const { data, error, reload } = useLoad<EventDetails>(
    `/events/${id}`,
    EVENT_REFRESH_MS,
    'events',
  );
  const [sections, setSections] = useEventSections();
  const back = { to: '/events', label: m.common_term_tasks() };
  if (error)
    return (
      <Page narrow icon={ClipStack} title={m.common_term_event()} back={back}>
        <Problem error={error} />
      </Page>
    );
  if (!data)
    return (
      <Page narrow icon={ClipStack} title={m.common_term_event()} back={back}>
        <Skeleton className="h-80 w-full" />
      </Page>
    );
  return (
    <Page
      narrow
      icon={ClipStack}
      title={<EventTitle data={data} />}
      back={back}
      actions={
        <span className="ml-auto flex items-center gap-1">
          <EventActions data={data} me={me} />
          <SectionsMenu sections={sections} onChange={setSections} />
        </span>
      }
    >
      <EventBody data={data} me={me} reload={reload} sections={sections} />
    </Page>
  );
}
