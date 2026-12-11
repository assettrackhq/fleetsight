// Pictures: a file with our controls over it, several cameras played as one, the first frames a
// card shows, a live tile and the recording pill. The clip is a generated test pattern kept beside
// these stories, since the demo fleet answers JSON but serves no files.
import type { Meta, StoryObj } from '@storybook/react-vite';
import { Frames } from '@/components/domain/Frames';
import { FilePlayer, Stream, SyncedClips } from '@/components/domain/Player';
import {
  RecordingChoice,
  RecordingEnded,
  RecordingTimer,
} from '@/components/domain/RecordingControls';
import type { Rec } from '@/components/domain/recording';
import { LiveTile } from '@/components/domain/tiles';
import { Card } from '@/components/ui/card';
import { back, MIN, media, units } from '@/mock/fixtures';
import { m } from '@/paraglide/messages.js';
import clip from './assets/sample.mp4';

const meta: Meta = { title: 'Parts/Video' };
export default meta;

const unit = units[0] ?? null;

type FileArgs = {
  label: string;
  controls: boolean;
  muted: boolean;
  stamped: boolean;
  broken: boolean;
};

export const File: StoryObj<FileArgs> = {
  name: 'FilePlayer',
  args: { label: 'Road', controls: true, muted: true, stamped: true, broken: false },
  render: ({ label, controls, muted, stamped, broken }) => (
    <div className="max-w-2xl">
      <FilePlayer
        key={String(broken)}
        src={broken ? '/v1/media/none/file' : clip}
        label={label}
        controls={controls}
        muted={muted}
        startedAt={stamped ? back(2 * 60 * MIN) : undefined}
      />
    </div>
  ),
};

export const Synced: StoryObj = {
  name: 'SyncedClips',
  render: () => (
    <div className="max-w-4xl">
      <SyncedClips
        parts={[
          { id: 'a', src: clip, startedAt: back(30 * MIN), label: 'Road' },
          { id: 'b', src: clip, startedAt: back(30 * MIN - 2000), label: 'Cabin' },
        ]}
      />
    </div>
  ),
};

export const FirstFrames: StoryObj<{ count: number }> = {
  name: 'Frames',
  args: { count: 2 },
  argTypes: { count: { control: { type: 'range', min: 0, max: 4 } } },
  render: ({ count }) => (
    <div className="w-72 overflow-hidden rounded-md border border-border">
      <Frames key={count} files={media.slice(0, count).map((f) => ({ id: f.id, kind: f.kind }))}>
        <span className="tabular-nums absolute right-2 bottom-1.5 text-caption font-medium text-white">
          0:35
        </span>
      </Frames>
    </div>
  ),
};

type TileArgs = { paused: boolean; compact: boolean; recording: boolean };

export const Tile: StoryObj<TileArgs> = {
  name: 'LiveTile',
  args: { paused: true, compact: false, recording: false },
  render: ({ paused, compact, recording }) => (
    <div className="grid max-w-3xl grid-cols-2 gap-2">
      <LiveTile
        tile={{ vehicleId: 'v1', channel: 1 }}
        unit={unit}
        paused={paused}
        compact={compact}
        recording={recording}
        onClose={() => {}}
      />
      <LiveTile
        tile={{ vehicleId: 'v6', channel: 1 }}
        unit={units[5] ?? null}
        paused
        compact={compact}
        onClose={() => {}}
      />
    </div>
  ),
};

export const Live: StoryObj<{ sd: boolean }> = {
  name: 'Stream (no camera behind it)',
  args: { sd: true },
  render: ({ sd }) => (
    <div className="max-w-2xl">
      <Stream
        url="/v1/live/v1/1/index.m3u8?q=sd"
        quality={{ sd, onToggle: () => {} }}
        className="aspect-video w-full bg-black"
      />
    </div>
  ),
};

/** A recording as the store keeps it; the buttons act on a key the store does not hold. */
function rec(over: Partial<Rec>): Rec {
  const now = Date.now();
  return {
    key: 999,
    id: 'r1',
    unitId: 'v1',
    unitName: unit?.name ?? '',
    startedAt: now - 20_000,
    liveAt: now - 18_000,
    channels: [1, 2],
    names: { 1: 'Road', 2: 'Cabin' },
    until: now + 42_000,
    timed: true,
    pausedAt: null,
    pausedMs: 0,
    left: null,
    endedAt: null,
    outcome: null,
    busy: false,
    problem: null,
    ...over,
  };
}

type RecArgs = { timed: boolean; paused: boolean };

export const Timer: StoryObj<RecArgs> = {
  name: 'RecordingTimer',
  args: { timed: true, paused: false },
  render: ({ timed, paused }) => (
    <div className="@container flex max-w-xl items-center gap-2">
      <RecordingTimer
        rec={rec({ timed, pausedAt: paused ? Date.now() : null, left: paused ? 42_000 : null })}
      />
      <RecordingChoice rec={rec({})} />
    </div>
  ),
};

export const Ended: StoryObj<{ outcome: 'none' | 'event' | 'library'; problem: boolean }> = {
  name: 'RecordingEnded',
  args: { outcome: 'none', problem: false },
  argTypes: { outcome: { control: 'select', options: ['none', 'event', 'library'] } },
  render: ({ outcome, problem }) => (
    <Card className="flex max-w-md flex-wrap p-3">
      <RecordingEnded
        rec={rec({
          endedAt: Date.now(),
          outcome:
            outcome === 'event'
              ? { at: 'event', eventId: 'e1' }
              : outcome === 'library'
                ? { at: 'library' }
                : null,
          problem: problem ? m.common_error_unreachable() : null,
        })}
      />
    </Card>
  ),
};
