import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  BackHandler,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { BlurView } from 'expo-blur';
import {
  type BarcodeScanningResult,
  CameraView,
  useCameraPermissions,
} from 'expo-camera';
import { Ionicons } from '@expo/vector-icons';
import {
  normalizeServerUrl,
  probeReachableServerUrl,
} from '../services/apiClient';
import { brandColors, getTheme, radii, spacing, typography } from '../theme/tokens';
import type { ThemeMode } from '../theme/tokens';
import type { BlurTargetRef } from './AmbientCanvas';
import { GlassButton } from './GlassButton';
import { GlassCard } from './GlassCard';

interface PairServerModalProps {
  visible: boolean;
  themeMode: ThemeMode;
  blurTarget: BlurTargetRef;
  initialServerUrl: string;
  initialDeviceName: string;
  isSubmitting: boolean;
  onClose: () => void;
  onSubmit: (
    serverUrl: string,
    pairingCode: string,
    deviceName: string,
    qrFallbackUrl?: string
  ) => Promise<{ ok: boolean; error?: string }>;
}

interface ParsedPairingQR {
  urls: string[];
  code: string;
  fallbackUrl?: string;
}

const QR_BARCODE_SETTINGS = { barcodeTypes: ['qr'] as ['qr'] };

function formatPairingCode(nextText: string, prevText: string): string {
  const cleaned = nextText
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 8);
  if (cleaned.length > 4) {
    return `${cleaned.slice(0, 4)}-${cleaned.slice(4)}`;
  }
  if (cleaned.length === 4 && nextText.length > prevText.length) {
    return `${cleaned}-`;
  }
  return cleaned;
}

function parsePairingQRPayload(rawData: string): ParsedPairingQR | null {
  try {
    const parsed = JSON.parse(rawData) as {
      v?: unknown;
      u?: unknown;
      c?: unknown;
      f?: unknown;
    };
    if (!parsed || typeof parsed !== 'object' || parsed.v !== 1) {
      return null;
    }
    if (!Array.isArray(parsed.u) || typeof parsed.c !== 'string') {
      return null;
    }

    const urls: string[] = [];
    const seen = new Set<string>();
    for (const item of parsed.u) {
      if (typeof item !== 'string') continue;
      const normalized = normalizeServerUrl(item);
      if (normalized && !seen.has(normalized)) {
        seen.add(normalized);
        urls.push(normalized);
      }
    }
    if (urls.length === 0) {
      return null;
    }

    const cleanedCode = parsed.c
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '')
      .slice(0, 8);
    if (!cleanedCode) {
      return null;
    }
    const formattedCode =
      cleanedCode.length > 4
        ? `${cleanedCode.slice(0, 4)}-${cleanedCode.slice(4)}`
        : cleanedCode;

    let fallbackUrl: string | undefined;
    if (typeof parsed.f === 'string') {
      const normalizedFallback = normalizeServerUrl(parsed.f);
      if (normalizedFallback) {
        fallbackUrl = normalizedFallback;
      }
    }

    return {
      urls,
      code: formattedCode,
      fallbackUrl,
    };
  } catch {
    return null;
  }
}

/**
 * Non-Modal absolute-positioned pairing overlay so Android `BlurTargetView` blur
 * sampling works seamlessly behind the sheet, with `BackHandler` dismissal support.
 */
export const PairServerModal: React.FC<PairServerModalProps> = ({
  visible,
  themeMode,
  blurTarget,
  initialServerUrl,
  initialDeviceName,
  isSubmitting,
  onClose,
  onSubmit,
}) => {
  const theme = getTheme(themeMode);
  const [permission, requestPermission] = useCameraPermissions();
  const [mode, setMode] = useState<'form' | 'scanner'>('form');
  const [serverUrl, setServerUrl] = useState(initialServerUrl);
  const [pairingCode, setPairingCode] = useState('');
  const [deviceName, setDeviceName] = useState(initialDeviceName);
  const [isConnectingQr, setIsConnectingQr] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const scanLockRef = useRef(false);
  const isVisibleRef = useRef(visible);
  isVisibleRef.current = visible;

  const isBusy = isSubmitting || isConnectingQr;

  useEffect(() => {
    if (!visible) {
      scanLockRef.current = false;
      setMode('form');
      setIsConnectingQr(false);
      return;
    }
    scanLockRef.current = false;
    setMode('form');
    setIsConnectingQr(false);
    setServerUrl(initialServerUrl);
    setPairingCode('');
    setDeviceName(initialDeviceName);
    setErrorMessage(null);
  }, [initialDeviceName, initialServerUrl, visible]);

  useEffect(() => {
    if (!visible) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!isBusy) {
        onClose();
      }
      return true;
    });
    return () => sub.remove();
  }, [isBusy, onClose, visible]);

  if (!visible) {
    return null;
  }

  const handlePairingCodeChange = (nextText: string) => {
    setPairingCode((prev) => formatPairingCode(nextText, prev));
  };

  const handleOpenQrScanner = async () => {
    if (isBusy) return;
    setErrorMessage(null);

    if (!permission?.granted) {
      const nextPermission = await requestPermission();
      if (!nextPermission.granted) {
        setErrorMessage('Allow camera access to scan the server QR code.');
        return;
      }
    }

    scanLockRef.current = false;
    setMode('scanner');
  };

  const handleBackToManual = () => {
    scanLockRef.current = false;
    setMode('form');
  };

  const handleBarcodeScanned = async (scanResult: BarcodeScanningResult) => {
    if (scanLockRef.current || isBusy) {
      return;
    }
    scanLockRef.current = true;
    setMode('form');

    const parsed = parsePairingQRPayload(scanResult.data);
    if (!parsed) {
      scanLockRef.current = false;
      setErrorMessage('This QR code is not a valid Click server pairing code.');
      return;
    }

    setErrorMessage(null);
    setServerUrl(parsed.urls[0]);
    setPairingCode(parsed.code);
    setIsConnectingQr(true);

    try {
      const targetUrl = (await probeReachableServerUrl(parsed.urls, 2500)) || parsed.urls[0];
      if (!isVisibleRef.current) {
        return;
      }

      setServerUrl(targetUrl);
      const distinctFallback =
        parsed.fallbackUrl &&
        normalizeServerUrl(parsed.fallbackUrl) !== normalizeServerUrl(targetUrl)
          ? parsed.fallbackUrl
          : undefined;

      const result = await onSubmit(targetUrl, parsed.code, deviceName, distinctFallback);
      if (!isVisibleRef.current) {
        return;
      }

      if (result.ok) {
        onClose();
      } else {
        setErrorMessage(
          result.error || "Couldn't pair with the server. Check your network and try again."
        );
      }
    } finally {
      setIsConnectingQr(false);
      scanLockRef.current = false;
    }
  };

  const handleConnect = async () => {
    setErrorMessage(null);
    const result = await onSubmit(serverUrl, pairingCode, deviceName);
    if (result.ok) {
      onClose();
    } else {
      setErrorMessage(
        result.error || "Couldn't pair with the server. Check your details and try again."
      );
    }
  };

  const showCameraView =
    visible && mode === 'scanner' && Boolean(permission?.granted) && !isBusy;

  return (
    <View style={[StyleSheet.absoluteFill, styles.overlayRoot]}>
      <BlurView
        blurTarget={blurTarget}
        blurMethod="dimezisBlurView"
        tint={theme.glassTint}
        intensity={68}
        blurReductionFactor={3}
        style={StyleSheet.absoluteFill}
      />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Close pairing dialog"
        onPress={() => {
          if (!isBusy) onClose();
        }}
        style={[
          StyleSheet.absoluteFill,
          {
            backgroundColor:
              themeMode === 'dark'
                ? 'rgba(6, 9, 13, 0.72)'
                : 'rgba(20, 24, 28, 0.42)',
          },
        ]}
      />

      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={styles.keyboardAvoid}
        pointerEvents="box-none"
      >
        <ScrollView
          contentContainerStyle={styles.scrollContainer}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          bounces={false}
        >
          <GlassCard
            themeMode={themeMode}
            blurTarget={blurTarget}
            variant="modal"
            intensity={64}
            borderRadius={radii.md}
            style={[
              styles.modalCard,
              {
                backgroundColor:
                  themeMode === 'dark'
                    ? 'rgba(14, 19, 28, 0.88)'
                    : 'rgba(245, 247, 246, 0.93)',
              },
            ]}
            contentStyle={styles.modalContent}
          >
            {/* Header */}
            <View style={styles.headerRow}>
              <View style={styles.titleBlock}>
                <View style={styles.titleRow}>
                  <Ionicons name="link-outline" size={20} color={brandColors.syncSage} />
                  <Text style={[typography.titleLg, { color: theme.onSurface }]}>
                    Pair Server
                  </Text>
                </View>
                <Text style={[typography.bodySm, { color: theme.onSurfaceVariant, marginTop: 4 }]}>
                  {mode === 'scanner'
                    ? 'Scan the QR code shown in your server terminal.'
                    : 'Pair this device with your Click server.'}
                </Text>
              </View>

              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Close"
                disabled={isBusy}
                onPress={onClose}
                hitSlop={10}
                style={({ pressed }) => [styles.closeBtn, pressed && { opacity: 0.65 }]}
              >
                <Ionicons name="close" size={20} color={theme.onSurfaceVariant} />
              </Pressable>
            </View>

            {mode === 'scanner' ? (
              <View style={styles.scannerSection}>
                <View
                  style={[
                    styles.scannerFrame,
                    {
                      borderColor: theme.specularBorder,
                      backgroundColor: brandColors.obsidian,
                    },
                  ]}
                >
                  {showCameraView && (
                    <CameraView
                      facing="back"
                      barcodeScannerSettings={QR_BARCODE_SETTINGS}
                      onBarcodeScanned={(event) => {
                        void handleBarcodeScanned(event);
                      }}
                      style={StyleSheet.absoluteFill}
                    />
                  )}
                  <View pointerEvents="none" style={styles.cornerOverlay}>
                    <View style={[styles.cornerGuide, styles.cornerTopLeft]} />
                    <View style={[styles.cornerGuide, styles.cornerTopRight]} />
                    <View style={[styles.cornerGuide, styles.cornerBottomLeft]} />
                    <View style={[styles.cornerGuide, styles.cornerBottomRight]} />
                  </View>
                </View>

                <Text
                  style={[
                    typography.bodySm,
                    { color: theme.onSurfaceVariant, textAlign: 'center' },
                  ]}
                >
                  Point at the QR code in your Click server terminal
                </Text>

                <GlassButton
                  themeMode={themeMode}
                  blurTarget={blurTarget}
                  variant="default"
                  title="Back to Manual"
                  leftIcon={
                    <Ionicons name="create-outline" size={16} color={theme.onSurface} />
                  }
                  onPress={handleBackToManual}
                />
              </View>
            ) : (
              <>
                <GlassButton
                  themeMode={themeMode}
                  blurTarget={blurTarget}
                  variant="default"
                  title="Pair with QR"
                  disabled={isBusy}
                  leftIcon={
                    <Ionicons name="qr-code-outline" size={17} color={theme.onSurface} />
                  }
                  onPress={() => {
                    void handleOpenQrScanner();
                  }}
                  style={styles.qrTriggerBtn}
                />

                {/* Form Fields */}
                <View style={styles.fields}>
                  <View style={styles.fieldGroup}>
                    <Text style={[typography.labelMd, { color: theme.onSurfaceVariant }]}>
                      Server URL
                    </Text>
                    <TextInput
                      value={serverUrl}
                      onChangeText={setServerUrl}
                      placeholder="http://192.168.1.10:8080"
                      placeholderTextColor={theme.outline}
                      autoCapitalize="none"
                      autoCorrect={false}
                      keyboardType="url"
                      editable={!isBusy}
                      style={[
                        typography.monoSm,
                        styles.input,
                        {
                          color: theme.onSurface,
                          borderBottomColor: theme.inputUnderline,
                        },
                      ]}
                    />
                  </View>

                  <View style={styles.fieldGroup}>
                    <Text style={[typography.labelMd, { color: theme.onSurfaceVariant }]}>
                      One-time Pairing Code
                    </Text>
                    <TextInput
                      value={pairingCode}
                      onChangeText={handlePairingCodeChange}
                      placeholder="XXXX-XXXX"
                      placeholderTextColor={theme.outline}
                      autoCapitalize="characters"
                      autoCorrect={false}
                      editable={!isBusy}
                      style={[
                        typography.monoSm,
                        styles.input,
                        {
                          color: theme.onSurface,
                          borderBottomColor: theme.inputUnderline,
                        },
                      ]}
                    />
                  </View>

                  <View style={styles.fieldGroup}>
                    <Text style={[typography.labelMd, { color: theme.onSurfaceVariant }]}>
                      Device Name
                    </Text>
                    <TextInput
                      value={deviceName}
                      onChangeText={setDeviceName}
                      placeholder="Android Device"
                      placeholderTextColor={theme.outline}
                      autoCapitalize="words"
                      editable={!isBusy}
                      style={[
                        typography.bodyMd,
                        styles.input,
                        {
                          color: theme.onSurface,
                          borderBottomColor: theme.inputUnderline,
                        },
                      ]}
                    />
                  </View>
                </View>

                {isConnectingQr && (
                  <View
                    style={[
                      styles.statusBanner,
                      {
                        backgroundColor:
                          themeMode === 'dark'
                            ? 'rgba(78, 159, 118, 0.20)'
                            : 'rgba(47, 107, 80, 0.12)',
                        borderColor:
                          themeMode === 'dark'
                            ? 'rgba(137, 196, 165, 0.40)'
                            : 'rgba(47, 107, 80, 0.28)',
                      },
                    ]}
                  >
                    <ActivityIndicator size="small" color={brandColors.syncSage} />
                    <Text style={[typography.bodySm, { color: theme.onSurface, flex: 1 }]}>
                      Connecting...
                    </Text>
                  </View>
                )}

                {errorMessage && (
                  <View
                    style={[
                      styles.errorBanner,
                      {
                        backgroundColor: theme.glassDangerSurface,
                        borderColor: theme.glassDangerBorder,
                      },
                    ]}
                  >
                    <Ionicons name="alert-circle-outline" size={16} color={theme.error} />
                    <Text style={[typography.bodySm, styles.errorText, { color: theme.error }]}>
                      {errorMessage}
                    </Text>
                  </View>
                )}

                <View style={styles.securityNote}>
                  <Ionicons name="shield-checkmark-outline" size={15} color={brandColors.syncSage} />
                  <Text style={[typography.bodySm, { color: theme.onSurfaceVariant, flex: 1 }]}>
                    Your device token is stored securely in Android Keystore.
                  </Text>
                </View>

                <View style={styles.actionsRow}>
                  <GlassButton
                    themeMode={themeMode}
                    blurTarget={blurTarget}
                    variant="default"
                    title="Cancel"
                    disabled={isBusy}
                    onPress={onClose}
                    style={styles.actionButton}
                  />
                  <GlassButton
                    themeMode={themeMode}
                    blurTarget={blurTarget}
                    variant="primary"
                    title={isConnectingQr ? 'Connecting...' : 'Pair'}
                    loading={isBusy}
                    onPress={() => {
                      void handleConnect();
                    }}
                    style={styles.actionButton}
                  />
                </View>
              </>
            )}
          </GlassCard>
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
};

const CORNER_SIZE = 22;
const CORNER_THICKNESS = 2.5;

const styles = StyleSheet.create({
  overlayRoot: {
    zIndex: 50,
    justifyContent: 'center',
  },
  keyboardAvoid: {
    flex: 1,
  },
  scrollContainer: {
    flexGrow: 1,
    justifyContent: 'center',
    paddingHorizontal: spacing.gutterLg,
    paddingVertical: spacing.gutterXl,
  },
  modalCard: {
    width: '100%',
  },
  modalContent: {
    padding: spacing.gutterXl,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: spacing.gutterMd,
  },
  titleBlock: {
    flex: 1,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.gutterSm,
  },
  closeBtn: {
    width: 32,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
  },
  qrTriggerBtn: {
    marginTop: spacing.gutterLg,
  },
  scannerSection: {
    marginTop: spacing.gutterLg,
    gap: spacing.gutterMd,
  },
  scannerFrame: {
    width: '100%',
    height: 240,
    borderRadius: radii.default,
    borderWidth: 1,
    overflow: 'hidden',
    position: 'relative',
  },
  cornerOverlay: {
    position: 'absolute',
    top: spacing.gutterLg,
    left: spacing.gutterLg,
    right: spacing.gutterLg,
    bottom: spacing.gutterLg,
  },
  cornerGuide: {
    position: 'absolute',
    width: CORNER_SIZE,
    height: CORNER_SIZE,
    borderColor: brandColors.syncSage,
  },
  cornerTopLeft: {
    top: 0,
    left: 0,
    borderTopWidth: CORNER_THICKNESS,
    borderLeftWidth: CORNER_THICKNESS,
    borderTopLeftRadius: 6,
  },
  cornerTopRight: {
    top: 0,
    right: 0,
    borderTopWidth: CORNER_THICKNESS,
    borderRightWidth: CORNER_THICKNESS,
    borderTopRightRadius: 6,
  },
  cornerBottomLeft: {
    bottom: 0,
    left: 0,
    borderBottomWidth: CORNER_THICKNESS,
    borderLeftWidth: CORNER_THICKNESS,
    borderBottomLeftRadius: 6,
  },
  cornerBottomRight: {
    bottom: 0,
    right: 0,
    borderBottomWidth: CORNER_THICKNESS,
    borderRightWidth: CORNER_THICKNESS,
    borderBottomRightRadius: 6,
  },
  fields: {
    marginTop: spacing.gutterLg,
    gap: spacing.gutterLg,
  },
  fieldGroup: {
    gap: 4,
  },
  input: {
    paddingVertical: spacing.gutterSm,
    borderBottomWidth: 1,
  },
  statusBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.gutterSm,
    marginTop: spacing.gutterLg,
    paddingHorizontal: spacing.gutterMd,
    paddingVertical: spacing.gutterSm,
    borderRadius: radii.default,
    borderWidth: 1,
  },
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.gutterSm,
    marginTop: spacing.gutterLg,
    paddingHorizontal: spacing.gutterMd,
    paddingVertical: spacing.gutterSm,
    borderRadius: radii.default,
    borderWidth: 1,
  },
  errorText: {
    flex: 1,
  },
  securityNote: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.gutterSm,
    marginTop: spacing.gutterLg,
  },
  actionsRow: {
    flexDirection: 'row',
    gap: spacing.gutterMd,
    marginTop: spacing.gutterXl,
  },
  actionButton: {
    flex: 1,
  },
});
