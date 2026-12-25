import type { Href } from 'expo-router';
import { to } from '@/navigation/routes';
import type { Hit, SearchGroup } from './reader';

/** A Saved Report is a read-only result because the contract has no saved-report detail route. */
export const hitHref = <K extends SearchGroup>(group: K, hit: Hit<K>): Href | null => {
  switch (group) {
    case 'units':
      return to('unit', { id: (hit as Hit<'units'>).id });
    case 'events':
      return to('event', { id: (hit as Hit<'events'>).event.id });
    case 'media':
      return to('media', { id: (hit as Hit<'media'>).id });
    case 'drivers':
      return to('driver', { id: (hit as Hit<'drivers'>).driver.id });
    case 'reports':
      return null;
  }
};
