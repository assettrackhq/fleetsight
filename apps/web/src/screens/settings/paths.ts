// The addresses of the alert and sensor-template editors inside Settings: the list, a new item
// and one item, each with its own segment so a reload or the browser's Back lands where it was.

export type TemplateKind = 'alerts' | 'sensors';

export const TEMPLATE_PATH: Record<TemplateKind, string> = {
  alerts: '/settings/templates/alerts',
  sensors: '/settings/templates/sensors',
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
