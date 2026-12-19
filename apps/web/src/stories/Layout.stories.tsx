// The frame every screen sits in: the page header over its grey sheet, a list with a pane beside
// it or laid over it, the sidebar with its search, and the whole shell around a page, on the demo
// fleet.
import type { Meta, StoryObj } from '@storybook/react-vite';
import { type ReactNode, useState } from 'react';
import { CONSOLE_NAV, useConsoleHits } from '@/app/frame';
import { ActivityLine } from '@/components/domain/ActivityLine';
import { IssueCard } from '@/components/domain/IssueCard';
import { MetaBadge } from '@/components/domain/MetaBadge';
import { PaneTitle } from '@/components/domain/PaneTitle';
import { StatCard } from '@/components/domain/StatCard';
import { Thread } from '@/components/domain/Thread';
import { UnitsField, type UnitsPick } from '@/components/domain/UnitsField';
import { FleetUnits } from '@/components/domain/vehicle-icon';
import { Activity, ClipStack, Flag, MessageSquare, Plus, Route, Video } from '@/components/icons';
import { AppShell } from '@/components/layout/AppShell';
import { Brand } from '@/components/layout/Brand';
import { CommandPalette } from '@/components/layout/CommandPalette';
import { Grid, Page, Section } from '@/components/layout/Page';
import { Sidebar } from '@/components/layout/Sidebar';
import { SplitView } from '@/components/layout/SplitView';
import { TopBar, UserMenu } from '@/components/layout/TopBar';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Panel } from '@/components/ui/panel';
import { LineTabs } from '@/components/ui/tabs';
import { CARD_META, eventName } from '@/domain/meta';
import { comments, events, me, unitGroups, units } from '@/mock/fixtures';
import { m } from '@/paraglide/messages.js';

const meta: Meta = { title: 'Layout/Frame', parameters: { layout: 'fullscreen' } };
export default meta;

/** The white frame the shell gives a screen, at the canvas's height. */
const Frame = ({ children }: { children: ReactNode }) => (
  <div className="-m-4 flex h-screen flex-col overflow-hidden bg-card">{children}</div>
);

const cards = events.slice(0, 8).map(({ event, vehicleName }) => (
  <IssueCard
    key={event.id}
    unit={{ name: vehicleName ?? event.ident, id: event.vehicleId }}
    at={event.occurredAt}
    corner={<MetaBadge map={CARD_META} value={event.reviewStatus} />}
    title={eventName(event.type)}
    href={`/events/${event.id}`}
    footer={<span className="truncate">{event.address}</span>}
    end={
      <span className="inline-flex items-center gap-1">
        <MessageSquare className="size-3.5" /> {event.comments}
      </span>
    }
  />
));

type PageArgs = {
  title: string;
  tabs: boolean;
  actions: boolean;
  filters: boolean;
  back: boolean;
  narrow: boolean;
};

function PageDemo({ title, tabs, actions, filters, back, narrow }: PageArgs) {
  const [tab, setTab] = useState<'board' | 'list'>('board');
  const [scope, setScope] = useState<UnitsPick>({ unitIds: [], groupIds: [] });
  return (
    <Page
      icon={ClipStack}
      title={title}
      back={back ? { to: '/', label: m.common_button_back() } : undefined}
      narrow={narrow}
      tabs={
        tabs ? (
          <LineTabs
            value={tab}
            onChange={setTab}
            tabs={[
              { key: 'board', label: m.events_select_board(), count: events.length },
              { key: 'list', label: m.common_term_list() },
            ]}
          />
        ) : undefined
      }
      actions={
        actions ? (
          <Button variant="primary" icon={<Plus />} className="ml-auto">
            {m.reports_menu_new()}
          </Button>
        ) : undefined
      }
      filters={
        filters ? (
          <UnitsField units={units} groups={unitGroups} value={scope} onChange={setScope} />
        ) : undefined
      }
    >
      <Grid cols={3}>
        <StatCard
          icon={<Route />}
          tone="info"
          label={m.common_term_distance()}
          value="1 284 km"
          delta={12}
          deltaSuffix="%"
        />
        <StatCard
          icon={<Activity />}
          tone="warning"
          label={m.common_term_events()}
          value={events.length}
          delta={-4}
        />
        <StatCard icon={<Video />} tone="accent" label={m.common_term_clip()} value="26" />
      </Grid>
      <Section title={m.common_term_tasks()}>
        <div className="grid grid-cards gap-3">{cards}</div>
      </Section>
    </Page>
  );
}

export const PageStory: StoryObj<PageArgs> = {
  name: 'Page',
  args: {
    title: m.common_term_tasks(),
    tabs: true,
    actions: true,
    filters: true,
    back: false,
    narrow: false,
  },
  render: (args) => (
    <Frame>
      <PageDemo {...args} />
    </Frame>
  ),
};

function SplitDemo({
  open,
  editor,
  overlay,
}: {
  open: boolean;
  editor: boolean;
  overlay: boolean;
}) {
  const [picked, setPicked] = useState<string | null>(open ? (events[0]?.event.id ?? null) : null);
  const row = events.find((e) => e.event.id === picked);
  const pane = row ? (
    <Panel
      title={
        <PaneTitle
          icon={Video}
          name={eventName(row.event.type)}
          unit={{
            name: row.vehicleName ?? row.event.ident,
            to: row.event.vehicleId ? `/units/${row.event.vehicleId}` : null,
          }}
        />
      }
      onClose={() => setPicked(null)}
      foldable={false}
    >
      <div className="p-3">
        <Thread
          comments={comments}
          you={me.name}
          mayWrite
          busy={false}
          onPost={async () => {}}
          head={
            <ActivityLine at={row.event.occurredAt} icon={Flag}>
              {m.events_text_activity_reported({ name: row.vehicleName ?? row.event.ident })}
            </ActivityLine>
          }
        />
      </div>
    </Panel>
  ) : null;
  return (
    <Frame>
      <Page icon={ClipStack} title={m.common_term_tasks()}>
        {editor ? (
          <SplitView editor aside={pane}>
            <Card className="grid gap-3 p-3">{cards}</Card>
          </SplitView>
        ) : (
          <SplitView overlay={overlay} storageKey="fs.split.story" aside={pane}>
            <div className="grid grid-cards gap-3">
              {events.slice(0, 8).map(({ event, vehicleName }) => (
                <IssueCard
                  key={event.id}
                  unit={{ name: vehicleName ?? event.ident, id: event.vehicleId }}
                  at={event.occurredAt}
                  title={eventName(event.type)}
                  onOpen={() => setPicked(event.id)}
                  selected={picked === event.id}
                  dimmed={picked !== null && picked !== event.id}
                />
              ))}
            </div>
          </SplitView>
        )}
      </Page>
    </Frame>
  );
}

// Overlay is how Tasks and the video library open a card: over the sheet, docked right.
export const Split: StoryObj<{ open: boolean; editor: boolean; overlay: boolean }> = {
  name: 'SplitView',
  args: { open: true, editor: false, overlay: true },
  render: (args) => <SplitDemo key={`${args.open}${args.editor}${args.overlay}`} {...args} />,
};

export const Shell: StoryObj = {
  name: 'AppShell',
  render: () => (
    <div className="-m-4 h-screen">
      <AppShell me={me} onSignOut={() => {}} onExitActing={() => {}}>
        <PageDemo title={m.common_term_tasks()} tabs actions filters back={false} narrow={false} />
      </AppShell>
    </div>
  ),
};

function SidebarDemo({ collapsed: start }: { collapsed: boolean }) {
  const [collapsed, setCollapsed] = useState(start);
  return (
    <FleetUnits.Provider value={units}>
      <div className="-m-4 flex h-screen bg-card">
        <Sidebar
          me={me}
          nav={CONSOLE_NAV}
          cards={null}
          card={null}
          collapsed={collapsed}
          onToggle={() => setCollapsed((c) => !c)}
          installName={m.shell_text_default_install_name()}
          onSignOut={() => {}}
        />
      </div>
    </FleetUnits.Provider>
  );
}

export const Side: StoryObj<{ collapsed: boolean }> = {
  name: 'Sidebar',
  args: { collapsed: false },
  render: (args) => <SidebarDemo key={String(args.collapsed)} {...args} />,
};

export const Top: StoryObj = {
  name: 'TopBar, Brand, UserMenu',
  globals: { viewport: { value: 'mobile2', isRotated: false } },
  render: () => (
    <div className="-m-4 space-y-4 bg-card">
      <TopBar installName={m.shell_text_default_install_name()} onMenu={() => {}} />
      <div className="flex items-center gap-4 px-3 pb-4">
        <span className="w-56">
          <Brand name={m.shell_text_default_install_name()} />
        </span>
        <span className="w-56">
          <UserMenu me={me} settings={CONSOLE_NAV.settings} onSignOut={() => {}} />
        </span>
        <span className="w-12">
          <UserMenu me={me} settings={CONSOLE_NAV.settings} onSignOut={() => {}} compact />
        </span>
      </div>
    </div>
  ),
};

export const Palette: StoryObj<{ collapsed: boolean }> = {
  name: 'CommandPalette',
  args: { collapsed: false },
  render: ({ collapsed }) => (
    <FleetUnits.Provider value={units}>
      <div className="w-60">
        <CommandPalette me={me} useHits={useConsoleHits} collapsed={collapsed} />
      </div>
    </FleetUnits.Provider>
  ),
  play: async ({ canvasElement }) => {
    canvasElement.querySelector<HTMLButtonElement>('button')?.click();
  },
};
