// More -> Dashboards: every saved screen this signer may read. Authoring remains in the console.
import { Stack } from 'expo-router';
import { readFailure } from '@/api/failure';
import { useLoad } from '@/api/hooks';
import type { Dashboard } from '@/api/schema';
import { go } from '@/flows/go';
import { Busy, Button, Empty, Group, Inset, ListRow, Page, Refusal } from '@/ui';
import { dashboardHref } from './nav';

export function DashboardRow({ dashboard }: { dashboard: Dashboard }) {
  return (
    <ListRow
      title={dashboard.name}
      subtitle={`${dashboard.createdByName ?? 'Unknown author'} · ${
        dashboard.visibility === 'private' ? 'Private' : 'Install'
      }`}
      icon="square.grid.2x2"
      onPress={go(dashboardHref(dashboard.id))}
    />
  );
}

export default function Dashboards() {
  const load = useLoad('/v1/dashboards');
  const dashboards = load.data?.dashboards ?? [];
  return (
    <Page>
      <Stack.Screen options={{ title: 'Dashboards' }} />
      {load.error ? (
        <Refusal inset>{readFailure(load.error, load.cause)}</Refusal>
      ) : load.loading ? (
        <Busy label="Reading dashboards…" />
      ) : dashboards.length === 0 ? (
        <Empty icon="square.grid.2x2">This install keeps no dashboards you can read.</Empty>
      ) : (
        <Group title="Dashboards" note="Saved screens run with your chosen parameters.">
          {dashboards.map((dashboard) => (
            <DashboardRow key={dashboard.id} dashboard={dashboard} />
          ))}
        </Group>
      )}
      {load.error ? (
        <Inset>
          <Button label="Try again" icon="arrow.clockwise" kind="tinted" onPress={load.reload} />
        </Inset>
      ) : null}
    </Page>
  );
}
