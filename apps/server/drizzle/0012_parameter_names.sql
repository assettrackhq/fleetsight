-- The device's parameters take the names docs/devices.md lists; what is not mapped keeps its
-- protocol id under jt808. Each old key has one new key and no new key was an old one, so no two
-- rows of an ident meet. Values keep their units: the old names said km, l and km/h already.
-- The role is reset at the end: the migrator runs every pending file in one transaction.
SET LOCAL ROLE fs_system;--> statement-breakpoint
UPDATE "sensor_change" SET "key" = CASE "key"
    WHEN 'alarm_word' THEN 'alarm.bitmask'
    WHEN 'status_word' THEN 'status.bitmask'
    WHEN 'ignition' THEN 'engine.ignition.status'
    WHEN 'gps_fix' THEN 'position.valid'
    WHEN 'door_locked' THEN 'door.lock.status'
    WHEN 'gnss' THEN 'gnss.constellation.enum'
    WHEN 'mileage_km' THEN 'vehicle.mileage'
    WHEN 'fuel_l' THEN 'fuel.volume'
    WHEN 'tacho_speed_kmh' THEN 'tachograph.speed'
    WHEN 'alarm_event_id' THEN 'alarm.event.id'
    WHEN 'video_faults' THEN 'video.alarm.bitmask'
    WHEN 'video_signal_lost' THEN 'video.signal.lost.bitmask'
    WHEN 'video_obstructed' THEN 'video.obstructed.bitmask'
    WHEN 'storage_faults' THEN 'storage.fault.bitmask'
    WHEN 'ext_status' THEN 'vehicle.signal.bitmask'
    WHEN 'io_status' THEN 'io.bitmask'
    WHEN 'analog_0' THEN 'ain.0'
    WHEN 'analog_1' THEN 'ain.1'
    WHEN 'rssi' THEN 'gsm.signal.level'
    WHEN 'satellites' THEN 'position.satellites'
  END
  WHERE "key" IN ('alarm_word', 'status_word', 'ignition', 'gps_fix', 'door_locked', 'gnss', 'mileage_km',
    'fuel_l', 'tacho_speed_kmh', 'alarm_event_id', 'video_faults', 'video_signal_lost', 'video_obstructed',
    'storage_faults', 'ext_status', 'io_status', 'analog_0', 'analog_1', 'rssi', 'satellites');--> statement-breakpoint
UPDATE "sensor_change" SET "key" = 'jt808.0x' || substr("key", 7) WHERE starts_with("key", 'add_0x');--> statement-breakpoint
UPDATE "sensor_change" SET "key" = 'jt808.0xeb_0x' || substr("key", 6) WHERE starts_with("key", 'eb_0x');--> statement-breakpoint
UPDATE "sensor_change" SET "key" = split_part("key", '_', 1) || '.alarm.' || CASE substr("key", strpos("key", '_') + 1)
    WHEN 'alarm' THEN 'type'
    WHEN 'alarm_id' THEN 'id'
    WHEN 'state' THEN 'state'
    WHEN 'level' THEN 'level'
    WHEN 'fatigue' THEN 'fatigue.level'
    WHEN 'front_speed_kmh' THEN 'front_speed'
    WHEN 'headway_s' THEN 'headway.duration'
    WHEN 'seconds' THEN 'duration'
    WHEN 'threshold' THEN 'threshold'
    WHEN 'speed_kmh' THEN 'speed'
    WHEN 'altitude_m' THEN 'altitude'
    WHEN 'alarm_no' THEN 'number'
    WHEN 'files' THEN 'file.count'
  END
  WHERE "key" ~ '^(adas|dms|bsd|harsh)_(alarm|alarm_id|state|level|fatigue|front_speed_kmh|headway_s|seconds|threshold|speed_kmh|altitude_m|alarm_no|files)$';--> statement-breakpoint
RESET ROLE;
