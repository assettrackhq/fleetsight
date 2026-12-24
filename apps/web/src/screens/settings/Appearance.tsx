// How this console looks to the person reading it, in two groups: the interface and the charts.
// None of it is the install's, so every row takes effect as it is picked and there is no Save
// button; it is kept for this account, so the next browser they sign in from looks the same. Each
// option carries a glyph of what it does.

import type { Appearance as Look } from '@routly/contract';
import { ACCENTS, MOTIONS, THEMES, THOUSANDS } from '@routly/contract/plain';
import { setAppearance, useAppearance } from '@/app/appearance';
import { Activity, Hash, Monitor, Moon, Sun } from '@/components/icons';
import { download, LazyPart } from '@/components/ui/lazy-part';
import { PickRow, RowGroup } from '@/components/ui/setting-rows';
import { m } from '@/paraglide/messages.js';
import { AccentDot, withGlyphs } from './look.tsx';
import { optionsOf } from './options';

// The chart preview draws with the console's chart packages; they come with it, once this screen
// shows it, so the other Settings sections download no chart code.
const CHART_LOOK = download(() => import('./Charts.tsx').then((m) => m.ChartLook));

/** A choice of many, in a menu. */
const PICKS = {
  motion: { label: m.settings_field_motion(), icon: Activity, values: MOTIONS },
  thousands: { label: m.settings_field_thousands(), icon: Hash, values: THOUSANDS },
} as const;

export function AppearanceRows() {
  const look = useAppearance();
  const pick = (field: keyof typeof PICKS) => {
    const row = PICKS[field];
    return (
      <PickRow
        key={field}
        icon={row.icon}
        label={row.label}
        options={withGlyphs(field, optionsOf(row.values))}
        value={look[field]}
        onChange={(next) => setAppearance({ [field]: next } as Partial<Look>)}
      />
    );
  };
  return (
    <>
      <RowGroup title={m.settings_panel_interface()}>
        <PickRow
          icon={look.theme === 'dark' ? Moon : look.theme === 'light' ? Sun : Monitor}
          label={m.settings_field_theme()}
          options={withGlyphs('theme', optionsOf(THEMES))}
          value={look.theme}
          onChange={(theme) => setAppearance({ theme: theme as Look['theme'] })}
        />
        <PickRow
          icon={AccentDot}
          label={m.settings_field_accent()}
          options={withGlyphs('accent', optionsOf(ACCENTS))}
          value={look.accent}
          onChange={(accent) => setAppearance({ accent: accent as Look['accent'] })}
        />
        {pick('motion')}
        {pick('thousands')}
      </RowGroup>
      <LazyPart part={CHART_LOOK} props={{}} fallback={null} />
    </>
  );
}
