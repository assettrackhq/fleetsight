import { useEffect, useRef, useState } from 'react';
import { api, type Media, useSend } from '@/api';
import { storyTitle } from '@/components/domain/story-media';
import { TitleInput } from '@/components/ui/panel';
import { m } from '@/paraglide/messages.js';

/**
 * The story's name, which a click turns into a field: Enter or leaving it saves, Escape drops the
 * edit, and an empty name goes back to Live, History or the event's type.
 */
export function StoryName({
  item,
  may,
  onChanged,
  onError,
}: {
  item: Media;
  may: boolean;
  onChanged: () => void;
  onError?: (error: string | null) => void;
}) {
  const { send, busy, error, clear } = useSend();
  const [draft, setDraft] = useState<string | null>(null);
  const closing = useRef(false);
  const saving = useRef(false);
  useEffect(() => {
    onError?.(error);
  }, [error, onError]);
  if (!may) return <>{storyTitle(item)}</>;

  async function save(text: string) {
    if (saving.current) return;
    if (text.trim() === (item.title ?? '')) {
      closing.current = true;
      setDraft(null);
      return;
    }
    saving.current = true;
    const saved = await send(() => api.patch(`/media/${item.id}`, { title: text }));
    saving.current = false;
    if (saved === undefined) return;
    closing.current = true;
    setDraft(null);
    onChanged();
  }

  if (draft !== null)
    return (
      <TitleInput
        autoFocus
        value={draft}
        maxLength={80}
        placeholder={storyTitle({ ...item, title: null })}
        onChange={(e) => setDraft(e.currentTarget.value)}
        onBlur={() => {
          if (closing.current) {
            closing.current = false;
            return;
          }
          void save(draft);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            void save(draft);
          }
          if (e.key === 'Escape') {
            // The page's Escape stack would close the story with the field.
            e.stopPropagation();
            closing.current = true;
            clear();
            setDraft(null);
          }
        }}
        className="h-6 w-48 py-0 font-medium"
      />
    );
  return (
    <button
      type="button"
      disabled={busy}
      onClick={() => {
        closing.current = false;
        clear();
        setDraft(item.title ?? '');
      }}
      title={m.video_menu_rename()}
      // A dotted underline on hover says the name can be changed, without a pencil taking room.
      className="min-w-0 cursor-text truncate rounded-sm font-medium decoration-muted-foreground decoration-dotted underline-offset-4 hover:underline"
    >
      {storyTitle(item)}
    </button>
  );
}
