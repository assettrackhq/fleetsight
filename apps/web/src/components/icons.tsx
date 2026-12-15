// Every icon the console draws: lucide-animated icons that move when their button or row is
// hovered, under the names screens use. The brand mark and the flags are drawn here, the signs in
// signs.tsx.

import {
  Activity as ActivityStill,
  ArrowLeft as ArrowLeftStill,
  ArrowRight as ArrowRightStill,
  Bell as BellStill,
  CalendarDays as CalendarDaysStill,
  Cctv as CctvStill,
  Check as CheckStill,
  ChevronDown as ChevronDownStill,
  ChevronUp as ChevronUpStill,
  Copy as CopyStill,
  Download as DownloadStill,
  ExternalLink as ExternalLinkStill,
  FileChartLine as FileChartLineStill,
  GalleryThumbnails as GalleryThumbnailsStill,
  Gauge as GaugeStill,
  HardDriveDownload as HardDriveDownloadStill,
  History as HistoryStill,
  Key as KeyStill,
  LayoutGrid as LayoutGridStill,
  Link2 as Link2Still,
  Lock as LockStill,
  LogOut as LogOutStill,
  MapPin as MapPinStill,
  Menu as MenuStill,
  MessageSquareMore as MessageSquareMoreStill,
  MessageSquare as MessageSquareStill,
  Moon as MoonStill,
  PanelLeftClose as PanelLeftCloseStill,
  Paperclip as PaperclipStill,
  Play as PlayStill,
  Plus as PlusStill,
  RadioTower as RadioTowerStill,
  RotateCcw as RotateCcwStill,
  Route as RouteStill,
  Search as SearchStill,
  Send as SendStill,
  Settings as SettingsStill,
  Shapes as ShapesStill,
  ShieldCheck as ShieldCheckStill,
  SquarePen as SquarePenStill,
  Sun as SunStill,
  Timer as TimerStill,
  Truck as TruckStill,
  Upload as UploadStill,
  User as UserStill,
  X as XStill,
} from 'lucide-react';
import type { ComponentType } from 'react';
import { anim } from './animated/lazy';
import { icon } from './signs';

export interface IconProps {
  className?: string;
}

/** What a slot handed an icon takes: both kinds below are sized by `className`. */
export type Icon = ComponentType<IconProps>;

/**
 * Brand: a viewfinder around a solid dot. Four strokes at the corners and one filled shape, so the
 * mark still reads at the 14px the collapsed rail draws it; the stroke is its own, not the 1.75 the
 * other icons share.
 */
export const Mark = icon(
  <>
    <g strokeWidth={2.1}>
      <path d="M4.6 9.2V6.4A1.8 1.8 0 0 1 6.4 4.6H9.2" />
      <path d="M14.8 4.6h2.8A1.8 1.8 0 0 1 19.4 6.4V9.2" />
      <path d="M19.4 14.8v2.8a1.8 1.8 0 0 1-1.8 1.8H14.8" />
      <path d="M9.2 19.4H6.4a1.8 1.8 0 0 1-1.8-1.8V14.8" />
    </g>
    <circle cx="12" cy="12" r="2.9" fill="currentColor" stroke="none" />
  </>,
);

/**
 * Where a trip starts: the finish flag's shape, the cloth one solid colour, so the two pair. The
 * pole takes `--pole` where a caller sets it, so the cloth can be coloured and the pole stay dark.
 */
export const StartFlag = icon(
  <>
    <path d="M5 21V3.5" stroke="var(--pole, currentColor)" />
    <rect x="5" y="4" width="15" height="9" fill="currentColor" />
  </>,
);

/** Where a trip ends: a chequered flag, three squares by two, as a finish line is drawn. */
export const FinishFlag = icon(
  <>
    <path d="M5 21V3.5" />
    <rect x="5" y="4" width="15" height="9" />
    <path d="M5 4h5v4.5H5zM15 4h5v4.5h-5zM10 8.5h5V13h-5z" fill="currentColor" stroke="none" />
  </>,
);

/** How far: a road running straight ahead to the horizon, its centre line dashed. */
export const Road = icon(
  <>
    <path d="M3.5 21 10 3M20.5 21 14 3" />
    <path d="M12 21v-3.5M12 14v-3" />
  </>,
);

export { ParkSign, RoadSign, StopSign, WatchSign } from './signs';

/* ─ animated (lucide-animated.com) ───────────────────────────────────── */

export const Activity = anim('ActivityIcon', ActivityStill);
export const ArrowLeft = anim('ArrowLeftIcon', ArrowLeftStill);
export const ArrowRight = anim('ArrowRightIcon', ArrowRightStill);
export const Beacon = anim('RadioTowerIcon', RadioTowerStill);
export const CalendarDays = anim('CalendarDaysIcon', CalendarDaysStill);
export const Check = anim('CheckIcon', CheckStill);
export const ChevronDown = anim('ChevronDownIcon', ChevronDownStill);
export const ChevronUp = anim('ChevronUpIcon', ChevronUpStill);
export const ClipStack = anim('BellIcon', BellStill);
export const Copy = anim('CopyIcon', CopyStill);
export const Dial = anim('GaugeIcon', GaugeStill);
export const Download = anim('DownloadIcon', DownloadStill);
export const Gauge = anim('GaugeIcon', GaugeStill);
export const History = anim('HistoryIcon', HistoryStill);
export const KeyRound = anim('KeyIcon', KeyStill);
export const LensLive = anim('CctvIcon', CctvStill);
export const Link2 = anim('Link2Icon', Link2Still);
export const Lock = anim('LockIcon', LockStill);
export const LogOut = anim('LogoutIcon', LogOutStill);
export const MapPin = anim('MapPinIcon', MapPinStill);
export const Menu = anim('MenuIcon', MenuStill);
export const MessageSquare = anim('MessageSquareIcon', MessageSquareStill);
export const MessagesSquare = anim('MessageSquareMoreIcon', MessageSquareMoreStill);
export const Moon = anim('MoonIcon', MoonStill);
export const PanelLeft = anim('PanelLeftCloseIcon', PanelLeftCloseStill);
export const Paperclip = anim('AttachFileIcon', PaperclipStill);
export const Pencil = anim('SquarePenIcon', SquarePenStill);
export const Pin = anim('MapPinIcon', MapPinStill);
export const Play = anim('PlayIcon', PlayStill);
export const Plus = anim('PlusIcon', PlusStill);
export const Reel = anim('GalleryThumbnailsIcon', GalleryThumbnailsStill);
export const Timer = anim('TimerIcon', TimerStill);
export const Report = anim('FileChartLineIcon', FileChartLineStill);
export const RotateCcw = anim('RotateCCWIcon', RotateCcwStill);
export const Route = anim('RouteIcon', RouteStill);
export const SdCard = anim('HardDriveDownloadIcon', HardDriveDownloadStill);
export const Search = anim('SearchIcon', SearchStill);
export const Send = anim('SendIcon', SendStill);
export const Shapes = anim('ShapesIcon', ShapesStill);
export const ShieldCheck = anim('ShieldCheckIcon', ShieldCheckStill);
export const Sliders = anim('SettingsIcon', SettingsStill);
export const SquareArrowOutUpRight = anim('ExternalLinkIcon', ExternalLinkStill);
export const Sun = anim('SunIcon', SunStill);
export const Tiles = anim('LayoutGridIcon', LayoutGridStill);
export const Upload = anim('UploadIcon', UploadStill);
export const UserRound = anim('UserIcon', UserStill);
export const VehicleFront = anim('TruckIcon', TruckStill);
export const X = anim('XIcon', XStill);

/// The plus held still, for an Add beside the ×s of removable items: mid-turn it reads as one more ×.
export { PlusStill };

/* ─ plain (lucide-react) ─────────────────────────────────── */

/**
 * The glyphs with no animated counterpart, re-exported so a screen has one place to import an
 * icon from. These keep lucide's own props; an animated one above takes `className` alone, and
 * `Icon` is what every slot that is handed an icon asks for.
 */
export {
  AlignStartVertical,
  Archive,
  ArrowDown,
  ArrowDownToLine,
  ArrowDownUp,
  ArrowRightLeft,
  ArrowUp,
  ArrowUpRight,
  ArrowUpToLine,
  Ban,
  BarChartBig,
  Battery,
  Blend,
  Bold,
  Bot,
  Boxes,
  CalendarClock,
  Camera,
  CameraOff,
  ChartArea,
  ChartBar,
  ChartColumn,
  ChartColumnStacked,
  ChartLine,
  ChartNoAxesGantt,
  ChartPie,
  ChartSpline,
  ChevronLeft,
  ChevronRight,
  Circle,
  CircleDot,
  CircleParking,
  CirclePlus,
  CircleX,
  ClipboardList,
  Clock,
  Columns3,
  Compass,
  CreditCard,
  DoorClosed,
  Droplet,
  Ellipsis,
  Eye,
  FileSpreadsheet,
  FileText,
  Film,
  Fingerprint,
  Flag,
  Fuel,
  Grid3x3,
  GripVertical,
  HardDrive,
  Hash,
  Hourglass,
  Image as ImageIcon,
  ImageOff,
  Inbox,
  Info,
  Italic,
  Layers,
  LayoutTemplate,
  Leaf,
  LifeBuoy,
  List,
  ListChecks,
  ListFilter,
  ListOrdered,
  Loader2,
  LockOpen,
  Mail,
  Map as MapIcon,
  Maximize2,
  MessageSquareText,
  Milestone,
  Minimize2,
  Minus,
  Monitor,
  MonitorPlay,
  Navigation,
  Network,
  NotebookPen,
  Palette,
  PanelLeftOpen,
  Pause,
  Phone,
  Plug,
  Power,
  Printer,
  Quote,
  Radio,
  RotateCcwClock,
  Rows3,
  Ruler,
  Satellite,
  ScrollText,
  Share,
  Share2,
  Sheet,
  Shield,
  Sigma,
  Signal,
  Snowflake,
  SortAsc,
  Spline,
  Split,
  Square,
  SquareParking,
  StickyNote,
  Strikethrough,
  Table2,
  Tag,
  Thermometer,
  Trash2,
  TrendingUp,
  TriangleExclamationPoint,
  Type,
  Users,
  Video,
  VideoOff,
  Volume2,
  VolumeX,
  Watch,
  Weight,
} from 'lucide-react';
