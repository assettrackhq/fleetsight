// Holds the commit rules in AGENTS.md ("Commits"). One script for two places: the commit-msg hook
// (`.githooks/commit-msg FILE`) checks a message before it exists, and CI checks every commit a push
// or a pull request adds (`--range A..B`) and the commit its squash merge will write
// (`--squash A..B`, with the title, the number and the description in TITLE, NUMBER and BODY).
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const SUBJECT_MAX = 72;
const PREFIX = /^[\w-]+(\([^)]*\))?!?:\s/;
const TICKET = /(^|[\s([])#\d+\b|\b[A-Z][A-Z0-9]+-\d+\b/;
// GitHub ends a squash commit's subject with ` (#N)`; that one is not the author's ticket number.
const SQUASH_NUMBER = / \(#\d+\)$/;
// An order instead of a statement ("Add zones", not "Zones gain …"). Only verbs this repository
// never opens a statement with as a noun: Find, Track, Report and Search name screens, and
// dependabot writes Bump.
const IMPERATIVE =
  /^(Add|Allow|Avoid|Create|Delete|Disable|Enable|Ensure|Fix|Handle|Implement|Improve|Introduce|Keep|Let|Make|Move|Prevent|Refactor|Remove|Rename|Replace|Show|Update)\s/;
const DRAFT = /^(fixup!|squash!|amend!|WIP\b)/i;
const CODE = /\.(ts|tsx|js|mjs|cjs|go|sql)$/;
const TOOL_TRAILER =
  /^(Assisted-by|Generated-by|Made-with|AI-used-for|Claude-Session|Amp-Thread-ID|Agent-Logs-Url):/im;
const TOOL_AUTHOR =
  /^Co-authored-by:.*\b(claude|anthropic|openai|codex|copilot|cursor|devin|aider|amp|gemini|opencode)\b/im;
const TOOL_FOOTER = /(Generated|Made) with \[?(Claude|Cursor|Codex|Copilot)/i;

const git = (...args) => execFileSync('git', args, { encoding: 'utf8' });

// The closing paragraphs of `Key: value` lines. More than one, because a squash merge on GitHub
// appends its own `Co-authored-by` paragraph, sometimes after a `-----` line, below the
// description's last paragraph; `git interpret-trailers` would read that paragraph alone. A line
// that is not a trailer continues the one above it: GitHub wraps the description at 72 columns
// when it writes the squash commit, with no indent for git to recognise.
function trailers(message) {
  const found = [];
  for (const paragraph of message
    .trim()
    .split(/\n\s*\n/)
    .reverse()) {
    const lines = paragraph.split('\n').map((line) => line.trim());
    if (lines.every((line) => /^-+$/.test(line))) continue;
    if (!/^[A-Za-z][\w-]*:\s/.test(lines[0])) break;
    const own = [];
    for (const line of lines) {
      if (/^[A-Za-z][\w-]*:\s/.test(line)) own.push(line);
      else own[own.length - 1] += ` ${line}`;
    }
    found.push(...own);
  }
  return found;
}

function checkSubject(subject, { draftsAllowed }) {
  const problems = [];
  if (!subject.trim()) return ['the subject is empty'];
  if (DRAFT.test(subject)) {
    if (!draftsAllowed)
      problems.push(
        'a WIP, fixup! or squash! commit is reworded or squashed before it reaches main',
      );
    return problems;
  }
  if (subject.length > SUBJECT_MAX)
    problems.push(
      `the subject is ${subject.length} characters, at most ${SUBJECT_MAX}: one sentence, the rest goes in the body after a blank line`,
    );
  if (subject.endsWith('.')) problems.push('the subject ends without a period');
  if (PREFIX.test(subject))
    problems.push('the subject has no prefix: say what the change does in a sentence');
  const own = subject.replace(SQUASH_NUMBER, '');
  if (TICKET.test(own))
    problems.push('the subject has no ticket number: a link goes in a `Link:` trailer');
  if (IMPERATIVE.test(own))
    problems.push(
      'the subject states what the change does, in the present tense: "The gateway moves into this repository", not "Move gateway"',
    );
  return problems;
}

function check(raw, { files, draftsAllowed }) {
  const message = raw
    .split(/^# -+ >8 -+$/m)[0]
    .split('\n')
    .filter((line) => !line.startsWith('#'))
    .join('\n')
    .trim();
  const lines = message.split('\n');
  const subject = lines[0] ?? '';
  if (/^Revert "/.test(subject)) return [];
  if (/^Merge /.test(subject))
    return subject.length > SUBJECT_MAX
      ? [`the merge subject is ${subject.length} characters, at most ${SUBJECT_MAX}`]
      : [];

  const problems = checkSubject(subject, { draftsAllowed });
  if (DRAFT.test(subject)) return problems;
  if (lines.length > 1 && lines[1].trim() !== '')
    problems.push(
      'a blank line follows the subject; without it git reads the whole paragraph as the subject',
    );
  if (TOOL_TRAILER.test(message) || TOOL_AUTHOR.test(message) || TOOL_FOOTER.test(message))
    problems.push(
      'no marker of a tool or a model (Assisted-by, Co-authored-by for an agent, "Generated with …"): the person who commits answers for it',
    );
  if (files.some((f) => CODE.test(f)) && !trailers(message).some((t) => /^Checked:\s*\S/i.test(t)))
    problems.push(
      'code changed, so the last paragraph has a `Checked:` trailer: the commands that ran and their result, or `Checked: none` and why',
    );
  return problems;
}

function report(label, problems) {
  if (!problems.length) return false;
  console.error(`${label}:`);
  for (const p of problems) console.error(`  - ${p}`);
  return true;
}

const [mode, arg] = process.argv.slice(2);
let failed = false;

if (mode === '--range') {
  const shas = git('rev-list', '--no-merges', '--reverse', arg).split('\n').filter(Boolean);
  for (const sha of shas) {
    const files = git('diff-tree', '--no-commit-id', '--name-only', '-r', sha)
      .split('\n')
      .filter(Boolean);
    const problems = check(git('show', '-s', '--format=%B', sha), { files, draftsAllowed: false });
    failed =
      report(
        `${sha.slice(0, 7)} ${git('show', '-s', '--format=%s', sha).trim().slice(0, 60)}`,
        problems,
      ) || failed;
  }
  for (const sha of git('rev-list', '--merges', arg).split('\n').filter(Boolean)) {
    const problems = check(git('show', '-s', '--format=%B', sha), {
      files: [],
      draftsAllowed: false,
    });
    failed = report(`${sha.slice(0, 7)} (merge)`, problems) || failed;
  }
} else if (mode === '--squash') {
  const files = git('diff', '--name-only', arg.replace('..', '...')).split('\n').filter(Boolean);
  // GitHub writes the subject as the title and ` (#N)`, which counts towards its length.
  const subject = `${process.env.TITLE ?? ''}${process.env.NUMBER ? ` (#${process.env.NUMBER})` : ''}`;
  const message = `${subject}\n\n${process.env.BODY ?? ''}`.replace(/\r\n/g, '\n');
  failed = report(
    'pull request title and description (the squash commit)',
    check(message, { files, draftsAllowed: false }),
  );
} else if (mode) {
  const files = git('diff', '--cached', '--name-only').split('\n').filter(Boolean);
  failed = report(
    'commit message',
    check(readFileSync(mode, 'utf8'), { files, draftsAllowed: true }),
  );
} else {
  console.error('usage: commit-msg.mjs FILE | --range A..B | --squash A..B');
  process.exit(2);
}

if (failed) {
  console.error(
    '\nThe rules are in AGENTS.md, "Commits". Reword with `git commit --amend` or `git rebase -i`.',
  );
  process.exit(1);
}
