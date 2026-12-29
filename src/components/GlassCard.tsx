import React from 'react';
import { Platform, StyleProp, StyleSheet, View, ViewStyle } from 'react-native';
import { BlurView } from 'expo-blur';
import { blurTokens, getTheme, radii, ThemeMode } from '../theme/tokens';
import type { BlurTargetRef } from './AmbientCanvas';

interface GlassCardProps {
  themeMode: ThemeMode;
  blurTarget?: BlurTargetRef;
  variant?: 'surface' | 'modal';
  intensity?: number;
  borderRadius?: number;
  style?: StyleProp<ViewStyle>;
  contentStyle?: StyleProp<ViewStyle>;
  children: React.ReactNode;
}

/**
 * Translucent Optical Glass container with Android `dimezisBlurView` blur,
 * `overflow: 'hidden'`, and a 1px specular rim border.
 */
export const GlassCard: React.FC<GlassCardProps> = ({
  themeMode,
  blurTarget,
  variant = 'surface',
  intensity,
  borderRadius = radii.lg,
  style,
  contentStyle,
  children,
}) => {
  const theme = getTheme(themeMode);
  const resolvedIntensity =
    intensity ?? (variant === 'modal' ? blurTokens.modalIntensity : blurTokens.surfaceIntensity);
  const tintBackground = variant === 'modal' ? theme.glassModalSurface : theme.glassSurface;

  return (
    <View
      collapsable={false}
      style={[
        styles.container,
        {
          borderRadius,
          borderColor: theme.specularBorder,
          backgroundColor: tintBackground,
        },
        style,
      ]}
    >
      {blurTarget ? (
        <BlurView
          collapsable={false}
          pointerEvents="none"
          blurTarget={blurTarget}
          blurMethod="dimezisBlurView"
          tint={theme.glassTint}
          intensity={resolvedIntensity}
          blurReductionFactor={Platform.OS === 'android' ? 4 : undefined}
          style={StyleSheet.absoluteFill}
        />
      ) : null}
      <View
        pointerEvents="none"
        style={[
          styles.topRim,
          { backgroundColor: theme.specularHighlight },
        ]}
      />
      <View style={[styles.content, contentStyle]}>{children}</View>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    overflow: 'hidden',
    borderWidth: 1,
    position: 'relative',
  },
  topRim: {
    position: 'absolute',
    top: 0,
    left: 16,
    right: 16,
    height: 1,
    opacity: 0.45,
  },
  content: {
    position: 'relative',
    zIndex: 1,
  },
});
