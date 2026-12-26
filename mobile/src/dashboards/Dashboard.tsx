// One saved dashboard: native parameters and one run by id. No definition, layout or share is
// written, copied or persisted by this screen.
import { Stack } from 'expo-router';
import { useEffect, useState } from 'react';
import { accessDecision, useAccess } from '@/api/access';
import type { ApiError } from '@/api/client';
import { readFailure } from '@/api/failure';
import { useLoad, useSend } from '@/api/hooks';
import type { RanScreen, ScreenParameters } from '@/api/schema';
import { useSession } from '@/api/session';
import { feel } from '@/lib/feel';
import { dayStamp } from '@/lib/readerTime';
import { RecordMissing } from '@/navigation/RecordMissing';
import { Busy, Button, Empty, Inset, Page, Refusal, Txt } from '@/ui';
import { DashboardCards } from './Cards';
import { dashboardsHref } from './nav';
import { DashboardParameters } from './Parameters';
import { boardItems, initialParameters, runBody } from './params';

export function DashboardDetail({ id }: { id: string }) {
  const { measurement: units, readerTimezone } = useSession();
  const zone = readerTimezone ?? undefined;
  const today = dayStamp(0, zone);
  const access = useAccess();
  const decision = accessDecision(access, 'report.run');
  const runnable = decision.state === 'ready';
  const board = useLoad('/v1/dashboards/{id}', {
    params: { id },
    skip: !runnable,
    resetOnKeyChange: true,
  });
  const run = useSend('post', '/v1/dashboards/{id}/run');
  const [parameters, setParameters] = useState<ScreenParameters>(() =>
    initialParameters(undefined, today),
  );
  const [result, setResult] = useState<RanScreen | null>(null);

  useEffect(() => {
    setParameters(initialParameters(board.data?.definition.parameters, today));
    setResult(null);
  }, [board.data, today]);

  const startRun = async () => {
    const answer = await run.send({ params: { id }, body: runBody(parameters) });
    if (answer === null) {
      feel.refused();
      return;
    }
    setResult(answer);
    feel.done();
  };

  if (decision.state === 'loading') return <Busy label="Checking dashboard access…" />;
  if (!runnable) {
    return (
      <Page>
        <Stack.Screen options={{ title: 'Dashboard' }} />
        <Refusal inset>{decision.message}</Refusal>
      </Page>
    );
  }
  if (board.loading) return <Busy label="Reading dashboard…" />;
  if (!board.data) {
    const missing =
      board.cause instanceof Error && 'status' in board.cause
        ? (board.cause as ApiError).status === 404
        : false;
    if (missing) {
      const gone = 'This dashboard is no longer available.';
      return <RecordMissing fallback={dashboardsHref}>{gone}</RecordMissing>;
    }
    return (
      <Page>
        <Stack.Screen options={{ title: 'Dashboard' }} />
        <Refusal inset>
          {board.error
            ? readFailure(board.error, board.cause)
            : 'This dashboard could not be read.'}
        </Refusal>
        <Inset>
          <Button label="Try again" icon="arrow.clockwise" kind="tinted" onPress={board.reload} />
        </Inset>
      </Page>
    );
  }

  const cards = board.data.definition.cards;
  const items = result ? boardItems(cards, result.widgets) : [];
  return (
    <Page>
      <Stack.Screen options={{ title: board.data.name }} />
      <DashboardParameters
        value={parameters}
        onChange={setParameters}
        onRun={() => void startRun()}
        busy={run.busy}
      />
      <Refusal inset>{run.error}</Refusal>
      {result ? (
        <>
          <Txt face="footnote" tone="muted" style={{ paddingHorizontal: 16 }}>
            {`Results for ${result.name ?? board.data.name}`}
          </Txt>
          {cards.length === 0 && result.widgets.length === 0 ? (
            <Empty icon="square.grid.2x2">This dashboard has no cards.</Empty>
          ) : (
            <DashboardCards items={items} units={units} zone={zone} />
          )}
        </>
      ) : null}
    </Page>
  );
}
