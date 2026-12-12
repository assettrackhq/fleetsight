// A clip, played from the install. The player opens its own connection to the file route, which
// does not carry the cookie jar's cookie, so the session's header is handed to it explicitly.
import { useVideoPlayer, VideoView } from 'expo-video';
import { useMemo } from 'react';
import { View } from 'react-native';
import { endpoint } from '@/api/client';
import { useSession } from '@/api/session';
import { RADIUS, SPACE, useTheme } from '@/theme';
import { Txt } from '@/ui';

export interface ClipProps {
  mediaId: string;
  /** The channel the clip came from, shown over the picture where there is more than one. */
  label?: string;
  height?: number;
}

export function Clip({ mediaId, label, height = 220 }: ClipProps) {
  const { base, headers } = useSession();
  const { c } = useTheme();
  const source = useMemo(
    () => ({ uri: endpoint(base, '/v1/media/{id}/file', { id: mediaId }), headers }),
    [base, mediaId, headers],
  );
  const player = useVideoPlayer(source, (ready) => {
    ready.loop = false;
  });

  return (
    <View style={{ gap: SPACE.xs }}>
      <VideoView
        player={player}
        style={{
          height,
          borderRadius: RADIUS.md,
          borderCurve: 'continuous',
          backgroundColor: c.muted,
        }}
        nativeControls
        fullscreenOptions={{ enable: true }}
        allowsPictureInPicture
        contentFit="contain"
      />
      {label ? (
        <Txt face="footnote" tone="muted">
          {label}
        </Txt>
      ) : null}
    </View>
  );
}
