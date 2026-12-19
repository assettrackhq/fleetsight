// The row every Settings modal section starts with: its name as the modal's left list shows it on
// the left, the section's primary actions on the right. Screens keep their own content below it.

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
  return (
    <div className="flex min-h-control flex-wrap items-center gap-2">
      {phone ? (
        <button
          type="button"
          aria-label={m.common_button_back()}
          title={m.common_button_back()}
          onClick={() => move('/settings', { replace: true, state: location.state })}
          className="-ml-1.5 grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        >
          <ArrowLeft className="size-4.5" />
        </button>
      ) : null}
      <h2 className="mr-2 text-title font-semibold">{section.label}</h2>
      {actions ? (
        <span className="ml-auto flex shrink-0 flex-wrap items-center gap-1.5">{actions}</span>
      ) : null}
    </div>
  );
}
