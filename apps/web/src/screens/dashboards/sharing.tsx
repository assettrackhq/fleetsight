// Handing a screen to somebody with no account: live or a snapshot, a password shown once,
// and the list of links an install has given out with the revoke button.

import { useState } from 'react';
import {
  api,
  type ScreenParameters,
  type ScreenShareLink,
  type ScreenShareMade,
  type ScreenShareMode,
  useSend,
} from '@/api';
import {
  ExpiryRow,
  SHARE_READY,
  SharedLinksSection,
  ShareFooter,
  ShareReady,
  useShareDays,
} from '@/components/domain/ShareLinks';
import { Row, Select } from '@/components/ui/field';
import { Modal } from '@/components/ui/modal';
import { Problem } from '@/components/ui/notice';
import { m } from '@/paraglide/messages.js';

export function ShareScreenDialog({
  screen,
  over,
  onClose,
  onMade,
}: {
  screen: { id: string; name: string } | null;
  /** The window and units the link is made over, so the recipient reads the question that was shared. */
  over: ScreenParameters;
  onClose: () => void;
  onMade?: () => void;
}) {
  const { days, setDays, reset } = useShareDays();
  const [mode, setMode] = useState<ScreenShareMode>('live');
  const [made, setMade] = useState<ScreenShareMade | null>(null);
  const { send, busy, error, clear } = useSend();

  async function make() {
    if (!screen) return;
    const answer = await send(() =>
      api.post<ScreenShareMade>(`/dashboards/${screen.id}/share`, {
        days: days ?? undefined,
        mode,
        ...over,
      }),
    );
    if (!answer) return;
    setMade(answer);
    onMade?.();
  }

  function close() {
    clear();
    setMade(null);
    reset();
    setMode('live');
    onClose();
  }

  return (
    <Modal
      open={screen !== null}
      onClose={close}
      title={made ? SHARE_READY.title : m.dashboards_dialog_share_title()}
      footer={
        <ShareFooter made={made !== null} busy={busy} onClose={close} onMake={() => void make()} />
      }
    >
      <Problem error={error} />
      {made ? (
        <ShareReady made={made} />
      ) : (
        <div className="grid gap-3">
          <Row label={m.dashboards_field_what_they_read()}>
            <Select
              value={mode}
              onChange={(e) => setMode(e.currentTarget.value === 'snapshot' ? 'snapshot' : 'live')}
            >
              <option value="live">{m.dashboards_select_live()}</option>
              <option value="snapshot">{m.dashboards_select_snapshot()}</option>
            </Select>
          </Row>
          {days === null ? null : <ExpiryRow days={days} onDays={setDays} />}
        </div>
      )}
    </Modal>
  );
}

export function SharedScreens() {
  return (
    <SharedLinksSection<ScreenShareLink>
      path="/dashboards/shares"
      name={(link) => link.name}
      lead={(link) =>
        link.mode === 'snapshot' ? m.dashboards_badge_snapshot() : m.common_badge_live()
      }
    />
  );
}
