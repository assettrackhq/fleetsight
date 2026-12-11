// Making a share link, and the list of live links with the revoke button.
// The password is shown once, here, because the server never stores it in the clear.

import { useState } from 'react';
import { api, type ShareLink, type ShareMade, useSend } from '@/api';
import { limits } from '@/app/limits';
import {
  ExpiryRow,
  SHARE_READY,
  SharedLinksSection,
  ShareFooter,
  ShareReady,
} from '@/components/domain/ShareLinks';
import { Check } from '@/components/ui/field';
import { Modal } from '@/components/ui/modal';
import { Problem } from '@/components/ui/notice';
import { m } from '@/paraglide/messages.js';

/** What a link may carry besides the file in its path: other cameras of the story, map, sensors. */
export type ShareChoice = { files: { id: string; label: string }[] };

export function ShareDialog({
  item,
  choice,
  onClose,
  onMade,
}: {
  /** The file the link is made on: the story's first, or the one file. */
  item: { id: string } | null;
  /** A story's cameras to pick from; absent, the link opens the one file alone. */
  choice?: ShareChoice;
  onClose: () => void;
  onMade: () => void;
}) {
  const [days, setDays] = useState(() => limits().shareDefaultDays);
  const [until, setUntil] = useState<string | null>(null);
  const [off, setOff] = useState<string[]>([]);
  const [map, setMap] = useState(true);
  const [sensors, setSensors] = useState(true);
  const [made, setMade] = useState<ShareMade | null>(null);
  const { send, busy, error } = useSend();
  const ids = (choice?.files ?? []).map((f) => f.id).filter((id) => !off.includes(id));

  async function make() {
    if (!item) return;
    const when = until ? { until } : { days };
    const body = choice ? { ...when, ids, map, sensors } : when;
    const answer = await send(() => api.post<ShareMade>(`/media/${item.id}/share`, body));
    if (answer) setMade(answer);
    onMade();
  }

  function close() {
    setMade(null);
    setDays(limits().shareDefaultDays);
    setUntil(null);
    setOff([]);
    onClose();
  }

  return (
    <Modal
      open={item !== null}
      onClose={close}
      title={made ? SHARE_READY.title : m.common_button_share()}
      footer={
        <ShareFooter
          made={made !== null}
          busy={busy || (choice !== undefined && ids.length === 0)}
          onClose={close}
          onMake={() => void make()}
        />
      }
    >
      <Problem error={error} />
      {made ? (
        <ShareReady made={made} />
      ) : (
        <div className="space-y-4">
          {choice ? (
            <div className="flex flex-wrap gap-x-5 gap-y-2">
              {choice.files.map((f) => (
                <Check
                  key={f.id}
                  label={f.label}
                  checked={!off.includes(f.id)}
                  onChange={(on) => setOff(on ? off.filter((x) => x !== f.id) : [...off, f.id])}
                />
              ))}
              <Check label={m.common_term_map()} checked={map} onChange={setMap} />
              <Check label={m.common_term_sensors()} checked={sensors} onChange={setSensors} />
            </div>
          ) : null}
          <ExpiryRow days={days} onDays={setDays} until={until} onUntil={setUntil} />
        </div>
      )}
    </Modal>
  );
}

export function SharedLinks() {
  return (
    <SharedLinksSection<ShareLink>
      title={m.common_term_shared_links()}
      path="/media/shares"
      name={(link) => link.mediaName}
    />
  );
}
