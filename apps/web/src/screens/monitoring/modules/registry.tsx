import {
  ChartNoAxesGantt,
  ClipStack,
  Dial,
  History as HistoryIcon,
  type Icon,
  Info,
  LensLive,
  MapPin,
  Reel,
  Route,
  Send,
  Timer,
  VehicleFront,
  Video,
} from '@/components/icons';
import { m } from '@/paraglide/messages.js';
import { type InfoPart, TRIPS_INFO } from './info.js';

export type ModuleKey =
  | 'info'
  | 'video'
  | 'timeline'
  | 'profile'
  | 'position'
  | 'counters'
  | 'sensors'
  | 'trips'
  | 'events'
  | 'live'
  | 'media'
  | 'footage'
  | 'commands';

export const MODULES: {
  key: ModuleKey;
  label: string;
  icon: Icon;
  /** The fold this module adds to the Info pane, after its position. */
  info?: InfoPart;
}[] = [
  { key: 'info', label: m.common_term_info(), icon: Info },
  { key: 'timeline', label: m.monitoring_term_timeline(), icon: ChartNoAxesGantt },
  { key: 'video', label: m.common_term_video(), icon: Video },
  { key: 'profile', label: m.common_term_profile(), icon: VehicleFront },
  { key: 'position', label: m.common_term_position(), icon: MapPin },
  { key: 'counters', label: m.monitoring_term_counters(), icon: Timer },
  { key: 'sensors', label: m.common_term_sensors(), icon: Dial },
  { key: 'trips', label: m.common_term_trips(), icon: Route, info: TRIPS_INFO },
  { key: 'events', label: m.common_term_tasks(), icon: ClipStack },
  { key: 'live', label: m.monitoring_term_live_view(), icon: LensLive },
  { key: 'media', label: m.monitoring_term_media(), icon: Reel },
  { key: 'footage', label: m.common_term_footage(), icon: HistoryIcon },
  { key: 'commands', label: m.commands_tab_commands(), icon: Send },
];

/** The modules that show a camera's pictures, which a unit without a camera does not have. */
const VIDEO: ModuleKey[] = ['video', 'live', 'media', 'footage'];
export const isVideo = (key: ModuleKey | null) => key !== null && VIDEO.includes(key);

export const asModule = (value: string | null): ModuleKey | null =>
  MODULES.find((mod) => mod.key === value)?.key ?? null;
