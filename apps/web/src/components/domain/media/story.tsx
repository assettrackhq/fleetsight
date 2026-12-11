import type { MediaRow, Unit } from '@/api';
import { channelName } from '@/domain/channels';
import { m } from '@/paraglide/messages.js';

export const cameraOf = (unit: Unit | null, f: MediaRow) =>
  f.channel ? channelName(unit, f.channel) : m.common_term_camera();
