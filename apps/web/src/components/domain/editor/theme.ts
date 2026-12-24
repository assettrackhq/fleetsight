// The class names a comment's marks carry. A stored comment is drawn as elements from these, so
// this file holds no editor import: showing a thread loads no Lexical code until the box appears.
import type { EditorThemeClasses } from 'lexical';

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
