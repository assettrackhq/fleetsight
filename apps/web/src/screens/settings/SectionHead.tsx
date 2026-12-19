// The row a Settings modal section starts with: a phone's back row, naming the section, and the
// section's primary actions on the right on every screen. On a desktop a section with no actions
// has no head of its own: the selected row in the left list already names it.

import type { ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { settingsSectionOf } from '@/app/nav';
import { ArrowLeft } from '@/components/icons';
import { useMove } from '@/components/nav';
import { usePhone } from '@/lib/usePhone';
import { m } from '@/paraglide/messages.js';

export function SectionHead({ actions }: { actions?: ReactNode }) {
  const location = useLocation();
  const { pathname } = location;
  const section = settingsSectionOf(pathname);
  const phone = usePhone();
  const move = useMove();
  if (!phone && !actions) return null;
  return (
    <div className="flex min-h-control flex-wrap items-center gap-2">
      {phone ? (
        <>
          <button
            type="button"
            aria-label={m.common_button_back()}
            title={m.common_button_back()}
            onClick={() => move('/settings', { replace: true, state: location.state })}
            className="-ml-1.5 grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <ArrowLeft className="size-4.5" />
          </button>
          <h2 className="mr-2 text-title font-semibold">{section.label}</h2>
        </>
      ) : null}
      {actions ? (
        <span className="ml-auto flex shrink-0 flex-wrap items-center gap-1.5">{actions}</span>
      ) : null}
    </div>
  );
}
