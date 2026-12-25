// A media file, played from the install. The player opens its own connection to the file route,
// which does not carry the cookie jar's cookie, so the session's header is handed to it explicitly.
import { useEventListener } from 'expo';
import { type PlayerError, useVideoPlayer, VideoView } from 'expo-video';
import { useMemo, useState } from 'react';
import { Image, View } from 'react-native';
import { endpoint } from '@/api/client';
import type { MediaRow } from '@/api/schema';
import { useSession } from '@/api/session';
import { RADIUS, SPACE, useTheme } from '@/theme';
import { Empty, Txt } from '@/ui';

export interface ClipProps {
  mediaId: string;
  kind?: MediaRow['kind'];
  contentType?: string;
  status?: MediaRow['status'];
  /** The channel the clip came from, shown over the picture where there is more than one. */
  label?: string;
  height?: number;
}

interface Held extends ClipProps {
  kind: MediaRow['kind'];
  contentType: string;
  height: number;
}

export const GONE_FILE = 'The install no longer keeps this file.';

export function playbackExplanation(contentType: string, error?: PlayerError): string {
  // Native players expose an error message rather than a typed HTTP response. Recognize only an
  // explicit 410 token; every other rejection is a format/transport refusal, never a codec verdict.
  if (error && /(^|\D)410(\D|$)/.test(error.message)) return GONE_FILE;
  return `The player could not open this ${contentType} file. Its format support on this device is unverified.`;
}

function Playable({ mediaId, label, height, kind, contentType }: Held) {
  const { base, headers } = useSession();
  const { c } = useTheme();
  const [error, setError] = useState<PlayerError | undefined>();
  const source = useMemo(
    () => ({ uri: endpoint(base, '/v1/media/{id}/file', { id: mediaId }), headers }),
    [base, mediaId, headers],
  );
  const player = useVideoPlayer(source, (ready) => {
    ready.loop = false;
  });
  useEventListener(player, 'statusChange', (change) => {
    setError(change.status === 'error' ? (change.error ?? { message: '' }) : undefined);
  });

  if (error) {
    return <Unavailable label={label} explanation={playbackExplanation(contentType, error)} />;
  }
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

function Photo({ mediaId, label, height, contentType }: Held) {
  const { base, headers } = useSession();
  const { c } = useTheme();
  const [error, setError] = useState<string>();
  const source = useMemo(
    () => ({ uri: endpoint(base, '/v1/media/{id}/file', { id: mediaId }), headers }),
    [base, mediaId, headers],
  );
  if (error) {
    return (
      <Unavailable
        label={label}
        explanation={playbackExplanation(contentType, { message: error })}
      />
    );
  }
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
          onError={({ nativeEvent }) => setError(nativeEvent.error)}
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

function Unavailable({ label, explanation }: { label?: string; explanation: string }) {
  const { c } = useTheme();
  return (
    <View style={{ gap: SPACE.xs }}>
      <View
        style={{
          minHeight: 120,
          padding: SPACE.lg,
          alignItems: 'center',
          justifyContent: 'center',
          borderRadius: RADIUS.md,
          borderCurve: 'continuous',
          backgroundColor: c.subtle,
        }}
      >
        <Txt face="callout" tone="muted" align="center">
          {explanation}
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

export function Clip({
  mediaId,
  kind = 'clip',
  contentType = kind,
  status = 'ready',
  label,
  height = 220,
}: ClipProps) {
  const held: Held = { mediaId, kind, contentType, label, height };
  if (status === 'pending') {
    return <Empty icon="hourglass">The file has not arrived from the camera yet.</Empty>;
  }
  if (status === 'gone') return <Empty icon="trash">{GONE_FILE}</Empty>;
  if (kind === 'photo') return <Photo {...held} />;
  if (kind === 'clip' || kind === 'audio') return <Playable {...held} />;
  return (
    <Unavailable
      label={label}
      explanation={`This ${contentType} file cannot be previewed here. Its format support on this device is unverified.`}
    />
  );
}
