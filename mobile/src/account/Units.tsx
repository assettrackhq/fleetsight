// Units belong to the reader. Saving them folds the whole set into the session, so every screen
// already open reads the new unit at once rather than waiting for a sign-in.
import { useAccountWrite } from '@/api/account';
import type { Measurement } from '@/api/schema';
import { useSession } from '@/api/session';
import { feel } from '@/lib/feel';
import { GUTTER } from '@/theme';
import { type Choice, Group, Page, Refusal, Segments } from '@/ui';

type Quantity = keyof Measurement;

const CHOICES: { [K in Quantity]: Choice<Measurement[K]>[] } = {
  speed: [
    { value: 'kmh', label: 'km/h' },
    { value: 'mph', label: 'mph' },
  ],
  distance: [
    { value: 'km', label: 'km' },
    { value: 'mi', label: 'mi' },
  ],
  volume: [
    { value: 'l', label: 'L' },
    { value: 'gal', label: 'gal' },
  ],
  temperature: [
    { value: 'c', label: '°C' },
    { value: 'f', label: '°F' },
  ],
};

const TITLE: Record<Quantity, string> = {
  speed: 'Speed',
  distance: 'Distance',
  volume: 'Volume',
  temperature: 'Temperature',
};

const ORDER: Quantity[] = ['speed', 'distance', 'volume', 'temperature'];

export default function Units() {
  const { measurement, amend } = useSession();
  const put = useAccountWrite('put', '/v1/auth/measurement');

  const choose = async <K extends Quantity>(key: K, value: Measurement[K]) => {
    const body: Measurement = { ...measurement };
    body[key] = value;
    if ((await put.send({ body })) === null) return feel.refused();
    amend({ measurement: body });
    feel.done();
  };

  return (
    <Page>
      {ORDER.map((key) => (
        <Group key={key} title={TITLE[key]}>
          <Segments
            choices={CHOICES[key]}
            chosen={measurement[key]}
            onChoose={(value) => void choose(key, value as Measurement[typeof key])}
            label={TITLE[key]}
            style={{ margin: GUTTER }}
          />
        </Group>
      ))}
      <Refusal inset>{put.error}</Refusal>
    </Page>
  );
}
