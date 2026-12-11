import { createContext, type ReactNode, useContext, useEffect, useMemo, useState } from 'react';
import { AccessibilityInfo, useColorScheme } from 'react-native';
import { type Mode, PALETTE, type Palette } from './tokens';

export * from './tokens';
export * from './type';

export interface Theme {
  mode: Mode;
  c: Palette;
  /**
   * What Settings › Accessibility › Reduce Motion asks for. Movement in this app is decoration —
   * a map easing to its new frame, a panel folding away — so every animation reads this first and
   * jumps to the end state instead when it is on.
   */
  reduceMotion: boolean;
}

// Every text, pill and card asks for the palette. Subscribing to the phone's appearance once here,
// instead of once per component, is the difference between one listener and one per mounted node.
const Held = createContext<Theme | null>(null);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const mode: Mode = useColorScheme() === 'dark' ? 'dark' : 'light';
  const [reduceMotion, setReduceMotion] = useState(false);

  useEffect(() => {
    let alive = true;
    void AccessibilityInfo.isReduceMotionEnabled().then((on) => {
      if (alive) setReduceMotion(on);
    });
    const held = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduceMotion);
    return () => {
      alive = false;
      held.remove();
    };
  }, []);

  const value = useMemo<Theme>(
    () => ({ mode, c: PALETTE[mode], reduceMotion }),
    [mode, reduceMotion],
  );
  return <Held.Provider value={value}>{children}</Held.Provider>;
}

/** The phone's own light or dark, which is the only appearance setting this app has. */
export function useTheme(): Theme {
  const held = useContext(Held);
  if (!held) throw new Error('useTheme outside ThemeProvider');
  return held;
}
