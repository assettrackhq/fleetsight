// The organisation's mark and name where the console shows its own: a wide logo where one was
// given, else the square mark or the monogram beside the name, else the shipped mark.

import { inkOn } from '@fleetsight-core/contract';
import { useThemeMode } from '@/app/appearance';
import { type BrandLook, lookOf, useBrand } from '@/app/brand';
import { Mark } from '@/components/icons';
import { Link } from '@/components/nav';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';

/** The square that stands for the organisation: its mark, its letters, or ours. */
export function BrandTile({ look, className }: { look: BrandLook; className?: string }) {
  const box = cn('grid size-7 shrink-0 place-items-center overflow-hidden rounded-lg', className);
  if (look.mark) return <img src={look.mark} alt="" className={cn(box, 'object-contain')} />;
  if (look.monogram) {
    const fill = look.color ?? undefined;
    return (
      <span
        className={cn(
          box,
          'text-label font-semibold',
          fill ? '' : 'bg-primary text-primary-foreground',
        )}
        style={fill ? { background: fill, color: inkOn(fill) } : undefined}
      >
        {look.monogram}
      </span>
    );
  }
  return (
    <span className={cn(box, 'bg-primary text-primary-foreground')}>
      <Mark className="size-3.5" />
    </span>
  );
}

/** What the brand draws, with nothing around it: the console and the Brand screen's preview. */
export function BrandFace({ look, rail = false }: { look: BrandLook; rail?: boolean }) {
  if (look.logo && !rail)
    return (
      <img src={look.logo} alt={look.name} className="h-7 max-w-40 object-contain object-left" />
    );
  if (rail) return <BrandTile look={look} />;
  return (
    <span className="flex min-w-0 items-center gap-2">
      <BrandTile look={look} />
      <span className="truncate text-body font-semibold">{look.name}</span>
    </span>
  );
}

/** The mark and the company's own name: the product's name is not news to the people using it. */
export function Brand({
  name,
  onExpand,
}: {
  name: string;
  /** On the collapsed rail the mark alone shows, and clicking it opens the menu out again. */
  onExpand?: () => void;
}) {
  const brand = useBrand();
  const mode = useThemeMode();
  const look: BrandLook = brand
    ? lookOf(brand, name || brand.name, mode)
    : { name, logo: null, mark: null, monogram: '', color: null };
  if (onExpand)
    return (
      <button
        type="button"
        onClick={onExpand}
        aria-label={m.shell_tip_expand_menu()}
        title={m.shell_tip_expand_menu()}
      >
        <BrandFace look={look} rail />
      </button>
    );
  return (
    <Link to="/" className="flex min-w-0 items-center">
      <BrandFace look={look} />
    </Link>
  );
}
