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
  previewTempUri?: string;
  captureRotationDeg?: 0 | 90 | -90;
}

interface ConfirmationOverlayProps {
  capture: PendingCapture | null;
  durationMs?: number;
  onCancelled: (capture: PendingCapture) => void;
  onAccepted: (capture: PendingCapture) => Promise<void>;
  onFlyToCloudLanding?: () => void;
}

const CONFIRMATION_DURATION_MS = 3000;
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
  durationMs = CONFIRMATION_DURATION_MS,
  onCancelled,
  onAccepted,
  onFlyToCloudLanding,
}) => {
  const effectiveDurationMs =
    Number.isFinite(durationMs) && durationMs > 0 ? durationMs : CONFIRMATION_DURATION_MS;
  const insets = useSafeAreaInsets();
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();

  const settledRef = useRef<boolean>(false);
  const finishDispatchedRef = useRef<boolean>(false);
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const settleFallbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const loadWatchdogTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const extractedForIdRef = useRef<string | null>(null);
  const liquidStartedForIdRef = useRef<string | null>(null);
  const activeCaptureRef = useRef<PendingCapture | null>(null);

  const [containerBounds, setContainerBounds] = useState<{
    width: number;
    height: number;
  } | null>(null);
  const [pillWidth, setPillWidth] = useState(0);
  const pillWidthRef = useRef(0);
  const [isSettling, setIsSettling] = useState(false);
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

  const virtualRotationDeg: 0 | 90 | -90 =
    containerWidth < containerHeight &&
    (capture?.captureRotationDeg === 90 || capture?.captureRotationDeg === -90)
      ? capture.captureRotationDeg
      : 0;
  const isLandscapeLayout = containerWidth > containerHeight || virtualRotationDeg !== 0;
  const stageWidth = virtualRotationDeg !== 0 ? containerHeight : containerWidth;
  const stageHeight = virtualRotationDeg !== 0 ? containerWidth : containerHeight;

  const stageInsets = useMemo(() => {
    if (virtualRotationDeg === 90) {
      return {
        top: insets.right,
        bottom: insets.left,
        left: insets.top,
        right: insets.bottom,
      };
    }
    if (virtualRotationDeg === -90) {
      return {
        top: insets.left,
        bottom: insets.right,
        left: insets.bottom,
        right: insets.top,
      };
    }
    return insets;
  }, [insets, virtualRotationDeg]);

  const horizontalPillWidth = useMemo(
    () =>
      Math.min(
        184,
        Math.max(140, Math.round((stageWidth - stageInsets.left - stageInsets.right) * 0.25))
      ),
    [stageInsets.left, stageInsets.right, stageWidth]
  );

  const destRect = useMemo<SourceRect>(() => {
    const rawRatio =
      capture &&
      capture.photoWidth &&
      capture.photoHeight &&
      capture.photoHeight > 0
        ? capture.photoWidth / capture.photoHeight
        : capture && capture.sourceRect.height > 0
        ? capture.sourceRect.width / capture.sourceRect.height
        : 3 / 4;

    const photoRatio = isLandscapeLayout
      ? rawRatio >= 1
        ? rawRatio
        : 1 / rawRatio
      : capture?.captureRotationDeg === 0 &&
        capture.sourceRect.width <= capture.sourceRect.height &&
        rawRatio > 1
      ? 1 / rawRatio
      : rawRatio;

    if (isLandscapeLayout) {
      const usableWidth = Math.max(
        280,
        stageWidth - stageInsets.left - stageInsets.right - spacing.pageMargin * 2
      );
      const usableHeight = Math.max(
        180,
        stageHeight - stageInsets.top - stageInsets.bottom - spacing.gutterMd * 2
      );
      const maxFrameWidth = Math.max(160, usableWidth - BUTTON_GAP - horizontalPillWidth);
      const maxFrameHeight = usableHeight;

      let destWidth = maxFrameWidth;
      let destHeight = destWidth / photoRatio;
      if (destHeight > maxFrameHeight) {
        destHeight = maxFrameHeight;
        destWidth = destHeight * photoRatio;
      }

      const groupWidth = destWidth + BUTTON_GAP + horizontalPillWidth;
      const groupLeft =
        stageInsets.left +
        spacing.pageMargin +
        Math.max(0, (usableWidth - groupWidth) / 2);
      const cardTop =
        stageInsets.top +
        spacing.gutterMd +
        Math.max(0, (usableHeight - destHeight) / 2);

      return {
        x: groupLeft,
        y: cardTop,
        width: destWidth,
        height: destHeight,
      };
    }

    const usableHeight = Math.max(240, stageHeight - stageInsets.top - stageInsets.bottom);
    const maxFrameWidth = stageWidth - spacing.pageMargin * 2;
    const maxFrameHeight = Math.max(
      140,
      Math.min(
        usableHeight * 0.68,
        usableHeight - spacing.gutterMd * 2 - BUTTON_GAP - BUTTON_HEIGHT
      )
    );

    let destWidth = maxFrameWidth;
    let destHeight = destWidth / photoRatio;
    if (destHeight > maxFrameHeight) {
      destHeight = maxFrameHeight;
      destWidth = destHeight * photoRatio;
    }

    const groupHeight = destHeight + BUTTON_GAP + BUTTON_HEIGHT;
    const groupTop =
      stageInsets.top + Math.max(spacing.gutterMd, (usableHeight - groupHeight) / 2);

    return {
      x: (stageWidth - destWidth) / 2,
      y: groupTop,
      width: destWidth,
      height: destHeight,
    };
  }, [
    capture,
    horizontalPillWidth,
    isLandscapeLayout,
    stageHeight,
    stageInsets.bottom,
    stageInsets.left,
    stageInsets.right,
    stageInsets.top,
    stageWidth,
  ]);

  const portraitDestRect = useMemo<SourceRect>(() => {
    if (virtualRotationDeg === 0) {
      return destRect;
    }
    const scx = destRect.x + destRect.width / 2 - stageWidth / 2;
    const scy = destRect.y + destRect.height / 2 - stageHeight / 2;
    const centerX =
      containerWidth / 2 + (virtualRotationDeg === 90 ? -scy : scy);
    const centerY =
      containerHeight / 2 + (virtualRotationDeg === 90 ? scx : -scx);
    const width = destRect.height;
    const height = destRect.width;
    return {
      x: centerX - width / 2,
      y: centerY - height / 2,
      width,
      height,
    };
  }, [
    containerHeight,
    containerWidth,
    destRect,
    stageHeight,
    stageWidth,
    virtualRotationDeg,
  ]);

  const isRotatedPhotoBitmap =
    virtualRotationDeg !== 0 &&
    !capture?.previewTempUri &&
    !(
      capture?.photoWidth &&
      capture?.photoHeight &&
      capture.photoWidth < capture.photoHeight
    );

  const initTransforms = useMemo(() => {
    if (!capture) {
      return { scaleX: 1, scaleY: 1, translateX: 0, translateY: 0 };
    }
    const { sourceRect } = capture;
    const srcCenterX = sourceRect.x + sourceRect.width / 2;
    const srcCenterY = sourceRect.y + sourceRect.height / 2;

    if (isRotatedPhotoBitmap) {
      const px = srcCenterX - containerWidth / 2;
      const py = srcCenterY - containerHeight / 2;
      const stageSrcCenterX =
        stageWidth / 2 +
        (virtualRotationDeg === 90 ? py : virtualRotationDeg === -90 ? -py : px);
      const stageSrcCenterY =
        stageHeight / 2 +
        (virtualRotationDeg === 90 ? -px : virtualRotationDeg === -90 ? px : py);
      const srcWidthInStage = sourceRect.height;
      const srcHeightInStage = sourceRect.width;

      return {
        scaleX: destRect.width > 0 ? srcWidthInStage / destRect.width : 1,
        scaleY: destRect.height > 0 ? srcHeightInStage / destRect.height : 1,
        translateX: stageSrcCenterX - (destRect.x + destRect.width / 2),
        translateY: stageSrcCenterY - (destRect.y + destRect.height / 2),
      };
    }

    const dstCenterX = portraitDestRect.x + portraitDestRect.width / 2;
    const dstCenterY = portraitDestRect.y + portraitDestRect.height / 2;

    return {
      scaleX: portraitDestRect.width > 0 ? sourceRect.width / portraitDestRect.width : 1,
      scaleY: portraitDestRect.height > 0 ? sourceRect.height / portraitDestRect.height : 1,
      translateX: srcCenterX - dstCenterX,
      translateY: srcCenterY - dstCenterY,
    };
  }, [
    capture,
    containerHeight,
    containerWidth,
    destRect,
    isRotatedPhotoBitmap,
    portraitDestRect,
    stageHeight,
    stageWidth,
    virtualRotationDeg,
  ]);

  const initTransformsRef = useRef(initTransforms);
  initTransformsRef.current = initTransforms;

  const clearTimersAndAnimations = useCallback(() => {
    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }
    if (settleFallbackTimerRef.current) {
      clearTimeout(settleFallbackTimerRef.current);
      settleFallbackTimerRef.current = null;
    }
    if (loadWatchdogTimerRef.current) {
      clearTimeout(loadWatchdogTimerRef.current);
      loadWatchdogTimerRef.current = null;
    }
    cancelAnimation(liquidTranslateX);
  }, [liquidTranslateX]);

  const finishAccept = useCallback(() => {
    if (finishDispatchedRef.current) return;
    const current = activeCaptureRef.current;
    if (!current) return;
    finishDispatchedRef.current = true;
    if (settleFallbackTimerRef.current) {
      clearTimeout(settleFallbackTimerRef.current);
      settleFallbackTimerRef.current = null;
    }
    onFlyToCloudLanding?.();
    void onAccepted(current);
  }, [onAccepted, onFlyToCloudLanding]);

  const finishCancel = useCallback(() => {
    if (finishDispatchedRef.current) return;
    const current = activeCaptureRef.current;
    if (!current) return;
    finishDispatchedRef.current = true;
    if (settleFallbackTimerRef.current) {
      clearTimeout(settleFallbackTimerRef.current);
      settleFallbackTimerRef.current = null;
    }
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
        settleFallbackTimerRef.current = setTimeout(() => {
          finishCancel();
        }, 260);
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
          () => {
            runOnJS(finishCancel)();
          }
        );
        return;
      }

      settleFallbackTimerRef.current = setTimeout(() => {
        finishAccept();
      }, 460);

      const barWidth = Math.min(containerWidth - spacing.gutterXl * 2, 320);
      const portraitCloudX = containerWidth / 2 - (barWidth / 2 - 24);
      const portraitCloudY = containerHeight - (insets.bottom + spacing.gutterXl + 24);
      let targetX: number;
      let targetY: number;
      if (isRotatedPhotoBitmap) {
        const cpx = portraitCloudX - containerWidth / 2;
        const cpy = portraitCloudY - containerHeight / 2;
        const cloudCenterX =
          stageWidth / 2 +
          (virtualRotationDeg === 90 ? cpy : virtualRotationDeg === -90 ? -cpy : cpx);
        const cloudCenterY =
          stageHeight / 2 +
          (virtualRotationDeg === 90 ? -cpx : virtualRotationDeg === -90 ? cpx : cpy);
        targetX = cloudCenterX - (destRect.x + destRect.width / 2);
        targetY = cloudCenterY - (destRect.y + destRect.height / 2);
      } else {
        targetX = portraitCloudX - (portraitDestRect.x + portraitDestRect.width / 2);
        targetY = portraitCloudY - (portraitDestRect.y + portraitDestRect.height / 2);
      }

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
          () => {
            runOnJS(finishAccept)();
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
      isRotatedPhotoBitmap,
      pillsOpacity,
      portraitDestRect.height,
      portraitDestRect.width,
      portraitDestRect.x,
      portraitDestRect.y,
      stageHeight,
      stageWidth,
      virtualRotationDeg,
    ]
  );

  const handleSettleRef = useRef(handleSettle);
  handleSettleRef.current = handleSettle;

  // Mount / capture reset & 1200ms onLoad watchdog (runs once per capture)
  const handlePreviewImageLoadRef = useRef<() => void>(() => {});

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
      finishDispatchedRef.current = false;
      extractedForIdRef.current = null;
      liquidStartedForIdRef.current = null;
      cardOpacity.value = 0;
      setIsSettling(false);
      setUseFallbackUri(false);
      return;
    }

    settledRef.current = false;
    finishDispatchedRef.current = false;
    extractedForIdRef.current = null;
    liquidStartedForIdRef.current = null;
    setIsSettling(false);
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

    loadWatchdogTimerRef.current = setTimeout(() => {
      handlePreviewImageLoadRef.current();
    }, 1200);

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

  const startLiquidAnimation = useCallback(
    (captureId: string, width: number) => {
      if (width <= 0 || liquidStartedForIdRef.current === captureId) {
        return;
      }
      liquidStartedForIdRef.current = captureId;
      liquidTranslateX.value = -width;
      liquidTranslateX.value = withTiming(0, {
        duration: effectiveDurationMs,
        easing: Easing.linear,
      });
    },
    [effectiveDurationMs, liquidTranslateX]
  );

  // Start liquid capsule once pillWidth is measured if preview image already loaded
  useEffect(() => {
    if (!capture || pillWidth <= 0 || extractedForIdRef.current !== capture.id) {
      return;
    }
    startLiquidAnimation(capture.id, pillWidth);
  }, [capture, pillWidth, startLiquidAnimation]);

  // Trigger GPU-only spring extraction and review window once the decoded JPEG is ready
  const handlePreviewImageLoad = useCallback(() => {
    if (loadWatchdogTimerRef.current) {
      clearTimeout(loadWatchdogTimerRef.current);
      loadWatchdogTimerRef.current = null;
    }
    if (!capture || extractedForIdRef.current === capture.id || settledRef.current) {
      return;
    }
    extractedForIdRef.current = capture.id;
    startLiquidAnimation(capture.id, pillWidthRef.current);

    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current);
    }
    timeoutRef.current = setTimeout(() => {
      handleSettleRef.current('accept');
    }, effectiveDurationMs);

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
    effectiveDurationMs,
    pillsOpacity,
    pillsTranslateY,
    startLiquidAnimation,
  ]);
  handlePreviewImageLoadRef.current = handlePreviewImageLoad;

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
      pillWidthRef.current = nextWidth;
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

  const cardRect = isRotatedPhotoBitmap ? destRect : portraitDestRect;
  const cardLayer = (
    <Animated.View
      pointerEvents="none"
      style={[
        styles.floatingCard,
        {
          left: cardRect.x,
          top: cardRect.y,
          width: cardRect.width,
          height: cardRect.height,
        },
        cardAnimatedStyle,
      ]}
    >
      <Animated.View style={[styles.floatingCardClip, cardClipAnimatedStyle]}>
        <Image
          source={{ uri: displayUri }}
          fadeDuration={0}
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
  );

  return (
    <View
      onLayout={handleContainerLayout}
      style={[StyleSheet.absoluteFill, styles.container]}
    >
      {/* Translucent dark scrim keeping live CameraView visible behind the card */}
      <Animated.View
        pointerEvents="none"
        style={[StyleSheet.absoluteFill, styles.scrim, backdropAnimatedStyle]}
      />

      {/* Portrait preview bitmaps stay unrotated to match the locked portrait viewfinder */}
      {!isRotatedPhotoBitmap ? cardLayer : null}

      {/* Rotated stage holds action pills (and landscape-rotated fallback JPEGs) */}
      <View
        pointerEvents="box-none"
        style={{
          position: 'absolute',
          left: (containerWidth - stageWidth) / 2,
          top: (containerHeight - stageHeight) / 2,
          width: stageWidth,
          height: stageHeight,
          transform:
            virtualRotationDeg !== 0
              ? [{ rotate: `${virtualRotationDeg}deg` }]
              : undefined,
        }}
      >
        {isRotatedPhotoBitmap ? cardLayer : null}

        {/* 3D Convex Liquid-Glass Cancel / Done Pills */}
        <Animated.View
          style={[
            styles.actionsDock,
            isLandscapeLayout
              ? {
                  left: destRect.x + destRect.width + BUTTON_GAP,
                  right: undefined,
                  top: destRect.y,
                  width: horizontalPillWidth,
                  height: destRect.height,
                  paddingHorizontal: 0,
                  justifyContent: 'center',
                }
              : { top: destRect.y + destRect.height + BUTTON_GAP },
            pillsAnimatedStyle,
          ]}
        >
          <View
            style={[
              styles.actionsRow,
              isLandscapeLayout && styles.actionsColumn,
            ]}
          >
            {(() => {
              const cancelPill = (
                <Pressable
                  key="cancel"
                  accessibilityRole="button"
                  accessibilityLabel="Discard photo"
                  disabled={isSettling}
                  onPress={() => handleSettle('cancel')}
                  style={({ pressed }) => [
                    styles.actionPill,
                    isLandscapeLayout && styles.actionPillFullWidth,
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
              );

              const donePill = (
                <Pressable
                  key="done"
                  accessibilityRole="button"
                  accessibilityLabel="Keep photo"
                  disabled={isSettling}
                  onLayout={handleDonePillLayout}
                  onPress={() => handleSettle('accept')}
                  style={({ pressed }) => [
                    styles.actionPill,
                    isLandscapeLayout && styles.actionPillFullWidth,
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
              );

              return isLandscapeLayout ? [donePill, cancelPill] : [cancelPill, donePill];
            })()}
          </View>
        </Animated.View>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    zIndex: 30,
  },
  scrim: {
    backgroundColor: 'rgba(7, 10, 14, 0.54)',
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
  actionsColumn: {
    flexDirection: 'column',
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
  actionPillFullWidth: {
    flex: undefined,
    width: '100%',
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
