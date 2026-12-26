// One unit across the whole sheet, its tabs in the header. Each tab opens with its own row of what
// narrows it and the span: General is the unit at a glance, each other tab one kind of its data.

import { Navigate, useParams } from 'react-router-dom';
import { type Me, type Unit, useLoad } from '@/api';
import { POLL_MS } from '@/api/rhythm';
import { UnitVehicle } from '@/components/domain/vehicle-icon';
import {
  Dial,
  History,
  Send,
  Sliders,
  Tiles,
  VehicleFront,
  Video as VideoIcon,
} from '@/components/icons';
import { Page } from '@/components/layout/Page';
import { Problem } from '@/components/ui/notice';
import { Segmented } from '@/components/ui/tabs';
import { hasCamera } from '@/domain/camera';
import { useSpan } from '@/domain/period';
import { useKeptSearchParams } from '@/lib/searchParams';
import { m } from '@/paraglide/messages.js';
import { UnitChronology } from './unit/chronology';
import { NARROW_PARAMS } from './unit/chronology/find';
import { UnitCommands } from './unit/commands';
import { UnitGeneral } from './unit/general';
import { UnitTelemetry } from './unit/telemetry';
import { UnitSettings } from './unit/UnitSettings';
import { UnitVideo } from './unit/video';

const TABS = [
  { key: 'general', label: m.unit_tab_general(), icon: Tiles },
  { key: 'chronology', label: m.unit_tab_chronology(), icon: History },
  { key: 'telemetry', label: m.unit_tab_telemetry(), icon: Dial },
  { key: 'video', label: m.common_term_video(), icon: VideoIcon },
  { key: 'commands', label: m.commands_tab_commands(), icon: Send },
  { key: 'settings', label: m.common_term_settings(), icon: Sliders },
] as const;
type Tab = (typeof TABS)[number]['key'];

/** Aliases for tab names outside the current tabs, mapped to the tab that shows the same thing. */
const MOVED: Record<string, [Tab, string?]> = {
  info: ['general'],
  overview: ['general'],
  profile: ['general'],
  position: ['general'],
  counters: ['telemetry'],
  sensors: ['telemetry'],
  messages: ['telemetry'],
  trips: ['chronology'],
  timeline: ['chronology'],
  events: ['chronology'],
  live: ['video', 'live'],
  media: ['video', 'library'],
  footage: ['video', 'requests'],
};

export function UnitScreen({ me }: { me: Me }) {
  const { id = '' } = useParams();
  const [params, setParams] = useKeptSearchParams();
  const tab: Tab = TABS.find((t) => t.key === params.get('tab'))?.key ?? 'general';
  const setTab = (next: Tab) =>
    setParams(
      (p) => {
        p.delete('video');
        p.delete('open');
        p.delete('view');
        for (const key of NARROW_PARAMS) p.delete(key);
        if (next === 'general') p.delete('tab');
        else p.set('tab', next);
        return p;
      },
      { replace: true },
    );
  const when = useSpan();
  const { data: unit, error, reload } = useLoad<Unit>(`/vehicles/${id}`, POLL_MS.near, 'units');
  const noCamera = unit !== null && !hasCamera(unit);
  const tabs = noCamera ? TABS.filter((t) => t.key !== 'video') : TABS;
  const shown: Tab = noCamera && tab === 'video' ? 'general' : tab;

  const moved = MOVED[params.get('tab') ?? ''];
  if (moved) {
    const next = new URLSearchParams(params);
    if (moved[0] === 'general') next.delete('tab');
    else next.set('tab', moved[0]);
    if (moved[1]) next.set('video', moved[1]);
    return <Navigate replace to={`?${next}`} />;
  }

  return (
    <Page
      icon={VehicleFront}
      title={
        <span className="flex items-center gap-2">
          {unit ? <UnitVehicle unit={unit} size={24} camera /> : null}
          {unit?.name ?? m.common_term_unit()}
        </span>
      }
      back={{ to: '/', label: m.common_term_monitoring() }}
      tabs={
        <Segmented
          value={shown}
          onChange={setTab}
          options={tabs.map((t) => ({
            value: t.key,
            label: t.label,
            icon: <t.icon className="size-4 max-sm:hidden" />,
          }))}
          className="no-bar max-w-full overflow-x-auto [&>button]:shrink-0"
        />
      }
    >
      <Problem error={error} />

      {shown === 'general' ? <UnitGeneral unit={unit} me={me} when={when} /> : null}
      {shown === 'chronology' && unit ? <UnitChronology unit={unit} me={me} when={when} /> : null}
      {shown === 'telemetry' && unit ? <UnitTelemetry unit={unit} when={when} /> : null}
      {shown === 'video' && unit ? (
        <UnitVideo key={unit.id} unit={unit} me={me} when={when} />
      ) : null}
      {shown === 'commands' && unit ? <UnitCommands unit={unit} me={me} /> : null}
      {shown === 'settings' && unit ? (
        <UnitSettings key={unit.id} unit={unit} me={me} onSaved={reload} />
      ) : null}
    </Page>
  );
}
