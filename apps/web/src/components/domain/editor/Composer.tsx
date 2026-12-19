import { TOGGLE_LINK_COMMAND } from '@lexical/link';
import {
  INSERT_ORDERED_LIST_COMMAND,
  INSERT_UNORDERED_LIST_COMMAND,
  REMOVE_LIST_COMMAND,
} from '@lexical/list';
import { $convertToMarkdownString } from '@lexical/markdown';
import { LexicalComposer } from '@lexical/react/LexicalComposer';
import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext';
import { ContentEditable } from '@lexical/react/LexicalContentEditable';
import { LexicalErrorBoundary } from '@lexical/react/LexicalErrorBoundary';
import { HistoryPlugin } from '@lexical/react/LexicalHistoryPlugin';
import { LinkPlugin } from '@lexical/react/LexicalLinkPlugin';
import { ListPlugin } from '@lexical/react/LexicalListPlugin';
import { MarkdownShortcutPlugin } from '@lexical/react/LexicalMarkdownShortcutPlugin';
import { RichTextPlugin } from '@lexical/react/LexicalRichTextPlugin';
import { $createQuoteNode } from '@lexical/rich-text';
import { $setBlocksType } from '@lexical/selection';
import {
  $createParagraphNode,
  $getRoot,
  $getSelection,
  $isRangeSelection,
  COMMAND_PRIORITY_HIGH,
  FORMAT_TEXT_COMMAND,
  KEY_ENTER_COMMAND,
  type TextFormatType,
} from 'lexical';
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { Bold, Italic, Link2, List, ListOrdered, Quote, Strikethrough } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { FILL } from '@/components/ui/field/shared';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';
import { MARKDOWN, NODES, THEME } from './config';

/**
 * The box a comment is written in: it grows with what is typed, takes bold, italic, lists, quotes
 * and links from the bar under it or from markdown typed straight in, and posts on the button or
 * ⌘↵. What is posted is markdown.
 */
export function Composer({
  busy,
  onPost,
}: {
  busy: boolean;
  /** Resolves once the comment is stored; `false` means it was not, and the box keeps its text. */
  onPost: (markdown: string) => Promise<unknown>;
}) {
  return (
    <LexicalComposer
      initialConfig={{
        namespace: 'composer',
        nodes: NODES,
        theme: THEME,
        onError: (error: Error) => console.error(error),
      }}
    >
      <div
        className={`rounded-lg ${FILL} transition-colors focus-within:ring-2 focus-within:ring-ring`}
      >
        <div className="relative">
          <RichTextPlugin
            contentEditable={
              <ContentEditable
                aria-label={m.parts_field_comment()}
                className="max-h-72 min-h-10 overflow-y-auto px-3 py-2.5 text-body leading-5 outline-none"
              />
            }
            placeholder={
              <span className="pointer-events-none absolute top-2.5 left-3 text-body text-muted-foreground">
                {m.parts_field_add_comment()}
              </span>
            }
            ErrorBoundary={LexicalErrorBoundary}
          />
        </div>
        <HistoryPlugin />
        <ListPlugin />
        <LinkPlugin />
        <MarkdownShortcutPlugin transformers={MARKDOWN} />
        <Bar busy={busy} onPost={onPost} />
      </div>
    </LexicalComposer>
  );
}

function Bar({ busy, onPost }: { busy: boolean; onPost: (markdown: string) => Promise<unknown> }) {
  const [editor] = useLexicalComposerContext();
  const [empty, setEmpty] = useState(true);
  const [on, setOn] = useState<Record<string, boolean>>({});
  const latest = useRef({ busy, onPost });
  const refocus = useRef(false);
  latest.current = { busy, onPost };

  const post = useCallback(async () => {
    const { busy, onPost } = latest.current;
    const markdown = editor
      .getEditorState()
      .read(() => $convertToMarkdownString(MARKDOWN, undefined, true))
      .trim();
    if (!markdown || busy) return;
    refocus.current = true;
    if ((await onPost(markdown)) === false) return;
    editor.update(() => {
      $getRoot().clear();
    });
  }, [editor]);

  useEffect(() => {
    editor.setEditable(!busy);
    if (busy || !refocus.current) return;
    refocus.current = false;
    // A box that stopped being editable lost the caret. It is focusable again only after the
    // next render, and focus the person has since moved elsewhere stays there.
    const frame = requestAnimationFrame(() => {
      const card = editor.getRootElement()?.closest('.rounded-lg');
      const active = document.activeElement;
      if (active === document.body || card?.contains(active)) editor.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [editor, busy]);

  useEffect(() => {
    const offUpdate = editor.registerUpdateListener(({ editorState }) =>
      editorState.read(() => {
        setEmpty($getRoot().getTextContent().trim() === '');
        const sel = $getSelection();
        if (!$isRangeSelection(sel)) return;
        setOn({
          bold: sel.hasFormat('bold'),
          italic: sel.hasFormat('italic'),
          strikethrough: sel.hasFormat('strikethrough'),
        });
      }),
    );
    const offEnter = editor.registerCommand(
      KEY_ENTER_COMMAND,
      (event) => {
        if (!event || !(event.metaKey || event.ctrlKey)) return false;
        event.preventDefault();
        void post();
        return true;
      },
      COMMAND_PRIORITY_HIGH,
    );
    return () => {
      offUpdate();
      offEnter();
    };
  }, [editor, post]);

  const format = (f: TextFormatType) => editor.dispatchCommand(FORMAT_TEXT_COMMAND, f);
  const block = (kind: 'quote' | 'bullet' | 'number') => {
    if (kind === 'bullet') return editor.dispatchCommand(INSERT_UNORDERED_LIST_COMMAND, undefined);
    if (kind === 'number') return editor.dispatchCommand(INSERT_ORDERED_LIST_COMMAND, undefined);
    editor.dispatchCommand(REMOVE_LIST_COMMAND, undefined);
    editor.update(() => {
      const sel = $getSelection();
      if (!$isRangeSelection(sel)) return;
      const inQuote = sel.anchor.getNode().getTopLevelElement()?.getType() === 'quote';
      $setBlocksType(sel, () => (inQuote ? $createParagraphNode() : $createQuoteNode()));
    });
  };
  const link = () => {
    const url = window.prompt(m.parts_dialog_link_address());
    if (url) editor.dispatchCommand(TOGGLE_LINK_COMMAND, url);
  };

  return (
    // Wraps instead of a breakpoint: in a narrow pane the send group drops under the tools whole,
    // at whatever width the button's label needs.
    <div className="flex flex-wrap items-center gap-0.5 border-t border-border/60 px-1.5 py-1">
      <Tool label={m.parts_tip_bold()} on={on.bold ?? false} onPress={() => format('bold')}>
        <Bold />
      </Tool>
      <Tool label={m.parts_tip_italic()} on={on.italic ?? false} onPress={() => format('italic')}>
        <Italic />
      </Tool>
      <Tool
        label={m.parts_tip_strikethrough()}
        on={on.strikethrough ?? false}
        onPress={() => format('strikethrough')}
      >
        <Strikethrough />
      </Tool>
      <span className="mx-1 h-4 w-px bg-border" />
      <Tool label={m.parts_tip_bulleted_list()} onPress={() => block('bullet')}>
        <List />
      </Tool>
      <Tool label={m.parts_tip_numbered_list()} onPress={() => block('number')}>
        <ListOrdered />
      </Tool>
      <Tool label={m.parts_tip_quote()} onPress={() => block('quote')}>
        <Quote />
      </Tool>
      <Tool label={m.common_term_link()} onPress={link}>
        <Link2 />
      </Tool>
      <span className="ml-auto flex items-center">
        <span className="pr-2 text-caption text-muted-foreground max-sm:hidden">⌘↵</span>
        <Button size="sm" variant="accent" disabled={busy || empty} onClick={() => void post()}>
          {m.parts_button_comment()}
        </Button>
      </span>
    </div>
  );
}

function Tool({
  label,
  on,
  onPress,
  children,
}: {
  label: string;
  on?: boolean;
  onPress: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={on}
      // Keeps the selection in the editor: a click on the bar must not take the focus away first.
      onMouseDown={(e) => e.preventDefault()}
      onClick={onPress}
      className={cn(
        'grid size-7 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground pointer-coarse:size-11 [&_svg]:size-3.5',
        on && 'bg-muted text-foreground',
      )}
    >
      {children}
    </button>
  );
}
