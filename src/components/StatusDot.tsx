import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedProps,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Circle, Ellipse, G, Path } from 'react-native-svg';
import { statusDotColors, tabularNumsStyle, typography } from '../theme/tokens';

export type StatusDotState = 'blue' | 'red' | 'green' | 'error';
type FeedbackPhase = 'idle' | 'success_drawing' | 'fail_drawing';

interface StatusDotProps {
  state: StatusDotState;
  pingMs?: number | null;
  uploadSuccessSeq?: number;
  uploadFailureSeq?: number;
  onPress?: () => void;
  accessibilityLabel?: string;
}

const AnimatedCircle = Animated.createAnimatedComponent(Circle);
const AnimatedPath = Animated.createAnimatedComponent(Path);

const PING_AMBER = '#F5B841';
const CHECK_DRAW_DURATION_MS = 700;
const CHECK_RING_RADIUS = 9.5;
const CHECK_RING_CIRCUMFERENCE = 2 * Math.PI * CHECK_RING_RADIUS;
const CHECK_MARK_LENGTH = 15;
const FAIL_DRAW_DURATION_MS = 620;
const FAIL_CROSS_LENGTH = 11;
const FAIL_CROSS_PATHS = ['M 8.5 8.5 L 15.5 15.5', 'M 15.5 8.5 L 8.5 15.5'] as const;

// Scaled 22/24 placement of the rotating sync arrow inside the bottom-right badge centered at (17.2, 16.6)
const SYNC_BOX_SIZE = 22;
const INNER_SYNC_SIZE = 10;
const INNER_SYNC_LEFT = (17.2 / 24) * SYNC_BOX_SIZE - INNER_SYNC_SIZE / 2;
const INNER_SYNC_TOP = (16.6 / 24) * SYNC_BOX_SIZE - INNER_SYNC_SIZE / 2;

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
 * - Red dot: unpaired, revoked, or server unreachable
 * - Blue animated database + rotating sync SVG: waiting or actively uploading photos
 * - 0.7s green checkmark SVG draw: immediate durable delivery confirmation
 * - Red X SVG (with draw animation on failure): upload error state
 * - Monospace ping readout (e.g. 18ms): connected & idle live server latency
 */
export const StatusDot: React.FC<StatusDotProps> = ({
  state,
  pingMs = null,
  uploadSuccessSeq = 0,
  uploadFailureSeq = 0,
  onPress,
  accessibilityLabel = 'Sync and connection status',
}) => {
  const [feedbackPhase, setFeedbackPhase] = useState<FeedbackPhase>('idle');
  const prevSuccessSeqRef = useRef(uploadSuccessSeq);
  const prevFailureSeqRef = useRef(uploadFailureSeq);
  const phaseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const spinDeg = useSharedValue(0);
  const ringDashOffset = useSharedValue(CHECK_RING_CIRCUMFERENCE);
  const checkDashOffset = useSharedValue(CHECK_MARK_LENGTH);
  const failRingDashOffset = useSharedValue(CHECK_RING_CIRCUMFERENCE);
  const failCross1DashOffset = useSharedValue(FAIL_CROSS_LENGTH);
  const failCross2DashOffset = useSharedValue(FAIL_CROSS_LENGTH);

  const clearPhaseTimer = useCallback(() => {
    if (phaseTimerRef.current) {
      clearTimeout(phaseTimerRef.current);
      phaseTimerRef.current = null;
    }
  }, []);

  const cancelFeedbackAnimations = useCallback(() => {
    cancelAnimation(ringDashOffset);
    cancelAnimation(checkDashOffset);
    cancelAnimation(failRingDashOffset);
    cancelAnimation(failCross1DashOffset);
    cancelAnimation(failCross2DashOffset);
  }, [
    checkDashOffset,
    failCross1DashOffset,
    failCross2DashOffset,
    failRingDashOffset,
    ringDashOffset,
  ]);

  const finishFeedbackPhase = useCallback(() => {
    clearPhaseTimer();
    cancelFeedbackAnimations();
    setFeedbackPhase((prev) => (prev === 'idle' ? prev : 'idle'));
  }, [cancelFeedbackAnimations, clearPhaseTimer]);

  const startCheckDrawPhase = useCallback(() => {
    clearPhaseTimer();
    cancelFeedbackAnimations();

    ringDashOffset.value = CHECK_RING_CIRCUMFERENCE;
    checkDashOffset.value = CHECK_MARK_LENGTH;
    setFeedbackPhase('success_drawing');

    ringDashOffset.value = withTiming(0, {
      duration: 360,
      easing: Easing.out(Easing.cubic),
    });
    checkDashOffset.value = withDelay(
      180,
      withTiming(0, {
        duration: 280,
        easing: Easing.out(Easing.cubic),
      })
    );

    phaseTimerRef.current = setTimeout(() => {
      finishFeedbackPhase();
    }, CHECK_DRAW_DURATION_MS);
  }, [
    cancelFeedbackAnimations,
    checkDashOffset,
    clearPhaseTimer,
    finishFeedbackPhase,
    ringDashOffset,
  ]);

  const startFailDrawPhase = useCallback(() => {
    clearPhaseTimer();
    cancelFeedbackAnimations();

    failRingDashOffset.value = CHECK_RING_CIRCUMFERENCE;
    failCross1DashOffset.value = FAIL_CROSS_LENGTH;
    failCross2DashOffset.value = FAIL_CROSS_LENGTH;
    setFeedbackPhase('fail_drawing');

    failRingDashOffset.value = withTiming(0, {
      duration: 280,
      easing: Easing.out(Easing.cubic),
    });
    failCross1DashOffset.value = withDelay(
      180,
      withTiming(0, {
        duration: 150,
        easing: Easing.out(Easing.cubic),
      })
    );
    failCross2DashOffset.value = withDelay(
      310,
      withTiming(0, {
        duration: 150,
        easing: Easing.out(Easing.cubic),
      })
    );

    phaseTimerRef.current = setTimeout(() => {
      finishFeedbackPhase();
    }, FAIL_DRAW_DURATION_MS);
  }, [
    cancelFeedbackAnimations,
    clearPhaseTimer,
    failCross1DashOffset,
    failCross2DashOffset,
    failRingDashOffset,
    finishFeedbackPhase,
  ]);

  useEffect(() => {
    if (state === 'blue') {
      cancelAnimation(spinDeg);
      spinDeg.value = 0;
      spinDeg.value = withRepeat(
        withTiming(360, { duration: 1100, easing: Easing.linear }),
        -1,
        false
      );
      return;
    }
    cancelAnimation(spinDeg);
    spinDeg.value = 0;
  }, [spinDeg, state]);

  useEffect(() => {
    const successIncreased = uploadSuccessSeq > prevSuccessSeqRef.current;
    prevSuccessSeqRef.current = uploadSuccessSeq;

    const failureIncreased = uploadFailureSeq > prevFailureSeqRef.current;
    prevFailureSeqRef.current = uploadFailureSeq;

    if (state === 'red' || state === 'blue') {
      finishFeedbackPhase();
      return;
    }

    if (successIncreased && state === 'green') {
      startCheckDrawPhase();
      return;
    }

    if (failureIncreased && state === 'error') {
      startFailDrawPhase();
    }
  }, [
    finishFeedbackPhase,
    startCheckDrawPhase,
    startFailDrawPhase,
    state,
    uploadFailureSeq,
    uploadSuccessSeq,
  ]);

  useEffect(() => {
    if (state !== 'green' && feedbackPhase === 'success_drawing') {
      finishFeedbackPhase();
      return;
    }
    if (state !== 'error' && feedbackPhase === 'fail_drawing') {
      finishFeedbackPhase();
    }
  }, [feedbackPhase, finishFeedbackPhase, state]);

  useEffect(() => {
    return () => {
      clearPhaseTimer();
      cancelAnimation(spinDeg);
      cancelFeedbackAnimations();
    };
  }, [cancelFeedbackAnimations, clearPhaseTimer, spinDeg]);

  const innerSpinAnimatedStyle = useAnimatedStyle(() => ({
    transform: [{ rotate: `${spinDeg.value}deg` }],
  }));

  const ringAnimatedProps = useAnimatedProps(() => ({
    strokeDashoffset: ringDashOffset.value,
  }));

  const checkAnimatedProps = useAnimatedProps(() => ({
    strokeDashoffset: checkDashOffset.value,
  }));

  const failRingAnimatedProps = useAnimatedProps(() => ({
    strokeDashoffset: failRingDashOffset.value,
  }));

  const failCross1AnimatedProps = useAnimatedProps(() => ({
    strokeDashoffset: failCross1DashOffset.value,
  }));

  const failCross2AnimatedProps = useAnimatedProps(() => ({
    strokeDashoffset: failCross2DashOffset.value,
  }));

  const clampedPing =
    typeof pingMs === 'number' && Number.isFinite(pingMs)
      ? Math.min(999, Math.max(0, Math.round(pingMs)))
      : null;

  const failCrossProps = [failCross1AnimatedProps, failCross2AnimatedProps];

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
        <View style={styles.databaseSyncWrap}>
          <Svg width={SYNC_BOX_SIZE} height={SYNC_BOX_SIZE} viewBox="0 0 24 24" fill="none">
            {/* 3-tier database cylinder (thin crisp strokes) */}
            <Ellipse
              cx={10.2}
              cy={5.2}
              rx={6.7}
              ry={2.3}
              stroke={statusDotColors.blue}
              strokeWidth={1.2}
            />
            <Path
              d="M 3.5 5.2 L 3.5 17.0 Q 8.0 19.5 12.9 19.1"
              stroke={statusDotColors.blue}
              strokeWidth={1.2}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <Path
              d="M 16.9 5.2 L 16.9 11.6"
              stroke={statusDotColors.blue}
              strokeWidth={1.2}
              strokeLinecap="round"
            />
            <Path
              d="M 3.5 9.2 A 6.7 2.3 0 0 0 16.9 9.2"
              stroke={statusDotColors.blue}
              strokeWidth={1.2}
              strokeLinecap="round"
            />
            <Path
              d="M 3.5 13.0 Q 7.8 15.5 12.4 15.17"
              stroke={statusDotColors.blue}
              strokeWidth={1.2}
              strokeLinecap="round"
            />

            {/* Two tiny bay dots per database tier */}
            <Circle cx={5.8} cy={8.4} r={0.62} fill={statusDotColors.blue} />
            <Circle cx={7.6} cy={8.85} r={0.62} fill={statusDotColors.blue} />
            <Circle cx={5.8} cy={12.3} r={0.62} fill={statusDotColors.blue} />
            <Circle cx={7.6} cy={12.75} r={0.62} fill={statusDotColors.blue} />
            <Circle cx={5.8} cy={16.2} r={0.62} fill={statusDotColors.blue} />
            <Circle cx={7.6} cy={16.65} r={0.62} fill={statusDotColors.blue} />

            {/* Overlapping sync badge outer circle */}
            <Circle
              cx={17.2}
              cy={16.6}
              r={5.0}
              fill="rgba(10, 13, 18, 0.72)"
              stroke={statusDotColors.blue}
              strokeWidth={1.2}
            />
          </Svg>

          {/* Inner rotating circular sync arrow */}
          <Animated.View
            pointerEvents="none"
            style={[
              styles.innerSyncSpinBox,
              {
                left: INNER_SYNC_LEFT,
                top: INNER_SYNC_TOP,
              },
              innerSpinAnimatedStyle,
            ]}
          >
            <Svg
              width={INNER_SYNC_SIZE}
              height={INNER_SYNC_SIZE}
              viewBox="0 0 12 12"
              fill="none"
            >
              <Path
                d="M 7.98 7.98 A 2.8 2.8 0 1 1 7.61 3.71"
                stroke={statusDotColors.blue}
                strokeWidth={1.15}
                strokeLinecap="round"
              />
              <Path
                d="M 7.45 2.35 L 7.9 3.85 L 6.35 3.98"
                stroke={statusDotColors.blue}
                strokeWidth={1.15}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </Svg>
          </Animated.View>
        </View>
      ) : feedbackPhase === 'fail_drawing' || state === 'error' ? (
        <View style={styles.checkDrawWrap}>
          <Svg width={20} height={20} viewBox="0 0 24 24" fill="none">
            {feedbackPhase === 'fail_drawing' ? (
              <>
                <G originX={12} originY={12} rotation={-90}>
                  <AnimatedCircle
                    cx={12}
                    cy={12}
                    r={CHECK_RING_RADIUS}
                    stroke={statusDotColors.red}
                    strokeWidth={1.85}
                    strokeLinecap="round"
                    strokeDasharray={CHECK_RING_CIRCUMFERENCE}
                    animatedProps={failRingAnimatedProps}
                  />
                </G>
                {FAIL_CROSS_PATHS.map((d, idx) => (
                  <AnimatedPath
                    key={d}
                    d={d}
                    stroke={statusDotColors.red}
                    strokeWidth={2.0}
                    strokeLinecap="round"
                    strokeDasharray={FAIL_CROSS_LENGTH}
                    animatedProps={failCrossProps[idx]}
                  />
                ))}
              </>
            ) : (
              <>
                <Circle
                  cx={12}
                  cy={12}
                  r={CHECK_RING_RADIUS}
                  stroke={statusDotColors.red}
                  strokeWidth={1.85}
                />
                {FAIL_CROSS_PATHS.map((d) => (
                  <Path
                    key={d}
                    d={d}
                    stroke={statusDotColors.red}
                    strokeWidth={2.0}
                    strokeLinecap="round"
                  />
                ))}
              </>
            )}
          </Svg>
        </View>
      ) : feedbackPhase === 'success_drawing' ? (
        <View style={styles.checkDrawWrap}>
          <Svg width={20} height={20} viewBox="0 0 24 24" fill="none">
            <G originX={12} originY={12} rotation={-90}>
              <AnimatedCircle
                cx={12}
                cy={12}
                r={CHECK_RING_RADIUS}
                stroke={statusDotColors.green}
                strokeWidth={1.85}
                strokeLinecap="round"
                strokeDasharray={CHECK_RING_CIRCUMFERENCE}
                animatedProps={ringAnimatedProps}
              />
            </G>
            <AnimatedPath
              d="M 7.8 12.2 L 10.8 15.2 L 16.5 9.2"
              stroke="#7CE0AA"
              strokeWidth={2.05}
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeDasharray={CHECK_MARK_LENGTH}
              animatedProps={checkAnimatedProps}
            />
          </Svg>
        </View>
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
  databaseSyncWrap: {
    width: SYNC_BOX_SIZE,
    height: SYNC_BOX_SIZE,
    position: 'relative',
  },
  innerSyncSpinBox: {
    position: 'absolute',
    width: INNER_SYNC_SIZE,
    height: INNER_SYNC_SIZE,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkDrawWrap: {
    width: 20,
    height: 20,
    alignItems: 'center',
    justifyContent: 'center',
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
