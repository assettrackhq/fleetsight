// The fleet's cards on the demo fleet's own data: an event as the board draws it, a metric, a
// widget on its grid, the badge any status goes through and a pane's title line.
import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import { IssueCard, IssueSkeletons } from '@/components/domain/IssueCard';
import { MetaBadge } from '@/components/domain/MetaBadge';
import { PaneTitle } from '@/components/domain/PaneTitle';
import { StatCard } from '@/components/domain/StatCard';
import { GridCells, WidgetFrame } from '@/components/domain/Widget';
import { Activity, MessageSquare, Route, Video } from '@/components/icons';
import { Button } from '@/components/ui/button';
import type { Tone } from '@/components/ui/tone';
import { CARD_META, eventName, SD_META, UNIT_META } from '@/domain/meta';
import { dist } from '@/format';
import { events, units } from '@/mock/fixtures';
import { m } from '@/paraglide/messages.js';

const meta: Meta = { title: 'Parts/Cards' };
export default meta;

const row = events[1] ?? events[0];
const event = row?.event;

type CardArgs = {
  title: string;
  selected: boolean;
  dimmed: boolean;
  board: boolean;
  frames: boolean;
  opens: boolean;
};

export const Issue: StoryObj<CardArgs> = {
  name: 'IssueCard',
  args: {
    title: eventName(event?.type ?? 'overspeed'),
    selected: false,
    dimmed: false,
    board: false,
    frames: false,
    opens: true,
  },
  render: ({ title, selected, dimmed, board, frames, opens }) => (
    <div className="w-72">
      <IssueCard
        frames={frames ? (row?.clipIds ?? []).map((id) => ({ id, kind: 'clip' })) : undefined}
        overlay={
          frames ? (
            <span className="tabular-nums absolute right-2 bottom-1.5 text-caption font-medium text-white">
              0:35
            </span>
          ) : null
        }
        unit={{ name: row?.vehicleName ?? '', id: event?.vehicleId }}
        at={event?.occurredAt ?? new Date().toISOString()}
        corner={<MetaBadge map={CARD_META} value={event?.reviewStatus ?? 'new'} />}
        title={title}
        href={opens ? `/events/${event?.id}` : undefined}
        footer={<span className="truncate">{event?.address}</span>}
        end={
          <span className="inline-flex items-center gap-1" title={m.common_term_comments()}>
            <MessageSquare className="size-3.5" /> {event?.comments ?? 0}
          </span>
        }
        board={board}
        selected={selected}
        dimmed={dimmed}
      />
    </div>
  ),
};

export const IssueGrid: StoryObj = {
  name: 'IssueCard on the board',
  render: () => (
    <div className="grid max-w-5xl grid-cards gap-3">
      {events.slice(0, 6).map(({ event: one, vehicleName, clipIds }, i) => (
        <IssueCard
          key={one.id}
          frames={i % 2 ? clipIds.map((id) => ({ id, kind: 'clip' })) : undefined}
          unit={{ name: vehicleName ?? one.ident, id: one.vehicleId }}
          at={one.occurredAt}
          corner={<MetaBadge map={CARD_META} value={one.reviewStatus} />}
          title={eventName(one.type)}
          href={`/events/${one.id}`}
          footer={<span className="truncate">{one.address}</span>}
          selected={i === 2}
          dimmed={i === 5}
        />
      ))}
      <IssueSkeletons n={2} frames />
    </div>
  ),
};

export const Skeletons: StoryObj<{ n: number; frames: boolean }> = {
  name: 'IssueSkeletons',
  args: { n: 3, frames: true },
  render: ({ n, frames }) => (
    <div className="grid max-w-4xl grid-cards gap-3">
      <IssueSkeletons n={n} frames={frames} />
    </div>
  ),
};

type StatArgs = {
  label: string;
  value: string;
  tone: Tone;
  delta: number;
  loading: boolean;
  action: boolean;
};

export const Stat: StoryObj<StatArgs> = {
  name: 'StatCard',
  args: {
    label: m.common_term_distance(),
    value: dist(1284, 0),
    tone: 'info',
    delta: 12,
    loading: false,
    action: false,
  },
  argTypes: {
    tone: {
      control: 'select',
      options: ['neutral', 'info', 'success', 'warning', 'danger', 'accent'],
    },
  },
  render: ({ label, value, tone, delta, loading, action }) => (
    <div className="grid max-w-4xl grid-cols-3 gap-3">
      <StatCard
        icon={<Route />}
        tone={tone}
        label={label}
        value={value}
        delta={delta}
        deltaSuffix="%"
        loading={loading}
        action={
          action ? (
            <Button size="sm" variant="ghost">
              {m.common_button_show()}
            </Button>
          ) : undefined
        }
      />
      <StatCard
        icon={<Activity />}
        tone="warning"
        label={m.common_term_events()}
        value={events.length}
        delta={-4}
      />
      <StatCard icon={<Video />} tone="accent" label={m.common_term_clip()} value="26" />
    </div>
  ),
};

type WidgetArgs = { title: string; editing: boolean; selected: boolean; flush: boolean };

function WidgetDemo({ title, editing, selected, flush }: WidgetArgs) {
  const [picked, setPicked] = useState<number | null>(selected ? 0 : null);
  const shown = selected ? (picked ?? 0) : picked;
  return (
    <div className="relative grid max-w-4xl grid-cols-3 gap-3 [grid-auto-rows:120px]">
      {editing ? <GridCells rows={3} rowHeight={120} columns={3} /> : null}
      <WidgetFrame
        title={title}
        editing={editing}
        selected={shown === 0}
        onSelect={() => setPicked(0)}
        flush={flush}
        className="col-span-2"
      >
        <span className="text-stat font-semibold tabular-nums">1 284 km</span>
      </WidgetFrame>
      <WidgetFrame
        title={m.common_term_status()}
        editing={editing}
        selected={shown === 1}
        onSelect={() => setPicked(1)}
        flush={flush}
      >
        <div className="flex flex-wrap gap-1">
          {units.map((u) => (
            <MetaBadge key={u.id} map={UNIT_META} value={u.status} />
          ))}
        </div>
      </WidgetFrame>
      <WidgetFrame
        title={m.common_term_sd_card()}
        editing={editing}
        selected={shown === 2}
        onSelect={() => setPicked(2)}
        flush
        className="col-span-3 row-span-2"
      >
        <ul className="divide-y divide-border text-body">
          {units.map((u) => (
            <li key={u.id} className="flex items-center justify-between px-3 py-1.5">
              {u.name} <MetaBadge map={SD_META} value={u.cameraSd} />
            </li>
          ))}
        </ul>
      </WidgetFrame>
    </div>
  );
}

export const Widget: StoryObj<WidgetArgs> = {
  name: 'WidgetFrame and GridCells',
  args: { title: m.common_term_distance(), editing: false, selected: false, flush: false },
  render: (args) => <WidgetDemo key={String(args.selected)} {...args} />,
};

export const Badges: StoryObj = {
  name: 'MetaBadge',
  render: () => (
    <div className="space-y-3">
      {Object.entries({ CARD_META, UNIT_META, SD_META }).map(([name, map]) => (
        <div key={name} className="flex flex-wrap gap-2">
          {Object.keys(map).map((value) => (
            <MetaBadge
              key={value}
              map={map as Record<string, { label: string; tone: Tone }>}
              value={value}
            />
          ))}
        </div>
      ))}
      <div className="flex gap-2">
        <MetaBadge
          map={UNIT_META as Record<string, { label: string; tone: Tone }>}
          value="drifted"
        />
        <MetaBadge map={UNIT_META as Record<string, { label: string; tone: Tone }>} value="" />
      </div>
    </div>
  ),
};

export const Title: StoryObj<{ linked: boolean; icon: boolean }> = {
  name: 'PaneTitle',
  args: { linked: true, icon: true },
  render: ({ linked, icon }) => (
    <div className="w-96 rounded-md border border-border bg-card px-3 py-2 text-body font-semibold">
      <PaneTitle
        icon={icon ? Video : null}
        name={m.common_term_footage()}
        unit={{ name: units[0]?.name ?? '', to: linked ? `/units/${units[0]?.id}` : null }}
      />
    </div>
  ),
};
