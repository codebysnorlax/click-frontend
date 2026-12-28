import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Image,
  LayoutChangeEvent,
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
  ViewStyle,
} from 'react-native';
import Animated, {
  Easing,
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { BlurTargetView, BlurView } from 'expo-blur';
import { Feather, Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AmbientCanvas } from '../components/AmbientCanvas';
import { GlassButton } from '../components/GlassButton';
import { GlassToggle } from '../components/GlassToggle';
import { PairServerModal } from '../components/PairServerModal';
import { useAppState } from '../context/AppStateContext';
import { isReservedHeaderName, normalizeServerUrl } from '../services/apiClient';
import { formatBytes, requestGalleryWritePermission } from '../services/storageService';
import {
  blurTokens,
  brandColors,
  getTheme,
  radii,
  spacing,
  tabularNumsStyle,
  typography,
} from '../theme/tokens';
import type {
  RootStackParamList,
  UploadTimeoutSeconds,
} from '../types/click';
import appConfig from '../../app.json';

type Props = NativeStackScreenProps<RootStackParamList, 'Settings'>;

type SectionKey =
  | 'camera'
  | 'server'
  | 'advancedConnection'
  | 'device'
  | 'network'
  | 'sync'
  | 'storage'
  | 'security'
  | 'about';

const UPLOAD_TIMEOUT_OPTIONS: { label: string; value: UploadTimeoutSeconds }[] = [
  { label: '30s', value: 30 },
  { label: '60s', value: 60 },
  { label: '120s', value: 120 },
];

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

const SECTION_EXPAND_EASING = Easing.bezier(0.22, 1, 0.36, 1);

interface CollapsibleSectionProps {
  title: string;
  collapsed: boolean;
  onToggle: () => void;
  titleColor: string;
  hairlineColor: string;
  chevronColor: string;
  children: React.ReactNode;
}

const CollapsibleSection: React.FC<CollapsibleSectionProps> = ({
  title,
  collapsed,
  onToggle,
  titleColor,
  hairlineColor,
  chevronColor,
  children,
}) => {
  const expanded = !collapsed;
  const initialExpandedRef = useRef(expanded);
  const hasMeasuredRef = useRef(false);
  const hasMountedRef = useRef(false);
  const [hasMeasured, setHasMeasured] = useState(false);

  const progress = useSharedValue(expanded ? 1 : 0);
  const contentHeight = useSharedValue(0);
  const isMeasured = useSharedValue(0);

  useEffect(() => {
    if (!hasMountedRef.current) {
      hasMountedRef.current = true;
      return;
    }
    progress.value = withTiming(expanded ? 1 : 0, {
      duration: expanded ? 260 : 210,
      easing: SECTION_EXPAND_EASING,
    });
  }, [expanded, progress]);

  const handleContentLayout = useCallback(
    (event: LayoutChangeEvent) => {
      const nextHeight = event.nativeEvent.layout.height;
      if (nextHeight <= 0) return;

      if (!hasMeasuredRef.current) {
        hasMeasuredRef.current = true;
        contentHeight.value = nextHeight;
        isMeasured.value = 1;
        setHasMeasured(true);
        return;
      }

      contentHeight.value = withTiming(nextHeight, {
        duration: 180,
        easing: SECTION_EXPAND_EASING,
      });
    },
    [contentHeight, isMeasured]
  );

  const chevronAnimatedStyle = useAnimatedStyle(() => ({
    transform: [
      { rotate: `${interpolate(progress.value, [0, 1], [0, 180])}deg` },
    ],
  }));

  const outerAnimatedStyle = useAnimatedStyle<ViewStyle>(() => {
    if (isMeasured.value === 0) {
      return progress.value === 0
        ? { height: 0, opacity: 0 }
        : { opacity: 1 };
    }
    return {
      height: progress.value * contentHeight.value,
      opacity: interpolate(progress.value, [0, 0.2, 1], [0, 0.25, 1]),
    };
  });

  const innerAnimatedStyle = useAnimatedStyle(() => ({
    transform: [
      { translateY: interpolate(progress.value, [0, 1], [-8, 0]) },
    ],
  }));

  return (
    <View>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        onPress={onToggle}
        style={({ pressed }) => [
          styles.sectionHeader,
          pressed && { opacity: 0.72 },
        ]}
      >
        <Text style={[typography.titleMd, { color: titleColor }]}>{title}</Text>
        <View style={[styles.hairline, { backgroundColor: hairlineColor }]} />
        <Animated.View style={chevronAnimatedStyle}>
          <Ionicons name="chevron-down" size={16} color={chevronColor} />
        </Animated.View>
      </Pressable>

      <Animated.View
        pointerEvents={expanded ? 'auto' : 'none'}
        accessibilityElementsHidden={!expanded}
        importantForAccessibility={expanded ? 'yes' : 'no-hide-descendants'}
        style={[styles.collapsibleOuter, outerAnimatedStyle]}
      >
        <Animated.View
          onLayout={handleContentLayout}
          style={[
            styles.sectionBody,
            hasMeasured || !initialExpandedRef.current
              ? styles.collapsibleInnerAbsolute
              : null,
            innerAnimatedStyle,
          ]}
        >
          {children}
        </Animated.View>
      </Animated.View>
    </View>
  );
};

export const SettingsScreen: React.FC<Props> = ({ navigation }) => {
  const insets = useSafeAreaInsets();
  const blurTargetRef = useRef<React.ComponentRef<typeof View> | null>(null);
  const ambientBlurTargetRef = useRef<React.ComponentRef<typeof View> | null>(null);

  const {
    settings,
    customHeaders,
    syncStats,
    storageStats,
    isTestingConnection,
    isPairing,
    isRotatingToken,
    refreshAll,
    toggleTheme,
    updateAppSettings,
    saveCustomHeaders,
    saveServerUrl,
    testServerConnection,
    pairWithServer,
    rotateToken,
  } = useAppState();

  const theme = getTheme(settings.theme);
  const isDark = settings.theme === 'dark';

  const [collapsed, setCollapsed] = useState<Record<SectionKey, boolean>>({
    camera: true,
    server: false,
    advancedConnection: true,
    device: false,
    network: false,
    sync: false,
    storage: false,
    security: false,
    about: false,
  });

  const [editingServerUrl, setEditingServerUrl] = useState(false);
  const [draftServerUrl, setDraftServerUrl] = useState(settings.serverUrl);

  const [editingFallbackUrl, setEditingFallbackUrl] = useState(false);
  const [draftFallbackUrl, setDraftFallbackUrl] = useState(settings.fallbackServerUrl);
  const [fallbackUrlError, setFallbackUrlError] = useState<string | null>(null);

  const [addingHeader, setAddingHeader] = useState(false);
  const [draftHeaderName, setDraftHeaderName] = useState('');
  const [draftHeaderValue, setDraftHeaderValue] = useState('');
  const [headerError, setHeaderError] = useState<string | null>(null);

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
  const [timeoutInnerWidth, setTimeoutInnerWidth] = useState(0);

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

  const activeTimeoutIndex = Math.max(
    0,
    UPLOAD_TIMEOUT_OPTIONS.findIndex(
      (opt) => opt.value === settings.uploadTimeoutSeconds
    )
  );
  const timeoutPillIndex = useSharedValue(activeTimeoutIndex);
  const timeoutPillWidth = useSharedValue(0);
  const timeoutMeasuredRef = useRef(false);

  useEffect(() => {
    timeoutPillIndex.value = withSpring(activeTimeoutIndex, {
      damping: 20,
      stiffness: 240,
      mass: 0.75,
    });
  }, [activeTimeoutIndex, timeoutPillIndex]);

  const timeoutThumbAnimatedStyle = useAnimatedStyle(() => {
    const pillW = timeoutPillWidth.value;
    return {
      width: pillW,
      transform: [{ translateX: timeoutPillIndex.value * pillW }],
    };
  });

  const handleTimeoutTrackLayout = useCallback(
    (width: number) => {
      if (width <= 0) return;
      const pillW = width / UPLOAD_TIMEOUT_OPTIONS.length;
      if (!timeoutMeasuredRef.current) {
        timeoutMeasuredRef.current = true;
        timeoutPillIndex.value = activeTimeoutIndex;
      }
      timeoutPillWidth.value = pillW;
      setTimeoutInnerWidth(width);
    },
    [activeTimeoutIndex, timeoutPillIndex, timeoutPillWidth]
  );

  const handleSelectUploadTimeout = useCallback(
    (optionIndex: number, value: UploadTimeoutSeconds) => {
      timeoutPillIndex.value = withSpring(optionIndex, {
        damping: 20,
        stiffness: 240,
        mass: 0.75,
      });
      void updateAppSettings({ uploadTimeoutSeconds: value });
    },
    [timeoutPillIndex, updateAppSettings]
  );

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

  const handleSaveFallbackUrl = async () => {
    setFallbackUrlError(null);
    const trimmed = draftFallbackUrl.trim().replace(/\/+$/, '');
    if (!trimmed) {
      await updateAppSettings({ fallbackServerUrl: '' });
      setDraftFallbackUrl('');
      setEditingFallbackUrl(false);
      return;
    }
    const normalized = normalizeServerUrl(trimmed);
    if (!normalized) {
      setFallbackUrlError('Enter a valid URL starting with http:// or https://.');
      return;
    }
    await updateAppSettings({ fallbackServerUrl: normalized });
    setDraftFallbackUrl(normalized);
    setEditingFallbackUrl(false);
  };

  const handleClearFallbackUrl = async () => {
    setFallbackUrlError(null);
    setDraftFallbackUrl('');
    await updateAppSettings({ fallbackServerUrl: '' });
    setEditingFallbackUrl(false);
  };

  const handleAddCustomHeader = async () => {
    setHeaderError(null);
    const name = draftHeaderName.trim();
    const value = draftHeaderValue.trim();

    if (!name || !value) {
      setHeaderError('Enter both a header name and value.');
      return;
    }
    if (!/^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/.test(name) || /[\r\n\0]/.test(value)) {
      setHeaderError('Header contains invalid characters.');
      return;
    }
    if (isReservedHeaderName(name)) {
      setHeaderError(`${name} is managed automatically by Click.`);
      return;
    }

    const exists = customHeaders.some(
      (h) => h.name.toLowerCase() === name.toLowerCase()
    );
    if (!exists && customHeaders.length >= 3) {
      setHeaderError('You can save up to 3 custom headers.');
      return;
    }

    const next = exists
      ? customHeaders.map((h) =>
          h.name.toLowerCase() === name.toLowerCase() ? { name, value } : h
        )
      : [...customHeaders, { name, value }];

    await saveCustomHeaders(next);
    setDraftHeaderName('');
    setDraftHeaderValue('');
    setAddingHeader(false);
  };

  const handleRemoveCustomHeader = async (headerName: string) => {
    const next = customHeaders.filter(
      (h) => h.name.toLowerCase() !== headerName.toLowerCase()
    );
    await saveCustomHeaders(next);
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

  const renderCollapsibleSection = (
    key: SectionKey,
    title: string,
    children: React.ReactNode
  ) => (
    <CollapsibleSection
      title={title}
      collapsed={collapsed[key]}
      onToggle={() => toggleSection(key)}
      titleColor={theme.onSurface}
      hairlineColor={theme.hairline}
      chevronColor={theme.onSurfaceVariant}
    >
      {children}
    </CollapsibleSection>
  );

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
      <BlurTargetView ref={blurTargetRef} style={styles.root}>
        <BlurTargetView
          ref={ambientBlurTargetRef}
          pointerEvents="none"
          style={StyleSheet.absoluteFill}
        >
          <AmbientCanvas themeMode={settings.theme} />
        </BlurTargetView>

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
          {/* 1. Camera */}
          {renderCollapsibleSection(
            'camera',
            'Camera',
            <>
              <View style={styles.galleryBlock}>
                <View style={styles.row}>
                  <Text style={[typography.bodyMd, { color: theme.onSurface }]}>
                    Mirror Front Camera
                  </Text>
                  <GlassToggle
                    themeMode={settings.theme}
                    value={settings.mirrorFrontCamera}
                    accessibilityLabel="Mirror front camera"
                    onValueChange={(val) => {
                      void updateAppSettings({ mirrorFrontCamera: val });
                    }}
                  />
                </View>
                <Text style={[typography.bodySm, { color: theme.onSurfaceVariant }]}>
                  Save selfies mirrored like the preview
                </Text>
              </View>

              <View style={styles.galleryBlock}>
                <View style={styles.row}>
                  <Text style={[typography.bodyMd, { color: theme.onSurface }]}>
                    Remember Ratio &amp; Grid
                  </Text>
                  <GlassToggle
                    themeMode={settings.theme}
                    value={settings.rememberCameraPrefs}
                    accessibilityLabel="Remember ratio and grid"
                    onValueChange={(val) => {
                      void updateAppSettings({ rememberCameraPrefs: val });
                    }}
                  />
                </View>
                <Text style={[typography.bodySm, { color: theme.onSurfaceVariant }]}>
                  Keep your last aspect ratio and grid on launch
                </Text>
              </View>

              <View style={styles.galleryBlock}>
                <View style={styles.row}>
                  <Text style={[typography.bodyMd, { color: theme.onSurface }]}>
                    Haptic Shutter
                  </Text>
                  <GlassToggle
                    themeMode={settings.theme}
                    value={settings.hapticShutter}
                    accessibilityLabel="Haptic shutter"
                    onValueChange={(val) => {
                      void updateAppSettings({ hapticShutter: val });
                    }}
                  />
                </View>
                <Text style={[typography.bodySm, { color: theme.onSurfaceVariant }]}>
                  Subtle vibration pulse when taking a photo
                </Text>
              </View>
            </>
          )}

          {/* 2. Server Connection */}
          {renderCollapsibleSection(
            'server',
            'Server Connection',
            <>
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
            </>
          )}

          {/* 3. Advanced Connection */}
          {renderCollapsibleSection(
            'advancedConnection',
            'Advanced Connection',
            <>
              {/* Fallback Server URL */}
              {editingFallbackUrl ? (
                <View style={styles.inlineEditor}>
                  <Text style={[typography.labelMd, { color: theme.onSurfaceVariant }]}>
                    Fallback Server URL
                  </Text>
                  <TextInput
                    value={draftFallbackUrl}
                    onChangeText={(text) => {
                      setDraftFallbackUrl(text);
                      if (fallbackUrlError) setFallbackUrlError(null);
                    }}
                    placeholder="https://backup.example.com"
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
                  {fallbackUrlError && (
                    <Text style={[typography.bodySm, { color: theme.error }]}>
                      {fallbackUrlError}
                    </Text>
                  )}
                  <View style={styles.inlineActions}>
                    {Boolean(settings.fallbackServerUrl || draftFallbackUrl.trim()) && (
                      <GlassButton
                        themeMode={settings.theme}
                        title="Clear"
                        onPress={() => {
                          void handleClearFallbackUrl();
                        }}
                        style={styles.smallPill}
                      />
                    )}
                    <GlassButton
                      themeMode={settings.theme}
                      title="Cancel"
                      onPress={() => {
                        setDraftFallbackUrl(settings.fallbackServerUrl);
                        setFallbackUrlError(null);
                        setEditingFallbackUrl(false);
                      }}
                      style={styles.smallPill}
                    />
                    <GlassButton
                      themeMode={settings.theme}
                      variant="primary"
                      title="Save"
                      onPress={() => {
                        void handleSaveFallbackUrl();
                      }}
                      style={styles.smallPill}
                    />
                  </View>
                </View>
              ) : (
                <View style={styles.galleryBlock}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Edit fallback server URL"
                    onPress={() => {
                      setDraftFallbackUrl(settings.fallbackServerUrl);
                      setFallbackUrlError(null);
                      setEditingFallbackUrl(true);
                    }}
                    style={styles.row}
                  >
                    <Text style={[typography.bodyMd, { color: theme.onSurfaceVariant }]}>
                      Fallback Server URL
                    </Text>
                    <View style={styles.editableValue}>
                      <Text
                        style={[
                          typography.monoSm,
                          {
                            color: settings.fallbackServerUrl
                              ? theme.onSurface
                              : theme.outline,
                          },
                        ]}
                        numberOfLines={1}
                      >
                        {settings.fallbackServerUrl || 'Not set'}
                      </Text>
                      <Ionicons
                        name="pencil-outline"
                        size={14}
                        color={theme.onSurfaceVariant}
                      />
                    </View>
                  </Pressable>
                  <Text style={[typography.bodySm, { color: theme.onSurfaceVariant }]}>
                    Used automatically when your primary server is unreachable, such as switching between home Wi-Fi and VPS/Tailscale.
                  </Text>
                </View>
              )}

              {/* Upload Timeout */}
              <View style={styles.segmentedBlock}>
                <Text style={[typography.bodyMd, { color: theme.onSurface }]}>
                  Upload Timeout
                </Text>
                <View
                  style={[
                    styles.segmentedTrack,
                    {
                      backgroundColor: isDark
                        ? 'rgba(255, 255, 255, 0.04)'
                        : 'rgba(255, 255, 255, 0.28)',
                      borderColor: isDark
                        ? 'rgba(255, 255, 255, 0.16)'
                        : 'rgba(20, 24, 28, 0.10)',
                    },
                  ]}
                >
                  <BlurView
                    blurTarget={ambientBlurTargetRef}
                    blurMethod="dimezisBlurView"
                    tint={isDark ? 'systemUltraThinMaterialDark' : 'default'}
                    intensity={blurTokens.controlIntensity}
                    blurReductionFactor={3}
                    style={[StyleSheet.absoluteFill, { borderRadius: radii.full }]}
                  />
                  <View
                    pointerEvents="none"
                    style={[
                      styles.segmentedTopRim,
                      {
                        backgroundColor: isDark
                          ? 'rgba(255, 255, 255, 0.22)'
                          : 'rgba(255, 255, 255, 0.85)',
                      },
                    ]}
                  />
                  <View
                    pointerEvents="none"
                    style={[
                      styles.segmentedBottomRim,
                      {
                        backgroundColor: isDark
                          ? 'rgba(255, 255, 255, 0.08)'
                          : 'rgba(255, 255, 255, 0.45)',
                      },
                    ]}
                  />

                  <View
                    style={styles.segmentedInnerRow}
                    onLayout={(event) => {
                      handleTimeoutTrackLayout(event.nativeEvent.layout.width);
                    }}
                  >
                    {timeoutInnerWidth > 0 && (
                      <Animated.View
                        pointerEvents="none"
                        style={[
                          styles.segmentedActiveThumb,
                          timeoutThumbAnimatedStyle,
                          {
                            backgroundColor: isDark
                              ? 'rgba(137, 196, 165, 0.14)'
                              : 'rgba(255, 255, 255, 0.56)',
                            borderColor: isDark
                              ? 'rgba(166, 224, 194, 0.38)'
                              : 'rgba(47, 107, 80, 0.26)',
                          },
                        ]}
                      >
                        <BlurView
                          blurTarget={ambientBlurTargetRef}
                          blurMethod="dimezisBlurView"
                          tint={isDark ? 'systemUltraThinMaterialDark' : 'default'}
                          intensity={blurTokens.modalIntensity}
                          blurReductionFactor={3}
                          style={[StyleSheet.absoluteFill, { borderRadius: radii.full }]}
                        />
                        {!isDark && (
                          <View
                            pointerEvents="none"
                            style={[
                              StyleSheet.absoluteFill,
                              { backgroundColor: 'rgba(78, 159, 118, 0.08)' },
                            ]}
                          />
                        )}
                        <View
                          pointerEvents="none"
                          style={[
                            styles.segmentedThumbSheen,
                            {
                              backgroundColor: isDark
                                ? 'rgba(255, 255, 255, 0.09)'
                                : 'rgba(255, 255, 255, 0.42)',
                            },
                          ]}
                        />
                        <View
                          pointerEvents="none"
                          style={[
                            styles.segmentedThumbTopRim,
                            {
                              backgroundColor: isDark
                                ? 'rgba(255, 255, 255, 0.48)'
                                : 'rgba(255, 255, 255, 0.96)',
                            },
                          ]}
                        />
                      </Animated.View>
                    )}

                    {UPLOAD_TIMEOUT_OPTIONS.map((option, index) => {
                      const active = settings.uploadTimeoutSeconds === option.value;
                      return (
                        <Pressable
                          key={option.label}
                          accessibilityRole="button"
                          accessibilityState={{ selected: active }}
                          onPress={() => {
                            handleSelectUploadTimeout(index, option.value);
                          }}
                          style={({ pressed }) => [
                            styles.segmentedPill,
                            timeoutInnerWidth === 0 &&
                              active && {
                                backgroundColor: isDark
                                  ? 'rgba(137, 196, 165, 0.14)'
                                  : 'rgba(255, 255, 255, 0.56)',
                                borderColor: isDark
                                  ? 'rgba(166, 224, 194, 0.38)'
                                  : 'rgba(47, 107, 80, 0.26)',
                              },
                            pressed && !active && { opacity: 0.72 },
                          ]}
                        >
                          <Text
                            style={[
                              typography.labelMd,
                              tabularNumsStyle,
                              {
                                color: active
                                  ? isDark
                                    ? '#E7F6EE'
                                    : theme.primary
                                  : isDark
                                    ? 'rgba(235, 242, 252, 0.62)'
                                    : 'rgba(24, 34, 29, 0.62)',
                              },
                            ]}
                          >
                            {option.label}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>
              </View>

              {/* Custom Headers (SecureStore) */}
              <View style={styles.headersBlock}>
                <View style={styles.row}>
                  <Text style={[typography.bodyMd, { color: theme.onSurface }]}>
                    Custom Headers
                  </Text>
                  <Text style={[typography.monoSm, { color: theme.onSurfaceVariant }]}>
                    {customHeaders.length}/3
                  </Text>
                </View>
                <Text style={[typography.bodySm, { color: theme.onSurfaceVariant }]}>
                  Stored in Android Keystore. Useful for Cloudflare Access, Caddy/Nginx, or Termux tunnels.
                </Text>

                {customHeaders.map((header) => (
                  <View
                    key={header.name}
                    style={[
                      styles.headerItemRow,
                      {
                        backgroundColor: theme.surfaceContainer,
                        borderColor: theme.specularBorder,
                      },
                    ]}
                  >
                    <View style={styles.headerItemText}>
                      <Text
                        style={[typography.monoSm, { color: theme.onSurface }]}
                        numberOfLines={1}
                      >
                        {header.name}
                      </Text>
                      <Text
                        style={[typography.monoSm, { color: theme.onSurfaceVariant }]}
                        numberOfLines={1}
                      >
                        ••••••••
                      </Text>
                    </View>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`Remove header ${header.name}`}
                      onPress={() => {
                        void handleRemoveCustomHeader(header.name);
                      }}
                      hitSlop={8}
                      style={({ pressed }) => [
                        styles.removeHeaderBtn,
                        pressed && { opacity: 0.6 },
                      ]}
                    >
                      <Ionicons name="trash-outline" size={16} color={theme.error} />
                    </Pressable>
                  </View>
                ))}

                {addingHeader ? (
                  <View style={styles.inlineEditor}>
                    <TextInput
                      value={draftHeaderName}
                      onChangeText={(text) => {
                        setDraftHeaderName(text);
                        if (headerError) setHeaderError(null);
                      }}
                      placeholder="Header name (e.g. CF-Access-Client-Id)"
                      placeholderTextColor={theme.outline}
                      autoCapitalize="none"
                      autoCorrect={false}
                      style={[
                        typography.monoSm,
                        styles.inlineInput,
                        {
                          color: theme.onSurface,
                          borderBottomColor: theme.inputUnderline,
                        },
                      ]}
                    />
                    <TextInput
                      value={draftHeaderValue}
                      onChangeText={(text) => {
                        setDraftHeaderValue(text);
                        if (headerError) setHeaderError(null);
                      }}
                      placeholder="Header value"
                      placeholderTextColor={theme.outline}
                      autoCapitalize="none"
                      autoCorrect={false}
                      secureTextEntry
                      style={[
                        typography.monoSm,
                        styles.inlineInput,
                        {
                          color: theme.onSurface,
                          borderBottomColor: theme.inputUnderline,
                        },
                      ]}
                    />
                    {headerError && (
                      <Text style={[typography.bodySm, { color: theme.error }]}>
                        {headerError}
                      </Text>
                    )}
                    <View style={styles.inlineActions}>
                      <GlassButton
                        themeMode={settings.theme}
                        title="Cancel"
                        onPress={() => {
                          setDraftHeaderName('');
                          setDraftHeaderValue('');
                          setHeaderError(null);
                          setAddingHeader(false);
                        }}
                        style={styles.smallPill}
                      />
                      <GlassButton
                        themeMode={settings.theme}
                        variant="primary"
                        title="Add"
                        onPress={() => {
                          void handleAddCustomHeader();
                        }}
                        style={styles.smallPill}
                      />
                    </View>
                  </View>
                ) : (
                  customHeaders.length < 3 && (
                    <GlassButton
                      themeMode={settings.theme}
                      title="Add Custom Header"
                      leftIcon={
                        <Ionicons
                          name="add-outline"
                          size={17}
                          color={theme.onSurface}
                        />
                      }
                      onPress={() => {
                        setHeaderError(null);
                        setAddingHeader(true);
                      }}
                      style={styles.fullButton}
                    />
                  )
                )}
              </View>
            </>
          )}

          {/* 2. Device Information */}
          {renderCollapsibleSection(
            'device',
            'Device Information',
            <>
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
            </>
          )}

          {/* 3. Network Preferences */}
          {renderCollapsibleSection(
            'network',
            'Network Preferences',
            <>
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
            </>
          )}

          {/* 4. Synchronization Information (Read-only SQLite stats, no Upload Now button) */}
          {renderCollapsibleSection(
            'sync',
            'Synchronization Information',
            <>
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
            </>
          )}

          {/* 5. Storage Information */}
          {renderCollapsibleSection(
            'storage',
            'Storage Information',
            <>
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
            </>
          )}

          {/* 6. Security */}
          {renderCollapsibleSection(
            'security',
            'Security',
            <>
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
            </>
          )}

          {/* 7. About */}
          {renderCollapsibleSection(
            'about',
            'About',
            <>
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
            </>
          )}
          </ScrollView>
        </Animated.View>
      </BlurTargetView>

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
  collapsibleOuter: {
    overflow: 'hidden',
  },
  collapsibleInnerAbsolute: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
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
  segmentedBlock: {
    gap: spacing.gutterSm,
  },
  segmentedTrack: {
    borderRadius: radii.full,
    borderWidth: 1,
    padding: 4,
    overflow: 'hidden',
  },
  segmentedTopRim: {
    position: 'absolute',
    top: 0,
    left: 18,
    right: 18,
    height: 1,
  },
  segmentedBottomRim: {
    position: 'absolute',
    bottom: 0,
    left: 24,
    right: 24,
    height: 1,
  },
  segmentedInnerRow: {
    position: 'relative',
    flexDirection: 'row',
    alignItems: 'center',
  },
  segmentedActiveThumb: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    borderRadius: radii.full,
    borderWidth: 1,
    overflow: 'hidden',
  },
  segmentedThumbSheen: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: '48%',
  },
  segmentedThumbTopRim: {
    position: 'absolute',
    top: 0,
    left: 12,
    right: 12,
    height: 1,
  },
  segmentedPill: {
    flex: 1,
    minHeight: 36,
    borderRadius: radii.full,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: 'transparent',
  },
  headersBlock: {
    gap: spacing.gutterSm,
  },
  headerItemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderWidth: 1,
    borderRadius: radii.sm,
    paddingHorizontal: spacing.gutterMd,
    paddingVertical: spacing.gutterSm,
    gap: spacing.gutterSm,
  },
  headerItemText: {
    flex: 1,
    gap: 2,
  },
  removeHeaderBtn: {
    padding: 4,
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
