import React, { useEffect, useState } from 'react';
import {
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
import { Ionicons } from '@expo/vector-icons';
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
    deviceName: string
  ) => Promise<{ ok: boolean; error?: string }>;
}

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
  const [serverUrl, setServerUrl] = useState(initialServerUrl);
  const [pairingCode, setPairingCode] = useState('');
  const [deviceName, setDeviceName] = useState(initialDeviceName);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) return;
    setServerUrl(initialServerUrl);
    setPairingCode('');
    setDeviceName(initialDeviceName);
    setErrorMessage(null);
  }, [initialDeviceName, initialServerUrl, visible]);

  useEffect(() => {
    if (!visible) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!isSubmitting) {
        onClose();
      }
      return true;
    });
    return () => sub.remove();
  }, [isSubmitting, onClose, visible]);

  if (!visible) {
    return null;
  }

  const handlePairingCodeChange = (nextText: string) => {
    setPairingCode((prev) => formatPairingCode(nextText, prev));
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
          if (!isSubmitting) onClose();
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
                Pair this device with your Click server.
              </Text>
            </View>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close"
              disabled={isSubmitting}
              onPress={onClose}
              hitSlop={10}
              style={({ pressed }) => [styles.closeBtn, pressed && { opacity: 0.65 }]}
            >
              <Ionicons name="close" size={20} color={theme.onSurfaceVariant} />
            </Pressable>
          </View>

          {/* Form Fields */}
          <View style={styles.fields}>
            <View style={styles.fieldGroup}>
              <Text style={[typography.labelMd, { color: theme.onSurfaceVariant }]}>
                Server URL
              </Text>
              <TextInput
                value={serverUrl}
                onChangeText={setServerUrl}
                placeholder="https://photos.local"
                placeholderTextColor={theme.outline}
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="url"
                editable={!isSubmitting}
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
                editable={!isSubmitting}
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
                editable={!isSubmitting}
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
              disabled={isSubmitting}
              onPress={onClose}
              style={styles.actionButton}
            />
            <GlassButton
              themeMode={themeMode}
              blurTarget={blurTarget}
              variant="primary"
              title="Pair"
              loading={isSubmitting}
              onPress={() => {
                void handleConnect();
              }}
              style={styles.actionButton}
            />
          </View>
          </GlassCard>
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
};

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
  fields: {
    marginTop: spacing.gutterXl,
    gap: spacing.gutterLg,
  },
  fieldGroup: {
    gap: 4,
  },
  input: {
    paddingVertical: spacing.gutterSm,
    borderBottomWidth: 1,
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
