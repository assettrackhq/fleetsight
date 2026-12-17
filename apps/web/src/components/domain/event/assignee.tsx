import * as Popover from '@radix-ui/react-popover';
import { type ComponentPropsWithRef, useState } from 'react';
import { api, type EventRow, type People, useSend } from '@/api';
import { Check, UserRound } from '@/components/icons';
import { buttonStyles } from '@/components/ui/button';
import { ChipButton, InfoChip } from '@/components/ui/chip';
import { SearchField } from '@/components/ui/field';
import { useLayer } from '@/components/ui/field/shared';
import { MENU_ROW } from '@/components/ui/menu';
import { Problem } from '@/components/ui/notice';
import { initials } from '@/format';
import { m } from '@/paraglide/messages.js';

/** Who has the event: their initials, or an empty circle; a click picks someone, as on GitHub. */
export function Assignee({
  event,
  people,
  mayWrite,
  onChanged,
  chip = false,
  button = false,
}: {
  event: Pick<EventRow['event'], 'id' | 'assigneeId'>;
  people: People | null;
  mayWrite: boolean;
  onChanged: () => void;
  /** As a chip with the name, in an event's row of chips, instead of the card's circle. */
  chip?: boolean;
  /** As a full-size button naming the action, for the page's main controls. */
  button?: boolean;
}) {
  const layer = useLayer();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const { send, busy, error, clear } = useSend();
  const who = people?.users.find((u) => u.id === event.assigneeId);
  if (!mayWrite) return <ReadOnly who={who} chip={chip} button={button} />;
  const needle = text.trim().toLowerCase();
  const shown = (people?.users ?? []).filter((u) =>
    `${u.name} ${u.email}`.toLowerCase().includes(needle),
  );
  function close() {
    setOpen(false);
    setText('');
    clear();
  }
  function change(next: boolean) {
    if (next) setOpen(true);
    else close();
  }
  async function assign(id: string | null, undoable = true) {
    const back = event.assigneeId;
    const name = people?.users.find((u) => u.id === id)?.name;
    const saved = await send(
      () => api.post(`/events/${event.id}/review`, { assigneeId: id }),
      undoable
        ? name
          ? m.events_receipt_assigned({ name })
          : m.events_receipt_unassigned()
        : undefined,
      () => void assign(back, false),
    );
    if (!saved) return;
    close();
    onChanged();
  }
  return (
    <Popover.Root open={open} onOpenChange={change}>
      <Popover.Trigger asChild>
        <TriggerButton who={who} busy={busy} chip={chip} button={button} />
      </Popover.Trigger>
      <Popover.Portal container={layer}>
        <Popover.Content
          align={chip || button ? 'start' : 'end'}
          sideOffset={4}
          className="z-50 w-64 rounded-md border border-border bg-card p-1 shadow-pop"
        >
          <SearchField
            autoFocus
            placeholder={m.events_field_filter_people()}
            value={text}
            onChange={(e) => setText(e.currentTarget.value)}
            className="m-1"
          />
          <button type="button" className={MENU_ROW} onClick={() => void assign(null)}>
            {mark(!who)} {m.events_select_nobody()}
          </button>
          {shown.map((u) => (
            <button type="button" key={u.id} className={MENU_ROW} onClick={() => void assign(u.id)}>
              {mark(u.id === who?.id)}
              <span className="truncate">{u.name}</span>
              <span className="ml-auto truncate text-label text-muted-foreground">{u.email}</span>
            </button>
          ))}
          {error ? (
            <div className="px-2 py-1">
              <Problem error={error} />
            </div>
          ) : null}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

type Person = People['users'][number];

function Face({ who }: { who: Person | undefined }) {
  if (!who) return <UserRound className="size-4" />;
  return (
    <span className="grid size-6 place-items-center rounded-full bg-muted text-micro font-semibold text-foreground">
      {initials(who.name)}
    </span>
  );
}

function Named({ who }: { who: Person | undefined }) {
  return (
    <>
      <UserRound /> {who?.name ?? m.events_select_nobody()}
    </>
  );
}

function ReadOnly({
  who,
  chip,
  button,
}: {
  who: Person | undefined;
  chip: boolean;
  button: boolean;
}) {
  if (button) return null;
  if (chip)
    return (
      <InfoChip title={m.events_tip_assigned_to()}>
        <Named who={who} />
      </InfoChip>
    );
  return who ? (
    <span title={who.name}>
      <Face who={who} />
    </span>
  ) : null;
}

// Radix hands the trigger its props and ref through asChild, so the button forwards both.
function TriggerButton({
  who,
  busy,
  chip,
  button,
  ...rest
}: {
  who: Person | undefined;
  busy: boolean;
  chip: boolean;
  button: boolean;
} & ComponentPropsWithRef<'button'>) {
  if (button)
    return (
      <button {...rest} type="button" disabled={busy} className={buttonStyles('outline', 'md')}>
        <UserRound className="size-4" />{' '}
        {who ? m.events_button_reassign() : m.events_button_assign()}
      </button>
    );
  if (chip)
    return (
      <ChipButton {...rest} disabled={busy} title={m.events_tip_assigned_to()}>
        <Named who={who} />
      </ChipButton>
    );
  return (
    <button
      {...rest}
      type="button"
      disabled={busy}
      aria-label={
        who ? m.events_tip_assigned_to_name({ name: who.name }) : m.events_button_assign()
      }
      title={who ? who.name : m.events_button_assign()}
      className="grid size-6 place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
    >
      <Face who={who} />
    </button>
  );
}

const mark = (on: boolean) =>
  on ? <Check className="text-accent!" /> : <span className="size-4 shrink-0" />;
