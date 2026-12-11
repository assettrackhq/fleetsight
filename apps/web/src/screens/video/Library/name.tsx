import { useState } from 'react';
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
}: {
  item: Media;
  may: boolean;
  onChanged: () => void;
}) {
  const { send, busy } = useSend();
  const [draft, setDraft] = useState<string | null>(null);
  if (!may) return <>{storyTitle(item)}</>;

  async function save(text: string) {
    setDraft(null);
    if (text.trim() === (item.title ?? '')) return;
    if ((await send(() => api.patch(`/media/${item.id}`, { title: text }))) !== undefined)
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
        onBlur={() => void save(draft)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') void save(draft);
          if (e.key === 'Escape') setDraft(null);
        }}
        className="h-6 w-48 py-0 font-medium"
      />
    );
  return (
    <button
      type="button"
      disabled={busy}
      onClick={() => setDraft(item.title ?? '')}
      title={m.video_menu_rename()}
      // A dotted underline on hover says the name can be changed, without a pencil taking room.
      className="min-w-0 cursor-text truncate rounded-sm font-medium decoration-muted-foreground decoration-dotted underline-offset-4 hover:underline"
    >
      {storyTitle(item)}
    </button>
  );
}
