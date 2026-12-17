// Every screen's own download, and which path needs which. `app.tsx` turns these into lazy
// components; a link warms one under the pointer, so the click has nothing left to wait for.

export const chunk = {
  account: () => import('@/screens/account'),
  board: () => import('@/screens/dashboards/Board'),
  dashboards: () => import('@/screens/dashboards/Board/tabs.tsx'),
  device: () => import('@/screens/Device.tsx'),
  eventDetail: () => import('@/screens/EventDetail.tsx'),
  events: () => import('@/screens/Events.tsx'),
  history: () => import('@/screens/video/History.tsx'),
  library: () => import('@/screens/video/Library'),
  monitoring: () => import('@/screens/Monitoring.tsx'),
  objects: () => import('@/screens/objects'),
  password: () => import('@/screens/Password.tsx'),
  print: () => import('@/screens/dashboards/Print.tsx'),
  report: () => import('@/screens/reports/Report.tsx'),
  reports: () => import('@/screens/Reports.tsx'),
  settings: () => import('@/screens/settings'),
  share: () => import('@/screens/Share.tsx'),
  shared: () => import('@/screens/Shared.tsx'),
  signIn: () => import('@/screens/SignIn.tsx'),
  templates: () => import('@/screens/dashboards/Templates.tsx'),
  unit: () => import('@/screens/Unit.tsx'),
};

/// Read in order, so a path that is both a name and an id — /dashboards/templates — finds the
/// screen it names before the one that would read the name as an id.
const OF_PATH: Array<[RegExp, keyof typeof chunk]> = [
  [/^\/dashboards\/templates\/?$/, 'templates'],
  [/^\/dashboards\/[^/]+\/print\/?$/, 'print'],
  [/^\/dashboards\/[^/]+/, 'board'],
  [/^\/dashboards\/?$/, 'dashboards'],
  [/^\/events\/[^/]+/, 'eventDetail'],
  [/^\/events\/?$/, 'events'],
  [/^\/reports\/[^/]+/, 'report'],
  [/^\/reports\/?$/, 'reports'],
  [/^\/units\/[^/]+/, 'unit'],
  [/^\/video\/requests\/?$/, 'history'],
  [/^\/video/, 'library'],
  [/^\/settings/, 'settings'],
  [/^\/account/, 'account'],
  [/^\/objects/, 'objects'],
  [/^\/device\/?$/, 'device'],
  [/^\/share\/[^/]+/, 'share'],
  [/^\/shared\/[^/]+/, 'shared'],
  [/^\/(join|reset)\/[^/]+/, 'password'],
  [/^\/$/, 'monitoring'],
];

/**
 * Fetches the chunk this path will need, or resolves at once when the path has no chunk of its
 * own or the browser already holds it: the module system answers a second `import()` of the
 * same module from memory, so warming the same link twice costs nothing.
 */
export function warm(pathname: string): Promise<unknown> {
  const hit = OF_PATH.find(([at]) => at.test(pathname));
  if (!hit) return Promise.resolve();
  // A preload is only an optimisation: when it fails, the route's own load reports the error.
  return chunk[hit[1]]().catch(() => undefined);
}
