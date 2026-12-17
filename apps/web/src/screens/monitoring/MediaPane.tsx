// The story picked in a unit's video, opened as the library opens it. The pick is a snapshot of
// the list, so the pane reads its day again and shows that copy: a lock or a name shows at once.

import { type Me, type Media, type MediaPage, type Unit, useLoad } from '@/api';
import { PAGE_SIZE } from '@/api/rhythm';
import { mediaChanged } from '@/components/domain/modules/media.js';
import { ofDay } from '@/domain/period';
import { day } from '@/format';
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
  const period = ofDay(day(new Date(media.startedAt)));
  const { data, error, reload } = useLoad<MediaPage>(
    `/media?unit=${unit.id}&from=${period.from}&to=${period.to}&pageSize=${PAGE_SIZE.period}`,
  );
  const item = data?.media.find((item) => item.id === media.id) ?? media;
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
