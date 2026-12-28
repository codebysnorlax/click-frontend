import React, { ComponentRef, RefObject, useEffect, useState } from 'react';
import {
  AppState,
  Image,
  StyleSheet,
  useWindowDimensions,
  View,
  ViewStyle,
} from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import { BlurTargetView } from 'expo-blur';
import { getTheme, motion, ThemeMode } from '../theme/tokens';

export type BlurTargetRef = RefObject<ComponentRef<typeof View> | null>;

interface AmbientCanvasProps {
  themeMode: ThemeMode;
  blurTargetRef?: BlurTargetRef;
  children?: React.ReactNode;
  style?: ViewStyle;
}

const AMBIENT_GLOW_SOURCE = require('../../assets/ambient-glow.png');
const AMBIENT_ORB_SOURCE = require('../../assets/ambient-orb.png');
const NOISE_TILE_SOURCE = require('../../assets/noise-tile.png');

/**
 * Full-bleed Optical Glass ambient canvas with slowly drifting pre-rendered
 * sage, emerald, and cool slate radial glows behind fine-grain noise texture
 * (zero hard-edged geometric shapes).
 * Optionally hosts a `BlurTargetView` so sibling `BlurView` overlays can sample it cleanly on Android.
 */
export const AmbientCanvas: React.FC<AmbientCanvasProps> = ({
  themeMode,
  blurTargetRef,
  children,
  style,
}) => {
  const theme = getTheme(themeMode);
  const isDark = themeMode === 'dark';
  const { width, height } = useWindowDimensions();
  const [isAppActive, setIsAppActive] = useState(
    AppState.currentState === 'active'
  );

  const phaseA = useSharedValue(0);
  const phaseB = useSharedValue(0);
  const phaseC = useSharedValue(0);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (nextState) => {
      setIsAppActive(nextState === 'active');
    });
    return () => {
      sub.remove();
    };
  }, []);

  useEffect(() => {
    if (!isAppActive) {
      cancelAnimation(phaseA);
      cancelAnimation(phaseB);
      cancelAnimation(phaseC);
      return;
    }

    const cycleMs = motion.ambientDriftMs;
    phaseA.value = 0;
    phaseB.value = 0;
    phaseC.value = 0;

    phaseA.value = withRepeat(
      withTiming(1, { duration: Math.round(cycleMs * 1.65), easing: Easing.linear }),
      -1,
      false
    );
    phaseB.value = withRepeat(
      withTiming(1, { duration: Math.round(cycleMs * 2.1), easing: Easing.linear }),
      -1,
      false
    );
    phaseC.value = withRepeat(
      withTiming(1, { duration: Math.round(cycleMs * 1.85), easing: Easing.linear }),
      -1,
      false
    );

    return () => {
      cancelAnimation(phaseA);
      cancelAnimation(phaseB);
      cancelAnimation(phaseC);
    };
  }, [isAppActive, phaseA, phaseB, phaseC]);

  const baseSpan = Math.max(width, 360);
  const orbASize = Math.round(baseSpan * 2.25);
  const orbBSize = Math.round(baseSpan * 2.05);
  const orbCSize = Math.round(baseSpan * 1.95);

  const orbAAnimatedStyle = useAnimatedStyle(() => {
    const t = phaseA.value * Math.PI * 2;
    return {
      transform: [
        { translateX: Math.sin(t) * width * 0.14 },
        { translateY: Math.cos(t) * height * 0.09 },
        { scale: 1 + 0.06 * Math.sin(t + 0.6) },
      ],
    };
  }, [width, height]);

  const orbBAnimatedStyle = useAnimatedStyle(() => {
    const t = phaseB.value * Math.PI * 2;
    return {
      transform: [
        { translateX: -Math.sin(t) * width * 0.13 },
        { translateY: Math.sin(t + 1.1) * height * 0.09 },
        { scale: 1 + 0.05 * Math.cos(t) },
      ],
    };
  }, [width, height]);

  const orbCAnimatedStyle = useAnimatedStyle(() => {
    const t = phaseC.value * Math.PI * 2;
    return {
      transform: [
        { translateX: Math.cos(t) * width * 0.14 },
        { translateY: -Math.sin(t) * height * 0.08 },
        { scale: 1 + 0.06 * Math.cos(t + 1.4) },
      ],
    };
  }, [width, height]);

  const glowOrbs = [
    {
      key: 'sage',
      tint: isDark ? '#4E9F76' : '#2F6B50',
      opacity: isDark ? 0.28 : 0.16,
      animatedStyle: orbAAnimatedStyle,
      layout: {
        width: orbASize,
        height: orbASize,
        left: -orbASize * 0.42,
        top: -orbASize * 0.24,
      },
    },
    {
      key: 'slate-blue',
      tint: isDark ? '#7EB6FF' : '#4E82C4',
      opacity: isDark ? 0.19 : 0.12,
      animatedStyle: orbBAnimatedStyle,
      layout: {
        width: orbBSize,
        height: orbBSize,
        right: -orbBSize * 0.42,
        top: height * 0.22 - orbBSize * 0.35,
      },
    },
    {
      key: 'teal',
      tint: isDark ? '#38B294' : '#2C7F69',
      opacity: isDark ? 0.20 : 0.11,
      animatedStyle: orbCAnimatedStyle,
      layout: {
        width: orbCSize,
        height: orbCSize,
        left: width * 0.10 - orbCSize * 0.35,
        bottom: -orbCSize * 0.38,
      },
    },
  ];

  const canvasContent = (
    <View style={[styles.canvas, { backgroundColor: theme.surface }, style]}>
      <Image
        source={AMBIENT_GLOW_SOURCE}
        resizeMode="cover"
        pointerEvents="none"
        style={[
          StyleSheet.absoluteFill,
          styles.fullImage,
          { opacity: isDark ? 0.08 : 0.05 },
        ]}
      />

      {glowOrbs.map((orb) => (
        <Animated.View
          key={orb.key}
          pointerEvents="none"
          style={[
            styles.orbSlot,
            orb.layout,
            { opacity: orb.opacity },
            orb.animatedStyle,
          ]}
        >
          <Image
            source={AMBIENT_ORB_SOURCE}
            resizeMode="stretch"
            style={[styles.fullImage, { tintColor: orb.tint }]}
          />
        </Animated.View>
      ))}

      <Image
        source={NOISE_TILE_SOURCE}
        resizeMode="repeat"
        pointerEvents="none"
        style={[
          StyleSheet.absoluteFill,
          styles.fullImage,
          { opacity: isDark ? 0.11 : 0.08 },
        ]}
      />
      {children}
    </View>
  );

  if (blurTargetRef) {
    return (
      <BlurTargetView
        ref={blurTargetRef}
        collapsable={false}
        style={styles.flexOne}
      >
        {canvasContent}
      </BlurTargetView>
    );
  }

  return canvasContent;
};

const styles = StyleSheet.create({
  flexOne: {
    flex: 1,
  },
  canvas: {
    flex: 1,
    overflow: 'hidden',
  },
  orbSlot: {
    position: 'absolute',
  },
  fullImage: {
    width: '100%',
    height: '100%',
  },
});
