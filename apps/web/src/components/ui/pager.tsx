import { Button } from '@/components/ui/button';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';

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
  return (
    <div className={cn('flex items-center justify-between gap-3', className)}>
      <span className="tabular-nums text-label text-muted-foreground">
        {m.kit_text_page_of({ page, pages })}
      </span>
      <div className="flex gap-2">
        <Button size="sm" disabled={page <= 1} onClick={() => onPage(page - 1)}>
          {m.kit_button_previous()}
        </Button>
        <Button size="sm" disabled={page >= pages} onClick={() => onPage(page + 1)}>
          {m.common_button_next()}
        </Button>
      </div>
    </div>
  );
}
