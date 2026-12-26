// One ownership list for the files expo-router serves and the inputs each destination accepts.
// A future screen becomes visible only by adding its real route file and its row here together.
import { EVENT_FILTER_NAMES, type EventFilterName } from '@/events/query';
export const ROUTES = {
  signIn: { pathname: '/sign-in', file: 'sign-in.tsx', parameters: ['base'] },
  join: { pathname: '/join/[token]', file: 'join/[token].tsx', parameters: ['token'] },
  fleet: { pathname: '/', file: '(app)/(fleet)/index.tsx', parameters: [] },
  events: {
    pathname: '/events',
    file: '(app)/(queue)/events.tsx',
    parameters: EVENT_FILTER_NAMES,
  },
  find: {
    pathname: '/find',
    file: '(app)/(find)/find.tsx',
    parameters: ['unit', 'state'],
  },
  videos: { pathname: '/videos', file: '(app)/(videos)/videos.tsx', parameters: ['shelf'] },
  more: { pathname: '/more', file: '(app)/(more)/more/index.tsx', parameters: [] },
  unit: {
    pathname: '/unit/[id]',
    file: '(app)/(fleet)/unit/[id]/index.tsx',
    parameters: ['id'],
  },
  track: {
    pathname: '/unit/[id]/track',
    file: '(app)/(fleet)/unit/[id]/track.tsx',
    parameters: ['id', 'day'],
  },
  trip: {
    pathname: '/unit/[id]/trip',
    file: '(app)/(fleet)/unit/[id]/trip.tsx',
    parameters: ['id', 'day', 'begin'],
  },
  live: {
    pathname: '/unit/[id]/live',
    file: '(app)/(fleet)/unit/[id]/live.tsx',
    parameters: ['id', 'channel'],
  },
  recordings: {
    pathname: '/unit/[id]/recordings',
    file: '(app)/(fleet)/unit/[id]/recordings.tsx',
    parameters: ['id', 'day'],
  },
  unitSettings: {
    pathname: '/unit/[id]/settings',
    file: '(app)/(fleet)/unit/[id]/settings.tsx',
    parameters: ['id'],
  },
  event: {
    pathname: '/event/[id]',
    file: '(app)/(queue)/event/[id].tsx',
    parameters: ['id'],
  },
  firings: { pathname: '/firings', file: '(app)/(queue)/firings.tsx', parameters: [] },
  media: {
    pathname: '/media/[id]',
    file: '(app)/(videos)/media/[id].tsx',
    parameters: ['id'],
  },
  zones: { pathname: '/more/zones', file: '(app)/(more)/more/zones.tsx', parameters: [] },
  zone: {
    pathname: '/more/zone/[id]',
    file: '(app)/(more)/more/zone/[id].tsx',
    parameters: ['id'],
  },
  drivers: { pathname: '/more/drivers', file: '(app)/(more)/more/drivers.tsx', parameters: [] },
  alertRules: {
    pathname: '/more/alert-rules',
    file: '(app)/(more)/more/alert-rules.tsx',
    parameters: [],
  },
  alertRule: {
    pathname: '/more/alert-rule/[id]',
    file: '(app)/(more)/more/alert-rule/[id].tsx',
    parameters: ['id'],
  },
  sensorTemplates: {
    pathname: '/more/sensor-templates',
    file: '(app)/(more)/more/sensor-templates.tsx',
    parameters: [],
  },
  sensorTemplate: {
    pathname: '/more/sensor-template/[id]',
    file: '(app)/(more)/more/sensor-template/[id].tsx',
    parameters: ['id'],
  },
  driver: {
    pathname: '/more/driver/[id]',
    file: '(app)/(more)/more/driver/[id].tsx',
    parameters: ['id'],
  },
  unitSearch: { pathname: '/search/units', file: '(app)/(fleet)/search/units.tsx', parameters: [] },
  newUnit: { pathname: '/unit/new', file: '(app)/(fleet)/unit/new.tsx', parameters: [] },
  eventSearch: {
    pathname: '/search/events',
    file: '(app)/(queue)/search/events.tsx',
    parameters: [],
  },
  mediaSearch: {
    pathname: '/search/media',
    file: '(app)/(videos)/search/media.tsx',
    parameters: [],
  },
  recordSearch: {
    pathname: '/more/finding',
    file: '(app)/(more)/more/finding.tsx',
    parameters: [],
  },
  help: { pathname: '/more/help', file: '(app)/(more)/more/help.tsx', parameters: [] },
  about: { pathname: '/more/about', file: '(app)/(more)/more/about.tsx', parameters: [] },
  tachograph: {
    pathname: '/more/tacho',
    file: '(app)/(more)/more/tacho.tsx',
    parameters: [],
  },
  reports: { pathname: '/more/reports', file: '(app)/(more)/more/reports.tsx', parameters: [] },
  report: {
    pathname: '/more/report/[id]',
    file: '(app)/(more)/more/report/[id].tsx',
    parameters: ['id'],
  },
  dashboards: {
    pathname: '/more/dashboards',
    file: '(app)/(more)/more/dashboards.tsx',
    parameters: [],
  },
  dashboard: {
    pathname: '/more/dashboard/[id]',
    file: '(app)/(more)/more/dashboard/[id].tsx',
    parameters: ['id'],
  },
  account: { pathname: '/more/account', file: '(app)/(more)/more/account.tsx', parameters: [] },
  profile: { pathname: '/more/profile', file: '(app)/(more)/more/profile.tsx', parameters: [] },
  password: { pathname: '/more/password', file: '(app)/(more)/more/password.tsx', parameters: [] },
  email: { pathname: '/more/email', file: '(app)/(more)/more/email.tsx', parameters: [] },
  units: { pathname: '/more/units', file: '(app)/(more)/more/units.tsx', parameters: [] },
  appearance: {
    pathname: '/more/appearance',
    file: '(app)/(more)/more/appearance.tsx',
    parameters: [],
  },
  forgot: { pathname: '/forgot', file: 'forgot.tsx', parameters: [] },
  reset: { pathname: '/reset', file: 'reset.tsx', parameters: ['token'] },
  emailConfirm: {
    pathname: '/confirm-email/[token]',
    file: 'confirm-email/[token].tsx',
    parameters: ['token'],
  },
  fleetDrivers: { pathname: '/drivers', file: '(app)/(fleet)/drivers.tsx', parameters: [] },
  fleetTachograph: { pathname: '/tacho', file: '(app)/(fleet)/tacho.tsx', parameters: [] },
  fleetAccount: { pathname: '/account', file: '(app)/(fleet)/account.tsx', parameters: [] },
} as const;

export const goTrack = (id: string, day: string) => to('track', { id, day });
export const goTrip = (id: string, day: string, begin: string) => to('trip', { id, day, begin });

export const goRecordings = (id: string, day: string) => to('recordings', { id, day });

export const goLive = (id: string, channel?: number) =>
  to('live', { id, channel: String(channel ?? 1) });

type None = Record<never, never>;
export interface RouteParams {
  signIn: { base?: string };
  join: { token: string };
  fleet: None;
  events: Partial<Record<EventFilterName, string>>;
  find: { unit?: string; state?: string };
  videos: { shelf?: 'saved' | 'pulled' | 'shared' };
  more: None;
  unit: { id: string };
  track: { id: string; day: string };
  trip: { id: string; day: string; begin: string };
  live: { id: string; channel: string };
  recordings: { id: string; day: string };
  unitSettings: { id: string };
  event: { id: string };
  firings: None;
  media: { id: string };
  zones: None;
  zone: { id: string };
  drivers: None;
  alertRules: None;
  alertRule: { id: string };
  sensorTemplates: None;
  sensorTemplate: { id: string };
  driver: { id: string };
  unitSearch: None;
  newUnit: None;
  eventSearch: None;
  mediaSearch: None;
  recordSearch: None;
  help: None;
  about: None;
  tachograph: None;
  reports: None;
  report: { id: string };
  dashboards: None;
  dashboard: { id: string };
  account: None;
  profile: None;
  password: None;
  email: None;
  units: None;
  appearance: None;
  forgot: None;
  reset: { token?: string };
  emailConfirm: { token: string };
  fleetDrivers: None;
  fleetTachograph: None;
  fleetAccount: None;
}

export type RouteName = keyof RouteParams;
type RequiredRouteKey<P> = {
  [K in keyof P]-?: object extends Pick<P, K> ? never : K;
}[keyof P];
export type RouteHref<K extends RouteName> = {
  pathname: (typeof ROUTES)[K]['pathname'];
} & (keyof RouteParams[K] extends never ? { params?: never } : { params: RouteParams[K] });

/** Builds the object form of an expo-router href while retaining this destination's exact path. */
export function to<K extends RouteName>(
  name: K,
  ...args: RequiredRouteKey<RouteParams[K]> extends never
    ? [params?: RouteParams[K]]
    : [params: RouteParams[K]]
): RouteHref<K> {
  const params = args[0];
  return (
    params && Object.keys(params).length > 0
      ? { pathname: ROUTES[name].pathname, params }
      : { pathname: ROUTES[name].pathname }
  ) as RouteHref<K>;
}

/** A cold link has no pushed route to pop, so Back replaces it with the owning tab instead. */
export const backChoice = <T>(canGoBack: boolean, href: T) =>
  canGoBack ? ({ action: 'pop' } as const) : ({ action: 'replace', href } as const);
