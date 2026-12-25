// The look a person has before they ever saved one, and the whole set a partial edit is spread
// over: the server stores all sixteen fields or none, and only `theme` is this app's to change.
import type { Appearance } from '@/api/schema';

export const PLAIN_LOOK: Appearance = {
  theme: 'light',
  accent: 'brand',
  density: 'comfortable',
  scale: 'normal',
  radius: 'soft',
  base: 'neutral',
  shadow: 'soft',
  motion: 'system',
  palette: 'default',
  style: 'plain',
  curve: 'smooth',
  grid: true,
  labels: false,
  area: true,
  markers: false,
  thousands: 'none',
};
