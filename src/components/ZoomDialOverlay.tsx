import React, { useEffect, useMemo, useRef } from 'react';
import { PanResponder, StyleSheet, Text, View } from 'react-native';
import Animated, {
  Easing,
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { tabularNumsStyle, typography } from '../theme/tokens';

interface ZoomDialOverlayProps {
  /** Normalized Expo Camera zoom value (`0`..`1`). */
  zoom: number;
  visible: boolean;
  bottomOffset: number;
  onChangeZoom: (nextZoom: number) => void;
  onDragStart?: () => void;
  onDragEnd?: () => void;
}

const DIAL_ACCENT = '#F5C542';
const WHEEL_DIAMETER = 400;
const ARC_HALF_SWEEP_DEG = 60;
const TICK_STEP_DEG = 2;
const DRAG_FULL_RANGE_PX = 240;

const TICKS: { deg: number; isMajor: boolean; isMedium: boolean; label?: string }[] = [];
for (let deg = -ARC_HALF_SWEEP_DEG; deg <= ARC_HALF_SWEEP_DEG; deg += TICK_STEP_DEG) {
  const isMajor = deg % 30 === 0;
  const isMedium = !isMajor && deg % 10 === 0;
  let label: string | undefined;
  if (deg === -60) label = '1×';
  else if (deg === -30) label = '25';
  else if (deg === 0) label = '50';
  else if (deg === 30) label = '75';
  else if (deg === 60) label = 'MAX';
  TICKS.push({ deg, isMajor, isMedium, label });
}

/**
 * Translucent optical-glass rotary zoom arc displayed above the shutter dock.
 * Supports direct 1-finger horizontal scrubbing when visible and stays synchronized
 * with 2-finger pinch gestures on the viewfinder.
 */
export const ZoomDialOverlay: React.FC<ZoomDialOverlayProps> = ({
  zoom,
  visible,
  bottomOffset,
  onChangeZoom,
  onDragStart,
  onDragEnd,
}) => {
  const opacity = useSharedValue(0);
  const clampedZoom = Math.min(1, Math.max(0, zoom));
  const rotationDeg = useSharedValue(
    ARC_HALF_SWEEP_DEG - clampedZoom * ARC_HALF_SWEEP_DEG * 2
  );

  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  const zoomRef = useRef(clampedZoom);
  zoomRef.current = clampedZoom;
  const dragStartZoomRef = useRef(clampedZoom);
  const lastEmittedZoomRef = useRef(clampedZoom);
  const callbacksRef = useRef({ onChangeZoom, onDragStart, onDragEnd });
  callbacksRef.current = { onChangeZoom, onDragStart, onDragEnd };

  useEffect(() => {
    opacity.value = withTiming(visible ? 1 : 0, {
      duration: visible ? 140 : 240,
      easing: Easing.out(Easing.cubic),
    });
  }, [opacity, visible]);

  useEffect(() => {
    rotationDeg.value = ARC_HALF_SWEEP_DEG - clampedZoom * ARC_HALF_SWEEP_DEG * 2;
  }, [clampedZoom, rotationDeg]);

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => visibleRef.current,
        onMoveShouldSetPanResponder: () => visibleRef.current,
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: () => {
          dragStartZoomRef.current = zoomRef.current;
          lastEmittedZoomRef.current = zoomRef.current;
          callbacksRef.current.onDragStart?.();
        },
        onPanResponderMove: (_evt, gestureState) => {
          // Dragging left (dx < 0) rotates wheel counter-clockwise from 1x toward MAX
          const nextZoom = Math.min(
            1,
            Math.max(0, dragStartZoomRef.current - gestureState.dx / DRAG_FULL_RANGE_PX)
          );
          rotationDeg.value = ARC_HALF_SWEEP_DEG - nextZoom * ARC_HALF_SWEEP_DEG * 2;
          if (
            Math.abs(nextZoom - lastEmittedZoomRef.current) >= 0.004 ||
            nextZoom === 0 ||
            nextZoom === 1
          ) {
            lastEmittedZoomRef.current = nextZoom;
            zoomRef.current = nextZoom;
            callbacksRef.current.onChangeZoom(nextZoom);
          }
        },
        onPanResponderRelease: () => {
          callbacksRef.current.onDragEnd?.();
        },
        onPanResponderTerminate: () => {
          callbacksRef.current.onDragEnd?.();
        },
      }),
    [rotationDeg]
  );

  const containerAnimatedStyle = useAnimatedStyle(() => ({
    opacity: opacity.value,
    transform: [{ translateY: interpolate(opacity.value, [0, 1], [10, 0]) }],
  }));

  const wheelAnimatedStyle = useAnimatedStyle(() => ({
    transform: [{ rotate: `${rotationDeg.value}deg` }],
  }));

  const readoutText =
    clampedZoom <= 0.005
      ? '1×'
      : clampedZoom >= 0.995
      ? 'MAX'
      : `${Math.round(clampedZoom * 100)}%`;

  return (
    <Animated.View
      pointerEvents={visible ? 'box-none' : 'none'}
      style={[
        styles.wrapper,
        { bottom: bottomOffset },
        containerAnimatedStyle,
      ]}
    >
      <View
        pointerEvents={visible ? 'auto' : 'none'}
        style={styles.clipFrame}
        {...panResponder.panHandlers}
      >
        <Animated.View style={[styles.wheel, wheelAnimatedStyle]}>
          {/* Subtle inner glass sheen ring framing the tick track */}
          <View pointerEvents="none" style={styles.wheelInnerRim} />

          {TICKS.map((tick) => (
            <View
              key={tick.deg}
              style={[
                styles.tickSlot,
                { transform: [{ rotate: `${tick.deg}deg` }] },
              ]}
            >
              <View
                style={
                  tick.isMajor
                    ? styles.tickMajor
                    : tick.isMedium
                    ? styles.tickMedium
                    : styles.tickMinor
                }
              />
              {tick.label ? (
                <Text style={[typography.labelSm, styles.tickLabel]}>
                  {tick.label}
                </Text>
              ) : null}
            </View>
          ))}
        </Animated.View>

        {/* Fixed center pointer triangle */}
        <View pointerEvents="none" style={styles.pointerCaret} />

        {/* Current normalized zoom readout */}
        <Text
          pointerEvents="none"
          style={[
            typography.labelLg,
            tabularNumsStyle,
            styles.readoutText,
          ]}
        >
          {readoutText}
        </Text>
      </View>
    </Animated.View>
  );
};

const styles = StyleSheet.create({
  wrapper: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
    zIndex: 9,
  },
  clipFrame: {
    width: 300,
    height: 108,
    overflow: 'hidden',
    alignItems: 'center',
  },
  wheel: {
    position: 'absolute',
    top: 8,
    width: WHEEL_DIAMETER,
    height: WHEEL_DIAMETER,
    borderRadius: WHEEL_DIAMETER / 2,
    backgroundColor: 'rgba(14, 18, 26, 0.34)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.28)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  wheelInnerRim: {
    position: 'absolute',
    width: WHEEL_DIAMETER - 44,
    height: WHEEL_DIAMETER - 44,
    borderRadius: (WHEEL_DIAMETER - 44) / 2,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255, 255, 255, 0.14)',
    backgroundColor: 'rgba(255, 255, 255, 0.03)',
  },
  tickSlot: {
    position: 'absolute',
    width: WHEEL_DIAMETER,
    height: WHEEL_DIAMETER,
    alignItems: 'center',
  },
  tickMajor: {
    width: 1.5,
    height: 14,
    marginTop: 5,
    borderRadius: 1,
    backgroundColor: 'rgba(255, 255, 255, 0.94)',
  },
  tickMedium: {
    width: 1,
    height: 10,
    marginTop: 5,
    borderRadius: 0.5,
    backgroundColor: 'rgba(255, 255, 255, 0.52)',
  },
  tickMinor: {
    width: 1,
    height: 6,
    marginTop: 5,
    backgroundColor: 'rgba(255, 255, 255, 0.24)',
  },
  tickLabel: {
    marginTop: 8,
    fontSize: 10,
    lineHeight: 12,
    color: 'rgba(255, 255, 255, 0.90)',
    textShadowColor: 'rgba(0, 0, 0, 0.72)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 2,
  },
  pointerCaret: {
    position: 'absolute',
    top: 13,
    width: 0,
    height: 0,
    borderLeftWidth: 4,
    borderRightWidth: 4,
    borderTopWidth: 8,
    borderLeftColor: 'transparent',
    borderRightColor: 'transparent',
    borderTopColor: DIAL_ACCENT,
  },
  readoutText: {
    position: 'absolute',
    top: 56,
    fontSize: 15,
    fontWeight: '700',
    color: DIAL_ACCENT,
    textShadowColor: 'rgba(0, 0, 0, 0.85)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 3,
  },
});
