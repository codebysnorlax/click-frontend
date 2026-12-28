import React, { useEffect, useRef } from 'react';
import { Image, Platform, Pressable, StyleSheet, View } from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useFrameCallback,
  useSharedValue,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import { Accelerometer } from 'expo-sensors';

interface GravityShutterButtonProps {
  active: boolean;
  disabled: boolean;
  accessibilityLabel: string;
  /** Incremented whenever a capture fires to trigger the ring flash pulse. */
  capturePulse: number;
  onPress?: () => void;
  onPressIn?: () => void;
  onOrientationChange?: (angleDeg: 0 | 90 | -90) => void;
}

const OUTER_SIZE = 80;
const CORE_SIZE = 56;
const SENSOR_INTERVAL_MS = 20;
const FILTER_ALPHA = 0.45;
const FLAT_THRESHOLD = 0.14;
const ORIENTATION_THRESHOLD = 0.35;
const ORIENTATION_HYSTERESIS = 1.25;

// Continuous UI-thread spring-damper ODE (~0.57 damping ratio):
// fast response (~170ms), weighty feel, subtle single overshoot, zero spring restarts.
const SPRING_STIFFNESS = 160;
const SPRING_DAMPING = 14.5;

/**
 * Optical-glass shutter button matching the hollow ring + rotating bottom weight reference:
 * - Dead-center solid white capture button (`56px`)
 * - Translucent cloudy-glass outer hollow ring (`80px`, `shutter-glass-ring.png`)
 * - Curved frosted-white arc pill (`shutter-gravity-pill.png`) driven by a continuous
 *   UI-thread damped-pendulum integrator fed from `expo-sensors` Accelerometer.
 */
export const GravityShutterButton: React.FC<GravityShutterButtonProps> = ({
  active,
  disabled,
  accessibilityLabel,
  capturePulse,
  onPress,
  onPressIn,
  onOrientationChange,
}) => {
  const targetAngleDeg = useSharedValue(0);
  const rotationDeg = useSharedValue(0);
  const angularVelocity = useSharedValue(0);
  const ringFlashOpacity = useSharedValue(0);

  const filteredGravityRef = useRef<{ gx: number; gy: number }>({ gx: 0, gy: 1 });
  const lastTargetAngleRef = useRef<number>(0);
  const snappedOrientationRef = useRef<0 | 90 | -90>(0);
  const onOrientationChangeRef = useRef(onOrientationChange);
  onOrientationChangeRef.current = onOrientationChange;
  const prevPulseRef = useRef<number>(capturePulse);

  // Continuous physics step on the native UI thread — avoids cancelling/restarting
  // withSpring() on every 20ms sensor update (eliminates sudden breaks & stutter).
  const frameCallback = useFrameCallback((frameInfo) => {
    const rawDt = (frameInfo.timeSincePreviousFrame ?? 16.67) / 1000;
    const dt = Math.min(Math.max(rawDt, 0.001), 0.032);
    const subDt = dt * 0.5;

    let angle = rotationDeg.value;
    let vel = angularVelocity.value;
    const target = targetAngleDeg.value;

    for (let i = 0; i < 2; i += 1) {
      const accel = (target - angle) * SPRING_STIFFNESS - vel * SPRING_DAMPING;
      vel += accel * subDt;
      angle += vel * subDt;
    }

    if (Math.abs(target - angle) < 0.02 && Math.abs(vel) < 0.05) {
      angle = target;
      vel = 0;
    }

    rotationDeg.value = angle;
    angularVelocity.value = vel;
  }, false);

  useEffect(() => {
    frameCallback.setActive(active);
    return () => {
      frameCallback.setActive(false);
    };
  }, [active, frameCallback]);

  useEffect(() => {
    if (!active) {
      return;
    }

    let cancelled = false;
    let subscription: { remove: () => void } | null = null;

    const startSensor = async () => {
      try {
        const available = await Accelerometer.isAvailableAsync();
        if (!available || cancelled) {
          targetAngleDeg.value = 0;
          return;
        }

        Accelerometer.setUpdateInterval(SENSOR_INTERVAL_MS);
        subscription = Accelerometer.addListener((data) => {
          // Map raw accelerometer reaction force to screen-space gravity (+Y down, +X right)
          const rawGx = Platform.OS === 'android' ? -data.x : data.x;
          const rawGy = Platform.OS === 'android' ? data.y : -data.y;

          const prev = filteredGravityRef.current;
          const gx = prev.gx + (rawGx - prev.gx) * FILTER_ALPHA;
          const gy = prev.gy + (rawGy - prev.gy) * FILTER_ALPHA;
          filteredGravityRef.current = { gx, gy };

          // Hold steady when device is lying nearly flat so noise doesn't spin the arc
          const mag = Math.hypot(gx, gy);
          if (mag < FLAT_THRESHOLD) {
            return;
          }

          if (mag >= ORIENTATION_THRESHOLD) {
            let nextOrientation: 0 | 90 | -90 = snappedOrientationRef.current;
            if (Math.abs(gx) > Math.abs(gy) * ORIENTATION_HYSTERESIS) {
              nextOrientation = gx < 0 ? 90 : -90;
            } else if (Math.abs(gy) > Math.abs(gx) * ORIENTATION_HYSTERESIS && gy > 0) {
              nextOrientation = 0;
            }
            if (nextOrientation !== snappedOrientationRef.current) {
              snappedOrientationRef.current = nextOrientation;
              onOrientationChangeRef.current?.(nextOrientation);
            }
          }

          // Positive rotate is CW in RN: upright (0, +1) -> 0 deg (6 o'clock bottom)
          const rawAngleDeg = (Math.atan2(-gx, gy) * 180) / Math.PI;

          // Continuous shortest-path angle unwrap across +-180 deg (no whip-back)
          let delta = rawAngleDeg - lastTargetAngleRef.current;
          while (delta > 180) delta -= 360;
          while (delta < -180) delta += 360;
          const nextAngle = lastTargetAngleRef.current + delta;
          lastTargetAngleRef.current = nextAngle;

          // Update target scalar only — UI-thread ODE glides smoothly without resetting velocity
          targetAngleDeg.value = nextAngle;
        });
      } catch {
        if (!cancelled) {
          targetAngleDeg.value = 0;
        }
      }
    };

    void startSensor();

    return () => {
      cancelled = true;
      subscription?.remove();
    };
  }, [active, targetAngleDeg]);

  useEffect(() => {
    if (capturePulse === prevPulseRef.current) {
      return;
    }
    prevPulseRef.current = capturePulse;

    ringFlashOpacity.value = withSequence(
      withTiming(0.82, { duration: 100, easing: Easing.out(Easing.cubic) }),
      withTiming(0, { duration: 220, easing: Easing.inOut(Easing.cubic) })
    );
  }, [capturePulse, ringFlashOpacity]);

  const gravityPillAnimatedStyle = useAnimatedStyle(() => ({
    transform: [{ rotate: `${rotationDeg.value}deg` }],
  }));

  const ringFlashAnimatedStyle = useAnimatedStyle(() => ({
    opacity: ringFlashOpacity.value,
  }));

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPressIn={onPressIn}
      onPress={onPress}
      style={[styles.container, disabled && styles.disabled]}
    >
      {/* Subtle white flash fill inside the ring track on capture */}
      <Animated.View
        pointerEvents="none"
        style={[styles.ringFlashFill, ringFlashAnimatedStyle]}
      />

      {/* Hollow cloudy-glass outer ring */}
      <Image
        source={require('../../assets/shutter-glass-ring.png')}
        resizeMode="contain"
        pointerEvents="none"
        style={styles.layerImage}
      />

      {/* Curved frosted-white gravity pill orbiting inside the outer glass ring */}
      <Animated.View
        pointerEvents="none"
        style={[styles.layerImage, gravityPillAnimatedStyle]}
      >
        <Image
          source={require('../../assets/shutter-gravity-pill.png')}
          resizeMode="contain"
          style={styles.layerImage}
        />
      </Animated.View>

      {/* Steady dead-center solid white capture button */}
      <View style={styles.whiteCore} />
    </Pressable>
  );
};

const styles = StyleSheet.create({
  container: {
    width: OUTER_SIZE,
    height: OUTER_SIZE,
    borderRadius: OUTER_SIZE / 2,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  layerImage: {
    position: 'absolute',
    top: 0,
    left: 0,
    width: OUTER_SIZE,
    height: OUTER_SIZE,
  },
  ringFlashFill: {
    ...StyleSheet.absoluteFill,
    borderRadius: OUTER_SIZE / 2,
    backgroundColor: '#FFFFFF',
  },
  whiteCore: {
    width: CORE_SIZE,
    height: CORE_SIZE,
    borderRadius: CORE_SIZE / 2,
    backgroundColor: '#FFFFFF',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.28,
    shadowRadius: 6,
    elevation: 4,
    zIndex: 2,
  },
  disabled: {
    opacity: 0.45,
  },
});
