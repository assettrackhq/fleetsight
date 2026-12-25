// More -> Reports: the report templates this install keeps. A report opens on a tap with its own
// period and unit picker; building or changing a template stays in the console.
import { Stack } from 'expo-router';
import { readFailure } from '@/api/failure';
import { useLoad } from '@/api/hooks';
import type { SavedReport } from '@/api/schema';
import { useSession } from '@/api/session';
import { go } from '@/flows/go';
import { dateTime } from '@/lib/format';
import { reportHref } from './nav';
import { Busy, Button, Empty, Group, Inset, ListRow, Page, Refusal } from '@/ui';

function ReportRow({ report, zone }: { report: SavedReport; zone?: string }) {
  return (
    <ListRow
      title={report.name}
      subtitle={report.lastRunAt ? `Last run ${dateTime(report.lastRunAt, zone)}` : 'Not run yet'}
      icon="doc.text"
      onPress={go(reportHref(report.id))}
    />
  );
}

export default function Reports() {
  const { readerTimezone } = useSession();
  const zone = readerTimezone ?? undefined;
  const load = useLoad('/v1/reports/saved');
  const reports = load.data?.reports ?? [];
  return (
    <Page>
      <Stack.Screen options={{ title: 'Reports' }} />
      {load.error ? (
        <Refusal inset>{readFailure(load.error, load.cause)}</Refusal>
      ) : load.loading ? (
        <Busy label="Reading saved reports…" />
      ) : reports.length === 0 ? (
        <Empty icon="doc.text">This install keeps no saved reports yet.</Empty>
      ) : (
        <Group title="Saved reports" note="Reports are run for a period, units and unit groups.">
          {reports.map((report) => (
            <ReportRow key={report.id} report={report} zone={zone} />
          ))}
        </Group>
      )}
      {load.error ? (
        <Inset>
          <Button
            label="Try again"
            icon="arrow.clockwise"
            kind="tinted"
            onPress={load.reload}
          />
        </Inset>
      ) : null}
    </Page>
  );
}
