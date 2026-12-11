// Every file the written instructions name has to exist. These documents point at files two ways:
// by a path from the document's own directory, and by a tail — `routes/drift.ts`, `mcp/wire.ts` —
// because the root is obvious from the paragraph around it. Both are resolved against the tracked
// files, so the one failure these documents keep having fails the build: a file that moved or was
// split into a folder, and a paragraph that still sends an agent to where it used to be.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, normalize } from 'node:path';

const DOCS = [
  'AGENTS.md',
  'README.md',
  'CONTRIBUTING.md',
  'docs/README.md',
  'mobile/AGENTS.md',
  'plugin/README.md',
];

/// Only what reads as a path: a tail with a slash or an extension this repository actually holds.
const LOOKS_LIKE_A_PATH = /(^|[/.])([\w-]+\.(ts|tsx|mjs|json|md|sh|yml|sql|go)|[\w-]+\/)$/;
/// A package name, a URL, a route, a shell variable and a glob are not files on disk.
const NOT_A_PATH = /^(https?:|@|\/|\$)|[ *`]|^\.(ts|tsx)$/;

const tracked = execFileSync('git', ['ls-files'], { encoding: 'utf8' }).split('\n').filter(Boolean);
const missing = [];

/// A document a condition of an experiment removed is not a broken reference.
for (const doc of DOCS.filter((doc) => tracked.includes(doc))) {
  const from = dirname(doc) === '.' ? '' : `${dirname(doc)}/`;
  const named = new Set(
    [...readFileSync(doc, 'utf8').matchAll(/`([^`\n]+)`/g)]
      .map((m) => m[1])
      .filter((name) => LOOKS_LIKE_A_PATH.test(name) && !NOT_A_PATH.test(name)),
  );

  for (const name of [...named].sort()) {
    /// Three readings, any one of which resolves the name: from the document's own directory, from
    /// the repository root, or as a tail of some tracked path. A trailing slash asks for a
    /// directory, which git lists only through the files inside it.
    const roots = [normalize(from + name).replace(/^\.\//, ''), name];
    const found = name.endsWith('/')
      ? tracked.some(
          (path) => roots.some((root) => path.startsWith(root)) || path.includes(`/${name}`),
        )
      : tracked.some((path) => roots.includes(path) || path.endsWith(`/${name}`));
    if (!found) missing.push(`${doc}: ${name}`);
  }
}

if (missing.length) {
  console.error(`Named in the instructions, not in the repository:\n${missing.join('\n')}`);
  console.error(
    '\nThe file moved or was renamed: point the paragraph at where it is now, or drop it.',
  );
  process.exit(1);
}
