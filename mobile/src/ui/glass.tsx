// A control floating over something — a map, a video — needs a surface of its own, and on iOS that
// surface is the system's, not a grey rectangle. Liquid Glass where the phone has it; the blur it
// replaced where it does not, so the same component is right on every version the app supports.

import { BlurView } from 'expo-blur';
import { GlassView, isLiquidGlassAvailable } from 'expo-glass-effect';
import type { ReactNode } from 'react';
import type { StyleProp, ViewStyle } from 'react-native';
import { useTheme } from '@/theme';

const LIQUID = isLiquidGlassAvailable();

export function Glass({
  children,
  radius,
  style,
}: {
  children: ReactNode;
  /** Glass is cut to a shape; a square-cornered one reads as a panel, which it is not. */
  radius: number;
  style?: StyleProp<ViewStyle>;
}) {
  const { mode } = useTheme();
  const shape: ViewStyle = { borderRadius: radius, borderCurve: 'continuous', overflow: 'hidden' };
  if (LIQUID) {
    return (
      <GlassView glassEffectStyle="regular" isInteractive style={[shape, style]}>
        {children}
      </GlassView>
    );
  }
  return (
    <BlurView
      intensity={70}
      tint={mode === 'dark' ? 'systemThickMaterialDark' : 'systemThickMaterialLight'}
      style={[shape, style]}
    >
      {children}
    </BlurView>
  );
}
