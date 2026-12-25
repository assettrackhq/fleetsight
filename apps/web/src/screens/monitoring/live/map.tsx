// The map behind the wall of Live, told how far the list of units reaches over it.

import type { ComponentProps, RefObject } from 'react';
import { FleetMap } from '@/components/domain/maps';
import { useCovered } from '../covered';

export function LiveMap({
  row,
  ...props
}: Pick<ComponentProps<typeof FleetMap>, 'units' | 'onSelect' | 'zones'> & {
  row: RefObject<HTMLElement | null>;
}) {
  return <FleetMap {...props} covered={useCovered(row)} className="absolute inset-0" />;
}
