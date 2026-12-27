import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { CameraView, CameraType, CameraRatio, useCameraPermissions } from 'expo-camera';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { AmbientCanvas } from '../components/AmbientCanvas';
import { CameraOptionsMenu } from '../components/CameraOptionsMenu';
import { ConfirmationOverlay } from '../components/ConfirmationOverlay';
import { GlassButton } from '../components/GlassButton';
import { GlassCard } from '../components/GlassCard';
import { StatusDot } from '../components/StatusDot';
import { AcceptedTempCapture, useAppState } from '../context/AppStateContext';
import { deleteTempFile, moveCaptureToTemp } from '../services/storageService';
import { brandColors, getTheme, radii, spacing, typography } from '../theme/tokens';
import type {
  CameraAspectOption,
  CameraFlashOption,
  CameraTimerOption,
  RootStackParamList,
} from '../types/click';

type Props = NativeStackScreenProps<RootStackParamList, 'Camera'>;

function mapAspectToCameraRatio(option: CameraAspectOption): CameraRatio | undefined {
  switch (option) {
    case '9:16':
      return '16:9';
    case '3:4':
      return '4:3';
    case '1:1':
      return '1:1';
    case 'Full':
    default:
      return undefined;
  }
}

export const CameraScreen: React.FC<Props> = ({ navigation }) => {
  const insets = useSafeAreaInsets();
  const { statusDotState, statusSummaryText, acceptCapturedPhoto } = useAppState();
  const [permission, requestPermission] = useCameraPermissions();

  const cameraRef = useRef<CameraView | null>(null);
  const timerHandleRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const darkTheme = getTheme('dark');

  const [facing, setFacing] = useState<CameraType>('back');
  const [aspectRatio, setAspectRatio] = useState<CameraAspectOption>('Full');
  const [timerSeconds, setTimerSeconds] = useState<CameraTimerOption>(0);
  const [flashMode, setFlashMode] = useState<CameraFlashOption>('off');
  const [cameraReady, setCameraReady] = useState(false);
  const [isCapturing, setIsCapturing] = useState(false);
  const [countdownRemaining, setCountdownRemaining] = useState<number | null>(null);
  const [showStatusTooltip, setShowStatusTooltip] = useState(false);
  const [pendingCapture, setPendingCapture] = useState<AcceptedTempCapture | null>(null);
  const [captureError, setCaptureError] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      if (timerHandleRef.current) {
        clearTimeout(timerHandleRef.current);
      }
    };
  }, []);

  const executeShutterCapture = useCallback(async () => {
    if (!cameraRef.current || !cameraReady || pendingCapture) {
      setIsCapturing(false);
      return;
    }

    setCaptureError(null);
    try {
      const photo = await cameraRef.current.takePictureAsync({
        quality: 1,
        skipProcessing: false,
      });
      if (!photo?.uri) {
        setCaptureError('Capture failed — no image returned');
        return;
      }

      const tempFile = await moveCaptureToTemp(photo.uri);
      setPendingCapture(tempFile);
    } catch (err) {
      setCaptureError(err instanceof Error ? err.message : 'Unable to capture photo');
    } finally {
      setIsCapturing(false);
      setCountdownRemaining(null);
    }
  }, [cameraReady, pendingCapture]);

  const handleShutterPress = useCallback(() => {
    if (isCapturing || pendingCapture || countdownRemaining !== null || !cameraReady) {
      return;
    }

    setShowStatusTooltip(false);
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
    countdownRemaining,
    executeShutterCapture,
    isCapturing,
    pendingCapture,
    timerSeconds,
  ]);

  const handleConfirmationCancelled = useCallback((capture: AcceptedTempCapture) => {
    deleteTempFile(capture.localUri);
    setPendingCapture(null);
  }, []);

  const handleConfirmationAccepted = useCallback(
    async (capture: AcceptedTempCapture) => {
      setPendingCapture(null);
      await acceptCapturedPhoto(capture);
    },
    [acceptCapturedPhoto]
  );

  const toggleFacing = useCallback(() => {
    setFacing((prev) => (prev === 'back' ? 'front' : 'back'));
  }, []);

  const shutterDisabled = isCapturing || Boolean(pendingCapture) || countdownRemaining !== null || !cameraReady;

  if (!permission) {
    return <AmbientCanvas themeMode="dark" />;
  }

  if (!permission.granted) {
    return (
      <AmbientCanvas themeMode="dark" style={styles.permissionCanvas}>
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
    <View style={styles.root}>
      <CameraView
        ref={cameraRef}
        style={StyleSheet.absoluteFill}
        facing={facing}
        flash={flashMode}
        ratio={mapAspectToCameraRatio(aspectRatio)}
        mode="picture"
        onCameraReady={() => setCameraReady(true)}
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
          onChangeAspectRatio={setAspectRatio}
          onChangeTimerSeconds={setTimerSeconds}
          onChangeFlashMode={setFlashMode}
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
          {showStatusTooltip && (
            <GlassCard
              themeMode="dark"
              variant="modal"
              borderRadius={radii.md}
              style={styles.tooltipCard}
              contentStyle={styles.tooltipContent}
            >
              <Text style={[typography.bodySm, { color: darkTheme.onSurface }]}>
                {statusSummaryText}
              </Text>
            </GlassCard>
          )}
        </View>
      </View>

      {/* Active Capture Countdown */}
      {countdownRemaining !== null && countdownRemaining > 0 && (
        <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.countdownOverlay]}>
          <Text style={styles.countdownText}>{countdownRemaining}</Text>
        </View>
      )}

      {/* Capture Error Notice */}
      {captureError && (
        <View style={[styles.errorPillContainer, { bottom: insets.bottom + 124 }]}>
          <GlassCard themeMode="dark" borderRadius={radii.full} contentStyle={styles.errorPillContent}>
            <Text style={[typography.bodySm, { color: darkTheme.error }]}>{captureError}</Text>
          </GlassCard>
        </View>
      )}

      {/* Bottom Optical Control Bar */}
      <View
        style={[
          styles.bottomBar,
          {
            paddingBottom: insets.bottom + spacing.gutterXl,
            paddingHorizontal: spacing.gutterXl,
          },
        ]}
      >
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
          <Ionicons name="cloud-outline" size={22} color={brandColors.glassWhite} />
        </GlassButton>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Capture photo"
          accessibilityState={{ disabled: shutterDisabled }}
          disabled={shutterDisabled}
          onPress={handleShutterPress}
          style={({ pressed }) => [
            styles.shutterOuter,
            shutterDisabled && styles.shutterDisabled,
            pressed && !shutterDisabled && styles.shutterPressed,
          ]}
        >
          <View style={styles.shutterInner} />
        </Pressable>

        <GlassButton
          themeMode="dark"
          variant="icon"
          accessibilityLabel="Flip camera lens"
          onPress={toggleFacing}
          style={styles.sideControlButton}
        >
          <Ionicons name="sync-outline" size={22} color={brandColors.glassWhite} />
        </GlassButton>
      </View>

      {/* 5-Second Photo Confirmation Overlay */}
      <ConfirmationOverlay
        capture={pendingCapture}
        onCancelled={handleConfirmationCancelled}
        onAccepted={handleConfirmationAccepted}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: brandColors.obsidian,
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
    marginTop: spacing.gutterSm,
    maxWidth: 250,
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
  errorPillContainer: {
    position: 'absolute',
    left: spacing.gutterXl,
    right: spacing.gutterXl,
    alignItems: 'center',
  },
  errorPillContent: {
    paddingHorizontal: spacing.gutterLg,
    paddingVertical: spacing.gutterSm,
  },
  bottomBar: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    zIndex: 10,
  },
  sideControlButton: {
    width: 52,
    height: 52,
  },
  shutterOuter: {
    width: 78,
    height: 78,
    borderRadius: 39,
    borderWidth: 3,
    borderColor: 'rgba(255, 255, 255, 0.72)',
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  shutterInner: {
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: '#F3F6F9',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.9)',
  },
  shutterDisabled: {
    opacity: 0.45,
  },
  shutterPressed: {
    transform: [{ scale: 0.94 }],
  },
});
