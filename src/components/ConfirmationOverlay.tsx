import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BackHandler,
  Image,
  LayoutChangeEvent,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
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

export interface SourceRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PendingCapture extends AcceptedTempCapture {
  sourceRect: SourceRect;
  photoWidth?: number;
  photoHeight?: number;
}

interface ConfirmationOverlayProps {
  capture: PendingCapture | null;
  onImageReady?: () => void;
  onCancelled: (capture: PendingCapture) => void;
  onAccepted: (capture: PendingCapture) => Promise<void>;
  onFlyToCloudLanding?: () => void;
}

const CONFIRMATION_DURATION_MS = 5000;
const CANCEL_ROSE = '#E5A1A1';
const EXTRACTION_SPRING = {
  damping: 18,
  stiffness: 170,
  mass: 0.9,
} as const;

/**
 * Single continuous Reanimated photo layer that physically detaches from the live
 * viewfinder `sourceRect`, springs into its centered review card `destRect`, reveals
 * 3D liquid-glass `Cancel`/`Done` pills, and either cancels or flies into the bottom-left
 * Cloud button while guarded by the synchronous `settledRef` 5-second lock.
 */
export const ConfirmationOverlay: React.FC<ConfirmationOverlayProps> = ({
  capture,
  onImageReady,
  onCancelled,
  onAccepted,
  onFlyToCloudLanding,
}) => {
  const insets = useSafeAreaInsets();
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();

  const settledRef = useRef<boolean>(false);
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const extractedForIdRef = useRef<string | null>(null);
  const liquidStartedForIdRef = useRef<string | null>(null);
  const activeCaptureRef = useRef<PendingCapture | null>(null);

  const [pillWidth, setPillWidth] = useState(0);
  const [isSettling, setIsSettling] = useState(false);

  // Reanimated UI-thread shared values
  const cardX = useSharedValue(0);
  const cardY = useSharedValue(0);
  const cardW = useSharedValue(0);
  const cardH = useSharedValue(0);
  const cardRadius = useSharedValue(0);
  const cardOpacity = useSharedValue(1);
  const cardScale = useSharedValue(1);
  const cardTranslateX = useSharedValue(0);
  const cardTranslateY = useSharedValue(0);
  const cardShadowOpacity = useSharedValue(0);
  const backdropOpacity = useSharedValue(0);
  const pillsOpacity = useSharedValue(0);
  const pillsTranslateY = useSharedValue(18);
  const liquidTranslateX = useSharedValue(-200);

  const destRect = useMemo<SourceRect>(() => {
    const maxFrameWidth = screenWidth - spacing.pageMargin * 2;
    const maxFrameHeight = Math.min(
      screenHeight * 0.68,
      screenHeight - insets.top - insets.bottom - 136
    );

    const photoRatio =
      capture &&
      capture.photoWidth &&
      capture.photoHeight &&
      capture.photoHeight > 0
        ? capture.photoWidth / capture.photoHeight
        : capture && capture.sourceRect.height > 0
        ? capture.sourceRect.width / capture.sourceRect.height
        : 3 / 4;

    let destWidth = maxFrameWidth;
    let destHeight = destWidth / photoRatio;
    if (destHeight > maxFrameHeight) {
      destHeight = maxFrameHeight;
      destWidth = destHeight * photoRatio;
    }

    const availableTop = insets.top + spacing.gutterLg;
    const availableBottom = screenHeight - (insets.bottom + spacing.gutterXl + 66);
    const availableCenterY = (availableTop + availableBottom) / 2;

    return {
      x: (screenWidth - destWidth) / 2,
      y: Math.max(availableTop, availableCenterY - destHeight / 2),
      width: destWidth,
      height: destHeight,
    };
  }, [
    capture,
    insets.bottom,
    insets.top,
    screenHeight,
    screenWidth,
  ]);

  const clearTimersAndAnimations = useCallback(() => {
    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }
    cancelAnimation(liquidTranslateX);
  }, [liquidTranslateX]);

  const finishAccept = useCallback(() => {
    const current = activeCaptureRef.current;
    if (!current) return;
    onFlyToCloudLanding?.();
    void onAccepted(current);
  }, [onAccepted, onFlyToCloudLanding]);

  const finishCancel = useCallback(() => {
    const current = activeCaptureRef.current;
    if (!current) return;
    onCancelled(current);
  }, [onCancelled]);

  const handleSettle = useCallback(
    (mode: 'cancel' | 'accept') => {
      if (!capture || settledRef.current) {
        return;
      }
      settledRef.current = true;
      clearTimersAndAnimations();
      setIsSettling(true);

      if (mode === 'cancel') {
        backdropOpacity.value = withTiming(0, {
          duration: 160,
          easing: Easing.out(Easing.cubic),
        });
        pillsOpacity.value = withTiming(0, {
          duration: 140,
          easing: Easing.out(Easing.cubic),
        });
        cardShadowOpacity.value = withTiming(0, { duration: 140 });
        cardScale.value = withTiming(0.92, {
          duration: 160,
          easing: Easing.in(Easing.cubic),
        });
        cardOpacity.value = withTiming(
          0,
          {
            duration: 160,
            easing: Easing.in(Easing.cubic),
          },
          (finished) => {
            if (finished) {
              runOnJS(finishCancel)();
            }
          }
        );
        return;
      }

      // Ensure geometry settles cleanly if tapped during extraction spring
      cardX.value = withTiming(destRect.x, { duration: 120 });
      cardY.value = withTiming(destRect.y, { duration: 120 });
      cardW.value = withTiming(destRect.width, { duration: 120 });
      cardH.value = withTiming(destRect.height, { duration: 120 });
      cardRadius.value = withTiming(radii.xl, { duration: 120 });

      const barWidth = Math.min(screenWidth - spacing.gutterXl * 2, 320);
      const cloudCenterX = screenWidth / 2 - (barWidth / 2 - 24);
      const cloudCenterY = screenHeight - (insets.bottom + spacing.gutterXl + 24);
      const cardCenterX = destRect.x + destRect.width / 2;
      const cardCenterY = destRect.y + destRect.height / 2;
      const targetX = cloudCenterX - cardCenterX;
      const targetY = cloudCenterY - cardCenterY;

      backdropOpacity.value = withTiming(0, {
        duration: 150,
        easing: Easing.out(Easing.cubic),
      });
      pillsOpacity.value = withTiming(0, {
        duration: 150,
        easing: Easing.out(Easing.cubic),
      });
      cardShadowOpacity.value = withTiming(0, { duration: 200 });
      cardTranslateX.value = withTiming(targetX, {
        duration: 360,
        easing: Easing.inOut(Easing.cubic),
      });
      cardTranslateY.value = withTiming(targetY, {
        duration: 360,
        easing: Easing.inOut(Easing.cubic),
      });
      cardScale.value = withTiming(0.14, {
        duration: 360,
        easing: Easing.inOut(Easing.cubic),
      });
      cardOpacity.value = withDelay(
        270,
        withTiming(
          0,
          {
            duration: 90,
            easing: Easing.out(Easing.cubic),
          },
          (finished) => {
            if (finished) {
              runOnJS(finishAccept)();
            }
          }
        )
      );
    },
    [
      backdropOpacity,
      capture,
      cardH,
      cardOpacity,
      cardRadius,
      cardScale,
      cardShadowOpacity,
      cardTranslateX,
      cardTranslateY,
      cardW,
      cardX,
      cardY,
      clearTimersAndAnimations,
      destRect.height,
      destRect.width,
      destRect.x,
      destRect.y,
      finishAccept,
      finishCancel,
      insets.bottom,
      pillsOpacity,
      screenHeight,
      screenWidth,
    ]
  );

  // Mount / capture reset & 5-second auto-accept gate
  useEffect(() => {
    activeCaptureRef.current = capture;

    if (!capture) {
      clearTimersAndAnimations();
      cancelAnimation(cardX);
      cancelAnimation(cardY);
      cancelAnimation(cardW);
      cancelAnimation(cardH);
      cancelAnimation(cardRadius);
      cancelAnimation(cardOpacity);
      cancelAnimation(cardScale);
      cancelAnimation(cardTranslateX);
      cancelAnimation(cardTranslateY);
      cancelAnimation(cardShadowOpacity);
      cancelAnimation(backdropOpacity);
      cancelAnimation(pillsOpacity);
      cancelAnimation(pillsTranslateY);
      settledRef.current = false;
      extractedForIdRef.current = null;
      liquidStartedForIdRef.current = null;
      setIsSettling(false);
      return;
    }

    settledRef.current = false;
    extractedForIdRef.current = null;
    liquidStartedForIdRef.current = null;
    setIsSettling(false);

    // Position the single continuous photo layer directly over the live viewfinder
    cardX.value = capture.sourceRect.x;
    cardY.value = capture.sourceRect.y;
    cardW.value = capture.sourceRect.width;
    cardH.value = capture.sourceRect.height;
    cardRadius.value = 0;
    cardOpacity.value = 1;
    cardScale.value = 1;
    cardTranslateX.value = 0;
    cardTranslateY.value = 0;
    cardShadowOpacity.value = 0;
    backdropOpacity.value = 0;
    pillsOpacity.value = 0;
    pillsTranslateY.value = 18;

    timeoutRef.current = setTimeout(() => {
      handleSettle('accept');
    }, CONFIRMATION_DURATION_MS);

    const backSub = BackHandler.addEventListener('hardwareBackPress', () => {
      handleSettle('cancel');
      return true;
    });

    return () => {
      clearTimersAndAnimations();
      backSub.remove();
    };
  }, [
    backdropOpacity,
    capture,
    cardH,
    cardOpacity,
    cardRadius,
    cardScale,
    cardShadowOpacity,
    cardTranslateX,
    cardTranslateY,
    cardW,
    cardX,
    cardY,
    clearTimersAndAnimations,
    handleSettle,
    pillsOpacity,
    pillsTranslateY,
  ]);

  // Start the native-driven rounded liquid capsule slide once pillWidth is measured
  useEffect(() => {
    if (!capture || pillWidth <= 0) {
      return;
    }
    if (liquidStartedForIdRef.current === capture.id) {
      return;
    }
    liquidStartedForIdRef.current = capture.id;
    liquidTranslateX.value = -pillWidth;
    liquidTranslateX.value = withTiming(0, {
      duration: CONFIRMATION_DURATION_MS,
      easing: Easing.linear,
    });
  }, [capture, liquidTranslateX, pillWidth]);

  // Trigger physical extraction once the decoded JPEG is ready
  const handlePreviewImageLoad = useCallback(() => {
    if (!capture || extractedForIdRef.current === capture.id || settledRef.current) {
      return;
    }
    extractedForIdRef.current = capture.id;
    onImageReady?.();

    cardX.value = withDelay(50, withSpring(destRect.x, EXTRACTION_SPRING));
    cardY.value = withDelay(50, withSpring(destRect.y, EXTRACTION_SPRING));
    cardW.value = withDelay(50, withSpring(destRect.width, EXTRACTION_SPRING));
    cardH.value = withDelay(50, withSpring(destRect.height, EXTRACTION_SPRING));
    cardRadius.value = withDelay(50, withSpring(radii.xl, EXTRACTION_SPRING));
    cardShadowOpacity.value = withDelay(
      50,
      withTiming(0.65, { duration: 320, easing: Easing.out(Easing.cubic) })
    );
    backdropOpacity.value = withDelay(
      50,
      withTiming(1, { duration: 320, easing: Easing.out(Easing.cubic) })
    );
    pillsOpacity.value = withDelay(
      340,
      withTiming(1, { duration: 200, easing: Easing.out(Easing.cubic) })
    );
    pillsTranslateY.value = withDelay(
      340,
      withTiming(0, { duration: 200, easing: Easing.out(Easing.cubic) })
    );
  }, [
    backdropOpacity,
    capture,
    cardH,
    cardRadius,
    cardShadowOpacity,
    cardW,
    cardX,
    cardY,
    destRect.height,
    destRect.width,
    destRect.x,
    destRect.y,
    onImageReady,
    pillsOpacity,
    pillsTranslateY,
  ]);

  const handleDonePillLayout = useCallback((event: LayoutChangeEvent) => {
    const nextWidth = Math.round(event.nativeEvent.layout.width);
    if (nextWidth > 0) {
      setPillWidth((prev) => (prev === nextWidth ? prev : nextWidth));
    }
  }, []);

  const backdropAnimatedStyle = useAnimatedStyle(() => ({
    opacity: backdropOpacity.value,
  }));

  const cardAnimatedStyle = useAnimatedStyle(() => ({
    left: cardX.value,
    top: cardY.value,
    width: cardW.value,
    height: cardH.value,
    borderRadius: cardRadius.value,
    opacity: cardOpacity.value,
    shadowOpacity: cardShadowOpacity.value,
    elevation: cardShadowOpacity.value * 18,
    transform: [
      { translateX: cardTranslateX.value },
      { translateY: cardTranslateY.value },
      { scale: cardScale.value },
    ],
  }));

  const cardClipAnimatedStyle = useAnimatedStyle(() => ({
    borderRadius: cardRadius.value,
  }));

  const pillsAnimatedStyle = useAnimatedStyle(() => ({
    opacity: pillsOpacity.value,
    transform: [{ translateY: pillsTranslateY.value }],
  }));

  const liquidAnimatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: liquidTranslateX.value }],
  }));

  if (!capture) {
    return null;
  }

  return (
    <View style={[StyleSheet.absoluteFill, styles.container]}>
      {/* Blurred captured photo backdrop + obsidian scrim */}
      <Animated.View
        pointerEvents="none"
        style={[StyleSheet.absoluteFill, backdropAnimatedStyle]}
      >
        <Image
          source={{ uri: capture.localUri }}
          blurRadius={blurTokens.backdropScrimBlurRadius}
          style={StyleSheet.absoluteFill}
          resizeMode="cover"
        />
        <View style={[StyleSheet.absoluteFill, styles.scrim]} />
      </Animated.View>

      {/* Single continuous floating photo layer */}
      <Animated.View
        pointerEvents="none"
        style={[styles.floatingCard, cardAnimatedStyle]}
      >
        <Animated.View style={[styles.floatingCardClip, cardClipAnimatedStyle]}>
          <Image
            source={{ uri: capture.localUri }}
            onLoad={handlePreviewImageLoad}
            style={styles.previewImage}
            resizeMode="cover"
          />
        </Animated.View>
      </Animated.View>

      {/* 3D Convex Liquid-Glass Cancel / Done Pills */}
      <Animated.View
        style={[
          styles.actionsDock,
          { paddingBottom: insets.bottom + spacing.gutterXl },
          pillsAnimatedStyle,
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
              pressed && !isSettling && styles.pillPressed,
            ]}
          >
            <Image
              source={require('../../assets/pill-glass-cancel.png')}
              resizeMode="stretch"
              pointerEvents="none"
              style={[StyleSheet.absoluteFill, styles.pillBgImage]}
            />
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
            onLayout={handleDonePillLayout}
            onPress={() => handleSettle('accept')}
            style={({ pressed }) => [
              styles.actionPill,
              pressed && !isSettling && styles.pillPressed,
            ]}
          >
            <Image
              source={require('../../assets/pill-glass-done-base.png')}
              resizeMode="stretch"
              pointerEvents="none"
              style={[StyleSheet.absoluteFill, styles.pillBgImage]}
            />
            {pillWidth > 0 && (
              <Animated.View
                pointerEvents="none"
                style={[
                  styles.liquidCapsuleWrap,
                  { width: pillWidth },
                  liquidAnimatedStyle,
                ]}
              >
                <Image
                  source={require('../../assets/pill-glass-done-liquid.png')}
                  resizeMode="stretch"
                  style={styles.pillBgImage}
                />
              </Animated.View>
            )}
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
  floatingCard: {
    position: 'absolute',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 18 },
    shadowRadius: 28,
  },
  floatingCardClip: {
    flex: 1,
    width: '100%',
    height: '100%',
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
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  pillBgImage: {
    width: '100%',
    height: '100%',
  },
  liquidCapsuleWrap: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    borderRadius: radii.full,
    overflow: 'hidden',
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
