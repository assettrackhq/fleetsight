// A sensor reading arrives already worded by the install; what is left to the client is the symbol
// and the colour its icon and tone name.
import type { SFSymbol } from 'expo-symbols';
import type { Sensor } from '@/api/schema';
import type { Tone } from '@/theme/tokens';

export const SENSOR_SYMBOL: Record<Sensor['icon'], SFSymbol> = {
  thermometer: 'thermometer.medium',
  fuel: 'fuelpump.fill',
  gauge: 'gauge.with.dots.needle.50percent',
  key: 'key.fill',
  door: 'door.left.hand.open',
  battery: 'battery.75percent',
  plug: 'powerplug.fill',
  signal: 'antenna.radiowaves.left.and.right',
  weight: 'scalemass.fill',
  card: 'person.text.rectangle.fill',
  droplet: 'drop.fill',
  snowflake: 'snowflake',
  lock: 'lock.fill',
  power: 'power',
  hardDrive: 'internaldrive.fill',
  cameraOff: 'video.slash.fill',
  timer: 'timer',
  milestone: 'signpost.right.fill',
  dot: 'circle.fill',
};

// note: the theme has no purple, so purple reads as the accent; a `purple` tone in the palette is
// the upgrade if fleets start telling the two apart.
export const SENSOR_TONE: Record<NonNullable<Sensor['tone']>, Tone> = {
  neutral: 'quiet',
  blue: 'info',
  green: 'success',
  yellow: 'warning',
  orange: 'warning',
  red: 'danger',
  purple: 'accent',
};
