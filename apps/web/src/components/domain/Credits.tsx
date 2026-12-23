import type { DataCredit } from '@routly/contract';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';

/** Whose data is shown above, with the links its licence asks for; nothing when it is all our own. */
export function Credits({ credits, className }: { credits: DataCredit[]; className?: string }) {
  if (credits.length === 0) return null;
  return (
    <div className={cn('text-caption text-muted-foreground', className)}>
      {credits.map((credit) => (
        <p key={credit.source}>
          <a
            href={credit.source}
            target="_blank"
            rel="noreferrer"
            className="text-accent hover:underline"
          >
            {credit.text}
          </a>
          {' · '}
          <a
            href={credit.licence}
            target="_blank"
            rel="noreferrer"
            className="text-accent hover:underline"
          >
            {m.common_text_credit_licence()}
          </a>
        </p>
      ))}
    </div>
  );
}
