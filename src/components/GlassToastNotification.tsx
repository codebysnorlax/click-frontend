import React, { useCallback, useEffect, useMemo, useRef } from 'react';
import {
  PanResponder,
  Platform,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { BlurView } from 'expo-blur';
import Animated, {
  cancelAnimation,
  Easing,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  blurTokens,
  brandColors,
  getTheme,
  ThemeMode,
  typography,
} from '../theme/tokens';
import type { BlurTargetRef } from './AmbientCanvas';

export type GlassToastTone = 'success' | 'error' | 'info';

export interface GlassToastData {
  id: number;
  message: string;
  tone: GlassToastTone;
}

interface GlassToastNotificationProps {
  toast: GlassToastData | null;
  themeMode: ThemeMode;
  blurTarget?: BlurTargetRef;
  durationMs?: number;
  onDismiss: (id: number) => void;
}

const DEFAULT_DURATION_MS = 3000;
const SWIPE_DISMISS_DISTANCE = 72;
const SWIPE_DISMISS_VELOCITY = 0.55;
const ENTER_SPRING = {
  damping: 16,
  stiffness: 215,
  mass: 0.85,
} as const;
const SNAP_BACK_SPRING = {
  damping: 15,
  stiffness: 245,
  mass: 0.78,
} as const;

export const GlassToastNotification: React.FC<GlassToastNotificationProps> = ({
  toast,
  themeMode,
  blurTarget,
  durationMs = DEFAULT_DURATION_MS,
  onDismiss,
}) => {
  const insets = useSafeAreaInsets();
  const { width: screenWidth } = useWindowDimensions();
  const theme = getTheme(themeMode);
  const isDark = themeMode === 'dark';

  const translateX = useSharedValue(0);
  const translateY = useSharedValue(-110);
  const scale = useSharedValue(0.9);
  const opacity = useSharedValue(0);

  const autoDismissTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dismissFallbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activeToastIdRef = useRef<number | null>(null);
  const dismissDispatchedRef = useRef(false);
  const onDismissRef = useRef(onDismiss);
  onDismissRef.current = onDismiss;

  const clearTimers = useCallback(() => {
    if (autoDismissTimerRef.current) {
      clearTimeout(autoDismissTimerRef.current);
      autoDismissTimerRef.current = null;
    }
    if (dismissFallbackTimerRef.current) {
      clearTimeout(dismissFallbackTimerRef.current);
      dismissFallbackTimerRef.current = null;
    }
  }, []);

  const finalizeDismiss = useCallback((id: number) => {
    if (dismissDispatchedRef.current && activeToastIdRef.current === id) {
      return;
    }
    if (activeToastIdRef.current !== null && activeToastIdRef.current !== id) {
      return;
    }
    dismissDispatchedRef.current = true;
    clearTimers();
    onDismissRef.current(id);
  }, [clearTimers]);

  const animateOut = useCallback(
    (id: number, direction: 'up' | 'left' | 'right') => {
      if (dismissDispatchedRef.current) {
        return;
      }
      clearTimers();

      const duration = direction === 'up' ? 210 : 200;
      const easing = Easing.out(Easing.cubic);

      if (direction === 'up') {
        translateY.value = withTiming(-104, { duration, easing });
      } else {
        const targetX = direction === 'right' ? screenWidth * 0.95 : -screenWidth * 0.95;
        translateX.value = withTiming(targetX, { duration, easing });
      }

      scale.value = withTiming(0.92, { duration, easing });
      opacity.value = withTiming(0, { duration: 190, easing }, () => {
        runOnJS(finalizeDismiss)(id);
      });

      dismissFallbackTimerRef.current = setTimeout(() => {
        finalizeDismiss(id);
      }, duration + 60);
    },
    [clearTimers, finalizeDismiss, opacity, scale, screenWidth, translateX, translateY]
  );

  const scheduleAutoDismiss = useCallback(
    (id: number) => {
      if (autoDismissTimerRef.current) {
        clearTimeout(autoDismissTimerRef.current);
      }
      autoDismissTimerRef.current = setTimeout(() => {
        autoDismissTimerRef.current = null;
        if (activeToastIdRef.current === id && !dismissDispatchedRef.current) {
          animateOut(id, 'up');
        }
      }, durationMs);
    },
    [animateOut, durationMs]
  );

  const animateOutRef = useRef(animateOut);
  animateOutRef.current = animateOut;
  const scheduleAutoDismissRef = useRef(scheduleAutoDismiss);
  scheduleAutoDismissRef.current = scheduleAutoDismiss;

  useEffect(() => {
    if (!toast) {
      activeToastIdRef.current = null;
      dismissDispatchedRef.current = false;
      clearTimers();
      cancelAnimation(translateX);
      cancelAnimation(translateY);
      cancelAnimation(scale);
      cancelAnimation(opacity);
      opacity.value = 0;
      translateY.value = -104;
      translateX.value = 0;
      return;
    }

    activeToastIdRef.current = toast.id;
    dismissDispatchedRef.current = false;
    clearTimers();
    cancelAnimation(translateX);
    cancelAnimation(translateY);
    cancelAnimation(scale);
    cancelAnimation(opacity);

    translateX.value = 0;
    translateY.value = -96;
    scale.value = 0.88;
    opacity.value = 0;

    translateY.value = withSpring(0, ENTER_SPRING);
    scale.value = withSpring(1, { damping: 14, stiffness: 220, mass: 0.8 });
    opacity.value = withTiming(1, {
      duration: 180,
      easing: Easing.out(Easing.cubic),
    });

    scheduleAutoDismiss(toast.id);

    return () => {
      clearTimers();
    };
  }, [
    clearTimers,
    opacity,
    scale,
    scheduleAutoDismiss,
    toast,
    translateX,
    translateY,
  ]);

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => false,
        onMoveShouldSetPanResponder: (_, gesture) => {
          if (activeToastIdRef.current === null || dismissDispatchedRef.current) {
            return false;
          }
          const movedHorizontal = Math.abs(gesture.dx) > 5;
          const movedUp = gesture.dy < -6;
          return movedHorizontal || movedUp;
        },
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: () => {
          if (autoDismissTimerRef.current) {
            clearTimeout(autoDismissTimerRef.current);
            autoDismissTimerRef.current = null;
          }
          scale.value = withSpring(1.02, SNAP_BACK_SPRING);
        },
        onPanResponderMove: (_, gesture) => {
          if (dismissDispatchedRef.current) {
            return;
          }
          translateX.value = gesture.dx;
          translateY.value = gesture.dy < 0 ? gesture.dy * 0.55 : gesture.dy * 0.14;
          opacity.value = Math.max(0.24, 1 - Math.abs(gesture.dx) / 230);
        },
        onPanResponderRelease: (_, gesture) => {
          const currentId = activeToastIdRef.current;
          if (currentId === null || dismissDispatchedRef.current) {
            return;
          }

          const horizontalSwipe =
            Math.abs(gesture.dx) >= SWIPE_DISMISS_DISTANCE ||
            (Math.abs(gesture.vx) >= SWIPE_DISMISS_VELOCITY && Math.abs(gesture.dx) > 18);
          const upwardFlick =
            gesture.dy <= -34 || (gesture.vy <= -0.6 && gesture.dy < -12);

          if (horizontalSwipe) {
            const dir =
              Math.abs(gesture.dx) >= 10
                ? gesture.dx >= 0
                  ? 'right'
                  : 'left'
                : gesture.vx >= 0
                  ? 'right'
                  : 'left';
            animateOutRef.current(currentId, dir);
            return;
          }

          if (upwardFlick) {
            animateOutRef.current(currentId, 'up');
            return;
          }

          translateX.value = withSpring(0, SNAP_BACK_SPRING);
          translateY.value = withSpring(0, SNAP_BACK_SPRING);
          scale.value = withSpring(1, SNAP_BACK_SPRING);
          opacity.value = withSpring(1, { damping: 18, stiffness: 220 });
          scheduleAutoDismissRef.current(currentId);
        },
        onPanResponderTerminate: () => {
          const currentId = activeToastIdRef.current;
          if (currentId === null || dismissDispatchedRef.current) {
            return;
          }
          translateX.value = withSpring(0, SNAP_BACK_SPRING);
          translateY.value = withSpring(0, SNAP_BACK_SPRING);
          scale.value = withSpring(1, SNAP_BACK_SPRING);
          opacity.value = withSpring(1, { damping: 18, stiffness: 220 });
          scheduleAutoDismissRef.current(currentId);
        },
      }),
    [opacity, scale, translateX, translateY]
  );

  const animatedBubbleStyle = useAnimatedStyle(() => ({
    opacity: opacity.value,
    transform: [
      { translateX: translateX.value },
      { translateY: translateY.value },
      { rotateZ: `${translateX.value * 0.028}deg` },
      { scale: scale.value },
    ],
  }));

  if (!toast) {
    return null;
  }

  let iconName: keyof typeof Ionicons.glyphMap = 'information-circle';
  let accentColor: string = brandColors.infoBlue;
  let borderColor: string = theme.specularBorder;
  let washColor = isDark ? 'rgba(126, 182, 255, 0.14)' : 'rgba(126, 182, 255, 0.18)';
  let iconBg = isDark ? 'rgba(126, 182, 255, 0.18)' : 'rgba(47, 107, 80, 0.12)';

  if (toast.tone === 'success') {
    iconName = 'checkmark-circle';
    accentColor = brandColors.syncSage;
    borderColor = isDark
      ? 'rgba(137, 196, 165, 0.46)'
      : 'rgba(47, 107, 80, 0.34)';
    washColor = isDark
      ? 'rgba(78, 159, 118, 0.16)'
      : 'rgba(78, 159, 118, 0.12)';
    iconBg = isDark
      ? 'rgba(78, 159, 118, 0.22)'
      : 'rgba(78, 159, 118, 0.16)';
  } else if (toast.tone === 'error') {
    iconName = 'alert-circle';
    accentColor = isDark ? '#F5B8B8' : theme.error;
    borderColor = isDark
      ? 'rgba(229, 161, 161, 0.48)'
      : 'rgba(158, 71, 71, 0.34)';
    washColor = isDark
      ? 'rgba(194, 109, 109, 0.18)'
      : 'rgba(158, 71, 71, 0.10)';
    iconBg = isDark
      ? 'rgba(194, 109, 109, 0.22)'
      : 'rgba(158, 71, 71, 0.14)';
  } else if (!isDark) {
    accentColor = theme.primary;
  }

  return (
    <View
      pointerEvents="box-none"
      style={[
        styles.overlayRoot,
        {
          top: insets.top + 8,
        },
      ]}
    >
      <Animated.View
        {...panResponder.panHandlers}
        accessibilityLiveRegion="polite"
        accessibilityRole="alert"
        style={[
          styles.shadowShell,
          {
            maxWidth: Math.min(430, screenWidth - 28),
          },
          animatedBubbleStyle,
        ]}
      >
        <View
          style={[
            styles.glassBubble,
            {
              borderColor,
              backgroundColor: isDark
                ? 'rgba(15, 21, 31, 0.74)'
                : 'rgba(255, 255, 255, 0.84)',
            },
          ]}
        >
          {blurTarget ? (
            <BlurView
              blurTarget={blurTarget}
              blurMethod="dimezisBlurView"
              tint={theme.glassTint}
              intensity={blurTokens.modalIntensity}
              blurReductionFactor={2}
              style={StyleSheet.absoluteFill}
            />
          ) : null}

          <View
            pointerEvents="none"
            style={[StyleSheet.absoluteFill, { backgroundColor: washColor }]}
          />

          {/* Top convex glass catchlight */}
          <View
            pointerEvents="none"
            style={[
              styles.topCatchlight,
              {
                backgroundColor: isDark
                  ? 'rgba(255, 255, 255, 0.44)'
                  : 'rgba(255, 255, 255, 0.92)',
              },
            ]}
          />

          {/* Subtle bottom inner glass rim */}
          <View
            pointerEvents="none"
            style={[
              styles.bottomRim,
              {
                backgroundColor: isDark
                  ? 'rgba(255, 255, 255, 0.16)'
                  : 'rgba(255, 255, 255, 0.65)',
              },
            ]}
          />

          <View style={styles.row}>
            <View style={[styles.iconBadge, { backgroundColor: iconBg }]}>
              <Ionicons name={iconName} size={18} color={accentColor} />
            </View>
            <Text
              numberOfLines={3}
              style={[
                typography.labelLg,
                styles.messageText,
                { color: theme.onSurface },
              ]}
            >
              {toast.message}
            </Text>
          </View>
        </View>
      </Animated.View>
    </View>
  );
};

const styles = StyleSheet.create({
  overlayRoot: {
    position: 'absolute',
    left: 0,
    right: 0,
    zIndex: 50,
    alignItems: 'center',
    paddingHorizontal: 14,
  },
  shadowShell: {
    minWidth: 220,
    ...Platform.select({
      ios: {
        shadowColor: '#000000',
        shadowOpacity: 0.34,
        shadowRadius: 18,
        shadowOffset: { width: 0, height: 10 },
      },
      android: {
        elevation: 14,
      },
    }),
  },
  glassBubble: {
    borderRadius: 28,
    borderWidth: 1,
    overflow: 'hidden',
    position: 'relative',
    paddingHorizontal: 14,
    paddingVertical: 11,
  },
  topCatchlight: {
    position: 'absolute',
    top: 0,
    left: 22,
    right: 22,
    height: 1.5,
    opacity: 0.65,
  },
  bottomRim: {
    position: 'absolute',
    bottom: 0,
    left: 28,
    right: 28,
    height: 1,
    opacity: 0.4,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    zIndex: 1,
  },
  iconBadge: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  messageText: {
    flexShrink: 1,
    lineHeight: 19,
  },
});
