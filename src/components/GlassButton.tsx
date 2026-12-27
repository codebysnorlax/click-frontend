import React from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleProp,
  StyleSheet,
  Text,
  TextStyle,
  View,
  ViewStyle,
} from 'react-native';
import { BlurView } from 'expo-blur';
import { blurTokens, brandColors, getTheme, radii, ThemeMode, typography } from '../theme/tokens';
import type { BlurTargetRef } from './AmbientCanvas';

export type GlassButtonVariant = 'default' | 'primary' | 'danger' | 'icon';

interface GlassButtonProps {
  themeMode: ThemeMode;
  onPress: () => void;
  title?: string;
  variant?: GlassButtonVariant;
  blurTarget?: BlurTargetRef;
  disabled?: boolean;
  loading?: boolean;
  /** Optional 0..1 fill ratio (used for ConfirmationOverlay 5s countdown Done pill). */
  progressRatio?: number;
  leftIcon?: React.ReactNode;
  rightIcon?: React.ReactNode;
  accessibilityLabel?: string;
  style?: StyleProp<ViewStyle>;
  textStyle?: StyleProp<TextStyle>;
  children?: React.ReactNode;
}

/**
 * Optical Glass pill / circular button using `BlurView` (`dimezisBlurView`),
 * `overflow: 'hidden'`, and 1px specular borders.
 */
export const GlassButton: React.FC<GlassButtonProps> = ({
  themeMode,
  onPress,
  title,
  variant = 'default',
  blurTarget,
  disabled = false,
  loading = false,
  progressRatio,
  leftIcon,
  rightIcon,
  accessibilityLabel,
  style,
  textStyle,
  children,
}) => {
  const theme = getTheme(themeMode);

  let surfaceColor = theme.glassSurface;
  let borderColor = theme.specularBorder;
  let labelColor = theme.onSurface;

  if (variant === 'primary') {
    surfaceColor = theme.glassPrimarySurface;
    borderColor = theme.glassPrimaryBorder;
    labelColor = themeMode === 'light' ? '#FFFFFF' : brandColors.glassWhite;
  } else if (variant === 'danger') {
    surfaceColor = theme.glassDangerSurface;
    borderColor = theme.glassDangerBorder;
    labelColor = themeMode === 'light' ? theme.error : '#F5C2C2';
  }

  const clampedProgress =
    typeof progressRatio === 'number' ? Math.max(0, Math.min(1, progressRatio)) : null;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? title}
      accessibilityState={{ disabled: disabled || loading }}
      disabled={disabled || loading}
      onPress={onPress}
      style={({ pressed }) => [
        styles.base,
        variant === 'icon' ? styles.iconShape : styles.pillShape,
        {
          backgroundColor: pressed ? theme.glassSurfacePressed : surfaceColor,
          borderColor,
          opacity: disabled ? 0.5 : 1,
          transform: [{ scale: pressed ? 0.975 : 1 }],
        },
        style,
      ]}
    >
      {blurTarget ? (
        <BlurView
          blurTarget={blurTarget}
          blurMethod="dimezisBlurView"
          tint={theme.glassTint}
          intensity={blurTokens.controlIntensity}
          style={StyleSheet.absoluteFill}
        />
      ) : null}

      {clampedProgress !== null && (
        <View
          pointerEvents="none"
          style={[
            styles.progressFill,
            {
              width: `${clampedProgress * 100}%`,
              backgroundColor: 'rgba(78, 159, 118, 0.36)',
            },
          ]}
        />
      )}

      <View
        pointerEvents="none"
        style={[
          styles.specularTop,
          { backgroundColor: theme.specularHighlight },
        ]}
      />

      <View style={styles.innerRow}>
        {loading ? (
          <ActivityIndicator size="small" color={labelColor} />
        ) : (
          <>
            {leftIcon}
            {title ? (
              <Text style={[typography.labelLg, { color: labelColor }, textStyle]} numberOfLines={1}>
                {title}
              </Text>
            ) : null}
            {children}
            {rightIcon}
          </>
        )}
      </View>
    </Pressable>
  );
};

const styles = StyleSheet.create({
  base: {
    overflow: 'hidden',
    borderWidth: 1,
    position: 'relative',
    alignItems: 'center',
    justifyContent: 'center',
  },
  pillShape: {
    borderRadius: radii.full,
    minHeight: 44,
    paddingHorizontal: 18,
    paddingVertical: 10,
  },
  iconShape: {
    borderRadius: radii.full,
    width: 44,
    height: 44,
  },
  progressFill: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
  },
  specularTop: {
    position: 'absolute',
    top: 0,
    left: 14,
    right: 14,
    height: 1,
    opacity: 0.48,
  },
  innerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    zIndex: 1,
  },
});
