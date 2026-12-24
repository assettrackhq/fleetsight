import type { ReactNode } from 'react';
import { download, LazyPart } from '@/components/ui/lazy-part';
import { ago, at, initials } from '@/format';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';
import { RAIL } from './ActivityLine';
import { Rich } from './editor/Rich';

// The editor and the markdown packages behind it are their own download: a reader who only reads
// the thread never fetches them, and the box arrives when it is shown.
const COMPOSER = download(() => import('./editor/Composer').then((m) => m.Composer));

/**
 * Comments oldest first on one rail, then the box to write in under the writer's own circle; an
 * event's and a story's look the same.
 */
export function Thread({
  comments,
  you,
  mayWrite,
  busy,
  onPost,
  head,
}: {
  comments: { id: string; authorName: string; body: string; at: string }[];
  /** The name of whoever is writing, for the circle beside the box. */
  you: string;
  mayWrite: boolean;
  busy: boolean;
  /** Resolves once the comment is stored, so the box empties only then. */
  onPost: (body: string) => Promise<unknown>;
  /** Rail items above the comments, such as an ActivityLine for who started the thing. */
  head?: ReactNode;
}) {
  return (
    <ol>
      {head}
      {comments.map((entry) => (
        <li key={entry.id} className={cn(RAIL, 'flex gap-3 pt-1.5 pb-4')}>
          <Face name={entry.authorName} />
          <div className="min-w-0 flex-1 overflow-hidden rounded-lg border border-border bg-card">
            <p className="flex items-baseline gap-1.5 border-b border-border bg-muted/50 px-3 py-1.5 text-label text-muted-foreground">
              <b className="truncate font-medium text-foreground">
                {entry.authorName || m.common_badge_someone()}
              </b>
              <span className="tabular-nums shrink-0" title={at(entry.at)}>
                {ago(entry.at)}
              </span>
            </p>
            <div className="px-3 py-2.5">
              <Rich text={entry.body} />
            </div>
          </div>
        </li>
      ))}
      {mayWrite ? (
        <li className="flex gap-3 pt-1.5">
          <Face name={you} />
          <div className="min-w-0 flex-1">
            <LazyPart
              part={COMPOSER}
              props={{ busy, onPost }}
              fallback={<div className="min-h-24 rounded-lg bg-foreground/[0.05]" aria-hidden />}
            />
          </div>
        </li>
      ) : null}
    </ol>
  );
}

function Face({ name }: { name: string }) {
  return (
    <span className="relative grid size-8 shrink-0 place-items-center rounded-full bg-muted text-caption font-semibold text-muted-foreground">
      {initials(name)}
    </span>
  );
}
