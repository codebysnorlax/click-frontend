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
  fallbackUri?: string;
}

interface ConfirmationOverlayProps {
  capture: PendingCapture | null;
  onCancelled: (capture: PendingCapture) => void;
  onAccepted: (capture: PendingCapture) => Promise<void>;
  onFlyToCloudLanding?: () => void;
}

const CONFIRMATION_DURATION_MS = 5000;
const CANCEL_ROSE = '#E5A1A1';
const BUTTON_GAP = 24;
const BUTTON_HEIGHT = 50;
const BUTTON_RADIUS = BUTTON_HEIGHT / 2;
const EXTRACTION_SPRING = {
  damping: 20,
  stiffness: 180,
  mass: 0.9,
} as const;

/**
 * Single continuous Reanimated photo layer laid out once at its final `destRect`
 * and animated purely via GPU transforms from the live viewfinder `sourceRect`
 * without toggling layout properties or Android surface opacity.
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
  const extractedForIdRef = useRef<string | null>(null);
  const liquidStartedForIdRef = useRef<string | null>(null);
  const activeCaptureRef = useRef<PendingCapture | null>(null);

  const [containerBounds, setContainerBounds] = useState<{
    width: number;
    height: number;
  } | null>(null);
  const [pillWidth, setPillWidth] = useState(0);
  const [isSettling, setIsSettling] = useState(false);
  const [previewLoadedForId, setPreviewLoadedForId] = useState<string | null>(null);
  const [useFallbackUri, setUseFallbackUri] = useState(false);

  const containerWidth = containerBounds?.width ?? screenWidth;
  const containerHeight = containerBounds?.height ?? screenHeight;

  // Reanimated UI-thread shared values (GPU transforms + paint-only opacity/radius)
  const cardRadius = useSharedValue(0);
  const cardOpacity = useSharedValue(0);
  const cardScaleX = useSharedValue(1);
  const cardScaleY = useSharedValue(1);
  const cardTranslateX = useSharedValue(0);
  const cardTranslateY = useSharedValue(0);
  const backdropOpacity = useSharedValue(0);
  const pillsOpacity = useSharedValue(0);
  const pillsTranslateY = useSharedValue(18);
  const liquidTranslateX = useSharedValue(-200);

  const destRect = useMemo<SourceRect>(() => {
    const usableHeight = Math.max(240, containerHeight - insets.top - insets.bottom);
    const maxFrameWidth = containerWidth - spacing.pageMargin * 2;
    const maxFrameHeight = Math.max(
      140,
      Math.min(
        usableHeight * 0.68,
        usableHeight - spacing.gutterMd * 2 - BUTTON_GAP - BUTTON_HEIGHT
      )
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

    const groupHeight = destHeight + BUTTON_GAP + BUTTON_HEIGHT;
    const groupTop =
      insets.top + Math.max(spacing.gutterMd, (usableHeight - groupHeight) / 2);

    return {
      x: (containerWidth - destWidth) / 2,
      y: groupTop,
      width: destWidth,
      height: destHeight,
    };
  }, [
    capture,
    containerHeight,
    containerWidth,
    insets.bottom,
    insets.top,
  ]);

  const initTransforms = useMemo(() => {
    if (!capture) {
      return { scaleX: 1, scaleY: 1, translateX: 0, translateY: 0 };
    }
    const { sourceRect } = capture;
    return {
      scaleX: destRect.width > 0 ? sourceRect.width / destRect.width : 1,
      scaleY: destRect.height > 0 ? sourceRect.height / destRect.height : 1,
      translateX:
        sourceRect.x + sourceRect.width / 2 - (destRect.x + destRect.width / 2),
      translateY:
        sourceRect.y + sourceRect.height / 2 - (destRect.y + destRect.height / 2),
    };
  }, [capture, destRect]);

  const initTransformsRef = useRef(initTransforms);
  initTransformsRef.current = initTransforms;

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
        cardScaleX.value = withTiming(cardScaleX.value * 0.92, {
          duration: 160,
          easing: Easing.in(Easing.cubic),
        });
        cardScaleY.value = withTiming(cardScaleY.value * 0.92, {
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

      const barWidth = Math.min(containerWidth - spacing.gutterXl * 2, 320);
      const cloudCenterX = containerWidth / 2 - (barWidth / 2 - 24);
      const cloudCenterY = containerHeight - (insets.bottom + spacing.gutterXl + 24);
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
      cardRadius.value = withTiming(radii.xl, { duration: 120 });
      cardTranslateX.value = withTiming(targetX, {
        duration: 360,
        easing: Easing.inOut(Easing.cubic),
      });
      cardTranslateY.value = withTiming(targetY, {
        duration: 360,
        easing: Easing.inOut(Easing.cubic),
      });
      cardScaleX.value = withTiming(0.14, {
        duration: 360,
        easing: Easing.inOut(Easing.cubic),
      });
      cardScaleY.value = withTiming(0.14, {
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
      cardOpacity,
      cardRadius,
      cardScaleX,
      cardScaleY,
      cardTranslateX,
      cardTranslateY,
      clearTimersAndAnimations,
      containerHeight,
      containerWidth,
      destRect.height,
      destRect.width,
      destRect.x,
      destRect.y,
      finishAccept,
      finishCancel,
      insets.bottom,
      pillsOpacity,
    ]
  );

  const handleSettleRef = useRef(handleSettle);
  handleSettleRef.current = handleSettle;

  // Mount / capture reset & 5-second auto-accept gate (runs once per capture)
  useEffect(() => {
    activeCaptureRef.current = capture;

    if (!capture) {
      clearTimersAndAnimations();
      cancelAnimation(cardRadius);
      cancelAnimation(cardOpacity);
      cancelAnimation(cardScaleX);
      cancelAnimation(cardScaleY);
      cancelAnimation(cardTranslateX);
      cancelAnimation(cardTranslateY);
      cancelAnimation(backdropOpacity);
      cancelAnimation(pillsOpacity);
      cancelAnimation(pillsTranslateY);
      settledRef.current = false;
      extractedForIdRef.current = null;
      liquidStartedForIdRef.current = null;
      cardOpacity.value = 0;
      setIsSettling(false);
      setPreviewLoadedForId(null);
      setUseFallbackUri(false);
      return;
    }

    settledRef.current = false;
    extractedForIdRef.current = null;
    liquidStartedForIdRef.current = null;
    setIsSettling(false);
    setPreviewLoadedForId(null);
    setUseFallbackUri(false);

    // Keep card invisible until decoded JPEG fires onLoad, pre-aligned to sourceRect
    const initial = initTransformsRef.current;
    cardOpacity.value = 0;
    cardRadius.value = 0;
    cardScaleX.value = initial.scaleX;
    cardScaleY.value = initial.scaleY;
    cardTranslateX.value = initial.translateX;
    cardTranslateY.value = initial.translateY;
    backdropOpacity.value = 0;
    pillsOpacity.value = 0;
    pillsTranslateY.value = 18;

    const backSub = BackHandler.addEventListener('hardwareBackPress', () => {
      handleSettleRef.current('cancel');
      return true;
    });

    return () => {
      clearTimersAndAnimations();
      backSub.remove();
    };
  }, [
    backdropOpacity,
    capture,
    cardOpacity,
    cardRadius,
    cardScaleX,
    cardScaleY,
    cardTranslateX,
    cardTranslateY,
    clearTimersAndAnimations,
    pillsOpacity,
    pillsTranslateY,
  ]);

  // Start the native-driven rounded liquid capsule slide once pillWidth is measured and preview image loaded
  useEffect(() => {
    if (!capture || pillWidth <= 0 || previewLoadedForId !== capture.id) {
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
  }, [capture, liquidTranslateX, pillWidth, previewLoadedForId]);

  // Trigger GPU-only spring extraction and 5s review window once the decoded JPEG is ready
  const handlePreviewImageLoad = useCallback(() => {
    if (!capture || extractedForIdRef.current === capture.id || settledRef.current) {
      return;
    }
    extractedForIdRef.current = capture.id;
    setPreviewLoadedForId(capture.id);

    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current);
    }
    timeoutRef.current = setTimeout(() => {
      handleSettleRef.current('accept');
    }, CONFIRMATION_DURATION_MS);

    const initial = initTransformsRef.current;
    cardTranslateX.value = initial.translateX;
    cardTranslateY.value = initial.translateY;
    cardScaleX.value = initial.scaleX;
    cardScaleY.value = initial.scaleY;
    cardRadius.value = 0;
    cardOpacity.value = 1;

    cardTranslateX.value = withSpring(0, EXTRACTION_SPRING);
    cardTranslateY.value = withSpring(0, EXTRACTION_SPRING);
    cardScaleX.value = withSpring(1, EXTRACTION_SPRING);
    cardScaleY.value = withSpring(1, EXTRACTION_SPRING);
    cardRadius.value = withSpring(radii.xl, EXTRACTION_SPRING);
    backdropOpacity.value = withTiming(1, {
      duration: 300,
      easing: Easing.out(Easing.cubic),
    });
    pillsOpacity.value = withDelay(
      240,
      withTiming(1, { duration: 200, easing: Easing.out(Easing.cubic) })
    );
    pillsTranslateY.value = withDelay(
      240,
      withTiming(0, { duration: 200, easing: Easing.out(Easing.cubic) })
    );
  }, [
    backdropOpacity,
    capture,
    cardOpacity,
    cardRadius,
    cardScaleX,
    cardScaleY,
    cardTranslateX,
    cardTranslateY,
    pillsOpacity,
    pillsTranslateY,
  ]);

  const handleContainerLayout = useCallback((event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    if (width > 0 && height > 0) {
      setContainerBounds((prev) =>
        prev && prev.width === width && prev.height === height
          ? prev
          : { width, height }
      );
    }
  }, []);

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
    borderRadius: cardRadius.value,
    opacity: cardOpacity.value,
    transform: [
      { translateX: cardTranslateX.value },
      { translateY: cardTranslateY.value },
      { scaleX: cardScaleX.value },
      { scaleY: cardScaleY.value },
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

  const displayUri =
    useFallbackUri && capture.fallbackUri ? capture.fallbackUri : capture.localUri;

  return (
    <View
      onLayout={handleContainerLayout}
      style={[StyleSheet.absoluteFill, styles.container]}
    >
      {/* Blurred captured photo backdrop + obsidian scrim */}
      <Animated.View
        pointerEvents="none"
        style={[StyleSheet.absoluteFill, backdropAnimatedStyle]}
      >
        <Image
          source={{ uri: displayUri }}
          blurRadius={blurTokens.backdropScrimBlurRadius}
          fadeDuration={0}
          resizeMethod="resize"
          style={StyleSheet.absoluteFill}
          resizeMode="cover"
        />
        <View style={[StyleSheet.absoluteFill, styles.scrim]} />
      </Animated.View>

      {/* Single continuous floating photo layer laid out once at destRect */}
      <Animated.View
        pointerEvents="none"
        style={[
          styles.floatingCard,
          {
            left: destRect.x,
            top: destRect.y,
            width: destRect.width,
            height: destRect.height,
          },
          cardAnimatedStyle,
        ]}
      >
        <Animated.View style={[styles.floatingCardClip, cardClipAnimatedStyle]}>
          <Image
            source={{ uri: displayUri }}
            fadeDuration={0}
            resizeMethod="resize"
            onLoad={handlePreviewImageLoad}
            onError={() => {
              if (!useFallbackUri && capture.fallbackUri) {
                setUseFallbackUri(true);
              } else {
                handlePreviewImageLoad();
              }
            }}
            style={styles.previewImage}
            resizeMode="cover"
          />
        </Animated.View>
      </Animated.View>

      {/* 3D Convex Liquid-Glass Cancel / Done Pills directly below the card */}
      <Animated.View
        style={[
          styles.actionsDock,
          { top: destRect.y + destRect.height + BUTTON_GAP },
          pillsAnimatedStyle,
        ]}
      >
        <View style={styles.actionsRow}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Discard photo"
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
            accessibilityLabel="Keep photo"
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
    shadowOpacity: 0.55,
    elevation: 14,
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
    paddingHorizontal: spacing.pageMargin,
    alignItems: 'center',
  },
  actionsRow: {
    flexDirection: 'row',
    width: '100%',
    maxWidth: 340,
    gap: spacing.gutterMd,
  },
  actionPill: {
    flex: 1,
    height: BUTTON_HEIGHT,
    borderRadius: BUTTON_RADIUS,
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
    height: BUTTON_HEIGHT,
    borderRadius: BUTTON_RADIUS,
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
