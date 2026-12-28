import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  interpolate,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import { Ionicons } from '@expo/vector-icons';
import { statusDotColors, tabularNumsStyle, typography } from '../theme/tokens';

export type StatusDotState = 'blue' | 'red' | 'green';

interface StatusDotProps {
  state: StatusDotState;
  pingMs?: number | null;
  uploadSuccessSeq?: number;
  onPress?: () => void;
  accessibilityLabel?: string;
}

const PING_AMBER = '#F5B841';

function getPingColor(pingMs: number): string {
  if (pingMs < 150) {
    return statusDotColors.green;
  }
  if (pingMs < 500) {
    return PING_AMBER;
  }
  return statusDotColors.red;
}

/**
 * Top-right camera sync and server health indicator:
 * - Red dot: unpaired or server unreachable
 * - Blue animated up-arrow: waiting or actively uploading photos
 * - Green 3-pulse blink: brief confirmation after a photo is verified on server
 * - Monospace ping readout (e.g. 18ms): connected & idle live server latency
 */
export const StatusDot: React.FC<StatusDotProps> = ({
  state,
  pingMs = null,
  uploadSuccessSeq = 0,
  onPress,
  accessibilityLabel = 'Sync and connection status',
}) => {
  const [isBlinking, setIsBlinking] = useState(false);
  const prevSuccessSeqRef = useRef(uploadSuccessSeq);
  const blinkFallbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const arrowProgress = useSharedValue(0);
  const blinkOpacity = useSharedValue(1);

  const clearBlinkFallback = useCallback(() => {
    if (blinkFallbackTimerRef.current) {
      clearTimeout(blinkFallbackTimerRef.current);
      blinkFallbackTimerRef.current = null;
    }
  }, []);

  const finishBlink = useCallback(() => {
    clearBlinkFallback();
    blinkOpacity.value = 1;
    setIsBlinking(false);
  }, [blinkOpacity, clearBlinkFallback]);

  useEffect(() => {
    if (state === 'blue') {
      cancelAnimation(arrowProgress);
      arrowProgress.value = 0;
      arrowProgress.value = withRepeat(
        withTiming(1, { duration: 850, easing: Easing.inOut(Easing.ease) }),
        -1,
        false
      );
      return;
    }
    cancelAnimation(arrowProgress);
    arrowProgress.value = 0;
  }, [arrowProgress, state]);

  useEffect(() => {
    const seqIncreased = uploadSuccessSeq > prevSuccessSeqRef.current;
    prevSuccessSeqRef.current = uploadSuccessSeq;

    if (state !== 'green') {
      clearBlinkFallback();
      cancelAnimation(blinkOpacity);
      blinkOpacity.value = 1;
      setIsBlinking(false);
      return;
    }

    if (seqIncreased) {
      clearBlinkFallback();
      cancelAnimation(blinkOpacity);
      setIsBlinking(true);
      blinkOpacity.value = 1;
      blinkOpacity.value = withSequence(
        withTiming(0.15, { duration: 200, easing: Easing.inOut(Easing.ease) }),
        withTiming(1, { duration: 200, easing: Easing.inOut(Easing.ease) }),
        withTiming(0.15, { duration: 200, easing: Easing.inOut(Easing.ease) }),
        withTiming(1, { duration: 200, easing: Easing.inOut(Easing.ease) }),
        withTiming(0.15, { duration: 200, easing: Easing.inOut(Easing.ease) }),
        withTiming(
          1,
          { duration: 200, easing: Easing.inOut(Easing.ease) },
          (finished) => {
            if (finished) {
              runOnJS(finishBlink)();
            }
          }
        )
      );
      blinkFallbackTimerRef.current = setTimeout(() => {
        finishBlink();
      }, 1350);
    }
  }, [blinkOpacity, clearBlinkFallback, finishBlink, state, uploadSuccessSeq]);

  useEffect(() => {
    return () => {
      clearBlinkFallback();
      cancelAnimation(arrowProgress);
      cancelAnimation(blinkOpacity);
    };
  }, [arrowProgress, blinkOpacity, clearBlinkFallback]);

  const arrowAnimatedStyle = useAnimatedStyle(() => ({
    opacity: interpolate(arrowProgress.value, [0, 0.25, 0.75, 1], [0.2, 1, 1, 0.2]),
    transform: [{ translateY: interpolate(arrowProgress.value, [0, 1], [3, -3]) }],
  }));

  const blinkAnimatedStyle = useAnimatedStyle(() => ({
    opacity: blinkOpacity.value,
  }));

  const clampedPing =
    typeof pingMs === 'number' && Number.isFinite(pingMs)
      ? Math.min(999, Math.max(0, Math.round(pingMs)))
      : null;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      onPress={onPress}
      hitSlop={14}
      style={({ pressed }) => [
        styles.touchTarget,
        { opacity: pressed ? 0.72 : 1 },
      ]}
    >
      {state === 'red' ? (
        <View style={[styles.dot, { backgroundColor: statusDotColors.red }]} />
      ) : state === 'blue' ? (
        <Animated.View style={arrowAnimatedStyle}>
          <Ionicons
            name="arrow-up"
            size={14}
            color={statusDotColors.blue}
            style={styles.shadow}
          />
        </Animated.View>
      ) : isBlinking ? (
        <Animated.View
          style={[
            styles.dot,
            { backgroundColor: statusDotColors.green },
            blinkAnimatedStyle,
          ]}
        />
      ) : clampedPing !== null ? (
        <Text
          numberOfLines={1}
          style={[
            styles.pingText,
            tabularNumsStyle,
            { color: getPingColor(clampedPing) },
          ]}
        >
          {clampedPing}ms
        </Text>
      ) : (
        <View style={[styles.dot, { backgroundColor: statusDotColors.green }]} />
      )}
    </Pressable>
  );
};

const styles = StyleSheet.create({
  touchTarget: {
    minWidth: 28,
    height: 28,
    paddingHorizontal: 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
  },
  shadow: {
    textShadowColor: 'rgba(0, 0, 0, 0.85)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 3,
  },
  pingText: {
    fontFamily: typography.monoSm.fontFamily,
    fontSize: 11,
    fontWeight: '600',
    textShadowColor: 'rgba(0, 0, 0, 0.85)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 3,
  },
});
