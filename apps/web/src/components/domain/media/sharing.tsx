// How a shared link behaves by default and who may make one, in the library's ⋯ beside the
// layout: a change saves at once, as every view setting does. And the dialog a story's link is
// made in, from its card or from its opened panel.
import { useState } from 'react';
import { can } from '@/access';
import { api, type Me, type Media, type Settings, type Unit, useLoad, useSend } from '@/api';
import { Setting } from '@/components/domain/FindBar';
import { filesOf } from '@/components/domain/story-media';
import { ShareDialog } from '@/components/domain/video/sharing';
import { Check, Select } from '@/components/ui/field';
import { Problem } from '@/components/ui/notice';
import { ROLE_META, ROLES } from '@/domain/meta';
import { m } from '@/paraglide/messages.js';
import { cameraOf } from './story';

/** The files of a story a link may still carry: what retention has not removed. */
export const shareable = (m: Media) => filesOf(m).filter((f) => f.status !== 'gone');

/** The link dialog for a story, its cameras to pick from; closed while `story` is null. */
export function ShareStory({
  story,
  unit,
  onClose,
  onMade,
}: {
  story: Media | null;
  unit: Unit | null;
  onClose: () => void;
  onMade: () => void;
}) {
  return (
    <ShareDialog
      key={story?.id}
      item={story ? (shareable(story)[0] ?? null) : null}
      choice={
        story
          ? { files: shareable(story).map((f) => ({ id: f.id, label: cameraOf(unit, f) })) }
          : undefined
      }
      onClose={onClose}
      onMade={onMade}
    />
  );
}

export function ShareDefaults({ me }: { me: Me }) {
  const { data, reload } = useLoad<Settings>(can(me, 'settings.write') ? '/settings' : null);
  const { send, busy, error } = useSend();
  // What the save answered stands in only until the reload brings newer data.
  const [stored, setStored] = useState<{ over: Settings; sharing: Settings['sharing'] } | null>(
    null,
  );
  if (!data) return null;
  const sharing = stored?.over === data ? stored.sharing : data.sharing;
  const whoMay = new Set(sharing.whoMayShare);
  const days = [...new Set([1, 3, 7, 14, 30, sharing.defaultExpiryDays])].sort((a, b) => a - b);
  const save = async (next: Partial<Settings['sharing']>) => {
    const saved = await send(() =>
      api.put<Settings>('/settings', { sharing: { ...sharing, ...next } }),
    );
    if (saved === undefined) return;
    setStored({ over: data, sharing: saved.sharing });
    reload();
  };
  return (
    <>
      <Problem error={error} />
      <Setting label={m.video_field_shared_links_last()}>
        <Select
          aria-label={m.video_field_shared_links_last()}
          value={String(sharing.defaultExpiryDays)}
          disabled={busy}
          onChange={(e) => void save({ defaultExpiryDays: Number(e.currentTarget.value) })}
          className="h-control w-full text-body"
        >
          {days.map((d) => (
            <option key={d} value={d}>
              {m.video_select_days({ count: d })}
            </option>
          ))}
        </Select>
      </Setting>
      <Setting label={m.video_field_who_may_share()}>
        <div className="flex flex-col gap-1.5">
          {ROLES.map((r) => (
            <Check
              key={r}
              checked={whoMay.has(r)}
              disabled={busy || r === 'owner' || !can(r, 'media.share')}
              label={ROLE_META[r].label}
              onChange={(on) =>
                void save({ whoMayShare: ROLES.filter((x) => (x === r ? on : whoMay.has(x))) })
              }
            />
          ))}
        </div>
      </Setting>
    </>
  );
}
