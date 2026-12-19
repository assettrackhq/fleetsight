// Every message the console shows, by module and by the kind of element it sits in, with the files
// that use it. Read from messages/*/en.json and the source on each load, so it cannot go stale.
// A key is `<module>_<element>_<what>`; ELEMENTS is the list the second part comes from.
import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';

const FILES = import.meta.glob<Record<string, unknown>>('../../messages/*/en.json', {
  import: 'default',
  eager: true,
});
const SOURCES = import.meta.glob<string>(['../**/*.tsx', '../**/*.ts', '!../**/*.test.*'], {
  query: '?raw',
  import: 'default',
  eager: true,
});

const ELEMENTS: Record<string, string> = {
  title: 'Titles and headings',
  nav: 'Navigation',
  button: 'Buttons and links',
  menu: 'Menus',
  select: 'Selectors and options',
  tab: 'Tabs',
  field: 'Fields and settings',
  dialog: 'Dialogs',
  panel: 'Panels',
  table: 'Table columns',
  badge: 'Badges and labels',
  empty: 'Empty states',
  error: 'Errors',
  receipt: 'Receipts',
  term: 'Fleet terms',
  tip: 'Tooltips and screen-reader text',
  text: 'Body text',
};

/** A message's English as written in its file: plain, or each plural or select branch. */
function textOf(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  const first = Array.isArray(value) ? value[0] : undefined;
  const match = (first as { match?: Record<string, string> } | undefined)?.match;
  return match ? Object.entries(match).map(([when, text]) => `${when.split('=')[1]}: ${text}`) : [];
}

const usedIn = (key: string) =>
  Object.entries(SOURCES)
    .filter(
      ([path, src]) => !path.includes('/stories/') && new RegExp(`\\bm\\.${key}\\b`).test(src),
    )
    .map(([path]) => path.slice(3));

const ALL = Object.entries(FILES)
  .flatMap(([path, json]) => {
    const module = path.split('/').at(-2) ?? '?';
    return Object.entries(json)
      .filter(([key]) => !key.startsWith('$'))
      .map(([key, value]) => {
        const element = key.split('_')[1] ?? '';
        return {
          key,
          module,
          element: ELEMENTS[element] ?? `Unsorted (${element})`,
          text: textOf(value),
          files: usedIn(key),
        };
      });
  })
  .sort((a, b) => a.key.localeCompare(b.key));

function Catalogue() {
  const [q, setQ] = useState('');
  const [module, setModule] = useState('');
  const [element, setElement] = useState('');
  const [unused, setUnused] = useState(false);
  const shown = ALL.filter(
    (t) =>
      (!module || t.module === module) &&
      (!element || t.element === element) &&
      (!unused || !t.files.length) &&
      (!q ||
        `${t.key} ${t.text.join(' ')} ${t.files.join(' ')}`
          .toLowerCase()
          .includes(q.toLowerCase())),
  );
  const modules = [...new Set(ALL.map((t) => t.module))].sort();
  const elements = [...new Set(ALL.map((t) => t.element))].sort();
  const groups = new Map<string, typeof shown>();
  for (const t of shown) {
    const group = `${t.module} · ${t.element}`;
    groups.set(group, [...(groups.get(group) ?? []), t]);
  }
  const control = 'h-8 rounded-md border border-border bg-card px-2';
  return (
    <div className="text-body">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <input
          className={`${control} min-w-60 flex-1`}
          placeholder="Text, key or file"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <select
          className={control}
          value={module}
          onChange={(e) => setModule(e.target.value)}
          aria-label="Module"
        >
          <option value="">All modules ({ALL.length})</option>
          {modules.map((m) => (
            <option key={m} value={m}>
              {m} ({ALL.filter((t) => t.module === m).length})
            </option>
          ))}
        </select>
        <select
          className={control}
          value={element}
          onChange={(e) => setElement(e.target.value)}
          aria-label="Element"
        >
          <option value="">All elements</option>
          {elements.map((e) => (
            <option key={e} value={e}>
              {e}
            </option>
          ))}
        </select>
        <label className="flex items-center gap-1.5">
          <input type="checkbox" checked={unused} onChange={(e) => setUnused(e.target.checked)} />
          Unused only
        </label>
        <span className="text-muted-foreground">{shown.length} shown</span>
      </div>
      {[...groups].map(([group, rows]) => (
        <section
          key={group}
          className="mb-3 overflow-hidden rounded-lg border border-border bg-card"
        >
          <h2 className="bg-muted px-3 py-2 font-semibold">
            {group} <span className="font-normal text-muted-foreground">{rows.length}</span>
          </h2>
          {rows.map((t) => (
            <div
              key={t.key}
              className="grid grid-cols-[minmax(0,1fr)_minmax(0,0.8fr)] gap-3 px-3 py-1.5 border-b border-border/60 last:border-b-0"
            >
              <div>
                {t.text.map((line) => (
                  <p key={line}>{line}</p>
                ))}
              </div>
              <div className="font-mono text-caption text-muted-foreground">
                <p className="text-foreground">{t.key}</p>
                {t.files.length ? t.files.join(', ') : 'unused'}
              </div>
            </div>
          ))}
        </section>
      ))}
    </div>
  );
}

const meta: Meta = { title: 'Inventory/Texts' };
export default meta;
export const AllTexts: StoryObj = { name: 'All texts', render: () => <Catalogue /> };
