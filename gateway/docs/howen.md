# Howen recorders

Howen recorders that speak their own H-protocol rather than JT/T 808 connect on `FS_HOWEN_ADDR`,
which is empty, and so closed, by default. The recorder registers with its device number, the
gateway checks the allowlist, answers the registration and subscribes it to status and alarms;
nothing but heartbeats arrives until that subscription is sent.

Status frames become positions and device health. The recorder's clock is read in `FS_DEVICE_TZ`;
its offset is not learned the way a JT/T 808 camera's is. Alarms become product events, placed at the last position the
recorder reported, since an alarm carries none the gateway reads. The alarm codes are those of
H-protocol V2.6 (`internal/decode/howen_alarm.go`): emergency, overspeed, harsh driving, door,
storage and GPS faults, fatigue, ignition, towing, and the ADAS, DMS and BSD alarms
(`lane_departure`, `forward_collision`, `tailgating`, `pedestrian`, `phone_use`, `smoking`,
`distraction`, `lens_blocked`, `no_seatbelt`, `no_driver`, `blind_spot`). A frame before
registration, or one that does not parse, goes to the raw log.

A Howen recorder that speaks JT/T 808 connects on the 808 port like any other camera.
