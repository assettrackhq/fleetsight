// Small pieces the read-only rule and template screens share: the console note and a labelled
// fact whose text may wrap past one row.
import type { ReactNode } from 'react';
import { View } from 'react-native';
import { GUTTER, SPACE } from '@/theme';
import { Inset, Txt } from '@/ui';

/** Every provenance screen says where the rule or template is actually changed. */
export function ReadOnlyNote({ children }: { children: ReactNode }) {
  return (
    <Inset>
      <Txt face="footnote" tone="muted">
        {children}
      </Txt>
    </Inset>
  );
}

export const ALERT_RULES_NOTE = 'Alert rules are changed in the Routly console. Read-only here.';
export const SENSOR_TEMPLATES_NOTE =
  'Sensor templates are changed in the Routly console. Read-only here.';

/** A label above its wrapped value, inside a Group's card. */
export function Fact({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View style={{ paddingHorizontal: GUTTER, paddingVertical: SPACE.sm, gap: 2 }}>
      <Txt face="footnote" tone="muted">
        {title}
      </Txt>
      {typeof children === 'string' ? <Txt face="body">{children}</Txt> : children}
    </View>
  );
}
