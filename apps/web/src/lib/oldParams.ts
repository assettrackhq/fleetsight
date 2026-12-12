// The names the device's parameters had before docs/devices.md, for what a browser saved under them.
// shortcut: picks saved under the old names are mapped on every read and never rewritten; delete
// this file and its call in persist.ts once no browser holds a pick from before the rename.

const OLD: Record<string, string> = {
  alarm_word: 'alarm.bitmask',
  status_word: 'status.bitmask',
  ignition: 'engine.ignition.status',
  gps_fix: 'position.valid',
  door_locked: 'door.lock.status',
  gnss: 'gnss.constellation.enum',
  mileage_km: 'vehicle.mileage',
  fuel_l: 'fuel.volume',
  tacho_speed_kmh: 'tachograph.speed',
  alarm_event_id: 'alarm.event.id',
  video_faults: 'video.alarm.bitmask',
  video_signal_lost: 'video.signal.lost.bitmask',
  video_obstructed: 'video.obstructed.bitmask',
  storage_faults: 'storage.fault.bitmask',
  ext_status: 'vehicle.signal.bitmask',
  io_status: 'io.bitmask',
  analog_0: 'ain.0',
  analog_1: 'ain.1',
  rssi: 'gsm.signal.level',
  satellites: 'position.satellites',
};

const ALARM_PART: Record<string, string> = {
  alarm: 'type',
  alarm_id: 'id',
  state: 'state',
  level: 'level',
  fatigue: 'fatigue.level',
  front_speed_kmh: 'front_speed',
  headway_s: 'headway.duration',
  seconds: 'duration',
  threshold: 'threshold',
  speed_kmh: 'speed',
  altitude_m: 'altitude',
  alarm_no: 'number',
  files: 'file.count',
};

function renamed(name: string): string {
  if (OLD[name]) return OLD[name];
  if (name.startsWith('add_0x')) return `jt808.0x${name.slice(6)}`;
  if (name.startsWith('eb_0x')) return `jt808.0xeb_0x${name.slice(5)}`;
  const alarm = /^(adas|dms|bsd|harsh)_(.+)$/.exec(name);
  const part = alarm && ALARM_PART[alarm[2] ?? ''];
  return alarm && part ? `${alarm[1]}.alarm.${part}` : name;
}

/** A stored value with each `param.<old name>` in it under its new name. No old name had a dot. */
export const renamedParams = (raw: string) =>
  raw.replace(/param\.(\w+)(?![\w.])/g, (_all, name: string) => `param.${renamed(name)}`);
