import React, { ComponentRef, RefObject, useEffect, useRef } from 'react';
import { Animated, Easing, StyleSheet, View, ViewStyle } from 'react-native';
import { BlurTargetView } from 'expo-blur';
import { getTheme, motion, ThemeMode } from '../theme/tokens';

export type BlurTargetRef = RefObject<ComponentRef<typeof View> | null>;

interface AmbientCanvasProps {
  themeMode: ThemeMode;
  blurTargetRef?: BlurTargetRef;
  children?: React.ReactNode;
  style?: ViewStyle;
}

/**
 * Full-bleed Optical Glass ambient canvas with slow-drifting sage/slate glows.
 * Optionally hosts a `BlurTargetView` so sibling `BlurView` overlays can sample it cleanly on Android.
 */
export const AmbientCanvas: React.FC<AmbientCanvasProps> = ({
  themeMode,
  blurTargetRef,
  children,
  style,
}) => {
  const theme = getTheme(themeMode);
  const driftAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(driftAnim, {
          toValue: 1,
          duration: motion.ambientDriftMs / 2,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: true,
        }),
        Animated.timing(driftAnim, {
          toValue: 0,
          duration: motion.ambientDriftMs / 2,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: true,
        }),
      ])
    );
    loop.start();
    return () => {
      loop.stop();
    };
  }, [driftAnim]);

  const orbOneTranslateX = driftAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [-18, 22],
  });
  const orbOneTranslateY = driftAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [-14, 18],
  });
  const orbTwoTranslateX = driftAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [20, -16],
  });
  const orbTwoTranslateY = driftAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [16, -20],
  });

  const canvasContent = (
    <View style={[styles.canvas, { backgroundColor: theme.surface }, style]}>
      <View pointerEvents="none" style={StyleSheet.absoluteFill}>
        <Animated.View
          style={[
            styles.orbPrimary,
            {
              backgroundColor: theme.ambientSageGlow,
              transform: [
                { translateX: orbOneTranslateX },
                { translateY: orbOneTranslateY },
              ],
            },
          ]}
        />
        <Animated.View
          style={[
            styles.orbSecondary,
            {
              backgroundColor: theme.ambientSlateGlow,
              transform: [
                { translateX: orbTwoTranslateX },
                { translateY: orbTwoTranslateY },
              ],
            },
          ]}
        />
        <Animated.View
          style={[
            styles.orbBottom,
            {
              backgroundColor: theme.ambientSageGlow,
              transform: [
                { translateX: orbOneTranslateX },
                { translateY: orbTwoTranslateY },
              ],
            },
          ]}
        />
      </View>
      {children}
    </View>
  );

  if (blurTargetRef) {
    return (
      <BlurTargetView ref={blurTargetRef} style={styles.flexOne}>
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
  },
  orbPrimary: {
    position: 'absolute',
    top: -80,
    left: -70,
    width: 320,
    height: 320,
    borderRadius: 160,
  },
  orbSecondary: {
    position: 'absolute',
    top: '32%',
    right: -110,
    width: 360,
    height: 360,
    borderRadius: 180,
  },
  orbBottom: {
    position: 'absolute',
    bottom: -90,
    left: -40,
    width: 280,
    height: 280,
    borderRadius: 140,
  },
});
