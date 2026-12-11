import { setDistanceUnit } from '@/format';

/**
 * Tells the formatters the install's distance unit as soon as it is known, while rendering: the
 * screens below format in the same pass, and the setting is idempotent, so a render that runs
 * twice or is thrown away does no harm.
 */
export function useDistanceUnit(unit: 'km' | 'mi' | undefined) {
  if (unit) setDistanceUnit(unit);
}
