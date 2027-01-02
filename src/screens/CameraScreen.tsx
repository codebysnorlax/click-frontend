import React, { ComponentRef, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  AppState,
  Easing,
  findNodeHandle,
  LayoutChangeEvent,
  PanResponder,
  Platform,
  StyleSheet,
  Text,
  useWindowDimensions,
  Vibration,
  View,
} from 'react-native';
import { CameraView, CameraType, CameraRatio, useCameraPermissions } from 'expo-camera';
import * as Crypto from 'expo-crypto';
import { Paths } from 'expo-file-system';
import { StatusBar } from 'expo-status-bar';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useIsFocused } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import {
  cancelFocusAsync,
  capturePreviewAsync,
  flipJpegHorizontalAsync,
  focusAtPointAsync,
  isExposureControlAvailable,
  isInstantPreviewAvailable,
  setExposureCompensationAsync,
} from '../../modules/instant-preview-snapshot';
import { AmbientCanvas } from '../components/AmbientCanvas';
import {
  CameraFocusMode,
  CameraOptionsMenu,
} from '../components/CameraOptionsMenu';
import {
  ConfirmationOverlay,
  PendingCapture,
  SourceRect,
} from '../components/ConfirmationOverlay';
import { GlassButton } from '../components/GlassButton';
import { GlassCard } from '../components/GlassCard';
import { GravityShutterButton } from '../components/GravityShutterButton';
import { StatusDot } from '../components/StatusDot';
import { ZoomDialOverlay } from '../components/ZoomDialOverlay';
import { useAppState } from '../context/AppStateContext';
import { normalizeServerUrl } from '../services/apiClient';
import {
  deleteTempFile,
  moveCaptureToTemp,
  type TempCaptureResult,
} from '../services/storageService';
import { brandColors, getTheme, radii, spacing, typography } from '../theme/tokens';
import type {
  CameraAspectOption,
  CameraFlashOption,
  CameraGridOption,
  CameraTimerOption,
  RootStackParamList,
} from '../types/click';

type Props = NativeStackScreenProps<RootStackParamList, 'Camera'>;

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

function getTargetAspectRatio(option: CameraAspectOption): number {
  switch (option) {
    case 'Full':
    case '9:16':
      return 16 / 9;
    case '1:1':
      return 1;
    case '3:4':
    default:
      return 4 / 3;
  }
}

function pickBestPictureSize(
  sizes: string[],
  aspectRatio: CameraAspectOption
): string | undefined {
  const parsed: Array<{ raw: string; width: number; height: number; pixels: number; ratio: number }> = [];
  for (const raw of sizes) {
    const match = /^(\d+)x(\d+)$/.exec(raw.trim());
    if (!match) continue;
    const width = Number(match[1]);
    const height = Number(match[2]);
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
      continue;
    }
    const longSide = Math.max(width, height);
    const shortSide = Math.min(width, height);
    parsed.push({
      raw: raw.trim(),
      width,
      height,
      pixels: width * height,
      ratio: longSide / shortSide,
    });
  }

  if (parsed.length === 0) {
    return undefined;
  }

  const targetRatio = getTargetAspectRatio(aspectRatio);
  const matching = parsed.filter((s) => Math.abs(s.ratio - targetRatio) <= 0.04);
  if (matching.length === 0 && aspectRatio === '1:1') {
    return undefined;
  }
  const pool = matching.length > 0 ? matching : parsed;

  pool.sort((a, b) => b.pixels - a.pixels);
  return pool[0]?.raw;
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
    isHydrated,
    settings,
    statusDotState,
    statusSummaryText,
    serverPingMs,
    isServerLive,
    uploadSuccessSeq,
    uploadFailureSeq,
    registerHealthMonitor,
    updateAppSettings,
    acceptCapturedPhoto,
  } = useAppState();
  const isServerConnected =
    settings.isPaired &&
    Boolean(normalizeServerUrl(settings.serverUrl)) &&
    settings.lastConnectionStatus === 'Connected' &&
    isServerLive !== false;

  useEffect(() => {
    if (!isFocused) {
      return;
    }
    return registerHealthMonitor('camera');
  }, [isFocused, registerHealthMonitor]);

  const [permission, requestPermission] = useCameraPermissions();

  const cameraRef = useRef<CameraView | null>(null);
  const rootRef = useRef<ComponentRef<typeof View> | null>(null);
  const viewfinderRef = useRef<ComponentRef<typeof View> | null>(null);
  const rootSizeRef = useRef<{ width: number; height: number } | null>(null);
  const timerHandleRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const captureLockRef = useRef<boolean>(false);

  const cloudPulseAnim = useRef(new Animated.Value(1)).current;
  const darkTheme = getTheme('dark');

  const [facing, setFacing] = useState<CameraType>('back');
  const [aspectRatio, setAspectRatio] = useState<CameraAspectOption>(
    settings.rememberCameraPrefs ? settings.savedAspectRatio : '3:4'
  );
  const [timerSeconds, setTimerSeconds] = useState<CameraTimerOption>(0);
  const [flashMode, setFlashMode] = useState<CameraFlashOption>('off');
  const [gridMode, setGridMode] = useState<CameraGridOption>(
    settings.rememberCameraPrefs ? settings.savedGrid : 'off'
  );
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
  const [shutterPulse, setShutterPulse] = useState(0);
  const [cameraRecoveryNonce, setCameraRecoveryNonce] = useState(0);
  const [selectedPictureSize, setSelectedPictureSize] = useState<string | undefined>(
    undefined
  );
  const [focusMode, setFocusMode] = useState<CameraFocusMode>('auto');
  const [expoFallbackAutoFocus, setExpoFallbackAutoFocus] = useState<'on' | 'off'>('off');
  const [focusPoint, setFocusPoint] = useState<{
    x: number;
    y: number;
    locked: boolean;
    key: number;
  } | null>(null);
  const [exposureBias, setExposureBias] = useState(0);
  const [isAdjustingBrightness, setIsAdjustingBrightness] = useState(false);
  const [exposureNotice, setExposureNotice] = useState<string | null>(null);
  const focusFadeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const focusHoldTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const expoFocusPulseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const expoFocusTriggerTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const exposureNoticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const exposureHintShownRef = useRef(false);
  const lastTapRef = useRef<{ x: number; y: number; at: number } | null>(null);
  const focusScaleAnim = useRef(new Animated.Value(1)).current;
  const focusOpacityAnim = useRef(new Animated.Value(0)).current;
  const exposureBiasRef = useRef(0);
  const lastAppliedExposureAtRef = useRef(0);
  const focusPointRef = useRef(focusPoint);
  focusPointRef.current = focusPoint;
  const focusGestureRef = useRef<{
    tapX: number;
    tapY: number;
    startBias: number;
    dragStartDy: number;
    movedFar: boolean;
    mode: 'pending' | 'drag' | 'locked';
  }>({
    tapX: 0,
    tapY: 0,
    startBias: 0,
    dragStartDy: 0,
    movedFar: false,
    mode: 'pending',
  });

  const hydratedCameraPrefsRef = useRef(false);
  useEffect(() => {
    if (!isHydrated || hydratedCameraPrefsRef.current) {
      return;
    }
    hydratedCameraPrefsRef.current = true;
    if (settings.rememberCameraPrefs) {
      setAspectRatio(settings.savedAspectRatio);
      setGridMode(settings.savedGrid);
    }
  }, [
    isHydrated,
    settings.rememberCameraPrefs,
    settings.savedAspectRatio,
    settings.savedGrid,
  ]);

  const zoomRef = useRef(0);
  zoomRef.current = zoom;
  const lastAppliedZoomRef = useRef(0);
  const pinchStartDistRef = useRef<number | null>(null);
  const pinchStartZoomRef = useRef(0);
  const zoomHideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingMovesRef = useRef<
    Map<
      string,
      Promise<
        | { ok: true; result: TempCaptureResult; width?: number; height?: number }
        | { ok: false; reason: 'STALE_SESSION' | 'CAPTURE_TIMEOUT' | 'FAILED' }
      >
    >
  >(new Map());
  const cameraSessionIdRef = useRef(0);
  const pictureSizeReqIdRef = useRef(0);
  const bestPictureSizeCacheRef = useRef<Map<string, string>>(new Map());
  const cancelledCaptureIdsRef = useRef<Set<string>>(new Set());
  const mountRetryUsedRef = useRef(false);
  const mountRetryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const deviceOrientationRef = useRef<0 | 90 | -90>(0);
  const inFlightNativeCaptureRef = useRef<Promise<void>>(Promise.resolve());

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
      ? `${aspectRatio}-${cameraSize.width}x${cameraSize.height}-${cameraRecoveryNonce}`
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

  const clearFocusTimers = useCallback(() => {
    if (focusFadeTimerRef.current) {
      clearTimeout(focusFadeTimerRef.current);
      focusFadeTimerRef.current = null;
    }
    if (focusHoldTimerRef.current) {
      clearTimeout(focusHoldTimerRef.current);
      focusHoldTimerRef.current = null;
    }
    if (expoFocusPulseTimerRef.current) {
      clearTimeout(expoFocusPulseTimerRef.current);
      expoFocusPulseTimerRef.current = null;
    }
    if (expoFocusTriggerTimerRef.current) {
      clearTimeout(expoFocusTriggerTimerRef.current);
      expoFocusTriggerTimerRef.current = null;
    }
  }, []);

  const showExposureNotice = useCallback((message: string) => {
    setExposureNotice(message);
    if (exposureNoticeTimerRef.current) {
      clearTimeout(exposureNoticeTimerRef.current);
    }
    exposureNoticeTimerRef.current = setTimeout(() => {
      exposureNoticeTimerRef.current = null;
      setExposureNotice(null);
    }, 2800);
  }, []);

  const scheduleFocusFade = useCallback(
    (delayMs = 2000) => {
      if (focusFadeTimerRef.current) {
        clearTimeout(focusFadeTimerRef.current);
        focusFadeTimerRef.current = null;
      }
      focusFadeTimerRef.current = setTimeout(() => {
        Animated.timing(focusOpacityAnim, {
          toValue: 0,
          duration: 240,
          useNativeDriver: true,
        }).start(({ finished }) => {
          if (finished) {
            setFocusPoint(null);
          }
        });
      }, delayMs);
    },
    [focusOpacityAnim]
  );

  const resetFocusToAuto = useCallback(
    (keepMode = false) => {
      clearFocusTimers();
      lastTapRef.current = null;
      focusScaleAnim.stopAnimation();
      focusOpacityAnim.stopAnimation();
      focusOpacityAnim.setValue(0);
      setFocusPoint(null);
      setIsAdjustingBrightness(false);
      exposureBiasRef.current = 0;
      setExposureBias(0);
      setExpoFallbackAutoFocus('off');
      if (!keepMode) {
        setFocusMode('auto');
      }
      if (isInstantPreviewAvailable()) {
        const viewTag = findNodeHandle(viewfinderRef.current) ?? undefined;
        void cancelFocusAsync(viewTag);
        void setExposureCompensationAsync(viewTag, 0);
      }
    },
    [clearFocusTimers, focusOpacityAnim, focusScaleAnim]
  );

  const triggerFocusAt = useCallback(
    (frameX: number, frameY: number, modeOverride?: CameraFocusMode) => {
      if (!cameraReady || pendingCapture || countdownRemaining !== null) {
        return;
      }
      const activeMode = modeOverride ?? focusMode;
      const isManualLock = activeMode === 'manual';
      const clampedX = Math.min(
        Math.max(frameX, 38),
        Math.max(38, viewfinderDimensions.width - 38)
      );
      const clampedY = Math.min(
        Math.max(frameY, 38),
        Math.max(38, viewfinderDimensions.height - 38)
      );

      const offsetX = (viewfinderDimensions.width - cameraSize.width) / 2;
      const offsetY = (viewfinderDimensions.height - cameraSize.height) / 2;
      const normX =
        cameraSize.width > 0
          ? Math.min(1, Math.max(0, (frameX - offsetX) / cameraSize.width))
          : 0.5;
      const normY =
        cameraSize.height > 0
          ? Math.min(1, Math.max(0, (frameY - offsetY) / cameraSize.height))
          : 0.5;

      clearFocusTimers();
      setShowStatusTooltip(false);
      setFocusPoint((prev) => ({
        x: clampedX,
        y: clampedY,
        locked: isManualLock,
        key: prev?.key ?? Date.now(),
      }));

      focusScaleAnim.stopAnimation();
      focusOpacityAnim.stopAnimation();
      focusScaleAnim.setValue(1.36);
      focusOpacityAnim.setValue(1);

      Animated.parallel([
        Animated.spring(focusScaleAnim, {
          toValue: 1,
          damping: 16,
          stiffness: 280,
          useNativeDriver: true,
        }),
        Animated.timing(focusOpacityAnim, {
          toValue: isManualLock ? 0.9 : 1,
          duration: 140,
          useNativeDriver: true,
        }),
      ]).start();

      if (isInstantPreviewAvailable()) {
        const viewTag = findNodeHandle(viewfinderRef.current) ?? undefined;
        void focusAtPointAsync(viewTag, normX, normY, isManualLock);
      } else {
        setExpoFallbackAutoFocus('off');
        expoFocusTriggerTimerRef.current = setTimeout(() => {
          setExpoFallbackAutoFocus('on');
        }, 70);
        if (!isManualLock) {
          expoFocusPulseTimerRef.current = setTimeout(() => {
            setExpoFallbackAutoFocus('off');
          }, 2600);
        }
      }

      if (!isManualLock) {
        scheduleFocusFade(2200);
      }
    },
    [
      cameraReady,
      cameraSize.height,
      cameraSize.width,
      clearFocusTimers,
      countdownRemaining,
      focusMode,
      focusOpacityAnim,
      focusScaleAnim,
      pendingCapture,
      scheduleFocusFade,
      viewfinderDimensions.height,
      viewfinderDimensions.width,
    ]
  );

  const handleChangeFocusMode = useCallback(
    (nextMode: CameraFocusMode) => {
      setFocusMode(nextMode);
      if (nextMode === 'auto') {
        resetFocusToAuto(true);
        return;
      }
      const targetX = focusPointRef.current?.x ?? viewfinderDimensions.width / 2;
      const targetY = focusPointRef.current?.y ?? viewfinderDimensions.height / 2;
      triggerFocusAt(targetX, targetY, 'manual');
    },
    [
      resetFocusToAuto,
      triggerFocusAt,
      viewfinderDimensions.height,
      viewfinderDimensions.width,
    ]
  );

  const applyExposureBias = useCallback(
    (nextBias: number, force = false) => {
      const clamped = Math.min(1, Math.max(-1, nextBias));
      exposureBiasRef.current = clamped;
      setExposureBias(clamped);

      if (!isExposureControlAvailable()) {
        if ((force || Math.abs(clamped) > 0.08) && !exposureHintShownRef.current) {
          exposureHintShownRef.current = true;
          showExposureNotice(
            'Rebuild Android APK (eas build) for hardware brightness & tap focus'
          );
        }
        return;
      }

      const now = Date.now();
      if (
        force ||
        now - lastAppliedExposureAtRef.current >= 36 ||
        clamped === -1 ||
        clamped === 1 ||
        clamped === 0 ||
        Math.abs(clamped) < 0.02
      ) {
        lastAppliedExposureAtRef.current = now;
        const viewTag = findNodeHandle(viewfinderRef.current) ?? undefined;
        void setExposureCompensationAsync(viewTag, clamped).then((applied) => {
          if (
            force &&
            !applied &&
            Math.abs(clamped) > 0.08 &&
            !exposureHintShownRef.current
          ) {
            exposureHintShownRef.current = true;
            showExposureNotice('Exposure control unavailable on this camera lens');
          }
        });
      }
    },
    [showExposureNotice]
  );

  const resetBrightnessToDefault = useCallback(
    (frameX: number, frameY: number) => {
      if (!cameraReady || pendingCapture || countdownRemaining !== null) {
        return;
      }
      const clampedX = Math.min(
        Math.max(frameX, 38),
        Math.max(38, viewfinderDimensions.width - 38)
      );
      const clampedY = Math.min(
        Math.max(frameY, 38),
        Math.max(38, viewfinderDimensions.height - 38)
      );

      clearFocusTimers();
      setIsAdjustingBrightness(false);
      applyExposureBias(0, true);

      if (Platform.OS === 'android') {
        try {
          Vibration.vibrate(10);
        } catch {
          // Ignore vibration errors
        }
      }

      const isManualLock = focusModeRef.current === 'manual';
      setFocusPoint((prev) => ({
        x: clampedX,
        y: clampedY,
        locked: isManualLock,
        key: prev?.key ?? Date.now(),
      }));

      focusScaleAnim.stopAnimation();
      focusOpacityAnim.stopAnimation();
      focusScaleAnim.setValue(1.24);
      focusOpacityAnim.setValue(1);
      Animated.parallel([
        Animated.spring(focusScaleAnim, {
          toValue: 1,
          damping: 16,
          stiffness: 280,
          useNativeDriver: true,
        }),
        Animated.timing(focusOpacityAnim, {
          toValue: isManualLock ? 0.9 : 1,
          duration: 120,
          useNativeDriver: true,
        }),
      ]).start();

      if (!isManualLock) {
        scheduleFocusFade(1800);
      }
    },
    [
      applyExposureBias,
      cameraReady,
      clearFocusTimers,
      countdownRemaining,
      focusOpacityAnim,
      focusScaleAnim,
      pendingCapture,
      scheduleFocusFade,
      viewfinderDimensions.height,
      viewfinderDimensions.width,
    ]
  );

  const canInteractViewfinderRef = useRef(false);
  canInteractViewfinderRef.current =
    cameraReady && !pendingCapture && countdownRemaining === null;
  const viewfinderSizeRef = useRef(viewfinderDimensions);
  viewfinderSizeRef.current = viewfinderDimensions;
  const focusModeRef = useRef(focusMode);
  focusModeRef.current = focusMode;
  const showZoomDialRef = useRef(showZoomDial);
  showZoomDialRef.current = showZoomDial;
  const triggerFocusAtRef = useRef(triggerFocusAt);
  triggerFocusAtRef.current = triggerFocusAt;
  const resetBrightnessToDefaultRef = useRef(resetBrightnessToDefault);
  resetBrightnessToDefaultRef.current = resetBrightnessToDefault;
  const scheduleFocusFadeRef = useRef(scheduleFocusFade);
  scheduleFocusFadeRef.current = scheduleFocusFade;
  const applyExposureBiasRef = useRef(applyExposureBias);
  applyExposureBiasRef.current = applyExposureBias;

  const focusPanResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: (evt) =>
          evt.nativeEvent.touches.length === 1 && canInteractViewfinderRef.current,
        onMoveShouldSetPanResponder: (evt, gs) =>
          evt.nativeEvent.touches.length === 1 &&
          canInteractViewfinderRef.current &&
          (Math.abs(gs.dy) > 4 || Math.abs(gs.dx) > 4),
        onPanResponderTerminationRequest: (evt) =>
          evt.nativeEvent.touches.length >= 2,
        onPanResponderGrant: (evt) => {
          if (focusHoldTimerRef.current) {
            clearTimeout(focusHoldTimerRef.current);
            focusHoldTimerRef.current = null;
          }
          const tapX = evt.nativeEvent.locationX;
          const tapY = evt.nativeEvent.locationY;
          focusGestureRef.current = {
            tapX,
            tapY,
            startBias: exposureBiasRef.current,
            dragStartDy: 0,
            movedFar: false,
            mode: 'pending',
          };

          focusHoldTimerRef.current = setTimeout(() => {
            if (
              focusGestureRef.current.mode !== 'pending' ||
              focusGestureRef.current.movedFar
            ) {
              return;
            }
            focusGestureRef.current.mode = 'locked';
            setFocusMode('manual');
            if (Platform.OS === 'android') {
              try {
                Vibration.vibrate(10);
              } catch {
                // Ignore vibration errors
              }
            }
            triggerFocusAtRef.current(tapX, tapY, 'manual');
          }, 450);
        },
        onPanResponderMove: (evt, gs) => {
          if (evt.nativeEvent.touches.length >= 2) {
            if (focusHoldTimerRef.current) {
              clearTimeout(focusHoldTimerRef.current);
              focusHoldTimerRef.current = null;
            }
            return;
          }

          if (Math.hypot(gs.dx, gs.dy) >= 12) {
            focusGestureRef.current.movedFar = true;
            if (focusHoldTimerRef.current) {
              clearTimeout(focusHoldTimerRef.current);
              focusHoldTimerRef.current = null;
            }
          }

          // Allow vertical brightness dragging both immediately and after a press-and-hold lock.
          if (
            (focusGestureRef.current.mode === 'pending' ||
              focusGestureRef.current.mode === 'locked') &&
            Math.abs(gs.dy) >= 7 &&
            Math.abs(gs.dy) >= Math.abs(gs.dx) * 0.75
          ) {
            if (focusHoldTimerRef.current) {
              clearTimeout(focusHoldTimerRef.current);
              focusHoldTimerRef.current = null;
            }
            focusGestureRef.current.mode = 'drag';
            focusGestureRef.current.dragStartDy = gs.dy;
            focusGestureRef.current.startBias = exposureBiasRef.current;
            setIsAdjustingBrightness(true);
            if (focusFadeTimerRef.current) {
              clearTimeout(focusFadeTimerRef.current);
              focusFadeTimerRef.current = null;
            }
            focusOpacityAnim.stopAnimation();
            focusOpacityAnim.setValue(1);
            if (!focusPointRef.current) {
              const { width, height } = viewfinderSizeRef.current;
              const clampedX = Math.min(
                Math.max(focusGestureRef.current.tapX, 38),
                Math.max(38, width - 38)
              );
              const clampedY = Math.min(
                Math.max(focusGestureRef.current.tapY, 38),
                Math.max(38, height - 38)
              );
              focusScaleAnim.stopAnimation();
              focusScaleAnim.setValue(1);
              setFocusPoint({
                x: clampedX,
                y: clampedY,
                locked: focusModeRef.current === 'manual',
                key: Date.now(),
              });
            }
          }

          if (focusGestureRef.current.mode === 'drag') {
            const deltaDy = gs.dy - focusGestureRef.current.dragStartDy;
            const nextBias = focusGestureRef.current.startBias - deltaDy / 145;
            applyExposureBiasRef.current(nextBias, false);
          }
        },
        onPanResponderRelease: () => {
          if (focusHoldTimerRef.current) {
            clearTimeout(focusHoldTimerRef.current);
            focusHoldTimerRef.current = null;
          }
          if (showZoomDialRef.current) {
            setShowZoomDial(false);
          }

          const { mode, tapX, tapY, movedFar } = focusGestureRef.current;
          if (mode === 'pending' && !movedFar) {
            const now = Date.now();
            const prevTap = lastTapRef.current;
            const isDoubleTap =
              prevTap !== null &&
              now - prevTap.at <= 320 &&
              Math.hypot(tapX - prevTap.x, tapY - prevTap.y) <= 96;

            if (isDoubleTap) {
              lastTapRef.current = null;
              resetBrightnessToDefaultRef.current(tapX, tapY);
            } else {
              lastTapRef.current = { x: tapX, y: tapY, at: now };
              triggerFocusAtRef.current(
                tapX,
                tapY,
                focusModeRef.current === 'manual' ? 'manual' : 'auto'
              );
            }
          } else if (mode === 'drag') {
            lastTapRef.current = null;
            applyExposureBiasRef.current(exposureBiasRef.current, true);
            setIsAdjustingBrightness(false);
            if (!focusPointRef.current?.locked && focusModeRef.current !== 'manual') {
              scheduleFocusFadeRef.current(1900);
            }
          } else {
            lastTapRef.current = null;
            if (
              focusPointRef.current &&
              !focusPointRef.current.locked &&
              focusModeRef.current !== 'manual'
            ) {
              scheduleFocusFadeRef.current(1900);
            }
          }
        },
        onPanResponderTerminate: () => {
          if (focusHoldTimerRef.current) {
            clearTimeout(focusHoldTimerRef.current);
            focusHoldTimerRef.current = null;
          }
          lastTapRef.current = null;
          setIsAdjustingBrightness(false);
          if (
            focusPointRef.current &&
            !focusPointRef.current.locked &&
            focusModeRef.current !== 'manual'
          ) {
            scheduleFocusFadeRef.current(1900);
          }
        },
      }),
    [focusOpacityAnim, focusScaleAnim]
  );

  const handleChangeAspectRatio = useCallback(
    (nextRatio: CameraAspectOption) => {
      if (nextRatio === aspectRatio) return;
      cancelActiveCountdown();
      resetZoom();
      resetFocusToAuto(true);
      setCameraReady(false);
      setSelectedPictureSize(
        bestPictureSizeCacheRef.current.get(`${facing}:${nextRatio}`)
      );
      setAspectRatio(nextRatio);
      if (settings.rememberCameraPrefs) {
        void updateAppSettings({ savedAspectRatio: nextRatio });
      }
    },
    [
      aspectRatio,
      cancelActiveCountdown,
      facing,
      resetFocusToAuto,
      resetZoom,
      settings.rememberCameraPrefs,
      updateAppSettings,
    ]
  );

  const handleChangeGridMode = useCallback(
    (nextGrid: CameraGridOption) => {
      setGridMode(nextGrid);
      if (settings.rememberCameraPrefs) {
        void updateAppSettings({ savedGrid: nextGrid });
      }
    },
    [settings.rememberCameraPrefs, updateAppSettings]
  );

  const triggerShutterEffects = useCallback(() => {
    setShutterPulse((prev) => prev + 1);
  }, []);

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
      if (mountRetryTimerRef.current) {
        clearTimeout(mountRetryTimerRef.current);
      }
      if (exposureNoticeTimerRef.current) {
        clearTimeout(exposureNoticeTimerRef.current);
      }
      clearFocusTimers();
    };
  }, [clearFocusTimers]);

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
      cameraSessionIdRef.current += 1;
      setMountedCameraKey(null);
      setCameraReady(false);
      cancelActiveCountdown();
      return;
    }

    if (mountedCameraKey === desiredCameraKey) {
      return;
    }

    if (mountedCameraKey !== null) {
      cameraSessionIdRef.current += 1;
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
        cameraSessionIdRef.current += 1;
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

  const getViewfinderRectSync = useCallback((): SourceRect => {
    const rootWidth = rootSizeRef.current?.width ?? screenWidth;
    const rootHeight = rootSizeRef.current?.height ?? screenHeight;
    return {
      x: (rootWidth - viewfinderDimensions.width) / 2,
      y: (rootHeight - viewfinderDimensions.height) / 2,
      width: viewfinderDimensions.width,
      height: viewfinderDimensions.height,
    };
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

    const sessionId = cameraSessionIdRef.current;
    const captureId = Crypto.randomUUID();
    const shutterStartMs = Date.now();
    const captureRotationDeg = deviceOrientationRef.current;
    const currentFacing = facing;
    const currentAspect = aspectRatio;
    const currentPictureSize = selectedPictureSize;
    const shouldMirrorFront = settings.mirrorFrontCamera;
    const useInstantPreview = isInstantPreviewAvailable();
    const viewTag = findNodeHandle(viewfinderRef.current) ?? undefined;
    const willSkipProcessing =
      useInstantPreview && currentFacing === 'front' && shouldMirrorFront;

    setCaptureError(null);
    triggerShutterEffects();

    const captureFullResWithTimeout = () => {
      const prevCapture = inFlightNativeCaptureRef.current;
      let captureRawDone: Promise<void> = Promise.resolve();

      const runCapture = async (): Promise<{
        uri: string;
        width?: number;
        height?: number;
      }> => {
        await prevCapture.catch(() => {});

        if (sessionId !== cameraSessionIdRef.current || !cameraRef.current) {
          throw new Error('STALE_SESSION');
        }

        let timeoutHandle: ReturnType<typeof setTimeout> | null = null;
        try {
          const capturePromise = cameraRef.current.takePictureAsync({
            quality: 0.92,
            skipProcessing: willSkipProcessing,
            shutterSound: false,
          });
          captureRawDone = capturePromise.then(
            () => {},
            () => {}
          );
          const timeoutPromise = new Promise<never>((_, reject) => {
            timeoutHandle = setTimeout(() => {
              reject(new Error('CAPTURE_TIMEOUT'));
            }, 15000);
          });
          const photo = await Promise.race([capturePromise, timeoutPromise]);
          if (!photo?.uri) {
            throw new Error('CAPTURE_FAILED');
          }
          return photo;
        } finally {
          if (timeoutHandle) {
            clearTimeout(timeoutHandle);
          }
        }
      };

      const taskPromise = runCapture();
      inFlightNativeCaptureRef.current = taskPromise.then(
        () => captureRawDone,
        () => captureRawDone
      );
      return taskPromise;
    };

    const finalizeFullRes = async (
      fullResPromise: Promise<{ uri: string; width?: number; height?: number }>
    ): Promise<
      | { ok: true; result: TempCaptureResult; width?: number; height?: number }
      | { ok: false; reason: 'STALE_SESSION' | 'CAPTURE_TIMEOUT' | 'FAILED' }
    > => {
      try {
        const photo = await fullResPromise;
        const nativeElapsedMs = Date.now() - shutterStartMs;
        console.info(
          `[ClickCapture] native complete id=${captureId} facing=${currentFacing} aspect=${currentAspect} ` +
            `pictureSize=${currentPictureSize ?? 'auto'} skipProcessing=${willSkipProcessing} ` +
            `resolution=${photo.width ?? '?'}x${photo.height ?? '?'} nativeMs=${nativeElapsedMs}`
        );

        if (cancelledCaptureIdsRef.current.has(captureId)) {
          cancelledCaptureIdsRef.current.delete(captureId);
          deleteTempFile(photo.uri);
          return { ok: false, reason: 'STALE_SESSION' };
        }

        let sourceForTemp = photo.uri;
        if (willSkipProcessing) {
          const flippedDestUri = `${Paths.cache.uri.replace(
            /\/+$/,
            ''
          )}/click_flipped_${captureId}.jpg`;
          const flippedUri = await flipJpegHorizontalAsync(photo.uri, flippedDestUri);
          if (flippedUri !== photo.uri) {
            deleteTempFile(photo.uri);
          }
          sourceForTemp = flippedUri;
        }

        const tempFile = await moveCaptureToTemp(sourceForTemp, captureId);
        const totalElapsedMs = Date.now() - shutterStartMs;
        console.info(
          `[ClickCapture] full-res ready id=${captureId} facing=${currentFacing} aspect=${currentAspect} ` +
            `resolution=${photo.width ?? '?'}x${photo.height ?? '?'} sizeBytes=${tempFile.sizeBytes} ` +
            `totalMs=${totalElapsedMs}`
        );
        if (cancelledCaptureIdsRef.current.has(captureId)) {
          cancelledCaptureIdsRef.current.delete(captureId);
          deleteTempFile(tempFile.localUri);
          return { ok: false, reason: 'STALE_SESSION' };
        }
        return {
          ok: true,
          result: tempFile,
          width: photo.width,
          height: photo.height,
        };
      } catch (err) {
        cancelledCaptureIdsRef.current.delete(captureId);
        if (err instanceof Error && err.message === 'STALE_SESSION') {
          return { ok: false, reason: 'STALE_SESSION' };
        }
        if (err instanceof Error && err.message === 'CAPTURE_TIMEOUT') {
          return { ok: false, reason: 'CAPTURE_TIMEOUT' };
        }
        return { ok: false, reason: 'FAILED' };
      }
    };

    const capturePreviewWithTimeout = async () => {
      let previewTimeoutHandle: ReturnType<typeof setTimeout> | null = null;
      try {
        const timeoutPromise = new Promise<null>((resolve) => {
          previewTimeoutHandle = setTimeout(() => resolve(null), 400);
        });
        return await Promise.race([capturePreviewAsync(viewTag), timeoutPromise]);
      } finally {
        if (previewTimeoutHandle) {
          clearTimeout(previewTimeoutHandle);
        }
      }
    };

    try {
      const sourceRect = getViewfinderRectSync();

      if (useInstantPreview) {
        const preview = await capturePreviewWithTimeout();

        if (sessionId !== cameraSessionIdRef.current) {
          if (preview?.uri) {
            deleteTempFile(preview.uri);
          }
          captureLockRef.current = false;
          setIsCapturing(false);
          return;
        }

        if (preview?.uri) {
          console.info(
            `[ClickCapture] preview grab id=${captureId} resolution=${preview.width}x${preview.height} ` +
              `previewMs=${Date.now() - shutterStartMs}`
          );
          const backgroundOutcomePromise = finalizeFullRes(captureFullResWithTimeout());
          pendingMovesRef.current.set(captureId, backgroundOutcomePromise);

          setPendingCapture({
            id: captureId,
            fileName: `${captureId}.jpg`,
            localUri: preview.uri,
            previewTempUri: preview.uri,
            sizeBytes: 0,
            sourceRect,
            photoWidth: preview.width,
            photoHeight: preview.height,
            captureRotationDeg,
          });
          return;
        }
      }

      // Fallback path (Expo Go or PreviewView bitmap unavailable)
      const outcome = await finalizeFullRes(captureFullResWithTimeout());
      if (!outcome.ok) {
        captureLockRef.current = false;
        if (outcome.reason === 'CAPTURE_TIMEOUT') {
          setCaptureError('Camera took too long to respond. Resetting camera...');
          setCameraRecoveryNonce((prev) => prev + 1);
        } else if (outcome.reason !== 'STALE_SESSION') {
          setCaptureError("Couldn't capture the photo. Try again.");
        }
        return;
      }

      pendingMovesRef.current.set(captureId, Promise.resolve(outcome));
      setPendingCapture({
        ...outcome.result,
        sourceRect,
        photoWidth: outcome.width,
        photoHeight: outcome.height,
        captureRotationDeg,
      });
    } catch {
      captureLockRef.current = false;
      setCaptureError("Couldn't capture the photo. Try again.");
    } finally {
      setIsCapturing(false);
      setCountdownRemaining(null);
    }
  }, [
    aspectRatio,
    cameraReady,
    facing,
    getViewfinderRectSync,
    pendingCapture,
    selectedPictureSize,
    settings.mirrorFrontCamera,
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
    if (settings.hapticShutter && Platform.OS === 'android') {
      try {
        Vibration.vibrate(12);
      } catch {
        // Ignore haptic permission/hardware errors so capture stays responsive.
      }
    }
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
    settings.hapticShutter,
    timerSeconds,
  ]);

  const handleConfirmationCancelled = useCallback((capture: PendingCapture) => {
    setPendingCapture(null);
    captureLockRef.current = false;

    if (capture.previewTempUri) {
      deleteTempFile(capture.previewTempUri);
    }
    if (capture.localUri && capture.localUri !== capture.previewTempUri) {
      deleteTempFile(capture.localUri);
    }

    const outcomePromise = pendingMovesRef.current.get(capture.id);
    pendingMovesRef.current.delete(capture.id);
    if (outcomePromise) {
      cancelledCaptureIdsRef.current.add(capture.id);
      void outcomePromise.then((outcome) => {
        cancelledCaptureIdsRef.current.delete(capture.id);
        if (outcome.ok) {
          deleteTempFile(outcome.result.localUri);
        }
      });
    }
  }, []);

  const handleConfirmationAccepted = useCallback(
    async (capture: PendingCapture) => {
      setPendingCapture(null);
      captureLockRef.current = false;

      if (capture.previewTempUri) {
        deleteTempFile(capture.previewTempUri);
      }

      const outcomePromise = pendingMovesRef.current.get(capture.id);
      pendingMovesRef.current.delete(capture.id);

      if (!outcomePromise) {
        if (capture.previewTempUri) {
          setCaptureError("Couldn't save the captured photo. Try again.");
          return;
        }
        console.info(
          `[ClickCapture] accepted capture id=${capture.id} file=${capture.fileName} ` +
            `resolution=${capture.photoWidth ?? '?'}x${capture.photoHeight ?? '?'} sizeBytes=${capture.sizeBytes}`
        );
        const result = await acceptCapturedPhoto(capture);
        if (result.galleryError) {
          setCaptureError(result.galleryError);
        }
        return;
      }

      const outcome = await outcomePromise;
      if (!outcome.ok) {
        if (outcome.reason === 'CAPTURE_TIMEOUT') {
          setCaptureError('Camera took too long to respond. Resetting camera...');
          setCameraRecoveryNonce((prev) => prev + 1);
        } else if (outcome.reason !== 'STALE_SESSION') {
          setCaptureError("Couldn't save the captured photo. Try again.");
        }
        return;
      }

      console.info(
        `[ClickCapture] accepted full-res id=${capture.id} file=${outcome.result.fileName} ` +
          `isPreviewFile=${outcome.result.localUri === capture.previewTempUri} ` +
          `resolution=${outcome.width ?? '?'}x${outcome.height ?? '?'} sizeBytes=${outcome.result.sizeBytes}`
      );
      const result = await acceptCapturedPhoto(outcome.result);
      if (result.galleryError) {
        setCaptureError(result.galleryError);
      }
    },
    [acceptCapturedPhoto]
  );

  const toggleFacing = useCallback(() => {
    const nextFacing: CameraType = facing === 'back' ? 'front' : 'back';
    setShowStatusTooltip(false);
    cancelActiveCountdown();
    resetZoom();
    resetFocusToAuto(true);
    cameraSessionIdRef.current += 1;
    pictureSizeReqIdRef.current += 1;
    setCameraReady(false);
    setSelectedPictureSize(
      bestPictureSizeCacheRef.current.get(`${nextFacing}:${aspectRatio}`)
    );
    setFacing(nextFacing);
  }, [aspectRatio, cancelActiveCountdown, facing, resetFocusToAuto, resetZoom]);

  const refreshPictureSize = useCallback(async () => {
    if (!cameraRef.current) {
      return;
    }
    const sessionId = cameraSessionIdRef.current;
    const reqId = ++pictureSizeReqIdRef.current;
    try {
      const sizes = await cameraRef.current.getAvailablePictureSizesAsync();
      if (
        sessionId !== cameraSessionIdRef.current ||
        reqId !== pictureSizeReqIdRef.current ||
        !Array.isArray(sizes) ||
        sizes.length === 0
      ) {
        return;
      }
      const best = pickBestPictureSize(sizes, aspectRatio);
      console.info(
        `[ClickCapture] picture sizes facing=${facing} aspect=${aspectRatio} ` +
          `chosen=${best ?? 'none'} available=${sizes.join(',')}`
      );
      if (best) {
        bestPictureSizeCacheRef.current.set(`${facing}:${aspectRatio}`, best);
        setSelectedPictureSize((prev) => (prev === best ? prev : best));
      }
    } catch {
      // Ignore if the camera unmounted or device does not report picture sizes.
    }
  }, [aspectRatio, facing]);

  useEffect(() => {
    if (!cameraReady) {
      return;
    }
    void refreshPictureSize();
  }, [cameraReady, refreshPictureSize]);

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
    const isPermanentlyDenied =
      permission.status === 'denied' && !permission.canAskAgain;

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
              {isPermanentlyDenied
                ? 'Camera access is turned off. Enable Camera permission for Click in your device settings to take photos.'
                : 'Click needs your camera to take photos. Captures stay in private app storage instead of your device gallery.'}
            </Text>
            <GlassButton
              themeMode="dark"
              variant="primary"
              title="Allow Camera Access"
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
              mirror={facing === 'front' && settings.mirrorFrontCamera}
              autofocus={isInstantPreviewAvailable() ? 'off' : expoFallbackAutoFocus}
              animateShutter={false}
              flash={flashMode}
              zoom={zoom}
              ratio={mapAspectToCameraRatio(aspectRatio)}
              pictureSize={selectedPictureSize}
              mode="picture"
              onCameraReady={() => {
                mountRetryUsedRef.current = false;
                setCameraReady(true);
                void refreshPictureSize();
                if (Math.abs(exposureBiasRef.current) > 0.01) {
                  applyExposureBiasRef.current(exposureBiasRef.current, true);
                }
              }}
              onMountError={() => {
                captureLockRef.current = false;
                setIsCapturing(false);
                setCameraReady(false);
                setCaptureError("Camera couldn't start. Retrying...");
                if (!mountRetryUsedRef.current) {
                  mountRetryUsedRef.current = true;
                  if (mountRetryTimerRef.current) {
                    clearTimeout(mountRetryTimerRef.current);
                  }
                  mountRetryTimerRef.current = setTimeout(() => {
                    setCameraRecoveryNonce((prev) => prev + 1);
                  }, 250);
                }
              }}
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

          <View
            collapsable={false}
            {...focusPanResponder.panHandlers}
            style={[StyleSheet.absoluteFill, styles.focusTouchLayer]}
          />

          {focusPoint && (() => {
            const placeLeft = focusPoint.x > viewfinderDimensions.width - 78;
            const normLevel = (exposureBias + 1) / 2;
            const trackHeight = 72;
            const sunTop = (1 - normLevel) * (trackHeight - 14);
            const showRail = isAdjustingBrightness || Math.abs(exposureBias) > 0.02;
            const centerY = trackHeight / 2;
            const knobCenterY = sunTop + 7;
            const fillTop = Math.min(centerY, knobCenterY);
            const fillHeight = Math.abs(knobCenterY - centerY);

            return (
              <Animated.View
                key={focusPoint.key}
                pointerEvents="none"
                style={[
                  styles.focusOverlayAnchor,
                  {
                    left: focusPoint.x - 21,
                    top: focusPoint.y - 21,
                    opacity: focusOpacityAnim,
                  },
                ]}
              >
                <Animated.View
                  style={[
                    styles.focusCornerFrame,
                    { transform: [{ scale: focusScaleAnim }] },
                  ]}
                >
                  <View
                    style={[
                      styles.focusCornerTL,
                      focusPoint.locked && styles.focusCornerLocked,
                    ]}
                  />
                  <View
                    style={[
                      styles.focusCornerTR,
                      focusPoint.locked && styles.focusCornerLocked,
                    ]}
                  />
                  <View
                    style={[
                      styles.focusCornerBL,
                      focusPoint.locked && styles.focusCornerLocked,
                    ]}
                  />
                  <View
                    style={[
                      styles.focusCornerBR,
                      focusPoint.locked && styles.focusCornerLocked,
                    ]}
                  />
                </Animated.View>

                <View
                  style={[
                    styles.brightnessRailWrap,
                    placeLeft
                      ? styles.brightnessRailLeft
                      : styles.brightnessRailRight,
                    !showRail && styles.brightnessRailSubtle,
                  ]}
                >
                  <View style={[styles.brightnessTrack, { height: trackHeight }]}>
                    {fillHeight > 1 && (
                      <View
                        style={[
                          styles.brightnessTrackFill,
                          focusPoint.locked && styles.brightnessTrackFillLocked,
                          { top: fillTop, height: fillHeight },
                        ]}
                      />
                    )}
                    <View
                      style={[
                        styles.brightnessTrackCenter,
                        { top: centerY },
                      ]}
                    />
                    <View style={[styles.brightnessSunKnob, { top: sunTop }]}>
                      <Ionicons
                        name="sunny"
                        size={13}
                        color={focusPoint.locked ? '#A6DFC0' : '#FFFFFF'}
                      />
                    </View>
                  </View>
                </View>
              </Animated.View>
            );
          })()}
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
          focusMode={focusMode}
          onChangeAspectRatio={handleChangeAspectRatio}
          onChangeTimerSeconds={setTimerSeconds}
          onChangeFlashMode={setFlashMode}
          onChangeGridMode={handleChangeGridMode}
          onChangeFocusMode={handleChangeFocusMode}
          onInteract={() => setShowStatusTooltip(false)}
          onOpenSettings={() => {
            setShowStatusTooltip(false);
            navigation.navigate('Settings');
          }}
        />

        <View style={styles.topRightGroup}>
          <StatusDot
            state={statusDotState}
            pingMs={serverPingMs}
            uploadSuccessSeq={uploadSuccessSeq}
            uploadFailureSeq={uploadFailureSeq}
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

      {/* Capture / Gallery Error or Hardware Exposure Notice */}
      {(captureError || exposureNotice) && (
        <View
          pointerEvents="none"
          style={[styles.errorPillContainer, { bottom: insets.bottom + 132 }]}
        >
          <GlassCard themeMode="dark" borderRadius={radii.full} contentStyle={styles.errorPillContent}>
            <Text
              style={[
                typography.bodySm,
                {
                  color: captureError ? darkTheme.error : darkTheme.onSurface,
                  textAlign: 'center',
                },
              ]}
            >
              {captureError ?? exposureNotice}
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
              accessibilityLabel="Open cached photos"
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

          <GravityShutterButton
            active={isFocused && isAppActive && !pendingCapture}
            disabled={shutterDisabled}
            accessibilityLabel={
              countdownRemaining !== null ? 'Cancel timer' : 'Take photo'
            }
            capturePulse={shutterPulse}
            onPressIn={handleShutterPress}
            onOrientationChange={(angleDeg) => {
              deviceOrientationRef.current = angleDeg;
            }}
          />

          <GlassButton
            themeMode="dark"
            variant="icon"
            accessibilityLabel="Switch camera"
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

      {/* Single continuous physical photo extraction & 3s confirmation layer */}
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
  focusTouchLayer: {
    backgroundColor: 'transparent',
  },
  focusOverlayAnchor: {
    position: 'absolute',
    width: 42,
    height: 42,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 5,
  },
  focusCornerFrame: {
    width: 42,
    height: 42,
    position: 'relative',
  },
  focusCornerTL: {
    position: 'absolute',
    top: 0,
    left: 0,
    width: 10,
    height: 10,
    borderTopWidth: 1.6,
    borderLeftWidth: 1.6,
    borderColor: 'rgba(255, 255, 255, 0.94)',
  },
  focusCornerTR: {
    position: 'absolute',
    top: 0,
    right: 0,
    width: 10,
    height: 10,
    borderTopWidth: 1.6,
    borderRightWidth: 1.6,
    borderColor: 'rgba(255, 255, 255, 0.94)',
  },
  focusCornerBL: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    width: 10,
    height: 10,
    borderBottomWidth: 1.6,
    borderLeftWidth: 1.6,
    borderColor: 'rgba(255, 255, 255, 0.94)',
  },
  focusCornerBR: {
    position: 'absolute',
    bottom: 0,
    right: 0,
    width: 10,
    height: 10,
    borderBottomWidth: 1.6,
    borderRightWidth: 1.6,
    borderColor: 'rgba(255, 255, 255, 0.94)',
  },
  focusCornerLocked: {
    borderColor: brandColors.syncSage,
  },
  brightnessRailWrap: {
    position: 'absolute',
    top: -15,
    width: 22,
    alignItems: 'center',
  },
  brightnessRailRight: {
    right: -24,
  },
  brightnessRailLeft: {
    left: -24,
  },
  brightnessRailSubtle: {
    opacity: 0.65,
  },
  brightnessTrack: {
    width: 2,
    borderRadius: 1,
    backgroundColor: 'rgba(255, 255, 255, 0.34)',
    alignItems: 'center',
    position: 'relative',
  },
  brightnessTrackFill: {
    position: 'absolute',
    width: 2,
    borderRadius: 1,
    backgroundColor: 'rgba(255, 255, 255, 0.95)',
  },
  brightnessTrackFillLocked: {
    backgroundColor: brandColors.syncSage,
  },
  brightnessTrackCenter: {
    position: 'absolute',
    width: 6,
    height: 1.5,
    borderRadius: 1,
    backgroundColor: 'rgba(255, 255, 255, 0.6)',
  },
  brightnessSunKnob: {
    position: 'absolute',
    width: 18,
    height: 14,
    alignItems: 'center',
    justifyContent: 'center',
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
});
