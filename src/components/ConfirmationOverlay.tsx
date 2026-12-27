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
  onFlyToCloudLanding?: () => void;
}

const CONFIRMATION_DURATION_MS = 5000;
const CANCEL_ROSE = '#E5A1A1';

/**
 * 5-second Photo Confirmation Overlay with 3D liquid-glass pills,
 * native-driven "Grab & Present" entrance, and "Fly to Cloud" accept flight.
 * Uses a synchronous `settledRef` guard so `Cancel`, `Done`, and the 5s auto-accept timer
 * can never settle or queue the same capture more than once.
 */
export const ConfirmationOverlay: React.FC<ConfirmationOverlayProps> = ({
  capture,
  onCancelled,
  onAccepted,
  onFlyToCloudLanding,
}) => {
  const insets = useSafeAreaInsets();
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();

  const settledRef = useRef<boolean>(false);
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Non-native width progress for the 5-second emerald fill
  const fillAnim = useRef(new Animated.Value(0)).current;

  // Native-driven entrance & exit animations (60fps)
  const backdropOpacity = useRef(new Animated.Value(0)).current;
  const cardScale = useRef(new Animated.Value(1.09)).current;
  const cardOpacity = useRef(new Animated.Value(0.85)).current;
  const cardTranslateX = useRef(new Animated.Value(0)).current;
  const cardTranslateY = useRef(new Animated.Value(0)).current;
  const flyFadeProgress = useRef(new Animated.Value(0)).current;
  const pillsTranslateY = useRef(new Animated.Value(16)).current;
  const pillsOpacity = useRef(new Animated.Value(0)).current;

  const [isFlyingOut, setIsFlyingOut] = useState(false);
  const [isSettling, setIsSettling] = useState<boolean>(false);

  const maxFrameWidth = screenWidth - spacing.pageMargin * 2;
  const maxFrameHeight = Math.min(
    screenHeight * 0.72,
    screenHeight - insets.top - insets.bottom - 120
  );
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
        Animated.parallel([
          Animated.timing(cardScale, {
            toValue: 0.92,
            duration: 160,
            easing: Easing.in(Easing.cubic),
            useNativeDriver: true,
          }),
          Animated.timing(cardOpacity, {
            toValue: 0,
            duration: 160,
            easing: Easing.in(Easing.cubic),
            useNativeDriver: true,
          }),
          Animated.timing(backdropOpacity, {
            toValue: 0,
            duration: 160,
            easing: Easing.out(Easing.cubic),
            useNativeDriver: true,
          }),
          Animated.timing(pillsOpacity, {
            toValue: 0,
            duration: 140,
            easing: Easing.out(Easing.cubic),
            useNativeDriver: true,
          }),
        ]).start(() => {
          onCancelled(capture);
        });
        return;
      }

      // Accept -> "Fly to Bottom-Left Cloud Button"
      const barWidth = Math.min(screenWidth - spacing.gutterXl * 2, 320);
      const targetX = -(barWidth / 2 - 24);
      const targetY = screenHeight / 2 - (insets.bottom + spacing.gutterXl + 24);

      setIsFlyingOut(true);
      flyFadeProgress.setValue(0);

      Animated.parallel([
        Animated.timing(backdropOpacity, {
          toValue: 0,
          duration: 160,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }),
        Animated.timing(pillsOpacity, {
          toValue: 0,
          duration: 160,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }),
        Animated.timing(cardTranslateX, {
          toValue: targetX,
          duration: 360,
          easing: Easing.inOut(Easing.cubic),
          useNativeDriver: true,
        }),
        Animated.timing(cardTranslateY, {
          toValue: targetY,
          duration: 360,
          easing: Easing.inOut(Easing.cubic),
          useNativeDriver: true,
        }),
        Animated.timing(cardScale, {
          toValue: 0.14,
          duration: 360,
          easing: Easing.inOut(Easing.cubic),
          useNativeDriver: true,
        }),
        Animated.timing(flyFadeProgress, {
          toValue: 1,
          duration: 360,
          easing: Easing.linear,
          useNativeDriver: true,
        }),
      ]).start(() => {
        onFlyToCloudLanding?.();
        void onAccepted(capture);
      });
    },
    [
      backdropOpacity,
      capture,
      cardOpacity,
      cardScale,
      cardTranslateX,
      cardTranslateY,
      clearTimers,
      flyFadeProgress,
      insets.bottom,
      onAccepted,
      onCancelled,
      onFlyToCloudLanding,
      pillsOpacity,
      screenHeight,
      screenWidth,
    ]
  );

  useEffect(() => {
    if (!capture) {
      clearTimers();
      settledRef.current = false;
      setIsSettling(false);
      setIsFlyingOut(false);
      return;
    }

    settledRef.current = false;
    setIsSettling(false);
    setIsFlyingOut(false);

    // Reset animation values for "Grab & Present" entrance
    fillAnim.setValue(0);
    backdropOpacity.setValue(0);
    cardScale.setValue(1.09);
    cardOpacity.setValue(0.85);
    cardTranslateX.setValue(0);
    cardTranslateY.setValue(0);
    flyFadeProgress.setValue(0);
    pillsTranslateY.setValue(16);
    pillsOpacity.setValue(0);

    Animated.parallel([
      Animated.timing(backdropOpacity, {
        toValue: 1,
        duration: 260,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.timing(cardScale, {
        toValue: 1,
        duration: 260,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.timing(cardOpacity, {
        toValue: 1,
        duration: 260,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.timing(pillsTranslateY, {
        toValue: 0,
        duration: 260,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.timing(pillsOpacity, {
        toValue: 1,
        duration: 260,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
    ]).start();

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
  }, [
    backdropOpacity,
    capture,
    cardOpacity,
    cardScale,
    cardTranslateX,
    cardTranslateY,
    clearTimers,
    fillAnim,
    flyFadeProgress,
    handleSettle,
    pillsOpacity,
    pillsTranslateY,
  ]);

  if (!capture) {
    return null;
  }

  const fillWidth = fillAnim.interpolate({
    inputRange: [0, 1],
    outputRange: ['0%', '100%'],
  });

  const flyCardOpacity = flyFadeProgress.interpolate({
    inputRange: [0, 0.75, 1],
    outputRange: [1, 1, 0],
  });

  return (
    <View style={[StyleSheet.absoluteFill, styles.container]}>
      {/* Blurred captured photo backdrop + obsidian scrim */}
      <Animated.View
        pointerEvents="none"
        style={[StyleSheet.absoluteFill, { opacity: backdropOpacity }]}
      >
        <Image
          source={{ uri: capture.localUri }}
          blurRadius={blurTokens.backdropScrimBlurRadius}
          style={StyleSheet.absoluteFill}
          resizeMode="cover"
        />
        <View style={[StyleSheet.absoluteFill, styles.scrim]} />
      </Animated.View>

      {/* Centered 3:4 borderless rounded photo frame */}
      <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.frameStage]}>
        <Animated.View
          style={[
            styles.frameShadow,
            {
              width: frameWidth,
              height: frameHeight,
              opacity: isFlyingOut ? flyCardOpacity : cardOpacity,
              transform: [
                { translateX: cardTranslateX },
                { translateY: cardTranslateY },
                { scale: cardScale },
              ],
            },
          ]}
        >
          <View style={styles.frameClip}>
            <Image
              source={{ uri: capture.localUri }}
              style={styles.previewImage}
              resizeMode="cover"
            />
          </View>
        </Animated.View>
      </View>

      {/* 3D Optical Glass Cancel / Done Pills */}
      <Animated.View
        style={[
          styles.actionsDock,
          {
            paddingBottom: insets.bottom + spacing.gutterXl,
            opacity: pillsOpacity,
            transform: [{ translateY: pillsTranslateY }],
          },
        ]}
      >
        <View style={styles.actionsRow}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Cancel and delete photo"
            disabled={isSettling}
            onPress={() => handleSettle('cancel')}
            style={({ pressed }) => [
              styles.actionPill,
              styles.cancelPill,
              pressed && !isSettling && styles.pillPressed,
            ]}
          >
            <View pointerEvents="none" style={styles.cancelUpperSheen} />
            <View pointerEvents="none" style={styles.cancelBottomDepth} />
            <View pointerEvents="none" style={styles.pillTopSpec} />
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
              pressed && !isSettling && styles.pillPressed,
            ]}
          >
            <Animated.View
              pointerEvents="none"
              style={[styles.emeraldLiquidFill, { width: fillWidth }]}
            >
              <View style={styles.fillUpperBand} />
              <View style={styles.fillTopRim} />
              <View style={styles.fillLowerDepth} />
              <View style={styles.fillInnerGlowStrip} />
              <View style={styles.fillMeniscusEdge} />
            </Animated.View>
            <View pointerEvents="none" style={styles.pillTopSpec} />
            <View style={styles.pillContent}>
              <Ionicons name="checkmark" size={18} color="#A6DFC0" />
              <Text style={[typography.labelLg, { color: brandColors.glassWhite }]}>
                Done
              </Text>
            </View>
          </Pressable>
        </View>
      </Animated.View>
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
  frameStage: {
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
  actionsDock: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: spacing.pageMargin,
    alignItems: 'center',
  },
  actionsRow: {
    flexDirection: 'row',
    width: '100%',
    maxWidth: 340,
    gap: spacing.gutterMd,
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
    backgroundColor: 'rgba(28, 18, 22, 0.76)',
    borderColor: 'rgba(229, 161, 161, 0.38)',
  },
  cancelUpperSheen: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: '44%',
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
  },
  cancelBottomDepth: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    height: '24%',
    backgroundColor: 'rgba(0, 0, 0, 0.24)',
  },
  donePill: {
    backgroundColor: 'rgba(14, 30, 22, 0.80)',
    borderColor: 'rgba(137, 196, 165, 0.44)',
  },
  emeraldLiquidFill: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    overflow: 'hidden',
    backgroundColor: 'rgba(58, 148, 104, 0.56)',
  },
  fillUpperBand: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: '46%',
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
  },
  fillTopRim: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 1,
    backgroundColor: 'rgba(214, 255, 232, 0.58)',
  },
  fillLowerDepth: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    height: '26%',
    backgroundColor: 'rgba(8, 32, 20, 0.34)',
  },
  fillInnerGlowStrip: {
    position: 'absolute',
    right: 2.5,
    top: 0,
    bottom: 0,
    width: 10,
    backgroundColor: 'rgba(137, 196, 165, 0.28)',
  },
  fillMeniscusEdge: {
    position: 'absolute',
    right: 0,
    top: 0,
    bottom: 0,
    width: 2.5,
    backgroundColor: 'rgba(196, 250, 220, 0.88)',
  },
  pillTopSpec: {
    position: 'absolute',
    top: 0,
    left: 16,
    right: 16,
    height: 1,
    backgroundColor: 'rgba(255, 255, 255, 0.36)',
  },
  pillContent: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.gutterSm,
    zIndex: 2,
  },
  pillPressed: {
    opacity: 0.88,
  },
});
