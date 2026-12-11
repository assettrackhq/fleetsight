// Every dashboard template laid out as the board lays it out, each widget answered from the demo
// fleet, so every chart the console draws is here at the size and in the company it has on a board.
import { GRID_COLUMNS } from '@fleetsight-core/contract';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { inkAt } from '@/charts/tones';
import { WidgetFrame } from '@/components/domain/Widget';
import { placed, ROW_HEIGHT } from '@/domain/dashboards';
import { runScreen } from '@/mock/dashboards';
import { ymd } from '@/mock/fixtures';
import { type MockTemplate, templates } from '@/mock/templates';
import { WidgetBody } from '@/screens/dashboards/views.tsx';

const meta: Meta = { title: 'Parts/Charts', parameters: { layout: 'fullscreen' } };
export default meta;

const DAY_MS = 86_400_000;

function Board({ template }: { template: MockTemplate }) {
  const screen = runScreen(
    { widgets: template.widgets },
    { from: ymd((template.days - 1) * DAY_MS), to: ymd(0) },
  );
  return (
    <div
      className="grid gap-3 p-4"
      style={{
        gridTemplateColumns: `repeat(${GRID_COLUMNS}, minmax(0, 1fr))`,
        gridAutoRows: `${ROW_HEIGHT}px`,
      }}
    >
      {screen.widgets.map((widget, index) => (
        <WidgetFrame
          key={widget.id ?? index}
          title={widget.title ?? ''}
          flush={widget.view.kind === 'table'}
          className="min-w-0"
          style={{
            ...(widget.layout ? placed(widget.layout) : { gridColumn: `span ${GRID_COLUMNS}` }),
            ...inkAt(index),
          }}
        >
          <WidgetBody ran={widget} />
        </WidgetFrame>
      ))}
    </div>
  );
}

const story = (id: string): StoryObj => {
  const template = templates.find((one) => one.id === id);
  if (!template) throw new Error(`No template ${id}`);
  return { name: template.name, render: () => <Board template={template} /> };
};

export const FleetDay = story('fleet-day');
export const DrivingWeek = story('driving-week');
export const IdleTime = story('idle-time');
export const SafetyWeek = story('safety-week');
export const HarshDriving = story('harsh-driving');
export const CameraHealth = story('camera-health');
export const QuietCameras = story('quiet-cameras');
export const FootageWeek = story('footage-week');
export const StorageMonth = story('storage-month');
export const ReviewBacklog = story('review-backlog');
export const NeedsAction = story('needs-action');
export const FleetNow = story('fleet-now');
export const Odometers = story('odometers');
