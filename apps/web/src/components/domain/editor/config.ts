// What a comment may hold, shared by the box it is written in and the thread that shows it. A
// comment is stored as markdown, so the server, the SDK and an agent read it as plain text.
import { AutoLinkNode, LinkNode } from '@lexical/link';
import { ListItemNode, ListNode } from '@lexical/list';
import {
  BOLD_ITALIC_STAR,
  BOLD_STAR,
  INLINE_CODE,
  ITALIC_STAR,
  ITALIC_UNDERSCORE,
  LINK,
  ORDERED_LIST,
  QUOTE,
  STRIKETHROUGH,
  UNORDERED_LIST,
} from '@lexical/markdown';
import { QuoteNode } from '@lexical/rich-text';
import type { EditorThemeClasses } from 'lexical';

export const NODES = [QuoteNode, ListNode, ListItemNode, LinkNode, AutoLinkNode];

export const MARKDOWN = [
  QUOTE,
  UNORDERED_LIST,
  ORDERED_LIST,
  BOLD_ITALIC_STAR,
  BOLD_STAR,
  ITALIC_STAR,
  ITALIC_UNDERSCORE,
  STRIKETHROUGH,
  INLINE_CODE,
  LINK,
];

export const THEME: EditorThemeClasses = {
  paragraph: '[&:not(:first-child)]:mt-1.5',
  quote: 'border-l-2 border-border pl-3 text-muted-foreground [&:not(:first-child)]:mt-1.5',
  link: 'text-accent underline underline-offset-2',
  list: {
    ul: 'list-disc pl-5 [&:not(:first-child)]:mt-1.5',
    ol: 'list-decimal pl-5 [&:not(:first-child)]:mt-1.5',
    listitem: 'my-0.5',
    nested: { listitem: 'list-none' },
  },
  text: {
    bold: 'font-semibold',
    italic: 'italic',
    strikethrough: 'line-through',
    code: 'rounded bg-muted px-1 font-mono text-label',
  },
};
