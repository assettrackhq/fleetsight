// The console in the frame: its links and search, and the fleet the sidebar card and every unit
// icon read, kept fresh here so screens need not load it for that.

import type { ReactNode } from 'react';
import { type BoardCounts, type Me, type Settings, type Units, useLoad } from '@/api';
import { POLL_MS } from '@/api/rhythm';
import { tabName, useBrand } from '@/app/brand';
import { CONSOLE_NAV, consoleCard } from '@/app/frame';
import { FleetUnits } from '@/components/domain/vehicle-icon';
import { useDistanceUnit } from '@/lib/useDistanceUnit';
import { m } from '@/paraglide/messages.js';
import { Frame } from './Frame';

export function AppShell({
  me,
  onSignOut,
  onExitActing,
  children,
}: {
  me: Me;
  onSignOut: () => void;
  onExitActing: () => void;
  children: ReactNode;
}) {
  const { data: settings } = useLoad<Settings>('/settings');
  const { data: units } = useLoad<Units>('/vehicles', POLL_MS.steady);
  const { data: cards } = useLoad<BoardCounts>('/events/counts', POLL_MS.steady);
  const installName = settings?.installName ?? m.shell_text_default_install_name();
  const brand = useBrand();
  useDistanceUnit(settings?.distance);
  const fleet = units?.vehicles ?? null;

  return (
    // Around the whole frame: the palette in the sidebar searches the same units.
    <FleetUnits.Provider value={fleet}>
      <Frame
        me={me}
        nav={CONSOLE_NAV}
        installName={installName}
        tab={brand ? tabName(brand) : installName}
        cards={cards}
        card={consoleCard(fleet, cards)}
        onSignOut={onSignOut}
        onExitActing={onExitActing}
      >
        {children}
      </Frame>
    </FleetUnits.Provider>
  );
}
