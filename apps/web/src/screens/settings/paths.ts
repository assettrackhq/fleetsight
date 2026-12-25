// The addresses of the alert and sensor-template editors inside Settings: the list, a new item
// and one item, each with its own segment so a reload or the browser's Back lands where it was.

export type TemplateKind = 'alerts' | 'sensors' | 'timeAlerts';

export const TEMPLATE_PATH: Record<TemplateKind, string> = {
  alerts: '/settings/templates/alerts',
  sensors: '/settings/templates/sensors',
  timeAlerts: '/settings/time-alerts',
};

/** The item's path, `new` included: one segment after the list, encoded. */
export function templatePath(kind: TemplateKind, id: string): string {
  return `${TEMPLATE_PATH[kind]}/${encodeURIComponent(id)}`;
}

/** The item segment a Settings address names, or null for the list or any other path. */
export function templateIdOf(pathname: string, kind: TemplateKind): string | null {
  const base = TEMPLATE_PATH[kind];
  const at = pathname.replace(/\/+$/, '');
  if (!at.toLowerCase().startsWith(`${base.toLowerCase()}/`)) return null;
  const raw = at.slice(base.length + 1);
  if (!raw || raw.includes('/')) return null;
  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
}

/** The list address of a template kind, keeping the search the list had. */
export function templateListHref(kind: TemplateKind, search: string): string {
  return `${TEMPLATE_PATH[kind]}${search}`;
}

const FROM_LIST = 'templateFromList';

const asRecord = (state: unknown): Record<string, unknown> =>
  state && typeof state === 'object' && !Array.isArray(state)
    ? (state as Record<string, unknown>)
    : {};

/** The history state an item opened from its list carries, keeping any background it had. */
export function markFromList(state: unknown): Record<string, unknown> {
  return { ...asRecord(state), [FROM_LIST]: true };
}

/** Whether an item was opened from its list in this session, so closing it goes back one step. */
export function isFromList(state: unknown): boolean {
  return asRecord(state)[FROM_LIST] === true;
}
