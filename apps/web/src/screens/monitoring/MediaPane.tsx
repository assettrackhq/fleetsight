// The story picked in a unit's video, opened as the library opens it. The pick is a snapshot of
// the list, so the pane reads the story itself again: a lock or a name shows at once.

import { type Me, type Media, type Unit, useLoad } from '@/api';
import { mediaChanged } from '@/components/domain/modules/media.js';
import { StoryPanel } from '../video/Library/panel';

export function MediaPane({
  unit,
  me,
  media,
  onClose,
  className,
}: {
  unit: Unit;
  me: Me;
  media: Media;
  onClose: () => void;
  className?: string;
}) {
  const { data, error, reload } = useLoad<Media>(`/media/${media.id}`);
  // The last story's answer stays on screen while the next one's is on its way.
  const item = data?.id === media.id ? data : media;
  return (
    <StoryPanel
      item={item}
      unit={unit}
      me={me}
      error={error}
      onClose={onClose}
      onChanged={() => {
        reload();
        mediaChanged();
      }}
      narrow
      className={className}
    />
  );
}
