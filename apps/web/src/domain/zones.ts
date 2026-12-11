// The IANA zones this browser knows, as a picker's options: grouped by region, a city's name and
// its offset from UTC today, so "Stockholm" is found by typing either the city or "Europe".

export type ZoneOption = { value: string; label: string; group?: string };

/** "UTC+01:00" for a zone now; some engines write a zero offset as a bare "GMT". */
export function zoneOffset(zone: string, at = new Date()): string {
  const name = new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'longOffset' })
    .formatToParts(at)
    .find((p) => p.type === 'timeZoneName')?.value;
  return !name || name === 'GMT' ? 'UTC+00:00' : name.replace('GMT', 'UTC');
}

/** UTC first, then every zone by region and city. `current` is kept even if this browser lacks it. */
export function zoneOptions(current: string, at = new Date()): ZoneOption[] {
  const zones = new Set(Intl.supportedValuesOf('timeZone').filter((z) => z.includes('/')));
  if (current !== 'UTC') zones.add(current);
  const options = [...zones].map((zone) => {
    const [region = zone, ...place] = zone.split('/');
    const city = (place.length ? place.join(' / ') : zone).replaceAll('_', ' ');
    return { value: zone, label: `${city} (${zoneOffset(zone, at)})`, group: region };
  });
  options.sort((a, b) => a.group.localeCompare(b.group) || a.label.localeCompare(b.label));
  return [{ value: 'UTC', label: 'UTC' }, ...options];
}
