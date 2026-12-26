// The parts lists and panes share: the columns every table opens with, one message as the device
// sent it, and the pieces of a share dialog with the links already given out.

import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import type { ShareLink } from '@/api';
import { limits } from '@/app/limits';
import {
  addressColumn,
  byColumn,
  detailsColumn,
  stateColumn,
  timeColumn,
  typeColumn,
  unitColumn,
} from '@/components/domain/columns';
import { MessageDetails } from '@/components/domain/MessageDetails';
import { MetaBadge } from '@/components/domain/MetaBadge';
import {
  ExpiryRow,
  SharedLinksSection,
  ShareFooter,
  ShareReady,
} from '@/components/domain/ShareLinks';
import { FlatHost } from '@/components/layout/ContentContext';
import { Card } from '@/components/ui/card';
import { DataTable } from '@/components/ui/table';
import { CARD_META, eventName } from '@/domain/meta';
import { speed } from '@/format';
import { DAY, events, units, users, ymd } from '@/mock/fixtures';
import { unit as made } from '@/mock/fixtures/units';
import { messagesFor } from '@/mock/query';
import { m } from '@/paraglide/messages.js';
import { EVENTS } from '@/screens/monitoring/badges';
import { Worklist } from '@/screens/monitoring/Worklist';

const meta: Meta = { title: 'Parts/Lists' };
export default meta;

type EventRow = (typeof events)[number] & { id: string };
const ROWS: EventRow[] = events.slice(0, 8).map((r) => ({ ...r, id: r.event.id }));
const COLUMNS = [
  timeColumn<EventRow>((r) => r.event.occurredAt),
  unitColumn<EventRow>((r) => r.vehicleName ?? r.event.ident),
  typeColumn<EventRow>((r) => eventName(r.event.type)),
  addressColumn<EventRow>((r) => r.event.address),
  detailsColumn<EventRow>((r) => speed(r.event.position.speed)),
  stateColumn<EventRow>((r) => <MetaBadge map={CARD_META} value={r.event.reviewStatus} />),
  byColumn<EventRow>((r) => users.find((u) => u.id === r.event.assigneeId)?.name),
];

/** The same table inside the Settings window: rows carry an inset tint and a trailing chevron. */
export const SettingsTable: StoryObj = {
  name: 'Table in the Settings window',
  render: () => (
    <div className="bg-card p-4">
      <FlatHost.Provider value>
        <Card className="overflow-hidden p-0">
          <DataTable rows={ROWS} columns={COLUMNS} active={ROWS[0]?.id} onRowClick={() => {}} />
        </Card>
      </FlatHost.Provider>
    </div>
  ),
};

export const Columns: StoryObj<{ loading: boolean; empty: boolean }> = {
  name: 'columns',
  args: { loading: false, empty: false },
  render: ({ loading, empty }) => (
    <Card className="max-w-5xl overflow-hidden p-0">
      <DataTable
        rows={loading ? undefined : empty ? [] : ROWS}
        loading={loading}
        columns={COLUMNS}
      />
    </Card>
  ),
};

const unit = units[0];
const day = ymd(DAY);
const sent = unit ? messagesFor(unit, `${day}T00:00:00.000Z`, `${day}T23:59:59.999Z`).messages : [];

export const Message: StoryObj<{ index: number }> = {
  name: 'MessageDetails',
  args: { index: 11 },
  argTypes: { index: { control: { type: 'range', min: 0, max: Math.max(0, sent.length - 1) } } },
  render: ({ index }) =>
    unit && sent[index] ? (
      <Card className="max-w-md overflow-hidden p-0">
        <MessageDetails key={index} unit={unit} at={sent[index].timestamp} />
      </Card>
    ) : (
      <span />
    ),
};

const UNITS = [
  made('v1', 'Van 1', 'ABC 101', 'moving', {}),
  made('v2', 'Tracker 2', 'ABC 102', 'stopped', { cameraChannels: null, channels: [] }),
  made('v3', 'Truck 3', 'ABC 103', 'idle', { icon: 'truck', openEvents: 3 }),
];

/** Monitoring's list: a unit with a camera, one without, and one with open tasks. */
export const UnitList: StoryObj<{ openTasks: number; empty: boolean }> = {
  name: 'Worklist',
  args: { openTasks: 3, empty: false },
  render: ({ openTasks, empty }) => (
    <div className="@container h-80 max-w-5xl">
      <Worklist
        units={
          empty ? [] : UNITS.map((u) => (u.openEvents > 0 ? { ...u, openEvents: openTasks } : u))
        }
        chosen={null}
        onPick={() => {}}
        lines={{ chips: [EVENTS], readings: null, error: null, onSensor: () => {} }}
      />
    </div>
  ),
};

function ShareDemo({ made, busy }: { made: boolean; busy: boolean }) {
  const [days, setDays] = useState(() => limits().shareDefaultDays);
  const [until, setUntil] = useState<string | null>(null);
  return (
    <Card className="max-w-md space-y-4 p-4">
      {made ? (
        <ShareReady
          made={{
            url: `${location.origin}/s/4f9c2a`,
            password: 'tern-lamp-42',
            expiresAt: new Date(Date.now() + days * 86_400_000).toISOString(),
          }}
        />
      ) : (
        <ExpiryRow days={days} onDays={setDays} until={until} onUntil={setUntil} />
      )}
      <div className="flex justify-end gap-2">
        <ShareFooter made={made} busy={busy} onClose={() => {}} onMake={() => {}} />
      </div>
    </Card>
  );
}

export const Share: StoryObj<{ made: boolean; busy: boolean }> = {
  name: 'ExpiryRow, ShareReady, ShareFooter',
  args: { made: false, busy: false },
  render: (args) => <ShareDemo {...args} />,
};

export const Given: StoryObj<{ titled: boolean }> = {
  name: 'SharedLinksSection',
  args: { titled: true },
  render: ({ titled }) => (
    <div className="max-w-4xl">
      <SharedLinksSection<ShareLink>
        title={titled ? m.common_term_shared_links() : undefined}
        path="/media/shares"
        name={(link) => link.mediaName}
      />
    </div>
  ),
};
