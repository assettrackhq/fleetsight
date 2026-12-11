import { createContext, type ReactNode, useContext, useMemo } from 'react';
import { useColorScheme } from 'react-native';
import { type Mode, PALETTE, type Palette } from './tokens';

export * from './tokens';
export * from './type';

export interface Theme {
  mode: Mode;
  c: Palette;
}

// Every text, pill and card asks for the palette. Subscribing to the phone's appearance once here,
// instead of once per component, is the difference between one listener and one per mounted node.
const Held = createContext<Theme | null>(null);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const mode: Mode = useColorScheme() === 'dark' ? 'dark' : 'light';
  const value = useMemo<Theme>(() => ({ mode, c: PALETTE[mode] }), [mode]);
  return <Held.Provider value={value}>{children}</Held.Provider>;
}

/** The phone's own light or dark, which is the only appearance setting this app has. */
export function useTheme(): Theme {
  const held = useContext(Held);
  if (!held) throw new Error('useTheme outside ThemeProvider');
  return held;
}
