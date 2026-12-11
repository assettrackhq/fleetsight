// An event's conversation: what happened on the rail, the comments under it and the box to write
// in. Posting here adds the comment to the thread, as the server's answer would.
import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import { ActivityLine } from '@/components/domain/ActivityLine';
import { Composer } from '@/components/domain/editor/Composer';
import { Rich } from '@/components/domain/editor/Rich';
import { Thread } from '@/components/domain/Thread';
import { Flag, UserRound, Video } from '@/components/icons';
import { Dot } from '@/components/ui/badge';
import { back, comments, HOUR, MIN, me } from '@/mock/fixtures';
import { m } from '@/paraglide/messages.js';

const meta: Meta = { title: 'Parts/Conversation' };
export default meta;

const SAMPLE =
  '**Lorry** pulled out of the side road.\n\n- Driver braked in time\n- Clip kept for the insurer\n\n> Nothing further from us.';

type ThreadArgs = { mayWrite: boolean; busy: boolean; empty: boolean };

function ThreadDemo({ mayWrite, busy, empty }: ThreadArgs) {
  const [list, setList] = useState<{ id: string; authorName: string; body: string; at: string }[]>(
    empty ? [] : comments,
  );
  return (
    <div className="max-w-xl">
      <Thread
        comments={list}
        you={me.name}
        mayWrite={mayWrite}
        busy={busy}
        onPost={async (body) =>
          setList((was) => [
            ...was,
            { id: `c${was.length + 1}`, authorName: me.name, body, at: new Date().toISOString() },
          ])
        }
        head={
          <ActivityLine at={back(3 * HOUR)} icon={Flag}>
            {m.events_text_activity_reported({ name: 'Van 3' })}
          </ActivityLine>
        }
      />
    </div>
  );
}

export const Conversation: StoryObj<ThreadArgs> = {
  name: 'Thread',
  args: { mayWrite: true, busy: false, empty: false },
  render: (args) => <ThreadDemo key={String(args.empty)} {...args} />,
};

export const Box: StoryObj<{ busy: boolean }> = {
  name: 'Composer',
  args: { busy: false },
  render: ({ busy }) => (
    <div className="max-w-xl">
      <Composer busy={busy} onPost={async () => {}} />
    </div>
  ),
};

export const NarrowBox: StoryObj<{ busy: boolean }> = {
  name: 'Composer in a narrow pane',
  args: { busy: false },
  render: ({ busy }) => (
    <div className="w-60">
      <Composer busy={busy} onPost={async () => {}} />
    </div>
  ),
};

export const Activity: StoryObj<{ danger: boolean }> = {
  name: 'ActivityLine',
  args: { danger: false },
  render: ({ danger }) => (
    <ol className="max-w-xl">
      <ActivityLine at={back(5 * HOUR)} icon={Flag}>
        {m.events_text_activity_reported({ name: 'Van 3' })}
      </ActivityLine>
      <ActivityLine at={back(3 * HOUR)} icon={UserRound}>
        {m.events_text_activity_assigned({ name: 'Alex Berg', person: 'Sam Lind' })}
      </ActivityLine>
      <ActivityLine at={back(2 * HOUR)} mark={<Dot tone="warning" />}>
        {m.events_text_activity_moved({ name: 'Sam Lind', state: m.labels_badge_card_in_review() })}
      </ActivityLine>
      <ActivityLine at={back(40 * MIN)} icon={Video} danger={danger}>
        {m.events_text_activity_recorded({ name: 'Sam Lind' })}
      </ActivityLine>
      <ActivityLine at={back(5 * MIN)}>
        {m.events_text_activity_moved({ name: 'Alex Berg', state: m.labels_badge_card_done() })}
      </ActivityLine>
    </ol>
  ),
};

export const Markdown: StoryObj<{ text: string }> = {
  name: 'Rich',
  args: { text: SAMPLE },
  argTypes: { text: { control: 'text' } },
  render: ({ text }) => (
    <div className="max-w-xl rounded-lg border border-border bg-card px-3 py-2.5">
      <Rich text={text} />
    </div>
  ),
};
