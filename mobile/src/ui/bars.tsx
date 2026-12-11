// A row of bars drawn with views: enough for a speed trace, and no chart library to carry.
import { View } from 'react-native';
import { RADIUS, SPACE, type Tone, toneColor, useTheme } from '@/theme';
import { Row, Txt } from './base';

export interface BarsProps {
  values: number[];
  /** The bar at this index is drawn in the accent: the moment the chart is about. */
  mark?: number | null;
  tone?: Tone;
  height?: number;
  /** What VoiceOver reads for the whole chart; the bars themselves are not elements. */
  label: string;
  /** Under the left and right ends, such as the times the window spans. */
  ends?: [string, string];
}

export function Bars({ values, mark = null, tone = 'info', height = 72, label, ends }: BarsProps) {
  const { c } = useTheme();
  const top = Math.max(1, ...values);
  return (
    <View style={{ gap: SPACE.xs }}>
      <View
        accessible
        accessibilityLabel={label}
        style={{ height, flexDirection: 'row', alignItems: 'flex-end', gap: 1 }}
      >
        {values.map((value, at) => (
          <View
            // biome-ignore lint/suspicious/noArrayIndexKey: a bar is its position in the series
            key={at}
            style={{
              flex: 1,
              height: Math.max(2, (value / top) * height),
              borderRadius: RADIUS.sm / 4,
              backgroundColor: at === mark ? c.accent : `${toneColor(c, tone)}66`,
            }}
          />
        ))}
      </View>
      {ends ? (
        <Row between>
          <Txt face="caption" tone="muted" tabular>
            {ends[0]}
          </Txt>
          <Txt face="caption" tone="muted" tabular>
            {ends[1]}
          </Txt>
        </Row>
      ) : null}
    </View>
  );
}
