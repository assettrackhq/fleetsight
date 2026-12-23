// A unit's General tab: the views for this unit as tabs, made and edited here as in Objects.

import type { Me, Unit } from '@/api';
import { Skeletons } from '@/components/ui/feedback';
import type { When } from '@/domain/period';
import { ViewsEditor } from './editor';

export function UnitGeneral({ unit, me, when }: { unit: Unit | null; me: Me; when: When }) {
  if (!unit) return <Skeletons n={3} className="h-40" />;
  return <ViewsEditor key={unit.id} unit={unit} me={me} when={when} />;
}
