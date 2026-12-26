// What the install knows about the camera's connection, read-only for every role. Missing data
// reads as Unavailable rather than as a healthy state, and the device log keeps its refusals.
import { useLoad } from '@/api/hooks';
import type { DeviceLogEntry, Unit } from '@/api/schema';
import { SD_STATUS } from '@/domain/meta';
import { bytes, dateTime } from '@/lib/format';
import { Group, ListRow } from '@/ui';
import { protocolText } from './generalDraft';

const LOG_EVENT: Record<DeviceLogEntry['event'], string> = {
  'session.opened': 'Session opened',
  'session.closed': 'Session closed',
  'command.sent': 'Command sent',
  'command.answered': 'Command answered',
  'command.failed': 'Command failed',
  'recompute.failed': 'Recompute failed',
};

const LOG_REASON: Record<NonNullable<DeviceLogEntry['reason']>, string> = {
  by_device: 'Closed by the camera',
  idle_timeout: 'Idle timeout',
  gateway_restart: 'Gateway restarted',
  replaced: 'Replaced by a newer session',
  error: 'Error',
  not_connected: 'Not connected',
  no_answer: 'No answer',
  refused: 'Refused',
};

const logLine = (entry: DeviceLogEntry): string =>
  [
    dateTime(entry.at),
    entry.reason ? `Reason: ${LOG_REASON[entry.reason]}` : null,
    entry.detail ? `Detail: ${entry.detail}` : null,
    entry.command ? `Command: ${entry.command}` : null,
    entry.rttMs === null ? null : `RTT: ${entry.rttMs} ms`,
  ]
    .filter(Boolean)
    .join(' · ');

export function ConnectionSettings({ unit }: { unit: Unit }) {
  const log = useLoad('/v1/vehicles/{id}/log', { params: { id: unit.id } });
  const hasCamera = unit.cameraChannels !== null;
  const sd =
    !hasCamera || unit.cameraSd === 'unknown' ? 'Unavailable' : SD_STATUS[unit.cameraSd].label;
  const lens = !hasCamera
    ? 'Unavailable'
    : unit.cameraObstructed
      ? 'Obstructed'
      : unit.cameraHealthAt === null
        ? 'Unavailable'
        : 'Clear';
  const absent =
    unit.lastActiveAt === null ? 'The camera has never connected.' : 'The camera is not connected.';
  const connection = unit.connected
    ? 'Connected'
    : unit.lastActiveAt === null
      ? 'Unavailable'
      : 'Not connected';
  const entries = log.data?.entries ?? [];

  return (
    <>
      <Group title="Connection">
        <ListRow
          title="Connection"
          value={connection}
          subtitle={unit.connected ? undefined : absent}
          chevron={false}
        />
        <ListRow
          title="Last active"
          value={unit.lastActiveAt === null ? 'Unavailable' : dateTime(unit.lastActiveAt)}
          chevron={false}
        />
        <ListRow
          title="Actual protocol"
          value={protocolText(unit.protocol, 'Unavailable')}
          chevron={false}
        />
        <ListRow
          title="Expected protocol"
          value={protocolText(unit.expectedProtocol, 'Unavailable')}
          chevron={false}
        />
        <ListRow title="SD card" value={sd} chevron={false} />
        <ListRow title="Lens" value={lens} chevron={false} />
        <ListRow title="Data this month" value={bytes(unit.dataMonthBytes)} chevron={false} />
        <ListRow title="Data total" value={bytes(unit.dataTotalBytes)} chevron={false} />
      </Group>
      <Group title="Device log">
        {log.error ? (
          <ListRow
            title="Device log unavailable"
            value="Unavailable"
            subtitle={log.error}
            untruncated
            chevron={false}
          />
        ) : null}
        {log.loading ? (
          <ListRow title="Loading the device log…" chevron={false} />
        ) : !log.error && entries.length === 0 ? (
          <ListRow
            title="No device log entries"
            subtitle="The camera has not sent any log lines."
            chevron={false}
          />
        ) : (
          entries.map((entry, at) => (
            <ListRow
              // biome-ignore lint/suspicious/noArrayIndexKey: log entries in server order
              key={`${entry.at}:${entry.event}:${at}`}
              title={LOG_EVENT[entry.event]}
              subtitle={logLine(entry)}
              untruncated
              chevron={false}
            />
          ))
        )}
      </Group>
    </>
  );
}
