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
  capturePreviewAsync,
  flipJpegHorizontalAsync,
  isInstantPreviewAvailable,
} from '../../modules/instant-preview-snapshot';
import { AmbientCanvas } from '../components/AmbientCanvas';
import { CameraOptionsMenu } from '../components/CameraOptionsMenu';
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

  const handleChangeAspectRatio = useCallback(
    (nextRatio: CameraAspectOption) => {
      if (nextRatio === aspectRatio) return;
      cancelActiveCountdown();
      resetZoom();
      setCameraReady(false);
      setAspectRatio(nextRatio);
      if (settings.rememberCameraPrefs) {
        void updateAppSettings({ savedAspectRatio: nextRatio });
      }
    },
    [
      aspectRatio,
      cancelActiveCountdown,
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
    const captureRotationDeg = deviceOrientationRef.current;
    const currentFacing = facing;
    const shouldMirrorFront = settings.mirrorFrontCamera;
    const useInstantPreview = isInstantPreviewAvailable();
    const viewTag = findNodeHandle(viewfinderRef.current) ?? undefined;

    setCaptureError(null);
    triggerShutterEffects();

    const captureFullResWithTimeout = () => {
      const prevCapture = inFlightNativeCaptureRef.current;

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
            quality: 1,
            skipProcessing:
              currentFacing === 'back' || useInstantPreview || !shouldMirrorFront,
            shutterSound: false,
          });
          const timeoutPromise = new Promise<never>((_, reject) => {
            timeoutHandle = setTimeout(() => {
              reject(new Error('CAPTURE_TIMEOUT'));
            }, 6000);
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
        () => {},
        () => {}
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
        if (sessionId !== cameraSessionIdRef.current) {
          deleteTempFile(photo.uri);
          return { ok: false, reason: 'STALE_SESSION' };
        }

        let sourceForTemp = photo.uri;
        if (useInstantPreview && currentFacing === 'front' && shouldMirrorFront) {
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
        return {
          ok: true,
          result: tempFile,
          width: photo.width,
          height: photo.height,
        };
      } catch (err) {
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
    cameraReady,
    facing,
    getViewfinderRectSync,
    pendingCapture,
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
      void outcomePromise.then((outcome) => {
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

      const result = await acceptCapturedPhoto(outcome.result);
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
              mirror={facing === 'front'}
              animateShutter={false}
              flash={flashMode}
              zoom={zoom}
              ratio={mapAspectToCameraRatio(aspectRatio)}
              mode="picture"
              onCameraReady={() => {
                mountRetryUsedRef.current = false;
                setCameraReady(true);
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
          onChangeGridMode={handleChangeGridMode}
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
