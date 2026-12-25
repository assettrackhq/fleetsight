// The one thing above every screen: the palette, the session, and the native stack.
import {
  DarkTheme,
  DefaultTheme,
  type ErrorBoundaryProps,
  ThemeProvider as NavTheme,
  Stack,
} from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { type ReactNode, useMemo } from 'react';
import { View } from 'react-native';
import { SessionProvider, useSession } from '@/api/session';
import { ThemeProvider, useTheme } from '@/theme';
import { Button, Empty, SheetHost } from '@/ui';

// The saved theme lives on `me`, so the palette sits inside the session that reads it.
function AccountTheme({ children }: { children: ReactNode }) {
  const { me } = useSession();
  return <ThemeProvider look={me?.appearance?.theme}>{children}</ThemeProvider>;
}

function Shell() {
  const { mode, c } = useTheme();
  // The navigation bar, its back button and every other thing UIKit draws for the stack read
  // their appearance from this theme, not from the phone: without it they are pinned to the
  // light one and a dark screen gets a white back button. The colours are this app's own.
  const chrome = useMemo(() => {
    const base = mode === 'dark' ? DarkTheme : DefaultTheme;
    return {
      ...base,
      colors: {
        ...base.colors,
        primary: c.accent,
        background: c.background,
        card: c.card,
        text: c.foreground,
        border: c.border,
        notification: c.danger,
      },
    };
  }, [mode, c]);

  return (
    <NavTheme value={chrome}>
      <View style={{ flex: 1, backgroundColor: c.background }}>
        <StatusBar style={mode === 'dark' ? 'light' : 'dark'} />
        <Stack
          screenOptions={{ headerShown: false, contentStyle: { backgroundColor: c.background } }}
        >
          <Stack.Screen name="sign-in" />
          <Stack.Screen name="forgot" />
          <Stack.Screen name="reset" />
          <Stack.Screen name="confirm-email/[token]" />
          <Stack.Screen name="(app)" />
        </Stack>
        <SheetHost />
      </View>
    </NavTheme>
  );
}

export default function Root() {
  return (
    <SessionProvider>
      <AccountTheme>
        <Shell />
      </AccountTheme>
    </SessionProvider>
  );
}

// Replaces the whole tree below the root, providers included, so it brings its own theme.
export function ErrorBoundary({ retry }: ErrorBoundaryProps) {
  return (
    <ThemeProvider>
      <Fallback retry={retry} />
    </ThemeProvider>
  );
}

function Fallback({ retry }: { retry: () => Promise<void> }) {
  const { c } = useTheme();
  return (
    <View style={{ flex: 1, justifyContent: 'center', backgroundColor: c.background }}>
      <Empty icon="exclamationmark.triangle">Something went wrong on this screen.</Empty>
      <View style={{ alignItems: 'center' }}>
        <Button label="Try again" kind="tinted" onPress={() => void retry()} />
      </View>
    </View>
  );
}
