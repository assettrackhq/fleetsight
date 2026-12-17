import { Button } from '@/components/ui/button';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';

/// The rows a paged table asks for at once: about a screen of them. The server caps what it serves.
export const PAGE_SIZE = 50;

/** Back and Next under a paged list; renders nothing while everything fits on one page. */
export function Pager({
  page,
  pages,
  onPage,
  className,
}: {
  page: number;
  pages: number;
  onPage: (page: number) => void;
  className?: string;
}) {
  if (pages <= 1) return null;
  const current = Math.min(Math.max(page, 1), pages);
  return (
    <div className={cn('flex items-center justify-between gap-3', className)}>
      <span className="tabular-nums text-label text-muted-foreground">
        {m.kit_text_page_of({ page: current, pages })}
      </span>
      <div className="flex gap-2">
        <Button size="sm" disabled={current <= 1} onClick={() => onPage(current - 1)}>
          {m.kit_button_previous()}
        </Button>
        <Button size="sm" disabled={current >= pages} onClick={() => onPage(current + 1)}>
          {m.common_button_next()}
        </Button>
      </div>
    </div>
  );
}
