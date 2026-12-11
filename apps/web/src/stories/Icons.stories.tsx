// Every icon the console exports, with the lucide glyph behind it and the files that use it. The
// list and the counts are read from the source on each load, so the page cannot go stale.
import type { Meta, StoryObj } from '@storybook/react-vite';
import { type ComponentType, useState } from 'react';
import * as icons from '@/components/icons';

const SOURCES = import.meta.glob<string>(['../**/*.tsx', '../**/*.ts', '!../**/*.test.*'], {
  query: '?raw',
  import: 'default',
  eager: true,
});
const ICONS_SRC = SOURCES['../components/icons.tsx'] ?? '';

/** Console name to the lucide glyph it draws, read from icons.tsx. */
const glyphOf = (() => {
  const out = new Map<string, string>();
  const still = new Map<string, string>();
  for (const [, from, as] of ICONS_SRC.matchAll(/(\w+) as (\w+Still)/g)) still.set(as!, from!);
  for (const [, name, s] of ICONS_SRC.matchAll(/export const (\w+) = anim\('\w+', (\w+)\)/g))
    out.set(name!, still.get(s!) ?? s!);
  for (const [, from, as] of ICONS_SRC.matchAll(/^\s+(\w+)(?: as (\w+))?,$/gm))
    if (!still.has(as ?? '') && !out.has(as ?? from!)) out.set(as ?? from!, from!);
  out.set('Mark', 'own drawing');
  return out;
})();
const animated = new Set([...ICONS_SRC.matchAll(/export const (\w+) = anim\(/g)].map((x) => x[1]));

/** Per icon, the files that import it and how often each names it. */
const usesOf = (() => {
  const out = new Map<string, { file: string; n: number }[]>();
  for (const [path, src] of Object.entries(SOURCES)) {
    if (path === '../components/icons.tsx' || path.includes('/stories/')) continue;
    for (const [, list] of src.matchAll(/import \{([^}]+)\} from '@\/components\/icons'/g)) {
      for (const part of list!.split(',')) {
        const [name, local = name] = part
          .replace(/\btype\b/, '')
          .trim()
          .split(/\s+as\s+/);
        if (!name || /^[a-z]/.test(name)) continue;
        const n = src.split(new RegExp(`\\b${local}\\b`)).length - 2;
        out.set(name, [...(out.get(name) ?? []), { file: path.slice(3), n: Math.max(n, 1) }]);
      }
    }
  }
  return out;
})();

/** The sizes the console draws icons at, as Tailwind needs to see them written out. */
const SIZES = [
  [14, 'size-3.5'],
  [16, 'size-4'],
  [20, 'size-5'],
  [24, 'size-6'],
  [32, 'size-8'],
] as const;

type Glyph = ComponentType<{ className?: string }>;
const ALL = Object.entries(icons)
  .filter(([, v]) => typeof v === 'function' || (typeof v === 'object' && v && '$$typeof' in v))
  .map(([name, C]) => {
    const uses = usesOf.get(name) ?? [];
    return {
      name,
      C: C as Glyph,
      glyph: glyphOf.get(name) ?? name,
      uses,
      total: uses.reduce((s, u) => s + u.n, 0),
    };
  })
  .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));

function Sheet() {
  const [q, setQ] = useState('');
  const [only, setOnly] = useState<'all' | 'unused' | 'renamed' | 'animated'>('all');
  const [pick, setPick] = useState(ALL[0]?.name);
  const shown = ALL.filter(
    (i) =>
      (!q ||
        `${i.name} ${i.glyph} ${i.uses.map((u) => u.file).join(' ')}`
          .toLowerCase()
          .includes(q.toLowerCase())) &&
      (only === 'all' ||
        (only === 'unused' && !i.total) ||
        (only === 'renamed' && i.glyph !== i.name && i.name !== 'Mark') ||
        (only === 'animated' && animated.has(i.name))),
  );
  const sel = ALL.find((i) => i.name === pick);
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_300px] items-start gap-4 text-body">
      <div>
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <input
            className="h-8 min-w-60 flex-1 rounded-md border border-border bg-card px-3"
            placeholder="Icon, lucide glyph or file"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
          {(['all', 'renamed', 'animated', 'unused'] as const).map((f) => (
            <button
              key={f}
              type="button"
              onClick={() => setOnly(f)}
              className={`h-8 rounded-md border px-3 ${only === f ? 'border-accent text-accent' : 'border-border'}`}
            >
              {f} (
              {
                ALL.filter(
                  (i) =>
                    f === 'all' ||
                    (f === 'unused'
                      ? !i.total
                      : f === 'renamed'
                        ? i.glyph !== i.name && i.name !== 'Mark'
                        : animated.has(i.name)),
                ).length
              }
              )
            </button>
          ))}
        </div>
        <div className="grid grid-cols-[repeat(auto-fill,minmax(110px,1fr))] gap-2">
          {shown.map(({ name, C, glyph, total, uses }) => (
            <button
              key={name}
              type="button"
              onClick={() => setPick(name)}
              className={`flex flex-col items-center gap-1.5 rounded-lg border bg-card p-3 ${pick === name ? 'border-accent' : 'border-border'} ${total ? '' : 'opacity-50'}`}
            >
              <C className="size-6" />
              <span className="font-medium break-all">{name}</span>
              {glyph !== name && (
                <span className="text-caption text-muted-foreground">{glyph}</span>
              )}
              <span className="text-caption text-muted-foreground">
                {total} in {uses.length} files
              </span>
            </button>
          ))}
        </div>
      </div>
      {sel && (
        <aside className="sticky top-0 rounded-lg border border-border bg-card p-4">
          <h2 className="text-figure leading-7 font-semibold">{sel.name}</h2>
          <p className="text-muted-foreground">
            lucide: {sel.glyph}
            {animated.has(sel.name) && ' · animated'}
          </p>
          <div className="my-3 flex items-end gap-4 border-y border-border py-3">
            {SIZES.map(([px, size]) => (
              <span
                key={px}
                className="flex flex-col items-center gap-1 text-caption text-muted-foreground"
              >
                <sel.C className={size} />
                {px}px
              </span>
            ))}
          </div>
          <p className="mb-1 font-medium">Used in</p>
          {sel.uses.length ? (
            <ul className="divide-y divide-border font-mono text-caption">
              {sel.uses.map((u) => (
                <li key={u.file} className="flex justify-between gap-2 py-1">
                  <span className="break-all">{u.file}</span>
                  <span>{u.n}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-muted-foreground">Nowhere</p>
          )}
        </aside>
      )}
    </div>
  );
}

const meta: Meta = { title: 'Inventory/Icons', parameters: { layout: 'fullscreen' } };
export default meta;
export const AllIcons: StoryObj = { name: 'All icons', render: () => <Sheet /> };
