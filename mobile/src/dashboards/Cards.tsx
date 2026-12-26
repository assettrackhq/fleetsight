// Every card keeps the order and title of its dashboard. Report answers go through the renderer
// shared with saved reports; active cards the server cannot run keep an explicit console fallback.
import { View } from 'react-native';
import type { Measurement, UnitCard } from '@/api/schema';
import { GUTTER, SPACE } from '@/theme';
import { Card, Empty, Refusal, Txt } from '@/ui';
import { ResultView } from '../reports/render';
import { type BoardItem, consoleOnly } from './params';

function ConsoleCard({ card }: { card: UnitCard }) {
  const title = card.config.title ?? `${card.config.show} card`;
  return (
    <Card>
      <Txt face="subhead" weight="600" heading>
        {title}
      </Txt>
      <Txt face="callout" tone="muted">
        {`The console shows this ${card.config.data} ${card.config.show} card.`}
      </Txt>
    </Card>
  );
}

function BoardCard({ item, units, zone }: { item: BoardItem; units: Measurement; zone?: string }) {
  const { card, ran } = item;
  if (!ran && card && consoleOnly(card)) return <ConsoleCard card={card} />;
  const title = ran?.title ?? card?.config.title ?? item.key;
  if (ran?.error) {
    return (
      <Card>
        <Txt face="subhead" weight="600" heading>
          {title}
        </Txt>
        <Refusal>{ran.error}</Refusal>
      </Card>
    );
  }
  if (ran?.view.kind === 'text' && !ran.answer) {
    return (
      <Card>
        <Txt face="subhead" weight="600" heading>
          {title}
        </Txt>
        <Txt face="callout" tone="muted">
          {ran.view.text ?? ''}
        </Txt>
      </Card>
    );
  }
  return (
    <View style={{ gap: SPACE.sm }}>
      <Txt face="subhead" weight="600" heading style={{ paddingHorizontal: GUTTER }}>
        {title}
      </Txt>
      {ran?.answer ? (
        <>
          <ResultView result={ran.answer} kind={ran.view.kind} units={units} zone={zone} />
          {ran.rowsTotal !== undefined ? (
            <Txt face="footnote" tone="muted" style={{ paddingHorizontal: GUTTER }} tabular>
              {`Showing ${ran.answer.rows.length} of ${ran.rowsTotal} rows; the install shortened this card.`}
            </Txt>
          ) : null}
        </>
      ) : (
        <Card>
          <Txt face="callout" tone="muted">
            {ran ? 'This card returned no answer.' : 'Run this dashboard to read this card.'}
          </Txt>
        </Card>
      )}
    </View>
  );
}

export function DashboardCards({
  items,
  units,
  zone,
}: {
  items: BoardItem[];
  units: Measurement;
  zone?: string;
}) {
  if (items.length === 0) return <Empty icon="square.grid.2x2">This dashboard has no cards.</Empty>;
  return (
    <View style={{ flexDirection: 'column', marginHorizontal: GUTTER, gap: SPACE.xl }}>
      {items.map((item) => (
        <BoardCard key={item.key} item={item} units={units} zone={zone} />
      ))}
    </View>
  );
}
