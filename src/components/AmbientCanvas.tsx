import React, { ComponentRef, RefObject } from 'react';
import { Image, StyleSheet, View, ViewStyle } from 'react-native';
import { BlurTargetView } from 'expo-blur';
import { getTheme, ThemeMode } from '../theme/tokens';

export type BlurTargetRef = RefObject<ComponentRef<typeof View> | null>;

interface AmbientCanvasProps {
  themeMode: ThemeMode;
  blurTargetRef?: BlurTargetRef;
  children?: React.ReactNode;
  style?: ViewStyle;
}

/**
 * Full-bleed Optical Glass ambient canvas with a smooth pre-rendered radial wash
 * and seamless fine-grain noise texture (zero hard-edged geometric circles).
 * Optionally hosts a `BlurTargetView` so sibling `BlurView` overlays can sample it cleanly on Android.
 */
export const AmbientCanvas: React.FC<AmbientCanvasProps> = ({
  themeMode,
  blurTargetRef,
  children,
  style,
}) => {
  const theme = getTheme(themeMode);

  const canvasContent = (
    <View style={[styles.canvas, { backgroundColor: theme.surface }, style]}>
      <Image
        source={require('../../assets/ambient-glow.png')}
        resizeMode="cover"
        pointerEvents="none"
        style={[
          StyleSheet.absoluteFill,
          styles.fullImage,
          { opacity: themeMode === 'dark' ? 0.16 : 0.10 },
        ]}
      />
      <Image
        source={require('../../assets/noise-tile.png')}
        resizeMode="repeat"
        pointerEvents="none"
        style={[
          StyleSheet.absoluteFill,
          styles.fullImage,
          { opacity: themeMode === 'dark' ? 0.045 : 0.035 },
        ]}
      />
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
  fullImage: {
    width: '100%',
    height: '100%',
  },
});
