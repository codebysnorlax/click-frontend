import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Animated,
  BackHandler,
  Easing,
  Image,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { AcceptedTempCapture } from '../context/AppStateContext';
import {
  blurTokens,
  brandColors,
  radii,
  spacing,
  typography,
} from '../theme/tokens';

interface ConfirmationOverlayProps {
  capture: AcceptedTempCapture | null;
  onCancelled: (capture: AcceptedTempCapture) => void;
  onAccepted: (capture: AcceptedTempCapture) => Promise<void>;
}

const CONFIRMATION_DURATION_MS = 5000;
const CANCEL_ROSE = '#E5A1A1';

/**
 * 5-second Photo Confirmation Overlay matching `photo_confirmation_overlay/screen.png`.
 * Uses a synchronous `settledRef` guard so `Cancel`, `Done`, and the 5s auto-accept timer
 * can never settle or queue the same capture more than once.
 */
export const ConfirmationOverlay: React.FC<ConfirmationOverlayProps> = ({
  capture,
  onCancelled,
  onAccepted,
}) => {
  const insets = useSafeAreaInsets();
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();

  const settledRef = useRef<boolean>(false);
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fillAnim = useRef(new Animated.Value(0)).current;
  const [isSettling, setIsSettling] = useState<boolean>(false);

  const maxFrameWidth = screenWidth - spacing.pageMargin * 2;
  const maxFrameHeight = screenHeight * 0.72;
  const frameWidth = Math.min(maxFrameWidth, maxFrameHeight * (3 / 4));
  const frameHeight = frameWidth * (4 / 3);

  const clearTimers = useCallback(() => {
    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }
    fillAnim.stopAnimation();
  }, [fillAnim]);

  const handleSettle = useCallback(
    (mode: 'cancel' | 'accept') => {
      if (!capture || settledRef.current) {
        return;
      }
      settledRef.current = true;
      clearTimers();
      setIsSettling(true);

      if (mode === 'cancel') {
        onCancelled(capture);
        return;
      }

      void onAccepted(capture);
    },
    [capture, clearTimers, onAccepted, onCancelled]
  );

  useEffect(() => {
    if (!capture) {
      clearTimers();
      settledRef.current = false;
      setIsSettling(false);
      return;
    }

    settledRef.current = false;
    setIsSettling(false);
    fillAnim.setValue(0);

    Animated.timing(fillAnim, {
      toValue: 1,
      duration: CONFIRMATION_DURATION_MS,
      easing: Easing.linear,
      useNativeDriver: false,
    }).start();

    timeoutRef.current = setTimeout(() => {
      handleSettle('accept');
    }, CONFIRMATION_DURATION_MS);

    const backSub = BackHandler.addEventListener('hardwareBackPress', () => {
      handleSettle('cancel');
      return true;
    });

    return () => {
      clearTimers();
      backSub.remove();
    };
  }, [capture, clearTimers, fillAnim, handleSettle]);

  if (!capture) {
    return null;
  }

  const fillWidth = fillAnim.interpolate({
    inputRange: [0, 1],
    outputRange: ['0%', '100%'],
  });

  return (
    <View style={[StyleSheet.absoluteFill, styles.container]}>
      {/* Blurred captured photo backdrop + obsidian scrim */}
      <Image
        source={{ uri: capture.localUri }}
        blurRadius={blurTokens.backdropScrimBlurRadius}
        style={StyleSheet.absoluteFill}
        resizeMode="cover"
      />
      <View style={[StyleSheet.absoluteFill, styles.scrim]} />

      <View
        style={[
          styles.content,
          {
            paddingTop: insets.top + spacing.gutterLg,
            paddingBottom: insets.bottom + spacing.gutterXl,
          },
        ]}
      >
        {/* Centered 3:4 borderless rounded photo frame */}
        <View style={styles.frameArea}>
          <View
            style={[
              styles.frameShadow,
              { width: frameWidth, height: frameHeight },
            ]}
          >
            <View style={styles.frameClip}>
              <Image
                source={{ uri: capture.localUri }}
                style={styles.previewImage}
                resizeMode="cover"
              />
            </View>
          </View>
        </View>

        {/* Cancel / Done Optical Glass pills */}
        <View style={styles.actionsRow}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Cancel and delete photo"
            disabled={isSettling}
            onPress={() => handleSettle('cancel')}
            style={({ pressed }) => [
              styles.actionPill,
              styles.cancelPill,
              pressed && styles.pillPressed,
            ]}
          >
            <View style={styles.pillTopSpec} />
            <View style={styles.pillContent}>
              <Ionicons name="close" size={18} color={CANCEL_ROSE} />
              <Text style={[typography.labelLg, { color: CANCEL_ROSE }]}>
                Cancel
              </Text>
            </View>
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Done and queue photo"
            disabled={isSettling}
            onPress={() => handleSettle('accept')}
            style={({ pressed }) => [
              styles.actionPill,
              styles.donePill,
              pressed && styles.pillPressed,
            ]}
          >
            <Animated.View
              pointerEvents="none"
              style={[
                styles.emeraldLiquidFill,
                { width: fillWidth },
              ]}
            />
            <View style={styles.pillTopSpec} />
            <View style={styles.pillContent}>
              <Ionicons name="checkmark" size={18} color="#A6DFC0" />
              <Text style={[typography.labelLg, { color: brandColors.glassWhite }]}>
                Done
              </Text>
            </View>
          </Pressable>
        </View>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    zIndex: 30,
  },
  scrim: {
    backgroundColor: 'rgba(10, 13, 18, 0.65)',
  },
  content: {
    flex: 1,
    paddingHorizontal: spacing.pageMargin,
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  frameArea: {
    flex: 1,
    width: '100%',
    alignItems: 'center',
    justifyContent: 'center',
  },
  frameShadow: {
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 18 },
    shadowOpacity: 0.68,
    shadowRadius: 28,
    elevation: 14,
  },
  frameClip: {
    flex: 1,
    width: '100%',
    borderRadius: radii.xl,
    overflow: 'hidden',
    backgroundColor: '#10151E',
  },
  previewImage: {
    width: '100%',
    height: '100%',
  },
  actionsRow: {
    flexDirection: 'row',
    width: '100%',
    maxWidth: 340,
    gap: spacing.gutterMd,
    marginTop: spacing.gutterLg,
    marginBottom: spacing.gutterSm,
  },
  actionPill: {
    flex: 1,
    height: 50,
    borderRadius: radii.full,
    overflow: 'hidden',
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  cancelPill: {
    backgroundColor: 'rgba(28, 22, 26, 0.72)',
    borderColor: 'rgba(229, 161, 161, 0.38)',
  },
  donePill: {
    backgroundColor: 'rgba(24, 46, 36, 0.68)',
    borderColor: 'rgba(137, 196, 165, 0.46)',
  },
  emeraldLiquidFill: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    backgroundColor: 'rgba(78, 159, 118, 0.45)',
  },
  pillTopSpec: {
    position: 'absolute',
    top: 0,
    left: 16,
    right: 16,
    height: 1,
    backgroundColor: 'rgba(255, 255, 255, 0.35)',
  },
  pillContent: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.gutterSm,
    zIndex: 1,
  },
  pillPressed: {
    opacity: 0.85,
    transform: [{ scale: 0.975 }],
  },
});
