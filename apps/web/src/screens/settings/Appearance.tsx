// How this console looks to the person reading it, in three cards and the charts: colour, shape and
// type, then numbers and motion. None of it is the install's, so every row takes effect as it is
// picked and there is no Save button; it is kept for this account, so the next browser they sign in
// from looks the same. Each option carries a glyph of what it does.

import {
  ACCENTS,
  BASES,
  DENSITIES,
  type Appearance as Look,
  MOTIONS,
  RADII,
  SCALES,
  SHADOWS,
  THEMES,
  THOUSANDS,
} from '@fleetsight/contract';
import type { ReactNode } from 'react';
import { isPlainAppearance, resetAppearance, setAppearance, useAppearance } from '@/app/appearance';
import {
  Activity,
  Hash,
  Layers,
  Monitor,
  Moon,
  Palette,
  Rows3,
  Square,
  Sun,
  Type,
} from '@/components/icons';
import { Button } from '@/components/ui/button';
import { PickRow, RowSection, SegmentRow } from '@/components/ui/setting-rows';
import { m } from '@/paraglide/messages.js';
import { ChartLook } from './Charts.tsx';
import { AccentDot, withGlyphs } from './look.tsx';
import { optionsOf } from './options';

type Field = keyof Look;

/** A choice of a few, every one in sight. */
const SEGMENTS = {
  density: { label: m.settings_field_table_rows(), icon: Rows3, values: DENSITIES },
  scale: { label: m.settings_field_text_size(), icon: Type, values: SCALES },
  motion: { label: m.settings_field_motion(), icon: Activity, values: MOTIONS },
  thousands: { label: m.settings_field_thousands(), icon: Hash, values: THOUSANDS },
  shadow: { label: m.settings_field_card_shadow(), icon: Layers, values: SHADOWS },
} as const;

/** A choice of many, in a menu. */
const PICKS = {
  base: { label: m.settings_field_base(), icon: Palette, values: BASES },
  radius: { label: m.settings_field_corners(), icon: Square, values: RADII },
} as const;

function Card({
  title,
  fields,
  children,
}: {
  title: string;
  fields: Field[];
  children: ReactNode;
}) {
  return (
    <RowSection
      title={title}
      action={
        isPlainAppearance(...fields) ? undefined : (
          <Button
            variant="ghost"
            size="sm"
            aria-label={m.settings_button_reset_section({ section: title })}
            onClick={() => resetAppearance(...fields)}
          >
            {m.settings_button_reset()}
          </Button>
        )
      }
    >
      {children}
    </RowSection>
  );
}

export function AppearanceSettings() {
  const look = useAppearance();
  const segment = (field: keyof typeof SEGMENTS) => {
    const row = SEGMENTS[field];
    return (
      <SegmentRow
        key={field}
        icon={row.icon}
        label={row.label}
        options={withGlyphs(field, optionsOf(row.values))}
        value={look[field]}
        onChange={(next: string) => setAppearance({ [field]: next } as Partial<Look>)}
      />
    );
  };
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
      <Card title={m.settings_panel_colour()} fields={['theme', 'base', 'accent']}>
        <SegmentRow
          icon={look.theme === 'dark' ? Moon : look.theme === 'light' ? Sun : Monitor}
          label={m.settings_field_theme()}
          options={withGlyphs('theme', optionsOf(THEMES))}
          value={look.theme}
          onChange={(theme) => setAppearance({ theme: theme as Look['theme'] })}
        />
        {pick('base')}
        <PickRow
          icon={AccentDot}
          label={m.settings_field_accent()}
          options={withGlyphs('accent', optionsOf(ACCENTS))}
          value={look.accent}
          onChange={(accent) => setAppearance({ accent: accent as Look['accent'] })}
        />
      </Card>
      <Card
        title={m.settings_panel_shape_and_type()}
        fields={['radius', 'shadow', 'density', 'scale']}
      >
        {pick('radius')}
        {segment('shadow')}
        {segment('density')}
        {segment('scale')}
      </Card>
      <Card title={m.settings_panel_numbers_and_motion()} fields={['motion', 'thousands']}>
        {segment('motion')}
        {segment('thousands')}
      </Card>
      <ChartLook />
    </>
  );
}
