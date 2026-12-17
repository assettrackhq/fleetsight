// Who looked at a clip, an event or a driver: the audit's views, downloads and opens of its ids, and what an
// agent asked about them. Only the people who may read the audit are shown it.

import { can } from '@/access';
import { type AuditEntry, type AuditPage, type Me, useLoad } from '@/api';
import { ActivityLine } from '@/components/domain/ActivityLine';
import { ArrowDownToLine, Bot, Eye, FileText } from '@/components/icons';
import { Link } from '@/components/nav';
import { m } from '@/paraglide/messages.js';

const LOOKS = [
  'media.view',
  'media.download',
  'media.package',
  'card.open',
  'drivers.open',
  'agent.',
];
const SHOWN = 30;

/** The looks at these ids, newest first; null for someone the audit is not shown to. */
export function useLooks(me: Me, targets: string[]): AuditPage | null {
  const may = can(me, 'audit.read') && targets.length > 0;
  const query = new URLSearchParams({
    target: targets.join(','),
    action: LOOKS.join(','),
    pageSize: String(SHOWN),
  });
  const { data } = useLoad<AuditPage>(may ? `/audit?${query}` : null);
  return may ? data : null;
}

function line(entry: AuditEntry) {
  const name = entry.actor;
  if (entry.action.startsWith('agent.'))
    return { icon: Bot, text: m.parts_text_looked_asked({ name, tool: entry.action.slice(6) }) };
  if (entry.action === 'media.download' || entry.action === 'media.package')
    return { icon: ArrowDownToLine, text: m.parts_text_looked_downloaded({ name }) };
  if (entry.action === 'card.open' || entry.action === 'drivers.open')
    return { icon: FileText, text: m.parts_text_looked_opened({ name }) };
  return { icon: Eye, text: m.parts_text_looked_watched({ name }) };
}

export function WhoLooked({ page, targets }: { page: AuditPage | null; targets: string[] }) {
  if (!page) return null;
  if (page.entries.length === 0)
    return <p className="text-label text-muted-foreground">{m.parts_empty_looked()}</p>;
  return (
    <>
      <ol>
        {page.entries.map((entry) => {
          const { icon, text } = line(entry);
          return (
            <ActivityLine key={entry.id} at={entry.at} icon={icon}>
              {text}
            </ActivityLine>
          );
        })}
      </ol>
      {page.total > page.entries.length ? (
        <Link
          to={`/settings/audit?target=${encodeURIComponent(targets.join(','))}&action=${encodeURIComponent(LOOKS.join(','))}`}
          className="mt-2 inline-block text-label text-accent hover:underline"
        >
          {m.parts_button_looked_all({ count: page.total })}
        </Link>
      ) : null}
    </>
  );
}
