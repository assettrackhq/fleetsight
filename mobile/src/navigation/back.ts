import { type Href, router, useCanGoBack } from 'expo-router';
import type { ColorValue } from 'react-native';
import { backChoice } from './routes';

export type HeaderProps = { canGoBack?: boolean; tintColor?: ColorValue };

/** Pop ordinary pushes; give a destination opened by a cold link somewhere useful to go back to. */
export const useBack = (fallback: Href, hasHistory?: boolean) => {
  const local = useCanGoBack();
  return () => {
    const next = backChoice(hasHistory ?? local, fallback);
    if (next.action === 'pop') router.back();
    else router.replace(next.href);
  };
};
