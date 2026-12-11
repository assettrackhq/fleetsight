// What this reader's charts look like: the palette, the join and the switches every chart obeys,
// under two sample charts drawn with the real chart parts, so each row shows its effect there.

import { CHART_STYLES, CURVES, type Appearance as Look, PALETTES } from '@fleetsight-core/contract';
import { isPlainAppearance, resetAppearance, setAppearance } from '@/app/appearance';
import { useLook } from '@/charts/look';
import { Blend, CircleDot, Grid3x3, Hash, Palette, Spline, Square } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { PickRow, RowSection, SwitchRow } from '@/components/ui/setting-rows';
import { label } from '@/format';
import { m } from '@/paraglide/messages.js';
import { ChartSample } from './ChartSample.tsx';

/** The contract's names in sentence case, as every row's value reads. */
export const optionsOf = (values: readonly string[]) =>
  values.map((one) => ({ value: one, label: label(one).replace(/^./, (c) => c.toUpperCase()) }));

/// What this section's Reset reaches: the rest of the look has its own.
const CHART_FIELDS = ['palette', 'curve', 'area', 'markers', 'grid', 'labels', 'style'] as const;

/** The switches every chart obeys, each an on/off row. */
const SWITCHES = [
  {
    label: m.settings_field_fade_under_lines(),
    icon: Blend,
    on: (l: Look) => l.area,
    set: (on: boolean) => ({ area: on }),
  },
  {
    label: m.settings_field_dots_on_points(),
    icon: CircleDot,
    on: (l: Look) => l.markers,
    set: (on: boolean) => ({ markers: on }),
  },
  {
    label: m.settings_field_grid_lines(),
    icon: Grid3x3,
    on: (l: Look) => l.grid,
    set: (on: boolean) => ({ grid: on }),
  },
  {
    label: m.settings_field_figures_on_marks(),
    icon: Hash,
    on: (l: Look) => l.labels,
    set: (on: boolean) => ({ labels: on }),
  },
];

export function ChartLook() {
  const look = useLook();
  return (
    <RowSection
      title={m.settings_panel_charts()}
      action={
        isPlainAppearance(...CHART_FIELDS) ? undefined : (
          <Button variant="ghost" size="sm" onClick={() => resetAppearance(...CHART_FIELDS)}>
            {m.settings_button_reset()}
          </Button>
        )
      }
      lead={<ChartSample />}
    >
      <PickRow
        icon={Square}
        label={m.settings_field_chart_style()}
        options={optionsOf(CHART_STYLES)}
        value={look.style}
        onChange={(style) => setAppearance({ style: style as Look['style'] })}
      />
      <PickRow
        icon={Palette}
        label={m.settings_field_palette()}
        options={optionsOf(PALETTES)}
        value={look.palette}
        onChange={(palette) => setAppearance({ palette: palette as Look['palette'] })}
      />
      <PickRow
        icon={Spline}
        label={m.common_term_line()}
        options={optionsOf(CURVES)}
        value={look.curve}
        onChange={(curve) => setAppearance({ curve: curve as Look['curve'] })}
      />
      {SWITCHES.map((one) => (
        <SwitchRow
          key={one.label}
          icon={one.icon}
          label={one.label}
          checked={one.on(look)}
          onChange={(on) => setAppearance(one.set(on))}
        />
      ))}
    </RowSection>
  );
}
