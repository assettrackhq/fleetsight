import { type ReactNode, useState } from 'react';
import { can } from '@/access';
import type { CardStatus, Comment, Me, TripPurpose } from '@/api';
import { useSend } from '@/api';
import { ActivityLine } from '@/components/domain/ActivityLine';
import { Thread } from '@/components/domain/Thread';
import { useLooks, WhoLooked } from '@/components/domain/WhoLooked';
import { ClipboardList, Flag, MessageSquare, UserRound } from '@/components/icons';
import { Dot } from '@/components/ui/badge';
import { Problem } from '@/components/ui/notice';
import { LineTabs } from '@/components/ui/tabs';
import { CARD_META } from '@/domain/meta';
import { m } from '@/paraglide/messages.js';
import { PURPOSE_NAME } from './purpose';

type Tab = 'comments' | 'activity' | 'looked';

/**
 * Comments, the full activity and who looked: the tabs on an event's thread. `origin` is the first
 * line of both threads, saying who or what started the thing.
 */
export function CardTabs({
  thread,
  origin,
  me,
  post,
  onChange,
  looks = [],
}: {
  thread: Comment[];
  origin?: ReactNode;
  me: Me;
  /** Stores one comment; the thread reloads through `onChange` once it is in. */
  post: (body: string) => Promise<unknown>;
  onChange: () => void;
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
        ) : (
          <WhoLooked page={looked} targets={looks} />
        )}
      </div>
    </div>
  );
}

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
      ? m.events_text_activity_purpose({ name, purpose: PURPOSE_NAME[body as TripPurpose] ?? body })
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
