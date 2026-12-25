// One saved report: pick a local-day period, units and unit groups, then run by its id or export
// the same answer as CSV or Markdown. No report template is built, saved or changed here.
import { Stack } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { accessDecision, useAccess } from '@/api/access';
import { ApiError } from '@/api/client';
import { useLoad, useSend } from '@/api/hooks';
import type { ReportResult } from '@/api/schema';
import { useSession } from '@/api/session';
import { readFailure } from '@/api/failure';
import { feel } from '@/lib/feel';
import { bytes } from '@/lib/format';
import { RecordMissing } from '@/navigation/RecordMissing';
import { reportsHref } from './nav';
import { GUTTER, SPACE } from '@/theme';
import {
  Busy,
  Button,
  Group,
  Inset,
  ListRow,
  Page,
  Refusal,
  Segments,
  Txt,
  unitTitle,
} from '@/ui';
import { EMPTY_PICK, runBody, toggleId, type ReportPick } from './body';
import { exportFailure, exportReport, type ExportFormat } from './export';
import { DEFAULT_PERIOD, PERIOD_PRESETS, periodRange, type PeriodKey } from './period';
import { ResultView } from './render';

const PERIOD_CHOICES = PERIOD_PRESETS.map((preset) => ({
  value: preset.key,
  label: preset.label,
}));

export function ReportDetail({ id }: { id: string }) {
  const { base, lost, measurement: units, readerTimezone } = useSession();
  const zone = readerTimezone ?? undefined;
  const access = useAccess();
  const decision = accessDecision(access, 'report.run');
  const saved = useLoad('/v1/reports/saved');
  const fleet = useLoad('/v1/vehicles');
  const groups = useLoad('/v1/unit-groups');
  const run = useSend('post', '/v1/reports/run');
  const [period, setPeriod] = useState<PeriodKey>(DEFAULT_PERIOD);
  const [pick, setPick] = useState<ReportPick>(EMPTY_PICK);
  const [result, setResult] = useState<ReportResult | null>(null);
  const [exporting, setExporting] = useState<ExportFormat | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [exported, setExported] = useState<string | null>(null);
  const active = useRef<AbortController | null>(null);

  useEffect(
    () => () => {
      active.current?.abort();
    },
    [],
  );

  const report = saved.data?.reports.find((one) => one.id === id);
  const range = periodRange(period, zone);

  if (saved.loading) return <Busy label="Reading saved reports…" />;
  if (saved.error || !report) {
    return (
      <RecordMissing fallback={reportsHref}>
        {saved.error
          ? 'The saved report could not be read.'
          : 'This saved report is no longer available.'}
      </RecordMissing>
    );
  }

  const body = () => runBody(report.id, range.from, range.to, pick);

  const startRun = async () => {
    setExported(null);
    setExportError(null);
    const answer = await run.send({ query: { format: 'json' }, body: body() });
    if (answer === null) {
      feel.refused();
      return;
    }
    setResult(answer as ReportResult);
    feel.done();
    saved.reload();
  };

  const startExport = async (format: ExportFormat) => {
    active.current?.abort();
    const mine = new AbortController();
    active.current = mine;
    setExporting(format);
    setProgress(null);
    setExportError(null);
    setExported(null);
    try {
      const file = await exportReport(base, body(), format, {
        signal: mine.signal,
        progress: (received) => {
          if (!mine.signal.aborted) setProgress(received);
        },
      });
      if (mine.signal.aborted) return;
      setExported(file.filename);
      feel.done();
    } catch (reason) {
      if (mine.signal.aborted) return;
      if (reason instanceof ApiError && reason.status === 401) lost();
      setExportError(exportFailure(reason));
      feel.refused();
    } finally {
      if (active.current === mine) {
        active.current = null;
        setExporting(null);
        setProgress(null);
      }
    }
  };

  const unitOptions = fleet.data?.vehicles ?? [];
  const groupOptions = groups.data?.groups ?? [];
  const runnable = decision.state === 'ready';

  return (
    <Page>
      <Stack.Screen options={{ title: report.name }} />
      {!runnable && decision.message ? <Refusal inset>{decision.message}</Refusal> : null}
      {fleet.error ? (
        <Refusal inset>{readFailure(fleet.error, fleet.cause)}</Refusal>
      ) : null}
      {groups.error ? (
        <Refusal inset>{readFailure(groups.error, groups.cause)}</Refusal>
      ) : null}
      <Group title="Period" note="Both days are local calendar days and both are included.">
        <ListRow title={`${range.from} to ${range.to}`} subtitle={report.name} chevron={false} />
      </Group>
      <Inset>
        <Segments
          choices={PERIOD_CHOICES}
          chosen={period}
          label="Report period"
          onChoose={setPeriod}
        />
      </Inset>
      <Group title="Unit groups" note="Read as their members on the day and joined with units.">
        {groups.loading ? (
          <ListRow title="Reading unit groups…" chevron={false} />
        ) : groupOptions.length === 0 ? (
          <ListRow title="No unit groups on this install." chevron={false} />
        ) : (
          groupOptions.map((group) => {
            const on = pick.groupIds.includes(group.id);
            return (
              <ListRow
                key={group.id}
                title={group.name}
                subtitle={`${group.unitIds.length} units`}
                icon={on ? 'checkmark.circle' : 'person.2'}
                selected={on}
                onPress={() =>
                  setPick({ ...pick, groupIds: toggleId(pick.groupIds, group.id, !on) })
                }
              />
            );
          })
        )}
      </Group>
      <Group title="Units" note="No units picked runs every unit.">
        {fleet.loading ? (
          <ListRow title="Reading units…" chevron={false} />
        ) : unitOptions.length === 0 ? (
          <ListRow title="No units on this install." chevron={false} />
        ) : (
          unitOptions.map((unit) => {
            const on = pick.unitIds.includes(unit.id);
            return (
              <ListRow
                key={unit.id}
                title={unitTitle(unit)}
                icon={on ? 'checkmark.circle' : 'car'}
                selected={on}
                onPress={() => setPick({ ...pick, unitIds: toggleId(pick.unitIds, unit.id, !on) })}
              />
            );
          })
        )}
      </Group>
      {runnable ? (
        <Inset gap={SPACE.sm}>
          <Button
            label="Run report"
            icon="arrow.clockwise"
            busy={run.busy}
            onPress={() => void startRun()}
          />
          <Button
            label="Export CSV"
            icon="arrow.down.circle"
            kind="tinted"
            busy={exporting === 'csv'}
            disabled={exporting !== null && exporting !== 'csv'}
            onPress={() => void startExport('csv')}
          />
          <Button
            label="Export Markdown"
            icon="arrow.down.circle"
            kind="tinted"
            busy={exporting === 'md'}
            disabled={exporting !== null && exporting !== 'md'}
            onPress={() => void startExport('md')}
          />
          {exporting && progress !== null ? (
            <Txt face="footnote" tone="muted" style={{ paddingHorizontal: GUTTER }} tabular>
              {`Downloading ${bytes(progress)}…`}
            </Txt>
          ) : null}
          {exported ? (
            <Txt face="footnote" tone="muted" style={{ paddingHorizontal: GUTTER }}>
              {`Shared ${exported}`}
            </Txt>
          ) : null}
        </Inset>
      ) : null}
      <Refusal inset>{run.error ?? exportError}</Refusal>
      {result ? <ResultView result={result} units={units} zone={zone} /> : null}
    </Page>
  );
}

