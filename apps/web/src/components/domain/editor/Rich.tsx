// A stored comment is markdown, and showing one is reading, not editing: drawn as elements here
// rather than in an editor, so a thread of thirty comments is thirty paragraphs and not thirty
// editors. The marks are the ones the box can write — see MARKDOWN in ./config.
import { Fragment, type ReactNode } from 'react';
import { THEME } from './config';

/** Where a link may point. Anything else is shown as the text it is, never followed. */
const SAFE = /^(https?:|mailto:)/i;

// One pass for every inline mark: ***both***, **bold**, *italic*, _italic_, ~~struck~~, `code`,
// [text](url). The order matters — the longest marker has to match before its shorter prefix.
const INLINE =
  /(\*\*\*(?!\s).+?(?<!\s)\*\*\*|\*\*(?!\s).+?(?<!\s)\*\*|\*(?!\s).+?(?<!\s)\*|(?<!\w)_(?!\s).+?(?<!\s)_(?!\w)|~~.+?~~|`.+?`|\[[^\]]*\]\([^)\s]*\))/g;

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
  if (/^\s*[-*]\s/.test(line)) return 'ul' as const;
  if (/^\s*\d+\.\s/.test(line)) return 'ol' as const;
  return 'p' as const;
};

const strip = (line: string) => line.replace(/^\s*(?:[-*]\s|\d+\.\s)|^>\s?/, '');

type ListBlock = { ordered: boolean; items: { text: string; kids: ListBlock[] }[] };

function listOf(lines: string[]): ListBlock[] {
  const roots: ListBlock[] = [];
  const stack: { indent: number; block: ListBlock; siblings: ListBlock[] }[] = [];
  for (const line of lines) {
    const match = /^(\s*)([-*]|\d+\.)\s/.exec(line);
    const indent = (match?.[1] ?? '').replace(/\t/g, '    ').length;
    const ordered = (match?.[2] ?? '').includes('.');
    while (stack.length && (stack[stack.length - 1]?.indent ?? 0) > indent) stack.pop();
    let top = stack[stack.length - 1];
    if (!top || top.indent < indent) {
      const block: ListBlock = { ordered, items: [] };
      const kids = top ? top.block.items[top.block.items.length - 1]?.kids : roots;
      kids?.push(block);
      const siblings = kids ?? roots;
      stack.push({ indent, block, siblings });
      top = stack[stack.length - 1];
    } else if (top.block.ordered !== ordered) {
      const siblings = top.siblings;
      stack.pop();
      const block: ListBlock = { ordered, items: [] };
      siblings.push(block);
      stack.push({ indent, block, siblings });
      top = stack[stack.length - 1];
    }
    top?.block.items.push({ text: strip(line), kids: [] });
  }
  return roots;
}

function listBlock(block: ListBlock, key: string): ReactNode {
  const items = block.items.map((item, n) => (
    // biome-ignore lint/suspicious/noArrayIndexKey: a line of a comment has no id of its own
    <li key={`${key}-${n}`} className={THEME.list?.listitem}>
      {inline(item.text, `${key}-${n}`)}
      {item.kids.map((kid, k) => listBlock(kid, `${key}-${n}-${k}`))}
    </li>
  ));
  return block.ordered ? (
    <ol key={key} className={THEME.list?.ol}>
      {items}
    </ol>
  ) : (
    <ul key={key} className={THEME.list?.ul}>
      {items}
    </ul>
  );
}

/** A stored comment, drawn from its markdown; a comment written before markdown reads as it was. */
export function Rich({ text }: { text: string }) {
  const lines = text.split('\n');
  const blocks: ReactNode[] = [];
  for (let i = 0; i < lines.length; ) {
    const kind = kindOf(lines[i] ?? '');
    // A run of lines of one kind is one list or one quote; a paragraph is always a line of its own.
    let end = i + 1;
    if (kind === 'quote') {
      while (end < lines.length && kindOf(lines[end] ?? '') === 'quote') end += 1;
    } else if (kind === 'ul' || kind === 'ol') {
      while (end < lines.length && ['ul', 'ol'].includes(kindOf(lines[end] ?? ''))) end += 1;
    }
    const run = lines.slice(i, end);
    const key = `b${i}`;
    if (kind === 'p') {
      const line = run[0] ?? '';
      blocks.push(
        <p key={key} className={THEME.paragraph}>
          {line ? inline(line, key) : '\u00a0'}
        </p>,
      );
    } else if (kind === 'quote') {
      blocks.push(
        <blockquote key={key} className={THEME.quote}>
          {run.map((line, n) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: a line of a comment has no id of its own
            <Fragment key={`${key}-${n}`}>
              {n ? <br /> : null}
              {inline(strip(line), `${key}-${n}`)}
            </Fragment>
          ))}
        </blockquote>,
      );
    } else {
      blocks.push(...listOf(run).map((block, n) => listBlock(block, `${key}-${n}`)));
    }
    i = end;
  }
  return <div className="text-body leading-5">{blocks}</div>;
}
