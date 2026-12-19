import { useContext, useEffect, useRef, useState } from 'react';
import { FlatHost } from '@/components/layout/ContentContext';
import { ChipButton } from '@/components/ui/chip';
import { Input, Row, Textarea } from '@/components/ui/field';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';

/** Enter leaves a one-line field, which keeps the text on blur; a text box keeps Enter for a new line. */
export function enterCommits(event: {
  key: string;
  nativeEvent?: { isComposing?: boolean };
  preventDefault: () => void;
  currentTarget: { blur: () => void };
}) {
  // Enter that confirms an input-method composition is not the end of the text.
  if (event.key !== 'Enter' || event.nativeEvent?.isComposing) return;
  event.preventDefault();
  event.currentTarget.blur();
}

/**
 * One piece of letter text, and the values it can name as chips that write `{name}` where the cursor
 * is. The preview follows every keystroke through `onDraft`; the text is kept on blur. A blank
 * template is put back as it was, since the server refuses one; a field that may be blank (the
 * signature) says so with `blank`.
 */
export function TemplateField({
  label,
  value,
  fields = [],
  rows,
  blank,
  onDraft,
  onKeep,
  disabled,
}: {
  label: string;
  value: string;
  /** The values it can name; none, and there are no chips. */
  fields?: readonly string[];
  /** Lines of a text box; unset is one line. */
  rows?: number;
  blank?: boolean;
  onDraft: (next: string) => void;
  onKeep: (next: string) => void;
  disabled?: boolean;
}) {
  const [draft, setDraft] = useState(value);
  const box = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  const flat = useContext(FlatHost);
  useEffect(() => setDraft(value), [value]);

  function edit(next: string) {
    setDraft(next);
    onDraft(next);
  }

  function keep(next: string) {
    if (!blank && !next.trim()) {
      setDraft(value);
      return onDraft(value);
    }
    if (next !== value) onKeep(next);
    else onDraft(value);
  }

  function put(field: string) {
    const at = box.current?.selectionStart ?? draft.length;
    const end = box.current?.selectionEnd ?? at;
    const next = `${draft.slice(0, at)}{${field}}${draft.slice(end)}`;
    // Kept on blur like typed text: the box keeps the focus.
    edit(next);
    requestAnimationFrame(() => {
      box.current?.focus();
      box.current?.setSelectionRange(at + field.length + 2, at + field.length + 2);
    });
  }

  const shared = {
    ref: box,
    value: draft,
    disabled,
    onChange: (e: { currentTarget: { value: string } }) => edit(e.currentTarget.value),
    onBlur: () => keep(draft),
    className: 'font-mono text-label',
  };

  return (
    <div className={cn('grid gap-1.5 py-3', flat ? 'px-0' : 'px-4')}>
      <Row label={label}>
        {rows ? (
          <Textarea rows={rows} {...shared} />
        ) : (
          <Input {...shared} onKeyDown={enterCommits} />
        )}
      </Row>
      {fields.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1">
          <span className="mr-1 text-caption text-muted-foreground">
            {m.settings_text_insert()}
          </span>
          {fields.map((field) => (
            <ChipButton
              key={field}
              disabled={disabled}
              /// Keeps the cursor in the box, so the value lands where it was.
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => put(field)}
              className="font-mono"
            >
              {`{${field}}`}
            </ChipButton>
          ))}
        </div>
      ) : null}
    </div>
  );
}
