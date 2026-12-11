// A stored comment is markdown, and showing one is reading, not editing: drawn as elements here
// rather than in an editor, so a thread of thirty comments is thirty paragraphs and not thirty
// editors. The marks are the ones the box can write — see MARKDOWN in ./config.
import type { ReactNode } from 'react';
import { THEME } from './config';

/** Where a link may point. Anything else is shown as the text it is, never followed. */
const SAFE = /^(https?:|mailto:)/i;

// One pass for every inline mark: ***both***, **bold**, *italic*, _italic_, ~~struck~~, `code`,
// [text](url). The order matters — the longest marker has to match before its shorter prefix.
const INLINE = /(\*\*\*.+?\*\*\*|\*\*.+?\*\*|\*.+?\*|_.+?_|~~.+?~~|`.+?`|\[[^\]]*\]\([^)\s]*\))/g;

function inline(text: string, key: string): ReactNode[] {
  return text.split(INLINE).map((part, i) => {
    const at = `${key}-${i}`;
    if (i % 2 === 0) return part;
    if (part.startsWith('***'))
      return (
        <em key={at} className={THEME.text?.italic}>
          <strong className={THEME.text?.bold}>{part.slice(3, -3)}</strong>
        </em>
      );
    if (part.startsWith('**'))
      return (
        <strong key={at} className={THEME.text?.bold}>
          {part.slice(2, -2)}
        </strong>
      );
    if (part.startsWith('*') || part.startsWith('_'))
      return (
        <em key={at} className={THEME.text?.italic}>
          {part.slice(1, -1)}
        </em>
      );
    if (part.startsWith('~~'))
      return (
        <s key={at} className={THEME.text?.strikethrough}>
          {part.slice(2, -2)}
        </s>
      );
    if (part.startsWith('`'))
      return (
        <code key={at} className={THEME.text?.code}>
          {part.slice(1, -1)}
        </code>
      );
    const split = part.indexOf('](');
    const label = part.slice(1, split);
    const href = part.slice(split + 2, -1);
    if (!SAFE.test(href)) return part;
    return (
      <a
        key={at}
        href={href}
        target="_blank"
        rel="noreferrer noopener"
        className={THEME.link as string}
      >
        {label || href}
      </a>
    );
  });
}

/** A line's own kind, which also decides whether the line beside it joins it. */
const kindOf = (line: string) => {
  if (/^>\s?/.test(line)) return 'quote' as const;
  if (/^[-*]\s/.test(line)) return 'ul' as const;
  if (/^\d+\.\s/.test(line)) return 'ol' as const;
  return 'p' as const;
};

const strip = (line: string) => line.replace(/^(>\s?|[-*]\s|\d+\.\s)/, '');

/** A stored comment, drawn from its markdown; a comment written before markdown reads as it was. */
export function Rich({ text }: { text: string }) {
  const lines = text.split('\n');
  const blocks: ReactNode[] = [];
  for (let i = 0; i < lines.length; ) {
    const kind = kindOf(lines[i] ?? '');
    // A run of lines of one kind is one list or one quote; a paragraph is always a line of its own.
    let end = i + 1;
    if (kind !== 'p') while (end < lines.length && kindOf(lines[end] ?? '') === kind) end += 1;
    const run = lines.slice(i, end);
    const key = `b${i}`;
    if (kind === 'p') {
      const line = run[0] ?? '';
      blocks.push(
        <p key={key} className={THEME.paragraph}>
          {line ? inline(line, key) : ' '}
        </p>,
      );
    } else if (kind === 'quote') {
      blocks.push(
        <blockquote key={key} className={THEME.quote}>
          {run.map((line, n) => inline(strip(line), `${key}-${n}`))}
        </blockquote>,
      );
    } else {
      const items = run.map((line, n) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a line of a comment has no id of its own
        <li key={`${key}-${n}`} className={THEME.list?.listitem}>
          {inline(strip(line), `${key}-${n}`)}
        </li>
      ));
      blocks.push(
        kind === 'ul' ? (
          <ul key={key} className={THEME.list?.ul}>
            {items}
          </ul>
        ) : (
          <ol key={key} className={THEME.list?.ol}>
            {items}
          </ol>
        ),
      );
    }
    i = end;
  }
  return <div className="text-body leading-5">{blocks}</div>;
}
