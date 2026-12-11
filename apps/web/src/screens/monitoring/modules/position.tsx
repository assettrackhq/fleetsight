import type { Unit } from '@/api';
import { Fact } from '@/components/ui/card';
import { m } from '@/paraglide/messages.js';
import { coordsOf } from '../UnitFacts.js';

export function PositionModule({ unit }: { unit: Unit }) {
  const coords = coordsOf(unit);
  return (
    <dl className="text-body">
      <Fact
        label={m.common_term_address()}
        value={unit.address ?? '—'}
        copy={unit.address ?? undefined}
      />
      <Fact
        label={m.common_term_coordinates()}
        value={<span className="tabular-nums">{coords}</span>}
        copy={coords}
      />
    </dl>
  );
}
