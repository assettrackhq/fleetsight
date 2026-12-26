// The one appearance value this app draws with is its theme. Everything else in the stored look
// is sent back exactly as it came, so a choice made on the web console is never reset here.
import { useAccountWrite } from '@/api/account';
import { useSession } from '@/api/session';
import { feel } from '@/lib/feel';
import { GUTTER } from '@/theme';
import { type Choice, Group, Page, Refusal, Segments } from '@/ui';
import { PLAIN_LOOK } from './look';

const THEME_CHOICES: Choice<'light' | 'dark' | 'system'>[] = [
  { value: 'system', label: 'System' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
];

export default function AppearanceScreen() {
  const { me, amend } = useSession();
  const put = useAccountWrite('put', '/v1/auth/appearance');
  const held = me?.appearance ?? PLAIN_LOOK;
  const chosen = me?.appearance?.theme ?? 'system';

  const choose = async (theme: 'light' | 'dark' | 'system') => {
    const body = { ...held, theme };
    if ((await put.send({ body })) === null) return feel.refused();
    amend({ appearance: body });
    feel.done();
  };

  return (
    <Page>
      <Group
        title="Theme"
        note="Light, dark, or follow the phone. Every other appearance choice you saved stays unchanged."
      >
        <Segments
          choices={THEME_CHOICES}
          chosen={chosen}
          onChoose={(theme) => void choose(theme)}
          label="Theme"
          style={{ margin: GUTTER }}
        />
      </Group>
      <Refusal inset>{put.error}</Refusal>
    </Page>
  );
}
