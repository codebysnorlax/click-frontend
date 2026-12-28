import React, { useCallback, useRef, useState } from 'react';
import {
  Image,
  Linking,
  NativeScrollEvent,
  NativeSyntheticEvent,
  PanResponder,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';
import { Feather, Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AmbientCanvas } from '../components/AmbientCanvas';
import { GlassButton } from '../components/GlassButton';
import { GlassToggle } from '../components/GlassToggle';
import { PairServerModal } from '../components/PairServerModal';
import { useAppState } from '../context/AppStateContext';
import { formatBytes, requestGalleryWritePermission } from '../services/storageService';
import {
  brandColors,
  getTheme,
  radii,
  spacing,
  tabularNumsStyle,
  typography,
} from '../theme/tokens';
import type { RootStackParamList } from '../types/click';
import appConfig from '../../app.json';

type Props = NativeStackScreenProps<RootStackParamList, 'Settings'>;

type SectionKey =
  | 'server'
  | 'device'
  | 'network'
  | 'sync'
  | 'storage'
  | 'security'
  | 'about';

const DEVELOPER_NAME = 'Ravi Ranjan Sharma';
const DEVELOPER_AVATAR_URL = 'https://github.com/codebysnorlax.png';
const DEVELOPER_INSTAGRAM_URL = 'https://www.instagram.com/nr_snorlax/';

function formatTimestamp(ts: number | null): string {
  if (!ts) return 'Never';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return 'Never';
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const SettingsScreen: React.FC<Props> = ({ navigation }) => {
  const insets = useSafeAreaInsets();
  const blurTargetRef = useRef<React.ComponentRef<typeof View> | null>(null);

  const {
    settings,
    syncStats,
    storageStats,
    isTestingConnection,
    isPairing,
    isRotatingToken,
    refreshAll,
    toggleTheme,
    updateAppSettings,
    saveServerUrl,
    testServerConnection,
    pairWithServer,
    rotateToken,
  } = useAppState();

  const theme = getTheme(settings.theme);

  const [collapsed, setCollapsed] = useState<Record<SectionKey, boolean>>({
    server: false,
    device: false,
    network: false,
    sync: false,
    storage: false,
    security: false,
    about: false,
  });

  const [editingServerUrl, setEditingServerUrl] = useState(false);
  const [draftServerUrl, setDraftServerUrl] = useState(settings.serverUrl);

  const [editingDeviceName, setEditingDeviceName] = useState(false);
  const [draftDeviceName, setDraftDeviceName] = useState(settings.deviceName);

  const [connectionFeedback, setConnectionFeedback] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);
  const [rotateFeedback, setRotateFeedback] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);
  const [galleryError, setGalleryError] = useState<string | null>(null);
  const [pairModalOpen, setPairModalOpen] = useState(false);
  const [developerAvatarFailed, setDeveloperAvatarFailed] = useState(false);

  const scrollYRef = useRef(0);
  const pullDismissedRef = useRef(false);
  const pairModalOpenRef = useRef(pairModalOpen);
  pairModalOpenRef.current = pairModalOpen;
  const pullTranslateY = useSharedValue(0);

  useFocusEffect(
    useCallback(() => {
      pullDismissedRef.current = false;
      pullTranslateY.value = 0;
      void refreshAll();
    }, [pullTranslateY, refreshAll])
  );

  const handleScroll = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
    scrollYRef.current = event.nativeEvent.contentOffset.y;
  }, []);

  const pullPanResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponderCapture: () => false,
      onMoveShouldSetPanResponderCapture: (_evt, gestureState) => {
        if (pairModalOpenRef.current || pullDismissedRef.current) {
          return false;
        }
        return (
          scrollYRef.current <= 2 &&
          gestureState.dy > 8 &&
          Math.abs(gestureState.dy) > Math.abs(gestureState.dx)
        );
      },
      onPanResponderTerminationRequest: () => false,
      onPanResponderMove: (_evt, gestureState) => {
        if (pullDismissedRef.current) return;
        const dy = Math.max(0, gestureState.dy);
        pullTranslateY.value = Math.min(52, dy * 0.32);

        if ((dy >= 48 && gestureState.vy >= 0.45) || dy >= 120) {
          pullDismissedRef.current = true;
          navigation.goBack();
        }
      },
      onPanResponderRelease: () => {
        if (!pullDismissedRef.current && pullTranslateY.value !== 0) {
          pullTranslateY.value = withSpring(0, { damping: 18, stiffness: 220 });
        }
      },
      onPanResponderTerminate: () => {
        if (!pullDismissedRef.current && pullTranslateY.value !== 0) {
          pullTranslateY.value = withSpring(0, { damping: 18, stiffness: 220 });
        }
      },
    })
  ).current;

  const pullAnimatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: pullTranslateY.value }],
  }));

  const handleOpenDeveloperInstagram = useCallback(() => {
    void Linking.openURL(DEVELOPER_INSTAGRAM_URL).catch(() => {
      // Ignore if no handler is available for external URLs
    });
  }, []);

  const toggleSection = (key: SectionKey) => {
    setCollapsed((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleSaveServerUrl = async () => {
    await saveServerUrl(draftServerUrl);
    setEditingServerUrl(false);
    setConnectionFeedback(null);
  };

  const handleToggleGallery = async (nextValue: boolean) => {
    setGalleryError(null);
    if (!nextValue) {
      await updateAppSettings({ saveToGallery: false });
      return;
    }

    const perm = await requestGalleryWritePermission();
    if (!perm.granted) {
      await updateAppSettings({ saveToGallery: false });
      setGalleryError(
        perm.error || 'Allow photo access to save copies to your device gallery.'
      );
      return;
    }

    await updateAppSettings({ saveToGallery: true });
  };

  const handleSaveDeviceName = async () => {
    const trimmed = draftDeviceName.trim();
    if (trimmed) {
      await updateAppSettings({ deviceName: trimmed });
    }
    setEditingDeviceName(false);
  };

  const handleTestConnection = async () => {
    setConnectionFeedback(null);
    const res = await testServerConnection();
    setConnectionFeedback(res);
  };

  const handleRotateToken = async () => {
    setRotateFeedback(null);
    const res = await rotateToken();
    setRotateFeedback(res);
  };

  const renderSectionHeader = (key: SectionKey, title: string) => {
    const isCollapsed = collapsed[key];
    return (
      <Pressable
        accessibilityRole="button"
        onPress={() => toggleSection(key)}
        style={styles.sectionHeader}
      >
        <Text style={[typography.titleMd, { color: theme.onSurface }]}>{title}</Text>
        <View style={[styles.hairline, { backgroundColor: theme.hairline }]} />
        <Ionicons
          name={isCollapsed ? 'chevron-down' : 'chevron-up'}
          size={16}
          color={theme.onSurfaceVariant}
        />
      </Pressable>
    );
  };

  const renderRow = (
    label: string,
    value: string | number,
    options?: { mono?: boolean; valueColor?: string }
  ) => (
    <View style={styles.row}>
      <Text style={[typography.bodyMd, { color: theme.onSurfaceVariant }]}>{label}</Text>
      <Text
        style={[
          options?.mono ? typography.monoSm : typography.bodyMd,
          tabularNumsStyle,
          styles.rowValue,
          { color: options?.valueColor ?? theme.onSurface },
        ]}
        numberOfLines={1}
      >
        {String(value)}
      </Text>
    </View>
  );

  const connectionColor =
    settings.lastConnectionStatus === 'Connected' ? brandColors.syncSage : theme.error;
  const registrationColor = settings.isRegistered ? brandColors.syncSage : theme.error;

  return (
    <View style={styles.root}>
      <AmbientCanvas themeMode={settings.theme} blurTargetRef={blurTargetRef}>
        <Animated.View
          style={[styles.pullContainer, pullAnimatedStyle]}
          {...pullPanResponder.panHandlers}
        >
          <View
            style={[
              styles.header,
              {
                paddingTop: insets.top + spacing.gutterMd,
                paddingHorizontal: spacing.pageMargin,
              },
            ]}
          >
            <View style={styles.headerLeft}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Back to camera"
                onPress={() => navigation.goBack()}
                hitSlop={10}
                style={({ pressed }) => [styles.backButton, pressed && { opacity: 0.65 }]}
              >
                <Ionicons name="arrow-back" size={22} color={theme.onSurface} />
              </Pressable>
              <Text style={[typography.headlineLgMobile, { color: theme.onSurface }]}>
                Settings
              </Text>
            </View>

            <GlassButton
              themeMode={settings.theme}
              variant="icon"
              accessibilityLabel={
                settings.theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'
              }
              onPress={() => {
                void toggleTheme();
              }}
              style={styles.themeButton}
            >
              <Feather
                name={settings.theme === 'dark' ? 'sun' : 'moon'}
                size={19}
                color={theme.onSurface}
              />
            </GlassButton>
          </View>

          <ScrollView
            onScroll={handleScroll}
            scrollEventThrottle={16}
            contentContainerStyle={[
              styles.scrollContent,
              { paddingBottom: insets.bottom + spacing.gutterXl * 2 },
            ]}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
          {/* 1. Server Connection */}
          {renderSectionHeader('server', 'Server Connection')}
          {!collapsed.server && (
            <View style={styles.sectionBody}>
              {renderRow('Connection Status', settings.lastConnectionStatus, {
                valueColor: connectionColor,
              })}

              {editingServerUrl ? (
                <View style={styles.inlineEditor}>
                  <Text style={[typography.labelMd, { color: theme.onSurfaceVariant }]}>
                    Server URL
                  </Text>
                  <TextInput
                    value={draftServerUrl}
                    onChangeText={setDraftServerUrl}
                    placeholder="https://photos.local"
                    placeholderTextColor={theme.outline}
                    autoCapitalize="none"
                    autoCorrect={false}
                    keyboardType="url"
                    style={[
                      typography.monoSm,
                      styles.inlineInput,
                      { color: theme.onSurface, borderBottomColor: theme.inputUnderline },
                    ]}
                  />
                  <View style={styles.inlineActions}>
                    <GlassButton
                      themeMode={settings.theme}
                      title="Cancel"
                      onPress={() => {
                        setDraftServerUrl(settings.serverUrl);
                        setEditingServerUrl(false);
                      }}
                      style={styles.smallPill}
                    />
                    <GlassButton
                      themeMode={settings.theme}
                      variant="primary"
                      title="Save"
                      onPress={() => {
                        void handleSaveServerUrl();
                      }}
                      style={styles.smallPill}
                    />
                  </View>
                </View>
              ) : (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Edit server URL"
                  onPress={() => {
                    setDraftServerUrl(settings.serverUrl);
                    setEditingServerUrl(true);
                  }}
                  style={styles.row}
                >
                  <Text style={[typography.bodyMd, { color: theme.onSurfaceVariant }]}>
                    Server URL
                  </Text>
                  <View style={styles.editableValue}>
                    <Text
                      style={[
                        typography.monoSm,
                        { color: settings.serverUrl ? theme.onSurface : theme.outline },
                      ]}
                      numberOfLines={1}
                    >
                      {settings.serverUrl || 'Not set'}
                    </Text>
                    <Ionicons
                      name="pencil-outline"
                      size={14}
                      color={theme.onSurfaceVariant}
                    />
                  </View>
                </Pressable>
              )}

              {renderRow('Pairing Status', settings.isPaired ? 'Paired' : 'Not Paired')}
              {renderRow('Server ID', settings.serverId || '—', { mono: true })}
              {renderRow(
                'Server Version',
                settings.serverVersion && settings.serverApiVersion
                  ? `${settings.serverVersion} (API ${settings.serverApiVersion})`
                  : settings.serverVersion ||
                    (settings.serverApiVersion ? `API ${settings.serverApiVersion}` : '—'),
                { mono: Boolean(settings.serverVersion || settings.serverApiVersion) }
              )}

              <GlassButton
                themeMode={settings.theme}
                title="Test Connection"
                loading={isTestingConnection}
                leftIcon={
                  <Ionicons
                    name="wifi-outline"
                    size={17}
                    color={brandColors.syncSage}
                  />
                }
                onPress={() => {
                  void handleTestConnection();
                }}
                style={styles.fullButton}
              />

              {(connectionFeedback || settings.lastConnectionError) && (
                <Text
                  style={[
                    typography.bodySm,
                    {
                      color: connectionFeedback?.ok ? brandColors.syncSage : theme.error,
                      marginTop: spacing.gutterSm,
                    },
                  ]}
                >
                  {connectionFeedback
                    ? connectionFeedback.message
                    : settings.lastConnectionError}
                </Text>
              )}
            </View>
          )}

          {/* 2. Device Information */}
          {renderSectionHeader('device', 'Device Information')}
          {!collapsed.device && (
            <View style={styles.sectionBody}>
              {editingDeviceName ? (
                <View style={styles.inlineEditor}>
                  <Text style={[typography.labelMd, { color: theme.onSurfaceVariant }]}>
                    Device Name
                  </Text>
                  <TextInput
                    value={draftDeviceName}
                    onChangeText={setDraftDeviceName}
                    placeholder="Android Device"
                    placeholderTextColor={theme.outline}
                    autoCapitalize="words"
                    style={[
                      typography.bodyMd,
                      styles.inlineInput,
                      { color: theme.onSurface, borderBottomColor: theme.inputUnderline },
                    ]}
                  />
                  <View style={styles.inlineActions}>
                    <GlassButton
                      themeMode={settings.theme}
                      title="Cancel"
                      onPress={() => {
                        setDraftDeviceName(settings.deviceName);
                        setEditingDeviceName(false);
                      }}
                      style={styles.smallPill}
                    />
                    <GlassButton
                      themeMode={settings.theme}
                      variant="primary"
                      title="Save"
                      onPress={() => {
                        void handleSaveDeviceName();
                      }}
                      style={styles.smallPill}
                    />
                  </View>
                </View>
              ) : (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Edit device name"
                  onPress={() => {
                    setDraftDeviceName(settings.deviceName);
                    setEditingDeviceName(true);
                  }}
                  style={styles.row}
                >
                  <Text style={[typography.bodyMd, { color: theme.onSurfaceVariant }]}>
                    Device Name
                  </Text>
                  <View style={styles.editableValue}>
                    <Text style={[typography.bodyMd, { color: theme.onSurface }]} numberOfLines={1}>
                      {settings.deviceName}
                    </Text>
                    <Ionicons
                      name="pencil-outline"
                      size={14}
                      color={theme.onSurfaceVariant}
                    />
                  </View>
                </Pressable>
              )}

              {renderRow(
                'Registration Status',
                settings.isRegistered ? 'Registered' : 'Not Registered',
                { valueColor: registrationColor }
              )}
              {renderRow(
                'Paired Server',
                settings.isPaired && settings.serverUrl ? settings.serverUrl : '—',
                { mono: Boolean(settings.isPaired && settings.serverUrl) }
              )}
              {renderRow('Device ID', settings.deviceId || '—', { mono: true })}
              {renderRow(
                'Last Communication',
                formatTimestamp(settings.lastServerConnectionAt),
                { mono: true }
              )}
            </View>
          )}

          {/* 3. Network Preferences */}
          {renderSectionHeader('network', 'Network Preferences')}
          {!collapsed.network && (
            <View style={styles.sectionBody}>
              <View style={styles.row}>
                <Text style={[typography.bodyMd, { color: theme.onSurface }]}>
                  Allow uploads over Wi-Fi
                </Text>
                <GlassToggle
                  themeMode={settings.theme}
                  value={settings.allowWifi}
                  accessibilityLabel="Allow uploads over Wi-Fi"
                  onValueChange={(val) => {
                    void updateAppSettings({ allowWifi: val });
                  }}
                />
              </View>

              <View style={styles.row}>
                <Text style={[typography.bodyMd, { color: theme.onSurface }]}>
                  Allow uploads over mobile data
                </Text>
                <GlassToggle
                  themeMode={settings.theme}
                  value={settings.allowMobileData}
                  accessibilityLabel="Allow uploads over mobile data"
                  onValueChange={(val) => {
                    void updateAppSettings({ allowMobileData: val });
                  }}
                />
              </View>

              <View style={styles.row}>
                <Text style={[typography.bodyMd, { color: theme.onSurface }]}>
                  Automatic sync
                </Text>
                <GlassToggle
                  themeMode={settings.theme}
                  value={settings.autoSync}
                  accessibilityLabel="Automatic sync"
                  onValueChange={(val) => {
                    void updateAppSettings({ autoSync: val });
                  }}
                />
              </View>

              {renderRow('Data Usage', 'Original quality (unrestricted)')}
            </View>
          )}

          {/* 4. Synchronization Information (Read-only SQLite stats, no Upload Now button) */}
          {renderSectionHeader('sync', 'Synchronization Information')}
          {!collapsed.sync && (
            <View style={styles.sectionBody}>
              {renderRow('Photos Waiting', syncStats.waitingCount, { mono: true })}
              {renderRow('Currently Uploading', syncStats.uploadingCount, { mono: true })}
              {renderRow('Uploaded', syncStats.uploadedCount, {
                mono: true,
                valueColor:
                  syncStats.uploadedCount > 0 ? brandColors.syncSage : theme.onSurface,
              })}
              {renderRow('Failed / Retrying', syncStats.failedCount, {
                mono: true,
                valueColor: syncStats.failedCount > 0 ? theme.error : theme.onSurface,
              })}
              {renderRow('Last Synced', formatTimestamp(syncStats.lastSyncedAt), {
                mono: true,
              })}
              {renderRow(
                'Last Server Connection',
                formatTimestamp(syncStats.lastServerConnectionAt),
                { mono: true }
              )}
            </View>
          )}

          {/* 5. Storage Information */}
          {renderSectionHeader('storage', 'Storage Information')}
          {!collapsed.storage && (
            <View style={styles.sectionBody}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Open temporary local storage"
                onPress={() => navigation.navigate('TempCacheGrid')}
                style={styles.row}
              >
                <Text style={[typography.bodyMd, { color: theme.onSurfaceVariant }]}>
                  Temporary Local Storage
                </Text>
                <View style={styles.editableValue}>
                  <Text style={[typography.monoSm, tabularNumsStyle, { color: theme.onSurface }]}>
                    {formatBytes(storageStats.tempTotalBytes)} ({storageStats.tempPhotoCount})
                  </Text>
                  <Ionicons
                    name="chevron-forward"
                    size={16}
                    color={theme.onSurfaceVariant}
                  />
                </View>
              </Pressable>

              {renderRow(
                'Available Phone Storage',
                formatBytes(storageStats.availableDiskBytes),
                { mono: true }
              )}

              <View style={styles.galleryBlock}>
                <View style={styles.row}>
                  <Text style={[typography.bodyMd, { color: theme.onSurface }]}>
                    Also save to gallery
                  </Text>
                  <GlassToggle
                    themeMode={settings.theme}
                    value={settings.saveToGallery}
                    accessibilityLabel="Also save to gallery"
                    onValueChange={(val) => {
                      void handleToggleGallery(val);
                    }}
                  />
                </View>
                <Text style={[typography.bodySm, { color: theme.onSurfaceVariant }]}>
                  When off, photos stay private in Click and aren&apos;t added to your device gallery.
                </Text>
                {galleryError && (
                  <Text style={[typography.bodySm, { color: theme.error, marginTop: 4 }]}>
                    {galleryError}
                  </Text>
                )}
              </View>
            </View>
          )}

          {/* 6. Security */}
          {renderSectionHeader('security', 'Security')}
          {!collapsed.security && (
            <View style={styles.sectionBody}>
              {renderRow(
                'Device Registration',
                settings.isPaired ? 'Paired (Android Keystore)' : 'Not Paired'
              )}

              <GlassButton
                themeMode={settings.theme}
                title="Pair / Re-pair Device"
                leftIcon={
                  <Ionicons name="link-outline" size={17} color={theme.onSurface} />
                }
                onPress={() => setPairModalOpen(true)}
                style={styles.fullButton}
              />

              <GlassButton
                themeMode={settings.theme}
                title="Rotate Device Token"
                disabled={!settings.isPaired}
                loading={isRotatingToken}
                leftIcon={
                  <Ionicons name="key-outline" size={17} color={theme.onSurface} />
                }
                onPress={() => {
                  void handleRotateToken();
                }}
                style={styles.secondaryButton}
              />

              {rotateFeedback && (
                <Text
                  style={[
                    typography.bodySm,
                    {
                      color: rotateFeedback.ok ? brandColors.syncSage : theme.error,
                      marginTop: spacing.gutterSm,
                    },
                  ]}
                >
                  {rotateFeedback.message}
                </Text>
              )}
            </View>
          )}

          {/* 7. About */}
          {renderSectionHeader('about', 'About')}
          {!collapsed.about && (
            <View style={styles.sectionBody}>
              {renderRow('Application', appConfig.expo.name || 'Click')}
              {renderRow('App Version', `v${appConfig.expo.version}`, { mono: true })}
              {renderRow(
                'Server API Version',
                settings.serverApiVersion || '—',
                { mono: true }
              )}
              <View style={styles.row}>
                <Text style={[typography.bodyMd, { color: theme.onSurfaceVariant }]}>
                  Developer
                </Text>
                <Pressable
                  accessibilityRole="link"
                  accessibilityLabel={`Open ${DEVELOPER_NAME} Instagram profile`}
                  onPress={handleOpenDeveloperInstagram}
                  hitSlop={6}
                  style={({ pressed }) => [
                    styles.developerLink,
                    pressed && { opacity: 0.65 },
                  ]}
                >
                  {developerAvatarFailed ? (
                    <View
                      style={[
                        styles.developerAvatarFallback,
                        {
                          backgroundColor: theme.surfaceContainerHigh,
                          borderColor: theme.specularBorder,
                        },
                      ]}
                    >
                      <Feather name="user" size={13} color={theme.onSurfaceVariant} />
                    </View>
                  ) : (
                    <Image
                      source={{ uri: DEVELOPER_AVATAR_URL }}
                      onError={() => setDeveloperAvatarFailed(true)}
                      style={[
                        styles.developerAvatar,
                        { borderColor: theme.specularBorder },
                      ]}
                    />
                  )}
                  <Text
                    numberOfLines={1}
                    style={[typography.bodyMd, { color: theme.onSurface, flexShrink: 1 }]}
                  >
                    {DEVELOPER_NAME}
                  </Text>
                  <Feather
                    name="arrow-up-right"
                    size={13}
                    color={theme.onSurfaceVariant}
                  />
                </Pressable>
              </View>
            </View>
          )}
          </ScrollView>
        </Animated.View>
      </AmbientCanvas>

      {/* Absolute-positioned overlay rendered outside BlurTargetView for real Android blur sampling */}
      <PairServerModal
        visible={pairModalOpen}
        themeMode={settings.theme}
        blurTarget={blurTargetRef}
        initialServerUrl={settings.serverUrl}
        initialDeviceName={settings.deviceName}
        isSubmitting={isPairing}
        onClose={() => setPairModalOpen(false)}
        onSubmit={pairWithServer}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  pullContainer: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingBottom: spacing.gutterMd,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.gutterMd,
  },
  backButton: {
    width: 34,
    height: 34,
    alignItems: 'center',
    justifyContent: 'center',
  },
  themeButton: {
    width: 40,
    height: 40,
  },
  scrollContent: {
    paddingHorizontal: spacing.pageMargin,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.gutterMd,
    marginTop: spacing.section,
    marginBottom: spacing.gutterSm,
  },
  hairline: {
    flex: 1,
    height: 1,
  },
  sectionBody: {
    gap: spacing.gutterMd,
    paddingVertical: spacing.gutterXs,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.gutterMd,
    minHeight: 32,
  },
  rowValue: {
    maxWidth: '58%',
    textAlign: 'right',
  },
  editableValue: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.gutterXs,
    maxWidth: '62%',
  },
  inlineEditor: {
    gap: spacing.gutterSm,
    paddingVertical: spacing.gutterXs,
  },
  inlineInput: {
    paddingVertical: spacing.gutterSm,
    borderBottomWidth: 1,
  },
  inlineActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: spacing.gutterSm,
  },
  smallPill: {
    minHeight: 36,
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: radii.full,
  },
  fullButton: {
    marginTop: spacing.gutterXs,
  },
  secondaryButton: {
    marginTop: spacing.gutterXs,
  },
  galleryBlock: {
    gap: spacing.gutterXs,
  },
  developerLink: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.gutterXs,
    maxWidth: '72%',
  },
  developerAvatar: {
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 1,
  },
  developerAvatarFallback: {
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
