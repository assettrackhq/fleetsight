import { createContext, type ReactNode, useContext, useMemo } from 'react';
import { useColorScheme } from 'react-native';
import { type Mode, PALETTE, type Palette } from './tokens';

export * from './tokens';
export * from './type';

export interface Theme {
  mode: Mode;
  c: Palette;
}

/** The three looks the app understands: the phone's own, or one chosen for the account. */
export type Look = 'light' | 'dark' | 'system';

// Every text, pill and card asks for the palette. Subscribing to the phone's appearance once here,
// instead of once per component, is the difference between one listener and one per mounted node.
const Held = createContext<Theme | null>(null);

export function ThemeProvider({
  children,
  look = 'system',
}: {
  children: ReactNode;
  /** The signed-in person's saved theme, or `system` until they chose one. */
  look?: Look | null;
}) {
  const phone: Mode = useColorScheme() === 'dark' ? 'dark' : 'light';
  const mode: Mode = look === 'light' || look === 'dark' ? look : phone;
  const value = useMemo<Theme>(() => ({ mode, c: PALETTE[mode] }), [mode]);
  return <Held.Provider value={value}>{children}</Held.Provider>;
}

/** The palette for the mode the person chose, which is the phone's own until they choose one. */
export function useTheme(): Theme {
  const held = useContext(Held);
  if (!held) throw new Error('useTheme outside ThemeProvider');
  return held;
}
