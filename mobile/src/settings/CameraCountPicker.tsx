// Android alerts hold only three actions, so a long camera-count choice belongs in the page.
import { Group, ListRow } from '@/ui';

export const CAMERA_COUNTS = Array.from({ length: 16 }, (_, at) => at + 1);

export function CameraCountPicker({
  selected,
  onSelect,
  onCancel,
}: {
  selected: number | null | undefined;
  onSelect: (count: number | null) => void;
  onCancel: () => void;
}) {
  return (
    <Group title="Camera channels" note="Choose from 1 to 16 channels, or no camera.">
      {[null, ...CAMERA_COUNTS].map((count) => (
        <ListRow
          key={count ?? 'none'}
          title={count === null ? 'No camera' : String(count)}
          value={selected === count ? 'Current' : undefined}
          onPress={() => onSelect(count)}
          chevron={false}
        />
      ))}
      <ListRow title="Cancel" onPress={onCancel} chevron={false} />
    </Group>
  );
}
