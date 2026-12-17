// What can be done to a story, the same from its card, its row and its open panel: each entry is
// there only when the role may do it, and the dialogs they open come with them.
import { type ReactNode, useState } from 'react';
import { can } from '@/access';
import { api, type Me, type Media, type Unit, useSend } from '@/api';
import { filesOf, heldOf, storyStatus, storyTitle } from '@/components/domain/story-media';
import { ArrowDownToLine, ClipStack, Lock, LockOpen, Pencil, Share } from '@/components/icons';
import { Button, buttonStyles } from '@/components/ui/button';
import { Input } from '@/components/ui/field';
import { deleteItem, type MenuItem, MoreMenu } from '@/components/ui/menu';
import { Confirm, Modal } from '@/components/ui/modal';
import { Problem } from '@/components/ui/notice';
import { m } from '@/paraglide/messages.js';
import { ShareStory, shareable } from './sharing';

type Entries = {
  share: MenuItem | null;
  rename: MenuItem | null;
  event: MenuItem | null;
  lock: MenuItem | null;
  drop: MenuItem | null;
};

export function useStoryActions({
  item,
  unit,
  me,
  onChanged,
  onDeleted,
}: {
  item: Media;
  unit: Unit | null;
  me: Me;
  onChanged: () => void;
  onDeleted?: () => void;
}): Entries & { busy: boolean; error: string | null; clear: () => void; dialogs: ReactNode } {
  const { send, busy, error, clear } = useSend();
  const [open, setOpen] = useState<'share' | 'rename' | 'drop' | null>(null);
  const close = () => setOpen(null);

  async function makeEvent() {
    if ((await send(() => api.post(`/media/${item.id}/event`, {}))) !== undefined) onChanged();
  }

  /** Locks every file of the story against retention, or unlocks them; one press, no questions. */
  async function lock() {
    const ids = filesOf(item).map((f) => f.id);
    const done = await send(() =>
      api.post(heldOf(item) ? '/media/release' : '/media/hold', { ids }),
    );
    if (done !== undefined) onChanged();
  }

  async function drop() {
    const gone = await send(() => api.del(`/media/${item.id}`));
    close();
    if (gone === undefined) return;
    onDeleted?.();
    onChanged();
  }

  const held = heldOf(item);
  const entries: Entries = {
    share:
      can(me, 'media.share') && shareable(item).length > 0
        ? { label: m.common_button_share(), icon: <Share />, onSelect: () => setOpen('share') }
        : null,
    rename: can(me, 'card.write')
      ? { label: m.video_menu_rename(), icon: <Pencil />, onSelect: () => setOpen('rename') }
      : null,
    // In the menu and not on show: an event goes to the review board, so one made by a stray
    // press is work for somebody.
    event:
      !item.eventId && can(me, 'video.record')
        ? {
            label: m.video_menu_make_event(),
            icon: <ClipStack />,
            onSelect: () => void makeEvent(),
            disabled: busy,
          }
        : null,
    lock: can(me, 'media.hold')
      ? {
          label: held ? m.video_menu_unlock() : m.video_menu_lock(),
          icon: held ? <LockOpen /> : <Lock />,
          onSelect: () => void lock(),
          disabled: busy,
        }
      : null,
    drop: can(me, 'media.delete') ? deleteItem(() => setOpen('drop')) : null,
  };

  const dialogs = (
    <>
      <ShareStory
        story={open === 'share' ? item : null}
        unit={unit}
        onClose={close}
        onMade={onChanged}
      />
      {open === 'rename' ? (
        <Rename
          item={item}
          onClose={close}
          onSaved={() => {
            close();
            onChanged();
          }}
        />
      ) : null}
      <Confirm
        open={open === 'drop'}
        onClose={close}
        onConfirm={() => void drop()}
        title={m.video_dialog_delete_title()}
        verb={m.common_button_delete()}
        danger
        busy={busy}
      />
    </>
  );
  return { ...entries, busy, error, clear, dialogs };
}

function Rename({
  item,
  onClose,
  onSaved,
}: {
  item: Media;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { send, busy, error } = useSend();
  const [draft, setDraft] = useState(item.title ?? '');
  async function save() {
    if (draft.trim() === (item.title ?? '')) return onClose();
    if ((await send(() => api.patch(`/media/${item.id}`, { title: draft }))) !== undefined)
      onSaved();
  }
  return (
    <Modal
      open
      onClose={onClose}
      title={m.video_dialog_rename_title()}
      hint={m.video_dialog_rename_hint()}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {m.common_button_cancel()}
          </Button>
          <Button type="submit" form={`rename-${item.id}`} variant="primary" disabled={busy}>
            {busy ? m.video_button_saving() : m.common_button_save()}
          </Button>
        </>
      }
    >
      <form
        id={`rename-${item.id}`}
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
        className="space-y-3"
      >
        <Problem error={error} />
        <Input
          autoFocus
          aria-label={m.common_term_name()}
          value={draft}
          maxLength={80}
          placeholder={storyTitle({ ...item, title: null })}
          onChange={(e) => setDraft(e.currentTarget.value)}
        />
      </form>
    </Modal>
  );
}

/** Download on show, everything else behind the ⋯: what a card and a row of the library carry. */
export function StoryActions({
  item,
  unit,
  me,
  onChanged,
}: {
  item: Media;
  unit: Unit | null;
  me: Me;
  onChanged: () => void;
}) {
  const actions = useStoryActions({ item, unit, me, onChanged });
  if (storyStatus(item) === 'gone') return null;
  const files = filesOf(item);
  const items = [actions.share, actions.rename, actions.event, actions.lock, actions.drop].filter(
    (x): x is MenuItem => x !== null,
  );
  return (
    // A row opens on a click or Enter, and the menu and dialogs are its children in React's tree
    // even where the DOM puts them elsewhere: neither may reach the row.
    // biome-ignore lint/a11y/noStaticElementInteractions: only stops events from the controls inside
    <span
      className="ml-auto flex shrink-0 items-center gap-0.5"
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
    >
      {/* One file comes as it is; a story of several as one zip of every camera with its index. */}
      {can(me, 'media.download') ? (
        <a
          href={
            files.length === 1
              ? `/v1/media/${item.id}/file?download=1`
              : `/v1/media/${item.id}/package`
          }
          aria-label={m.common_button_download()}
          title={m.common_button_download()}
          className={buttonStyles('ghost', 'icon')}
        >
          <ArrowDownToLine className="size-4" />
        </a>
      ) : null}
      <MoreMenu items={items} label={m.video_tip_story_actions()} />
      {actions.dialogs}
      <Modal
        open={actions.error !== null}
        onClose={actions.clear}
        title={m.video_dialog_failed_title()}
      >
        <p className="text-body text-muted-foreground">{actions.error}</p>
      </Modal>
    </span>
  );
}
