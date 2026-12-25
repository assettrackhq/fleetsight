// The load, unavailable and denied states of one permission-gated destination.
import type { ReactNode } from 'react';
import { accessDecision, useAccess } from '@/api/access';
import type { Action } from '@/api/schema';
import { Busy, Missing } from '@/ui';

export function RequireAction({ action, children }: { action: Action; children: ReactNode }) {
  const decision = accessDecision(useAccess(), action);
  if (decision.state === 'loading') return <Busy label="Reading your access…" />;
  if (decision.state !== 'ready') return <Missing>{decision.message}</Missing>;
  return children;
}
