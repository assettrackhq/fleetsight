// The surfaces a screen is built from: the floating pane and its sections, the scroll box, and
// the card parts the Kit page does not show.
import type { Meta, StoryObj } from '@storybook/react-vite';
import { Download, Share2 } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Card, CardHead, Fact } from '@/components/ui/card';
import { MoreMenu } from '@/components/ui/menu';
import { Panel, PaneSection } from '@/components/ui/panel';
import { ScrollArea } from '@/components/ui/scroll';
import { dist, speed } from '@/format';
import { m } from '@/paraglide/messages.js';

const meta: Meta = { title: 'Kit/Panels' };
export default meta;

const FACTS = [
  [m.common_term_plate(), 'ABC 123'],
  [m.common_term_odometer(), dist(48_210, 0)],
  [m.common_term_speed(), speed(54)],
  [m.common_term_last_seen(), '2 min ago'],
  [m.common_term_satellites(), '11'],
  [m.common_term_altitude(), '38 m'],
];

const EVENTS = Array.from({ length: 24 }, (_, i) => ({
  id: String(i),
  unit: ['Van 12', 'Truck 4', 'Van 7', 'Car 2'][i % 4],
  at: `${String(8 + (i % 10)).padStart(2, '0')}:${String((i * 7) % 60).padStart(2, '0')}`,
}));

type PanelArgs = {
  title: string;
  foldable: boolean;
  scroll: boolean;
  closable: boolean;
  actions: boolean;
  footer: boolean;
  sectionOpen: boolean;
  count: number;
};

export const Pane: StoryObj<PanelArgs> = {
  name: 'Panel and PaneSection',
  args: {
    title: 'Van 12',
    foldable: true,
    scroll: true,
    closable: true,
    actions: true,
    footer: true,
    sectionOpen: true,
    count: 24,
  },
  render: (a) => (
    // Panes measure their width off the monitoring area, an @container; this one is a desktop's.
    <div className="@container h-[640px] w-[1200px]">
      <Panel
        key={`${a.foldable}${a.sectionOpen}`}
        title={a.title}
        foldable={a.foldable}
        scroll={a.scroll}
        onClose={a.closable ? () => {} : undefined}
        actions={
          a.actions ? (
            <Button variant="ghost" size="icon" aria-label={m.common_button_share()}>
              <Share2 className="size-4" />
            </Button>
          ) : undefined
        }
        menu={
          <MoreMenu
            items={[{ label: m.common_button_download(), icon: <Download />, onSelect: () => {} }]}
          />
        }
        footer={
          a.footer ? (
            <Button variant="accent" className="w-full">
              {m.common_button_save()}
            </Button>
          ) : undefined
        }
      >
        <PaneSection title={m.common_term_details()} open={a.sectionOpen}>
          <dl className="text-body">
            {FACTS.map(([label, value]) => (
              <Fact key={label} label={label} value={value} />
            ))}
          </dl>
        </PaneSection>
        <PaneSection title={m.common_term_events()} count={a.count} open={a.sectionOpen}>
          <ul className="text-body">
            {EVENTS.slice(0, a.count).map((e) => (
              <li key={e.id} className="flex justify-between px-4 py-2">
                <span>{e.unit}</span>
                <span className="tabular-nums text-muted-foreground">{e.at}</span>
              </li>
            ))}
          </ul>
        </PaneSection>
        <PaneSection title={m.common_term_comments()} count={0} open={false}>
          <p className="px-4 py-3 text-body text-muted-foreground">
            {m.common_empty_nothing_in_period()}
          </p>
        </PaneSection>
      </Panel>
    </div>
  ),
};

type ScrollArgs = { height: number; rows: number };

export const Scroll: StoryObj<ScrollArgs> = {
  name: 'ScrollArea',
  args: { height: 240, rows: 24 },
  argTypes: {
    height: { control: { type: 'range', min: 120, max: 600, step: 20 } },
    rows: { control: { type: 'range', min: 1, max: 24 } },
  },
  render: (a) => (
    <Card className="flex w-72 flex-col overflow-hidden">
      <CardHead title={m.common_term_events()} />
      <div style={{ height: a.height }} className="flex flex-col">
        <ScrollArea className="flex-1">
          <ul className="text-body">
            {EVENTS.slice(0, a.rows).map((e) => (
              <li
                key={e.id}
                className="flex justify-between px-4 py-2 border-b border-border/60 last:border-b-0"
              >
                <span>{e.unit}</span>
                <span className="tabular-nums text-muted-foreground">{e.at}</span>
              </li>
            ))}
          </ul>
        </ScrollArea>
      </div>
    </Card>
  ),
};

type CardArgs = { hint: string; action: boolean };

export const CardParts: StoryObj<CardArgs> = {
  name: 'CardHead and Fact variants',
  args: { hint: m.labels_select_last_7_days(), action: true },
  render: (a) => (
    <Card className="max-w-md overflow-hidden">
      <CardHead
        title={m.common_term_sensors()}
        hint={a.hint || undefined}
        action={
          a.action ? (
            <MoreMenu
              items={[
                { label: m.common_button_download(), icon: <Download />, onSelect: () => {} },
              ]}
            />
          ) : undefined
        }
      />
      <dl className="text-body">
        <Fact label={m.common_term_vin()} value="WDB9066331S123456" copy="WDB9066331S123456" />
        <Fact label={m.common_term_fuel()} value="62 %" note="2 min ago" />
        <Fact label={m.common_term_engine_hours()} value="0 h" quiet />
        <Fact label="io_status_word_extended_register" value="0x1F04" raw />
        <Fact label="can_fuel_level" value="62" raw />
      </dl>
    </Card>
  ),
};
