// A media file, played from the install. The player opens its own connection to the file route,
// which does not carry the cookie jar's cookie, so the session's header is handed to it explicitly.
import { useVideoPlayer, VideoView } from 'expo-video';
import { useMemo } from 'react';
import { Image, View } from 'react-native';
import { endpoint } from '@/api/client';
import type { MediaRow } from '@/api/schema';
import { useSession } from '@/api/session';
import { RADIUS, SPACE, useTheme } from '@/theme';
import { Txt } from '@/ui';

export interface ClipProps {
  mediaId: string;
  kind?: MediaRow['kind'];
  /** The channel the clip came from, shown over the picture where there is more than one. */
  label?: string;
  height?: number;
}

interface Held extends ClipProps {
  kind: MediaRow['kind'];
  height: number;
}

function Playable({ mediaId, label, height, kind }: Held) {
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
        fullscreenOptions={{ enable: kind !== 'audio' }}
        allowsPictureInPicture={kind !== 'audio'}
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

function Photo({ mediaId, label, height }: Held) {
  const { base, headers } = useSession();
  const { c } = useTheme();
  const source = useMemo(
    () => ({ uri: endpoint(base, '/v1/media/{id}/file', { id: mediaId }), headers }),
    [base, mediaId, headers],
  );

  return (
    <View style={{ gap: SPACE.xs }}>
      <View
        style={{
          height,
          borderRadius: RADIUS.md,
          borderCurve: 'continuous',
          overflow: 'hidden',
          backgroundColor: c.muted,
        }}
      >
        <Image
          source={source}
          style={{ width: '100%', height: '100%' }}
          resizeMode="contain"
          accessibilityLabel={label ?? 'Photo'}
        />
      </View>
      {label ? (
        <Txt face="footnote" tone="muted">
          {label}
        </Txt>
      ) : null}
    </View>
  );
}

function Unavailable({ label, height }: Held) {
  const { c } = useTheme();
  return (
    <View style={{ gap: SPACE.xs }}>
      <View
        style={{
          height,
          padding: SPACE.lg,
          alignItems: 'center',
          justifyContent: 'center',
          borderRadius: RADIUS.md,
          borderCurve: 'continuous',
          backgroundColor: c.subtle,
        }}
      >
        <Txt face="callout" tone="muted" align="center">
          This file cannot be shown here.
        </Txt>
      </View>
      {label ? (
        <Txt face="footnote" tone="muted">
          {label}
        </Txt>
      ) : null}
    </View>
  );
}

export function Clip({ mediaId, kind = 'clip', label, height = 220 }: ClipProps) {
  const held: Held = { mediaId, kind, label, height };
  if (kind === 'photo') return <Photo {...held} />;
  if (kind === 'clip' || kind === 'audio') return <Playable {...held} />;
  return <Unavailable {...held} />;
}
