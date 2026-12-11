// The one thing above every screen: the palette, the session, and the native stack.
import { DarkTheme, DefaultTheme, ThemeProvider as NavTheme, Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useMemo } from 'react';
import { View } from 'react-native';
import { SessionProvider } from '@/api/session';
import { ThemeProvider, useTheme } from '@/theme';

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
        <SessionProvider>
          <Stack
            screenOptions={{ headerShown: false, contentStyle: { backgroundColor: c.background } }}
          >
            <Stack.Screen name="sign-in" />
            <Stack.Screen name="(app)" />
          </Stack>
        </SessionProvider>
      </View>
    </NavTheme>
  );
}

export default function Root() {
  return (
    <ThemeProvider>
      <Shell />
    </ThemeProvider>
  );
}
