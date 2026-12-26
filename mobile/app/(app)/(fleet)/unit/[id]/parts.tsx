import { Image } from 'react-native';

/** One returned JPEG only; decoding failure cannot fall back to a previous source. */
export function FrameImage({
  uri,
  label,
  onError,
}: {
  uri: string;
  label: string;
  onError: () => void;
}) {
  return (
    <Image
      testID="returned-frame"
      source={{ uri }}
      accessibilityRole="image"
      accessibilityLabel={label}
      onError={onError}
      resizeMode="contain"
      style={{ flex: 1 }}
    />
  );
}
