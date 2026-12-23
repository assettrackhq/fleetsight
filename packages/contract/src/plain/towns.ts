// The credit GeoNames' licence asks for wherever its town names go. An address no geocoder has named
// reads as the town it is near, so the text itself says whether the credit is due.

export const TOWNS_URL = 'https://www.geonames.org';
export const TOWNS_LICENCE_URL = 'https://creativecommons.org/licenses/by/4.0/';

/** The credit as plain text, for what leaves the console: a letter, a webhook, a footage index. */
export const TOWNS_CREDIT = `Place names by GeoNames (${TOWNS_URL}), CC BY 4.0 (${TOWNS_LICENCE_URL})`;

/** Whether a text names a town: "near Kungälv, 3 km N", alone or after the zone it is in. */
export const namesTown = (text: unknown): boolean =>
  typeof text === 'string' && /(^|, )near \S/.test(text);
