#!/usr/bin/env node
// Counts what ARCHITECTURE.md and DESIGN.md forbid but no compiler catches, so a refactor can show
// what it moved. `--save f.json` keeps a run; `--against f.json` prints the change from one.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';

const ROOT = join(dirname(new URL(import.meta.url).pathname), '..');
const GENERATED = 'src/api/schema.ts';

// ARCHITECTURE.md §1, one direction: a layer may import itself and what it lists here.
const MAY_IMPORT = {
  'src/api': ['src/config'],
  'src/domain': ['src/api/schema', 'src/theme'],
  'src/lib': [],
  'src/config': [],
  'src/theme': ['src/config'],
  'src/ui': ['src/api/schema', 'src/theme', 'src/config', 'src/lib', 'src/domain'],
  'src/map': ['src/api/schema', 'src/theme', 'src/config', 'src/lib', 'src/domain', 'src/ui'],
  'src/media': ['src/api', 'src/theme', 'src/ui', 'src/config', 'src/lib', 'src/domain'],
  'src/flows': ['src/api', 'src/domain', 'src/lib', 'src/ui', 'src/config'],
};

function sources(dir) {
  return readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sources(path);
    return /\.tsx?$/.test(entry.name) && path !== GENERATED ? [path] : [];
  });
}

const layerOf = (path) => (path.startsWith('app/') ? 'app' : path.split('/').slice(0, 2).join('/'));

function target(from, spec) {
  if (spec.startsWith('@/')) return `src/${spec.slice(2)}`;
  if (spec.startsWith('.')) return relative(ROOT, join(ROOT, dirname(from), spec));
  return null;
}

function layerBreaks(path, text) {
  const own = layerOf(path);
  if (own === 'app') return [];
  return [...text.matchAll(/from '([^']+)'/g)].flatMap(([, spec]) => {
    const to = target(path, spec);
    if (!to) return [];
    if (to.startsWith('app/')) return [`${path} → ${spec}`];
    if (layerOf(to) === own) return [];
    const allowed = MAY_IMPORT[own] ?? [];
    return allowed.some((layer) => to === layer || to.startsWith(`${layer}/`))
      ? []
      : [`${path} → ${spec}`];
  });
}

// The opening tag of every <Pressable …>, read to its closing `>` outside braces.
function pressablesWithoutName(text) {
  let missing = 0;
  for (const match of text.matchAll(/<Pressable\b/g)) {
    let depth = 0;
    let end = match.index;
    for (; end < text.length; end++) {
      const ch = text[end];
      if (ch === '{') depth++;
      else if (ch === '}') depth--;
      else if (ch === '>' && depth === 0) break;
    }
    if (!/accessibilityLabel|accessibilityRole/.test(text.slice(match.index, end))) missing++;
  }
  return missing;
}

const count = (text, pattern) => (text.match(pattern) ?? []).length;

// Source with its comments and import statements taken out, so prose and `import * as` do not count.
const code = (text) =>
  text
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/.*$/gm, '')
    .replace(/import[\s\S]*?from '[^']+';/g, '');

function measure() {
  const files = [...sources('app'), ...sources('src')];
  const m = {
    files: files.length,
    lines: 0,
    largestFile: 0,
    screenLines: 0,
    screens: 0,
    layerBreaks: [],
    rawColoursOutsideTheme: 0,
    fontSizeLiterals: 0,
    spacingLiterals: 0,
    inlineStyleObjects: 0,
    inlineStyleObjectsInScreens: 0,
    typeCasts: 0,
    effects: 0,
    singleLineText: 0,
    pressablesWithoutName: 0,
    fetchOutsideClient: 0,
    unnamedTimings: 0,
  };
  for (const path of files) {
    const text = readFileSync(join(ROOT, path), 'utf8');
    const lines = text.split('\n').length;
    const inTheme = path.startsWith('src/theme/');
    const screen = path.startsWith('app/') && !path.endsWith('_layout.tsx');
    m.lines += lines;
    m.largestFile = Math.max(m.largestFile, lines);
    if (screen) {
      m.screens++;
      m.screenLines += lines;
    }
    m.layerBreaks.push(...layerBreaks(path, text));
    if (!inTheme) {
      m.rawColoursOutsideTheme += count(text, /'#[0-9a-fA-F]{3,8}'|rgba?\(/g);
      m.fontSizeLiterals += count(text, /fontSize: *\d/g);
      m.spacingLiterals += count(text, /\b(padding|margin|gap)[A-Za-z]*: *[1-9]\d*/g);
    }
    const inline = count(text, /style=\{\{/g);
    m.inlineStyleObjects += inline;
    if (screen) m.inlineStyleObjectsInScreens += inline;
    m.typeCasts += count(code(text), /[\w)\]] as (?!const\b)[A-Z{(]/g);
    m.effects += count(text, /\buseEffect\(/g);
    m.singleLineText += count(text, /numberOfLines=\{1\}/g);
    m.pressablesWithoutName += pressablesWithoutName(text);
    if (path !== 'src/api/client.ts') m.fetchOutsideClient += count(text, /\bfetch\(/g);
    if (path !== 'src/config/limits.ts') {
      m.unnamedTimings += count(text, /\b(setTimeout|setInterval)\([^)]*,\s*\d{3,}/g);
    }
  }
  m.screenLines = Math.round(m.screenLines / Math.max(m.screens, 1));
  return m;
}

const args = process.argv.slice(2);
const flag = (name) => {
  const at = args.indexOf(name);
  return at === -1 ? null : args[at + 1];
};

const now = measure();
const before = flag('--against') ? JSON.parse(readFileSync(flag('--against'), 'utf8')) : null;
for (const [key, value] of Object.entries(now)) {
  const shown = Array.isArray(value) ? value.length : value;
  const was = before ? (Array.isArray(before[key]) ? before[key].length : before[key]) : null;
  const delta = was === null || was === shown ? '' : `  (was ${was})`;
  console.log(`${key.padEnd(28)} ${shown}${delta}`);
}
for (const line of now.layerBreaks) console.log(`  layer: ${line}`);
if (flag('--save')) writeFileSync(flag('--save'), `${JSON.stringify(now, null, 1)}\n`);
