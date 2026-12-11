// The template catalogue as the demo serves it, read from the data the server's own catalogue was
// written to. `pnpm --filter @fleetsight-core/server gen:mock` writes that file; edit neither by hand.
import type { TemplateCatalog, TemplateGroup, ViewKind, Widget } from '@/api';
import data from './templates.json';

/** A template is a definition short of its dates: the window is stamped on when a copy is taken. */
export type MockTemplate = {
  id: string;
  group: string;
  name: string;
  about: string;
  days: number;
  widgets: Widget[];
};

export const groups = data.groups as TemplateGroup[];
export const templates = data.templates as unknown as MockTemplate[];

export const catalogue: TemplateCatalog = {
  groups,
  templates: templates.map((one) => ({
    id: one.id,
    group: one.group,
    name: one.name,
    about: one.about,
    days: one.days,
    widgets: one.widgets.length,
    views: [...new Set(one.widgets.map((widget) => widget.view.kind as ViewKind))],
    tiles: one.widgets.map(({ layout, view }) => ({ ...layout, kind: view.kind as ViewKind })),
  })),
};
