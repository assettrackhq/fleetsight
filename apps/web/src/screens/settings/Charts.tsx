// What this reader's charts look like: the style, the palette, and two sample charts drawn with
// the real chart parts, so each row shows its effect there.

import type { Appearance as Look } from '@routly/contract';
import { PALETTES } from '@routly/contract/plain';
import { setAppearance } from '@/app/appearance';
import { useLook } from '@/charts/look';
import { useStyle } from '@/charts/style';
import { Palette, Square } from '@/components/icons';
import { PickRow, RowGroup } from '@/components/ui/setting-rows';
import { m } from '@/paraglide/messages.js';
import { ChartSample } from './ChartSample.tsx';
import { optionsOf } from './options';

/// The two styles the console offers: Plain, and Hatch for greyscale and print.
const STYLES = ['plain', 'hatch'] as const;

export function ChartLook() {
  const look = useLook();
  const style = useStyle();
  return (
    <RowGroup title={m.settings_panel_charts()}>
      <PickRow
        icon={Square}
        label={m.settings_field_chart_style()}
        options={optionsOf(STYLES)}
        value={style}
        onChange={(next) => setAppearance({ style: next as Look['style'] })}
      />
      <PickRow
        icon={Palette}
        label={m.settings_field_palette()}
        options={optionsOf(PALETTES)}
        value={look.palette}
        onChange={(palette) => setAppearance({ palette: palette as Look['palette'] })}
      />
      <ChartSample />
    </RowGroup>
  );
}
