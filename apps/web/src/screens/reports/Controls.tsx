// One bar of controls over the result: which units and the window. Each applies as it changes.
// A bar and not a side panel on purpose — a report is answered by its table, not by its form.

import type { Unit, UnitGroup } from '@/api';
import { PeriodField } from '@/components/domain/PeriodField';
import { UnitsField, type UnitsPick } from '@/components/domain/UnitsField';
import { type Period, PRESETS, type PresetKey, resolve } from '@/domain/period';

const NAMED: PresetKey[] = ['today', 'yesterday', '7d', '30d'];

export function Controls({
  span,
  units,
  groups,
  pick,
  onSpan,
  onUnits,
}: {
  span: { key: PresetKey | null; period: Period };
  units: Unit[];
  groups: UnitGroup[];
  pick: UnitsPick;
  onSpan: (key: PresetKey | null, period: Period) => void;
  onUnits: (pick: UnitsPick) => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <UnitsField units={units} groups={groups} value={pick} onChange={onUnits} />
      <PeriodField
        value={span.period}
        presetKey={span.key}
        presets={NAMED.map((key) => ({
          key,
          label: PRESETS.find((p) => p.key === key)?.label ?? key,
          period: resolve(key),
        }))}
        onChange={onSpan}
      />
    </div>
  );
}
