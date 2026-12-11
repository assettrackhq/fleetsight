import { type ReactNode, useState } from 'react';
import { can } from '@/access';
import type { CardStatus, Comment, Me, RelatedEvent } from '@/api';
import { useSend } from '@/api';
import { ActivityLine } from '@/components/domain/ActivityLine';
import { timeColumn } from '@/components/domain/columns';
import { Thread } from '@/components/domain/Thread';
import { useLooks, WhoLooked } from '@/components/domain/WhoLooked';
import { ClipboardList, ClipStack, Flag, MessageSquare, UserRound } from '@/components/icons';
import { Dot } from '@/components/ui/badge';
import { EmptyState } from '@/components/ui/feedback';
import { Problem } from '@/components/ui/notice';
import { type Column, DataTable } from '@/components/ui/table';
import { LineTabs } from '@/components/ui/tabs';
import { CARD_META } from '@/domain/meta';
import { label } from '@/format';
import { m } from '@/paraglide/messages.js';

type Tab = 'comments' | 'activity' | 'looked' | 'events';

/**
 * Comments, the full activity and, on a trip, the cards in it: the same tabs on an event and on a
 * trip. `origin` is the first line of both threads, saying who or what started the thing.
 */
export function CardTabs({
  thread,
  origin,
  me,
  post,
  onChange,
  related,
  current,
  onEvent,
  looks = [],
}: {
  thread: Comment[];
  origin?: ReactNode;
  me: Me;
  /** Stores one comment; the thread reloads through `onChange` once it is in. */
  post: (body: string) => Promise<unknown>;
  onChange: () => void;
  /** The cards around this one, as a tab of their own; without them, no such tab. */
  related?: RelatedEvent[];
  /** The event this card is, marked in its Events list. */
  current?: string;
  onEvent?: (id: string) => void;
  /** The ids whose views, downloads and opens make the Looked tab: the event and its files. */
  looks?: string[];
}) {
  const [tab, setTab] = useState<Tab>('comments');
  const { send, busy, error } = useSend();
  const comments = thread.filter((c) => c.kind === 'comment');
  const looked = useLooks(me, looks);
  const tabs: { key: Tab; label: string; count?: number }[] = [
    { key: 'comments', label: m.common_term_comments(), count: comments.length },
    { key: 'activity', label: m.common_term_activity() },
    ...(looked
      ? [{ key: 'looked' as const, label: m.parts_tab_looked(), count: looked.total }]
      : []),
    ...(related
      ? [{ key: 'events' as const, label: m.common_term_events(), count: related.length }]
      : []),
  ];
  return (
    <div>
      <LineTabs value={tab} onChange={setTab} tabs={tabs} />
      <div className="pt-4">
        {tab === 'comments' ? (
          <>
            <Problem error={error} />
            <Thread
              comments={comments}
              you={me.name}
              mayWrite={can(me, 'card.write')}
              busy={busy}
              head={origin}
              onPost={async (body) => {
                if ((await send(() => post(body))) === undefined) return false;
                onChange();
                return true;
              }}
            />
          </>
        ) : tab === 'activity' ? (
          <Activity thread={thread} origin={origin} />
        ) : tab === 'looked' ? (
          <WhoLooked page={looked} targets={looks} />
        ) : (
          <DataTable
            dense
            rows={related}
            columns={RELATED_COLUMNS}
            active={current ?? null}
            onRowClick={(r) => onEvent?.(r.id)}
            empty={<EmptyState icon={<ClipStack />} title={m.events_empty_no_events()} />}
          />
        )}
      </div>
    </div>
  );
}

/** Where a card stands on the board, as its dot and name. */
export function stateColumn<T>(of: (row: T) => CardStatus): Column<T> {
  return {
    key: 'state',
    header: m.common_term_status(),
    cell: (r) => (
      <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
        <Dot tone={CARD_META[of(r)].tone} /> {CARD_META[of(r)].label}
      </span>
    ),
  };
}

const RELATED_COLUMNS: Column<RelatedEvent>[] = [
  timeColumn((r) => r.occurredAt),
  { key: 'what', header: m.common_term_type(), cell: (r) => label(r.type) },
  stateColumn((r) => r.reviewStatus),
  {
    key: 'assignee',
    header: m.common_term_assignee(),
    className: 'max-w-32 truncate',
    cell: (r) => r.assigneeName ?? '—',
  },
];

function Activity({ thread, origin }: { thread: Comment[]; origin?: ReactNode }) {
  return (
    <ol>
      {origin}
      {thread.map((entry) => (
        <ActivityLine
          key={entry.id}
          at={entry.at}
          icon={ICONS[entry.kind]}
          mark={
            entry.kind === 'status' ? (
              <Dot tone={CARD_META[entry.body as CardStatus]?.tone ?? 'neutral'} />
            ) : undefined
          }
        >
          {rich(line(entry.kind, entry.body), [
            <b key="who" className="font-medium text-foreground">
              {entry.authorName || m.common_badge_someone()}
            </b>,
            <span key="body" className="text-foreground">
              {entry.body}
            </span>,
          ])}
        </ActivityLine>
      ))}
    </ol>
  );
}

const ICONS = {
  comment: MessageSquare,
  status: Flag,
  assignee: UserRound,
  outcome: Flag,
  purpose: ClipboardList,
} satisfies Record<Comment['kind'], unknown>;

/** One line of the activity as one message: the actor is `mark(0)`, a comment's body `mark(1)`. */
/** A purpose is stored as its id; the line names it as the picker does. */
const PURPOSE_NAME: Record<string, string> = {
  business: m.common_term_business(),
  private: m.common_term_private(),
};

function line(kind: Comment['kind'], body: string): string {
  const name = mark(0);
  if (kind === 'comment') return m.events_text_activity_commented({ name, body: mark(1) });
  if (kind === 'status')
    return m.events_text_activity_moved({
      name,
      state: CARD_META[body as CardStatus]?.label ?? body,
    });
  if (kind === 'assignee')
    return body
      ? m.events_text_activity_assigned({ name, person: body })
      : m.events_text_activity_unassigned({ name });
  if (kind === 'purpose')
    return body
      ? m.events_text_activity_purpose({ name, purpose: PURPOSE_NAME[body] ?? body })
      : m.events_text_activity_purpose_cleared({ name });
  return body
    ? m.events_text_activity_outcome({ name, outcome: body })
    : m.events_text_activity_outcome_cleared({ name });
}

// Paraglide gives strings, so an element inside a sentence goes in as a marker the text is cut at:
// the sentence stays one message and the translator keeps its word order.
export const mark = (i: number) => `\uE000${i}\uE000`;

/** A message with `mark(i)` params, the markers swapped for `nodes[i]`; give each node a key. */
export const rich = (text: string, nodes: ReactNode[]): ReactNode =>
  text.split(/\uE000(\d+)\uE000/).map((piece, i) => (i % 2 ? nodes[Number(piece)] : piece));
