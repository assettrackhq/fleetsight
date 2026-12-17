// What became of a story, newest first, on the same rail as an event's activity.

import type { ReactNode } from 'react';
import type { Media, Unit } from '@/api';
import { ActivityLine } from '@/components/domain/ActivityLine';
import { cameraOf } from '@/components/domain/media/story';
import { filesOf, heldOf } from '@/components/domain/story-media';
import {
  Camera,
  Clock,
  Download,
  Flag,
  type Icon,
  Lock,
  Radio,
  Trash2,
  Video,
} from '@/components/icons';
import { Link } from '@/components/nav';
import { seconds } from '@/format';
import { m } from '@/paraglide/messages.js';

export function StoryTimeline({ item, unit }: { item: Media; unit: Unit | null }) {
  const lines: { key: string; at: string; icon: Icon; text: ReactNode; danger?: boolean }[] = [];
  const now = new Date().toISOString();
  if (item.story.at) {
    const who = item.story.by ?? m.common_badge_someone();
    lines.push({
      key: 'story',
      at: item.story.at,
      icon: item.story.kind === 'pull' ? Download : Radio,
      text:
        item.story.kind === 'pull'
          ? m.video_text_asked_footage({ who })
          : m.video_text_recorded_live({ who }),
    });
  }
  for (const f of filesOf(item)) {
    const cam = cameraOf(unit, f);
    lines.push({
      key: `file:${f.id}`,
      at: f.startedAt,
      icon: f.kind === 'photo' ? Camera : Video,
      text:
        f.kind === 'photo'
          ? m.video_text_photo_taken({ camera: cam })
          : m.video_text_recorded({ camera: cam, length: seconds(f.durationMs) }),
    });
    if (f.status === 'gone')
      lines.push({
        key: `gone:${f.id}`,
        at: f.expiresAt ?? now,
        icon: Trash2,
        text: m.video_text_file_removed({ camera: cam }),
        danger: true,
      });
    else if (f.expiresAt && !f.heldUntil && f.expiresAt > now)
      lines.push({
        key: `expires:${f.id}`,
        at: f.expiresAt,
        icon: Clock,
        text: m.video_text_will_be_removed({ camera: cam }),
      });
  }
  const held = heldOf(item);
  if (held) {
    const locker = held.heldByName ?? m.common_badge_someone();
    lines.push({
      key: 'hold',
      at: held.heldAt ?? item.startedAt,
      icon: Lock,
      text: held.heldReason
        ? m.video_text_locked_reason({ who: locker, reason: held.heldReason })
        : m.video_text_locked({ who: locker }),
    });
  }
  if (item.eventId)
    lines.push({
      key: 'event',
      at: item.startedAt,
      icon: Flag,
      text: (
        <Link to={`/events/${item.eventId}`} className="text-accent hover:underline">
          {m.video_text_became_event()}
        </Link>
      ),
    });
  lines.sort((a, b) => b.at.localeCompare(a.at));
  return (
    <ol>
      {lines.map((l) => (
        <ActivityLine key={l.key} at={l.at} icon={l.icon} danger={l.danger}>
          {l.text}
        </ActivityLine>
      ))}
    </ol>
  );
}
