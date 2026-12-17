import { THEMES } from '@fleetsight/contract';
import { setAppearance, useAppearance } from '@/app/appearance';
import { Monitor, Moon, Sun } from '@/components/icons';
import { m } from '@/paraglide/messages.js';
import { Flyout } from './flyout.js';
import { GLYPH, labelClass, rowClass } from './row.js';

const GLYPH_OF = { light: Sun, dark: Moon, system: Monitor };
const NAME_OF = {
  light: m.shell_term_theme_light(),
  dark: m.shell_term_theme_dark(),
  system: m.shell_term_theme_system(),
};

/// Light, dark or whatever the system says, where the rest of the account's own switches are. The
/// whole of the look is in the Account page's Appearance section; this row is the one switch worth a click.
function Appearance({ collapsed }: { collapsed: boolean }) {
  const { theme } = useAppearance();
  const Glyph = GLYPH_OF[theme];
  const next = THEMES[(THEMES.indexOf(theme) + 1) % THEMES.length] ?? 'light';
  const button = (
    <button
      type="button"
      onClick={() => setAppearance({ theme: next })}
      aria-label={m.shell_tip_appearance_switch({ theme: NAME_OF[theme], next: NAME_OF[next] })}
      title={collapsed ? m.shell_tip_switch_to({ next: NAME_OF[next] }) : undefined}
      className={rowClass(collapsed, 'text-muted-foreground hover:bg-border/50')}
    >
      <Glyph className={GLYPH} />
      <span className={labelClass(collapsed, collapsed ? undefined : 'flex-1 text-left')}>
        {m.common_term_appearance()}
      </span>
      {collapsed ? null : <span className="text-caption">{NAME_OF[theme]}</span>}
    </button>
  );
  if (collapsed)
    return (
      <Flyout trigger={button}>
        <span className="block px-2 py-1 text-body font-medium">{NAME_OF[theme]}</span>
      </Flyout>
    );
  return button;
}

export { Appearance };
