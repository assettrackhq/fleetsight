// The page a shared link opens, for somebody with no account: password, then the clip.
// It carries no session and no navigation, because the recipient is not a user of this install.
import { useState } from 'react';
import { useParams } from 'react-router-dom';
import type { SharedClip } from '@/api';
import { Footage, useEventClock } from '@/components/domain/event';
import { Clip } from '@/components/domain/Player';
import { Button } from '@/components/ui/button';
import { Card, CardHead } from '@/components/ui/card';
import { Input, Row } from '@/components/ui/field';
import { Problem } from '@/components/ui/notice';
import { at, dayTitle, seconds, size } from '@/format';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';
import { Head } from './Shared';
import { useOpenShare } from './useOpenShare';

export function Share() {
  const { token = '' } = useParams();
  const [password, setPassword] = useState('');
  const [clip, setClip] = useState<SharedClip | null>(null);
  const {
    open: unlock,
    busy,
    error,
    dead,
  } = useOpenShare<SharedClip>(`/share/${token}/open`, 'clip');

  async function open() {
    const answer = await unlock(password);
    if (answer) setClip(answer);
  }

  return (
    <div className="min-h-dvh bg-background px-4 py-10">
      <div className={cn('mx-auto w-full space-y-4', clip ? 'max-w-5xl' : 'max-w-2xl')}>
        <Head />

        {clip && (clip.files.length > 1 || clip.map || clip.sensors) ? (
          <Shared clip={clip} />
        ) : clip ? (
          <Card className="overflow-hidden">
            <Clip
              src={clip.fileUrl}
              startedAt={clip.media.startedAt}
              className="aspect-video w-full bg-media-backdrop"
            />
            <CardHead
              title={`${clip.media.vehicleName ?? clip.media.ident} · ${at(clip.media.startedAt)}`}
              hint={m.share_text_clip_hint({
                channel: clip.media.channel ?? '—',
                duration: seconds(clip.media.durationMs),
                size: size(clip.media.sizeBytes),
              })}
            />
            <p className="px-4 pt-2 pb-4 text-label text-muted-foreground">
              {m.share_text_expires({ date: dayTitle(clip.expiresAt) })}
            </p>
          </Card>
        ) : (
          <Card>
            <CardHead title={m.share_title_clip()} />
            {dead ? (
              <div className="px-4 pt-4 pb-5">
                <Problem error={error} />
              </div>
            ) : (
              <form
                className="grid gap-3 px-4 pt-4 pb-5"
                onSubmit={(e) => {
                  e.preventDefault();
                  void open();
                }}
              >
                <Problem error={error} />
                <Row label={m.common_term_password()}>
                  <Input
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.currentTarget.value)}
                    autoFocus
                    autoComplete="off"
                  />
                </Row>
                <Button type="submit" variant="accent" disabled={busy || password === ''}>
                  {m.share_button_watch()}
                </Button>
              </form>
            )}
          </Card>
        )}
      </div>
    </div>
  );
}

/** Every camera picked, on one clock, with the route and the charts when those were shared too. */
function Shared({ clip }: { clip: SharedClip }) {
  const clock = useEventClock();
  const files = clip.files.map((f) => f.media);
  const from = Math.min(...files.map((f) => Date.parse(f.startedAt)));
  const to = Math.max(...files.map((f) => Date.parse(f.startedAt) + f.durationMs));
  const first = clip.media;
  return (
    <Card className="space-y-3 p-4">
      <div>
        <p className="text-title font-semibold">{first.vehicleName ?? first.ident}</p>
        <p className="tabular-nums text-label text-muted-foreground">
          {at(first.startedAt)} · {seconds(to - from)}
        </p>
      </div>
      <Footage
        source={{
          vehicleId: null,
          media: files,
          window: { from, to },
          mark: null,
          series: clip.series,
          src: (id) => clip.files.find((f) => f.media.id === id)?.fileUrl ?? '',
          show: { map: clip.map, sensors: clip.sensors },
        }}
        unit={null}
        rows={null}
        clock={clock}
      />
      <p className="text-label text-muted-foreground">
        {m.share_text_expires({ date: dayTitle(clip.expiresAt) })}
      </p>
    </Card>
  );
}
