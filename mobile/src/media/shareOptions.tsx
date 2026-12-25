import { useState } from 'react';
import { Switch } from 'react-native';
import { ListRow } from '@/ui';
import type { SharePreferences } from './share';

export function ShareOptions({
  busy,
  onShare,
}: {
  busy: boolean;
  onShare: (preferences: SharePreferences) => void;
}) {
  const [map, setMap] = useState(false);
  const [sensors, setSensors] = useState(false);
  return (
    <>
      <ListRow
        title="Share route"
        subtitle="Include the unit's route over the files' time"
        trailing={
          <Switch
            accessibilityLabel="Share route"
            value={map}
            onValueChange={setMap}
            disabled={busy}
          />
        }
        chevron={false}
      />
      <ListRow
        title="Share sensor charts"
        subtitle="Include the sensor charts over the files' time"
        trailing={
          <Switch
            accessibilityLabel="Share sensor charts"
            value={sensors}
            onValueChange={setSensors}
            disabled={busy}
          />
        }
        chevron={false}
      />
      <ListRow
        title="Share a link"
        subtitle="Choose how long the link stays open"
        icon="link"
        iconTone="info"
        onPress={busy ? undefined : () => onShare({ map, sensors })}
      />
    </>
  );
}
