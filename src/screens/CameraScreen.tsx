import React, { ComponentRef, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  AppState,
  Easing,
  LayoutChangeEvent,
  PanResponder,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { CameraView, CameraType, CameraRatio, useCameraPermissions } from 'expo-camera';
import { StatusBar } from 'expo-status-bar';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useIsFocused } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { AmbientCanvas } from '../components/AmbientCanvas';
import { CameraOptionsMenu } from '../components/CameraOptionsMenu';
import {
  ConfirmationOverlay,
  PendingCapture,
  SourceRect,
} from '../components/ConfirmationOverlay';
import { GlassButton } from '../components/GlassButton';
import { GlassCard } from '../components/GlassCard';
import { StatusDot } from '../components/StatusDot';
import { ZoomDialOverlay } from '../components/ZoomDialOverlay';
import { useAppState } from '../context/AppStateContext';
import { normalizeServerUrl } from '../services/apiClient';
import { deleteTempFile, moveCaptureToTemp } from '../services/storageService';
import { brandColors, getTheme, radii, spacing, typography } from '../theme/tokens';
import type {
  CameraAspectOption,
  CameraFlashOption,
  CameraGridOption,
  CameraTimerOption,
  RootStackParamList,
} from '../types/click';

type Props = NativeStackScreenProps<RootStackParamList, 'Camera'>;

const SHUTTER_TICKS = Array.from({ length: 24 }, (_, idx) => idx * 15);

function mapAspectToCameraRatio(option: CameraAspectOption): CameraRatio {
  switch (option) {
    case 'Full':
    case '9:16':
      return '16:9';
    case '1:1':
      return '1:1';
    case '3:4':
    default:
      return '4:3';
  }
}

function computeContainSize(
  containerWidth: number,
  containerHeight: number,
  contentAspect: number
): { width: number; height: number } {
  if (containerWidth <= 0 || containerHeight <= 0) {
    return { width: 0, height: 0 };
  }
  const containerAspect = containerWidth / containerHeight;
  if (containerAspect > contentAspect) {
    const height = Math.round(containerHeight);
    return {
      width: Math.round(height * contentAspect),
      height,
    };
  }
  const width = Math.round(containerWidth);
  return {
    width,
    height: Math.round(width / contentAspect),
  };
}

function computeCoverSize(
  containerWidth: number,
  containerHeight: number,
  contentAspect: number
): { width: number; height: number } {
  if (containerWidth <= 0 || containerHeight <= 0) {
    return { width: 0, height: 0 };
  }
  const containerAspect = containerWidth / containerHeight;
  if (containerAspect > contentAspect) {
    const width = Math.round(containerWidth);
    return {
      width,
      height: Math.round(width / contentAspect),
    };
  }
  const height = Math.round(containerHeight);
  return {
    width: Math.round(height * contentAspect),
    height,
  };
}

function getTouchDistance(
  touches: ReadonlyArray<{ pageX: number; pageY: number }>
): number {
  if (touches.length < 2) return 0;
  const dx = touches[0].pageX - touches[1].pageX;
  const dy = touches[0].pageY - touches[1].pageY;
  return Math.hypot(dx, dy);
}

export const CameraScreen: React.FC<Props> = ({ navigation }) => {
  const insets = useSafeAreaInsets();
  const isFocused = useIsFocused();
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();
  const {
    settings,
    statusDotState,
    statusSummaryText,
    acceptCapturedPhoto,
  } = useAppState();
  const isServerConnected =
    settings.isPaired &&
    Boolean(normalizeServerUrl(settings.serverUrl)) &&
    settings.lastConnectionStatus === 'Connected';
  const [permission, requestPermission] = useCameraPermissions();

  const cameraRef = useRef<CameraView | null>(null);
  const rootRef = useRef<ComponentRef<typeof View> | null>(null);
  const viewfinderRef = useRef<ComponentRef<typeof View> | null>(null);
  const rootSizeRef = useRef<{ width: number; height: number } | null>(null);
  const timerHandleRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const captureLockRef = useRef<boolean>(false);

  const shutterRingFillAnim = useRef(new Animated.Value(0)).current;
  const cloudPulseAnim = useRef(new Animated.Value(1)).current;
  const darkTheme = getTheme('dark');

  const [facing, setFacing] = useState<CameraType>('back');
  const [aspectRatio, setAspectRatio] = useState<CameraAspectOption>('3:4');
  const [timerSeconds, setTimerSeconds] = useState<CameraTimerOption>(0);
  const [flashMode, setFlashMode] = useState<CameraFlashOption>('off');
  const [gridMode, setGridMode] = useState<CameraGridOption>('off');
  const [isAppActive, setIsAppActive] = useState(AppState.currentState === 'active');
  const [rootSize, setRootSize] = useState<{ width: number; height: number } | null>(null);
  const [mountedCameraKey, setMountedCameraKey] = useState<string | null>(null);
  const [cameraReady, setCameraReady] = useState(false);
  const [isCapturing, setIsCapturing] = useState(false);
  const [countdownRemaining, setCountdownRemaining] = useState<number | null>(null);
  const [showStatusTooltip, setShowStatusTooltip] = useState(false);
  const [pendingCapture, setPendingCapture] = useState<PendingCapture | null>(null);
  const [captureError, setCaptureError] = useState<string | null>(null);
  const [zoom, setZoom] = useState(0);
  const [showZoomDial, setShowZoomDial] = useState(false);

  const zoomRef = useRef(0);
  zoomRef.current = zoom;
  const lastAppliedZoomRef = useRef(0);
  const pinchStartDistRef = useRef<number | null>(null);
  const pinchStartZoomRef = useRef(0);
  const zoomHideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearZoomHideTimer = useCallback(() => {
    if (zoomHideTimerRef.current) {
      clearTimeout(zoomHideTimerRef.current);
      zoomHideTimerRef.current = null;
    }
  }, []);

  const scheduleZoomDialHide = useCallback(() => {
    clearZoomHideTimer();
    zoomHideTimerRef.current = setTimeout(() => {
      setShowZoomDial(false);
    }, 1100);
  }, [clearZoomHideTimer]);

  const resetZoom = useCallback(() => {
    clearZoomHideTimer();
    pinchStartDistRef.current = null;
    lastAppliedZoomRef.current = 0;
    zoomRef.current = 0;
    setZoom(0);
    setShowZoomDial(false);
  }, [clearZoomHideTimer]);

  useEffect(() => {
    return () => {
      clearZoomHideTimer();
    };
  }, [clearZoomHideTimer]);

  const pinchPanResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponderCapture: (evt) =>
          evt.nativeEvent.touches.length >= 2,
        onMoveShouldSetPanResponderCapture: (evt) =>
          evt.nativeEvent.touches.length >= 2,
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: (evt) => {
          const dist = getTouchDistance(evt.nativeEvent.touches);
          if (dist > 0) {
            clearZoomHideTimer();
            setShowStatusTooltip(false);
            setShowZoomDial(true);
            pinchStartDistRef.current = dist;
            pinchStartZoomRef.current = zoomRef.current;
          }
        },
        onPanResponderMove: (evt) => {
          const touches = evt.nativeEvent.touches;
          if (touches.length < 2) {
            pinchStartDistRef.current = null;
            scheduleZoomDialHide();
            return;
          }
          const dist = getTouchDistance(touches);
          if (dist <= 0) return;

          if (pinchStartDistRef.current === null || pinchStartDistRef.current <= 0) {
            clearZoomHideTimer();
            setShowZoomDial(true);
            pinchStartDistRef.current = dist;
            pinchStartZoomRef.current = zoomRef.current;
            return;
          }

          clearZoomHideTimer();
          setShowZoomDial(true);
          const ratio = dist / pinchStartDistRef.current;
          const nextZoom = Math.min(
            1,
            Math.max(0, pinchStartZoomRef.current + Math.log2(ratio) * 0.35)
          );
          if (
            Math.abs(nextZoom - lastAppliedZoomRef.current) >= 0.004 ||
            nextZoom === 0 ||
            nextZoom === 1
          ) {
            lastAppliedZoomRef.current = nextZoom;
            zoomRef.current = nextZoom;
            setZoom(nextZoom);
          }
        },
        onPanResponderRelease: () => {
          pinchStartDistRef.current = null;
          scheduleZoomDialHide();
        },
        onPanResponderTerminate: () => {
          pinchStartDistRef.current = null;
          scheduleZoomDialHide();
        },
      }),
    [clearZoomHideTimer, scheduleZoomDialHide]
  );

  const stageWidth = rootSize?.width ?? Math.round(screenWidth);
  const stageHeight = rootSize?.height ?? Math.round(screenHeight);

  const viewfinderDimensions = useMemo(() => {
    switch (aspectRatio) {
      case 'Full':
        return { width: stageWidth, height: stageHeight };
      case '9:16':
        return computeContainSize(stageWidth, stageHeight, 9 / 16);
      case '1:1':
        return computeContainSize(stageWidth, stageHeight, 1);
      case '3:4':
      default:
        return computeContainSize(stageWidth, stageHeight, 3 / 4);
    }
  }, [aspectRatio, stageHeight, stageWidth]);

  const cameraSize = useMemo(() => {
    if (aspectRatio === 'Full') {
      return computeCoverSize(stageWidth, stageHeight, 9 / 16);
    }
    return viewfinderDimensions;
  }, [aspectRatio, stageHeight, stageWidth, viewfinderDimensions]);

  const desiredCameraKey =
    isFocused && isAppActive && rootSize !== null
      ? `${aspectRatio}-${cameraSize.width}x${cameraSize.height}`
      : null;

  const shouldMountCamera =
    desiredCameraKey !== null && mountedCameraKey === desiredCameraKey;

  const cancelActiveCountdown = useCallback(() => {
    if (timerHandleRef.current) {
      clearTimeout(timerHandleRef.current);
      timerHandleRef.current = null;
    }
    captureLockRef.current = false;
    setCountdownRemaining(null);
    setIsCapturing(false);
  }, []);

  const handleChangeAspectRatio = useCallback(
    (nextRatio: CameraAspectOption) => {
      if (nextRatio === aspectRatio) return;
      cancelActiveCountdown();
      resetZoom();
      setCameraReady(false);
      setAspectRatio(nextRatio);
    },
    [aspectRatio, cancelActiveCountdown, resetZoom]
  );

  const triggerShutterEffects = useCallback(() => {
    shutterRingFillAnim.stopAnimation();
    shutterRingFillAnim.setValue(0);
    Animated.sequence([
      Animated.timing(shutterRingFillAnim, {
        toValue: 0.92,
        duration: 110,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.timing(shutterRingFillAnim, {
        toValue: 0,
        duration: 220,
        easing: Easing.inOut(Easing.cubic),
        useNativeDriver: true,
      }),
    ]).start();
  }, [shutterRingFillAnim]);

  const triggerCloudPulse = useCallback(() => {
    cloudPulseAnim.stopAnimation();
    cloudPulseAnim.setValue(1);
    Animated.sequence([
      Animated.timing(cloudPulseAnim, {
        toValue: 1.18,
        duration: 110,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.timing(cloudPulseAnim, {
        toValue: 1,
        duration: 130,
        easing: Easing.inOut(Easing.cubic),
        useNativeDriver: true,
      }),
    ]).start();
  }, [cloudPulseAnim]);

  useEffect(() => {
    return () => {
      if (timerHandleRef.current) {
        clearTimeout(timerHandleRef.current);
      }
    };
  }, []);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (nextState) => {
      setIsAppActive(nextState === 'active');
    });
    return () => {
      subscription.remove();
    };
  }, []);

  // ExpoCameraView on Android only measures its inner SurfaceView inside onChildViewAdded.
  // Unmounting for one frame on ratio/size changes ensures cleanupCamera() unbinds before
  // mounting a fresh PreviewView sized to the exact new aspect ratio.
  useEffect(() => {
    if (desiredCameraKey === null) {
      setMountedCameraKey(null);
      setCameraReady(false);
      cancelActiveCountdown();
      return;
    }

    if (mountedCameraKey === desiredCameraKey) {
      return;
    }

    if (mountedCameraKey !== null) {
      setCameraReady(false);
      setMountedCameraKey(null);
      return;
    }

    const frameId = requestAnimationFrame(() => {
      setMountedCameraKey(desiredCameraKey);
    });
    return () => {
      cancelAnimationFrame(frameId);
    };
  }, [cancelActiveCountdown, desiredCameraKey, mountedCameraKey]);

  useFocusEffect(
    useCallback(() => {
      return () => {
        cancelActiveCountdown();
      };
    }, [cancelActiveCountdown])
  );

  const handleRootLayout = useCallback((event: LayoutChangeEvent) => {
    const width = Math.round(event.nativeEvent.layout.width);
    const height = Math.round(event.nativeEvent.layout.height);
    if (width > 0 && height > 0) {
      rootSizeRef.current = { width, height };
      setRootSize((prev) =>
        prev && prev.width === width && prev.height === height
          ? prev
          : { width, height }
      );
    }
  }, []);

  const measureViewfinderRect = useCallback((): Promise<SourceRect> => {
    const rootWidth = rootSizeRef.current?.width ?? screenWidth;
    const rootHeight = rootSizeRef.current?.height ?? screenHeight;
    const fallback: SourceRect = {
      x: (rootWidth - viewfinderDimensions.width) / 2,
      y: (rootHeight - viewfinderDimensions.height) / 2,
      width: viewfinderDimensions.width,
      height: viewfinderDimensions.height,
    };

    return new Promise((resolve) => {
      const node = viewfinderRef.current;
      const rootNode = rootRef.current;
      if (!node || !rootNode || typeof node.measureLayout !== 'function') {
        resolve(fallback);
        return;
      }

      node.measureLayout(
        rootNode,
        (x, y, width, height) => {
          if (width > 0 && height > 0) {
            resolve({ x, y, width, height });
          } else {
            resolve(fallback);
          }
        },
        () => {
          resolve(fallback);
        }
      );
    });
  }, [
    screenHeight,
    screenWidth,
    viewfinderDimensions.height,
    viewfinderDimensions.width,
  ]);

  const executeShutterCapture = useCallback(async () => {
    if (!cameraRef.current || !cameraReady || pendingCapture) {
      captureLockRef.current = false;
      setIsCapturing(false);
      return;
    }

    setCaptureError(null);
    triggerShutterEffects();

    try {
      const [sourceRect, photo] = await Promise.all([
        measureViewfinderRect(),
        cameraRef.current.takePictureAsync({
          quality: 1,
          skipProcessing: false,
          shutterSound: false,
        }),
      ]);
      if (!photo?.uri) {
        captureLockRef.current = false;
        setCaptureError('Capture failed — no image returned');
        return;
      }

      const tempFile = await moveCaptureToTemp(photo.uri);

      setPendingCapture({
        ...tempFile,
        sourceRect,
        photoWidth: photo.width,
        photoHeight: photo.height,
      });
    } catch (err) {
      captureLockRef.current = false;
      setCaptureError(err instanceof Error ? err.message : 'Unable to capture photo');
    } finally {
      setIsCapturing(false);
      setCountdownRemaining(null);
    }
  }, [
    cameraReady,
    measureViewfinderRect,
    pendingCapture,
    triggerShutterEffects,
  ]);

  const handleShutterPress = useCallback(() => {
    if (countdownRemaining !== null) {
      cancelActiveCountdown();
      return;
    }

    if (captureLockRef.current || isCapturing || pendingCapture || !cameraReady) {
      return;
    }

    captureLockRef.current = true;
    setShowStatusTooltip(false);
    setCaptureError(null);
    setIsCapturing(true);

    if (timerSeconds === 0) {
      void executeShutterCapture();
      return;
    }

    const stepCountdown = (secondsLeft: number) => {
      setCountdownRemaining(secondsLeft);
      if (secondsLeft <= 0) {
        setCountdownRemaining(null);
        void executeShutterCapture();
        return;
      }
      timerHandleRef.current = setTimeout(() => {
        stepCountdown(secondsLeft - 1);
      }, 1000);
    };

    stepCountdown(timerSeconds);
  }, [
    cameraReady,
    cancelActiveCountdown,
    countdownRemaining,
    executeShutterCapture,
    isCapturing,
    pendingCapture,
    timerSeconds,
  ]);

  const handleConfirmationCancelled = useCallback((capture: PendingCapture) => {
    deleteTempFile(capture.localUri);
    setPendingCapture(null);
    captureLockRef.current = false;
  }, []);

  const handleConfirmationAccepted = useCallback(
    async (capture: PendingCapture) => {
      setPendingCapture(null);
      captureLockRef.current = false;

      const result = await acceptCapturedPhoto(capture);
      if (result.galleryError) {
        setCaptureError(result.galleryError);
      }
    },
    [acceptCapturedPhoto]
  );

  const toggleFacing = useCallback(() => {
    setShowStatusTooltip(false);
    resetZoom();
    setFacing((prev) => (prev === 'back' ? 'front' : 'back'));
  }, [resetZoom]);

  const shutterDisabled =
    (isCapturing && countdownRemaining === null) ||
    Boolean(pendingCapture) ||
    !cameraReady;

  if (!permission) {
    return (
      <AmbientCanvas themeMode="dark">
        {isFocused ? <StatusBar style="light" /> : null}
      </AmbientCanvas>
    );
  }

  if (!permission.granted) {
    return (
      <AmbientCanvas themeMode="dark" style={styles.permissionCanvas}>
        {isFocused ? <StatusBar style="light" /> : null}
        <View style={[styles.permissionWrapper, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
          <GlassCard themeMode="dark" variant="modal" style={styles.permissionCard}>
            <View style={styles.permissionIconCircle}>
              <Ionicons name="camera-outline" size={28} color={brandColors.syncSage} />
            </View>
            <Text style={[typography.headlineLgMobile, { color: darkTheme.onSurface, textAlign: 'center' }]}>
              Camera Access
            </Text>
            <Text
              style={[
                typography.bodyMd,
                { color: darkTheme.onSurfaceVariant, textAlign: 'center', marginTop: spacing.gutterSm },
              ]}
            >
              Click captures full-quality photos directly into private app storage without using your public gallery.
            </Text>
            <GlassButton
              themeMode="dark"
              variant="primary"
              title="Grant Camera Access"
              onPress={() => {
                void requestPermission();
              }}
              style={styles.permissionButton}
            />
          </GlassCard>
        </View>
      </AmbientCanvas>
    );
  }

  return (
    <View
      ref={rootRef}
      collapsable={false}
      onLayout={handleRootLayout}
      style={styles.root}
    >
      {isFocused ? <StatusBar style="light" /> : null}

      {/* Vertically centered viewfinder container on #0A0D12 obsidian canvas */}
      <View style={styles.viewfinderStage} {...pinchPanResponder.panHandlers}>
        <View
          ref={viewfinderRef}
          collapsable={false}
          style={[styles.viewfinderFrame, viewfinderDimensions]}
        >
          {shouldMountCamera && mountedCameraKey ? (
            <CameraView
              key={mountedCameraKey}
              ref={cameraRef}
              style={{ width: cameraSize.width, height: cameraSize.height }}
              facing={facing}
              mirror={facing === 'front'}
              animateShutter={false}
              flash={flashMode}
              zoom={zoom}
              ratio={mapAspectToCameraRatio(aspectRatio)}
              mode="picture"
              onCameraReady={() => setCameraReady(true)}
            />
          ) : null}

          {gridMode === '3x3' && (
            <View pointerEvents="none" style={StyleSheet.absoluteFill}>
              <View style={[styles.gridLineV, { left: '33.333%' }]} />
              <View style={[styles.gridLineV, { left: '66.666%' }]} />
              <View style={[styles.gridLineH, { top: '33.333%' }]} />
              <View style={[styles.gridLineH, { top: '66.666%' }]} />
            </View>
          )}
        </View>
      </View>

      {/* Subtle top and bottom scrims behind controls */}
      <View
        pointerEvents="none"
        style={[styles.topScrim, { height: insets.top + 88 }]}
      />
      <View
        pointerEvents="none"
        style={[styles.bottomScrim, { height: insets.bottom + 144 }]}
      />

      {/* Top Overlay Bar */}
      <View
        pointerEvents="box-none"
        style={[
          styles.topBar,
          {
            paddingTop: insets.top + spacing.gutterMd,
            paddingHorizontal: spacing.pageMargin,
          },
        ]}
      >
        <CameraOptionsMenu
          aspectRatio={aspectRatio}
          timerSeconds={timerSeconds}
          flashMode={flashMode}
          gridMode={gridMode}
          onChangeAspectRatio={handleChangeAspectRatio}
          onChangeTimerSeconds={setTimerSeconds}
          onChangeFlashMode={setFlashMode}
          onChangeGridMode={setGridMode}
          onInteract={() => setShowStatusTooltip(false)}
          onOpenSettings={() => {
            setShowStatusTooltip(false);
            navigation.navigate('Settings');
          }}
        />

        <View style={styles.topRightGroup}>
          <StatusDot
            state={statusDotState}
            onPress={() => setShowStatusTooltip((prev) => !prev)}
          />
        </View>
      </View>

      {/* Positioned outside topBar flex row so expanding options never pushes StatusDot off-screen */}
      {showStatusTooltip && (
        <GlassCard
          themeMode="dark"
          variant="modal"
          borderRadius={radii.md}
          style={[
            styles.tooltipCard,
            {
              top: insets.top + spacing.gutterMd + 36,
              right: spacing.pageMargin,
            },
          ]}
          contentStyle={styles.tooltipContent}
        >
          <Text style={[typography.bodySm, { color: darkTheme.onSurface }]}>
            {statusSummaryText}
          </Text>
        </GlassCard>
      )}

      {/* Active Capture Countdown (tapping shutter cancels) */}
      {countdownRemaining !== null && countdownRemaining > 0 && (
        <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.countdownOverlay]}>
          <Text style={styles.countdownText}>{countdownRemaining}</Text>
          <Text style={[typography.bodySm, styles.countdownHint]}>
            Tap shutter to cancel
          </Text>
        </View>
      )}

      {/* Capture / Gallery Error Notice */}
      {captureError && (
        <View style={[styles.errorPillContainer, { bottom: insets.bottom + 132 }]}>
          <GlassCard themeMode="dark" borderRadius={radii.full} contentStyle={styles.errorPillContent}>
            <Text style={[typography.bodySm, { color: darkTheme.error, textAlign: 'center' }]}>
              {captureError}
            </Text>
          </GlassCard>
        </View>
      )}

      {/* Bottom Optical Control Bar */}
      <View
        pointerEvents="box-none"
        style={[
          styles.bottomBarWrapper,
          {
            paddingBottom: insets.bottom + spacing.gutterXl,
            paddingHorizontal: spacing.gutterXl,
          },
        ]}
      >
        <View style={styles.bottomBar}>
          <Animated.View style={{ transform: [{ scale: cloudPulseAnim }] }}>
            <GlassButton
              themeMode="dark"
              variant="icon"
              accessibilityLabel="Open Temporary Cache Grid"
              onPress={() => {
                setShowStatusTooltip(false);
                navigation.navigate('TempCacheGrid');
              }}
              style={styles.sideControlButton}
            >
              <Ionicons
                name={isServerConnected ? 'cloud-outline' : 'cloud-offline-outline'}
                size={21}
                color={brandColors.glassWhite}
              />
            </GlassButton>
          </Animated.View>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={
              countdownRemaining !== null ? 'Cancel countdown' : 'Capture photo'
            }
            accessibilityState={{ disabled: shutterDisabled }}
            disabled={shutterDisabled}
            onPress={handleShutterPress}
            style={[
              styles.shutterOuter,
              shutterDisabled && styles.shutterDisabled,
            ]}
          >
            <View pointerEvents="none" style={styles.shutterTickRing}>
              {SHUTTER_TICKS.map((deg) => (
                <View
                  key={deg}
                  style={[
                    styles.shutterTickSlot,
                    { transform: [{ rotate: `${deg}deg` }] },
                  ]}
                >
                  <View style={styles.shutterTickMark} />
                </View>
              ))}
            </View>
            <Animated.View
              pointerEvents="none"
              style={[
                styles.shutterRingFill,
                { opacity: shutterRingFillAnim },
              ]}
            />
            <View style={styles.shutterInner}>
              <View style={styles.shutterInnerRing} />
            </View>
          </Pressable>

          <GlassButton
            themeMode="dark"
            variant="icon"
            accessibilityLabel="Flip camera lens"
            onPress={toggleFacing}
            style={styles.sideControlButton}
          >
            <Ionicons name="sync-outline" size={21} color={brandColors.glassWhite} />
          </GlassButton>
        </View>
      </View>

      {/* Translucent optical-glass rotary zoom arc (pinch or drag directly) */}
      <ZoomDialOverlay
        zoom={zoom}
        visible={showZoomDial && !pendingCapture && countdownRemaining === null}
        bottomOffset={insets.bottom + 112}
        onDragStart={() => {
          clearZoomHideTimer();
          setShowStatusTooltip(false);
          setShowZoomDial(true);
        }}
        onChangeZoom={(nextZoom) => {
          clearZoomHideTimer();
          lastAppliedZoomRef.current = nextZoom;
          zoomRef.current = nextZoom;
          setZoom(nextZoom);
        }}
        onDragEnd={scheduleZoomDialHide}
      />

      {/* Single continuous physical photo extraction & 5s confirmation layer */}
      <ConfirmationOverlay
        capture={pendingCapture}
        onCancelled={handleConfirmationCancelled}
        onAccepted={handleConfirmationAccepted}
        onFlyToCloudLanding={triggerCloudPulse}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: brandColors.obsidian,
    overflow: 'hidden',
  },
  viewfinderStage: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  viewfinderFrame: {
    overflow: 'hidden',
    backgroundColor: brandColors.obsidian,
    alignItems: 'center',
    justifyContent: 'center',
  },
  gridLineV: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    width: StyleSheet.hairlineWidth,
    backgroundColor: 'rgba(255, 255, 255, 0.36)',
  },
  gridLineH: {
    position: 'absolute',
    left: 0,
    right: 0,
    height: StyleSheet.hairlineWidth,
    backgroundColor: 'rgba(255, 255, 255, 0.36)',
  },
  topScrim: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    backgroundColor: 'rgba(10, 13, 18, 0.34)',
  },
  bottomScrim: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: 'rgba(10, 13, 18, 0.44)',
  },
  permissionCanvas: {
    justifyContent: 'center',
  },
  permissionWrapper: {
    flex: 1,
    justifyContent: 'center',
    paddingHorizontal: spacing.gutterXl,
  },
  permissionCard: {
    padding: spacing.gutterXl,
    alignItems: 'center',
  },
  permissionIconCircle: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: 'rgba(78, 159, 118, 0.16)',
    borderWidth: 1,
    borderColor: 'rgba(137, 196, 165, 0.32)',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.gutterLg,
  },
  permissionButton: {
    marginTop: spacing.gutterXl,
    width: '100%',
  },
  topBar: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    zIndex: 10,
  },
  topRightGroup: {
    alignItems: 'flex-end',
  },
  tooltipCard: {
    position: 'absolute',
    maxWidth: 250,
    zIndex: 15,
  },
  tooltipContent: {
    paddingHorizontal: spacing.gutterMd,
    paddingVertical: spacing.gutterSm,
  },
  countdownOverlay: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  countdownText: {
    fontSize: 72,
    fontWeight: '600',
    color: '#FFFFFF',
    textShadowColor: 'rgba(0, 0, 0, 0.75)',
    textShadowOffset: { width: 0, height: 2 },
    textShadowRadius: 8,
  },
  countdownHint: {
    marginTop: spacing.gutterSm,
    color: 'rgba(255, 255, 255, 0.8)',
    textShadowColor: 'rgba(0, 0, 0, 0.8)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 4,
  },
  errorPillContainer: {
    position: 'absolute',
    left: spacing.gutterXl,
    right: spacing.gutterXl,
    alignItems: 'center',
    zIndex: 12,
  },
  errorPillContent: {
    paddingHorizontal: spacing.gutterLg,
    paddingVertical: spacing.gutterSm,
  },
  bottomBarWrapper: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 10,
  },
  bottomBar: {
    width: '100%',
    maxWidth: 320,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  sideControlButton: {
    width: 48,
    height: 48,
  },
  shutterOuter: {
    width: 80,
    height: 80,
    borderRadius: 40,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.42)',
    backgroundColor: 'rgba(10, 13, 18, 0.42)',
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
    overflow: 'hidden',
  },
  shutterTickRing: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  shutterTickSlot: {
    position: 'absolute',
    width: 80,
    height: 80,
    alignItems: 'center',
  },
  shutterTickMark: {
    width: 1.5,
    height: 7,
    marginTop: 1.5,
    borderRadius: 1,
    backgroundColor: 'rgba(255, 255, 255, 0.34)',
  },
  shutterRingFill: {
    ...StyleSheet.absoluteFill,
    borderRadius: 40,
    backgroundColor: '#FFFFFF',
  },
  shutterInner: {
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: '#F3F6F9',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.95)',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 1,
  },
  shutterInnerRing: {
    width: 50,
    height: 50,
    borderRadius: 25,
    borderWidth: 1,
    borderColor: 'rgba(10, 13, 18, 0.14)',
  },
  shutterDisabled: {
    opacity: 0.45,
  },
});
