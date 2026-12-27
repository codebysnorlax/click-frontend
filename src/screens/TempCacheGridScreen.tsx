import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  BackHandler,
  FlatList,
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
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { useFocusEffect } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import * as Sharing from 'expo-sharing';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AmbientCanvas } from '../components/AmbientCanvas';
import { GlassCard } from '../components/GlassCard';
import { useAppState } from '../context/AppStateContext';
import {
  formatBytes,
  getFileSize,
  saveToDeviceGalleryIfEnabled,
  tempFileExists,
} from '../services/storageService';
import {
  brandColors,
  getTheme,
  radii,
  spacing,
  tabularNumsStyle,
  typography,
} from '../theme/tokens';
import type {
  PhotoLifecycleState,
  QueuedPhotoRecord,
  RootStackParamList,
} from '../types/click';

type Props = NativeStackScreenProps<RootStackParamList, 'TempCacheGrid'>;

const GRID_GAP = 8;
const DOCK_HEIGHT = 50;
const DOCK_RADIUS = DOCK_HEIGHT / 2;
const CIRCLE_SIZE = 50;
const CIRCLE_GAP = 12;
const SIDE_SLOTS_WIDTH = CIRCLE_SIZE * 2 + CIRCLE_GAP * 2; // 124px
const HOLD_THRESHOLD_MS = 250;
const FORCE_ERASE_DURATION_MS = 5000;
const CANCEL_ROSE = '#E5A1A1';

const DOCK_SPRING = {
  damping: 18,
  stiffness: 210,
  mass: 0.85,
} as const;

function getStatusIcon(status: PhotoLifecycleState): {
  icon: keyof typeof Ionicons.glyphMap;
  color: string;
} {
  switch (status) {
    case 'UPLOADING':
      return {
        icon: 'cloud-upload-outline',
        color: brandColors.infoBlue,
      };
    case 'FAILED':
      return {
        icon: 'cloud-offline-outline',
        color: CANCEL_ROSE,
      };
    case 'SERVER_VERIFIED':
    case 'COMPLETED':
      return {
        icon: 'cloud-done-outline',
        color: brandColors.syncSage,
      };
    case 'QUEUED':
    default:
      return {
        icon: 'cloud-offline-outline',
        color: 'rgba(255, 255, 255, 0.78)',
      };
  }
}

export const TempCacheGridScreen: React.FC<Props> = ({ navigation }) => {
  const insets = useSafeAreaInsets();
  const { width: windowWidth } = useWindowDimensions();
  const blurTargetRef = useRef<React.ComponentRef<typeof View> | null>(null);
  const {
    settings,
    cachedPhotos,
    refreshAll,
    clearVerifiedCache,
    deleteSelectedCachedPhotos,
    forceClearAllCache,
  } = useAppState();
  const theme = getTheme(settings.theme);

  const tileWidth = useMemo(
    () => Math.floor((windowWidth - spacing.pageMargin * 2 - GRID_GAP * 2) / 3),
    [windowWidth]
  );

  const defaultDockWidth = useMemo(
    () => Math.min(windowWidth - spacing.pageMargin * 2, 320),
    [windowWidth]
  );
  const [measuredDockWidth, setMeasuredDockWidth] = useState<number>(0);
  const dockWidth = measuredDockWidth > 0 ? measuredDockWidth : defaultDockWidth;

  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const isSelectionMode = selectedIds.size > 0;

  const [isClearing, setIsClearing] = useState(false);
  const [isActionBusy, setIsActionBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [holdSecondsLeft, setHoldSecondsLeft] = useState<number | null>(null);

  // Hold-to-force-erase refs
  const holdIntentTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const holdTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const countdownIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const pressStartAtRef = useRef<number | null>(null);
  const isHoldActiveRef = useRef<boolean>(false);
  const forceEraseSettledRef = useRef<boolean>(false);

  // Reanimated dock & liquid progress values
  const selectionProgress = useSharedValue(0);
  const redLiquidTranslateX = useSharedValue(-defaultDockWidth);

  // Only render real click_temp/ files tracked in SQLite
  const realPhotos = useMemo(
    () => cachedPhotos.filter((item) => tempFileExists(item.localUri)),
    [cachedPhotos]
  );

  const selectedPhotos = useMemo(
    () => realPhotos.filter((item) => selectedIds.has(item.id)),
    [realPhotos, selectedIds]
  );

  const totalBytes = useMemo(
    () =>
      realPhotos.reduce((acc, item) => {
        const size = getFileSize(item.localUri) || item.sizeBytes;
        return acc + size;
      }, 0),
    [realPhotos]
  );

  const clearHoldTimers = useCallback(() => {
    if (holdIntentTimerRef.current) {
      clearTimeout(holdIntentTimerRef.current);
      holdIntentTimerRef.current = null;
    }
    if (holdTimerRef.current) {
      clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    if (countdownIntervalRef.current) {
      clearInterval(countdownIntervalRef.current);
      countdownIntervalRef.current = null;
    }
  }, []);

  const resetForceEraseState = useCallback(
    (animateBack: boolean) => {
      clearHoldTimers();
      pressStartAtRef.current = null;
      isHoldActiveRef.current = false;
      setHoldSecondsLeft(null);
      cancelAnimation(redLiquidTranslateX);
      if (animateBack) {
        redLiquidTranslateX.value = withTiming(-dockWidth, { duration: 180 });
      } else {
        redLiquidTranslateX.value = -dockWidth;
      }
    },
    [clearHoldTimers, dockWidth, redLiquidTranslateX]
  );

  useFocusEffect(
    useCallback(() => {
      setNotice(null);
      void refreshAll();
      return () => {
        setSelectedIds(new Set());
        forceEraseSettledRef.current = false;
        resetForceEraseState(false);
      };
    }, [refreshAll, resetForceEraseState])
  );

  // Keep redLiquidTranslateX parked off-canvas whenever dockWidth changes while idle
  useEffect(() => {
    if (!isHoldActiveRef.current && pressStartAtRef.current === null) {
      redLiquidTranslateX.value = -dockWidth;
    }
  }, [dockWidth, redLiquidTranslateX]);

  // Prune selected IDs automatically if background sync removes items from realPhotos
  useEffect(() => {
    setSelectedIds((prev) => {
      if (prev.size === 0) return prev;
      const validIds = new Set(realPhotos.map((item) => item.id));
      let changed = false;
      const next = new Set<string>();
      prev.forEach((id) => {
        if (validIds.has(id)) {
          next.add(id);
        } else {
          changed = true;
        }
      });
      return changed ? next : prev;
    });
  }, [realPhotos]);

  // Animate morphing bottom dock on selection mode changes
  useEffect(() => {
    selectionProgress.value = withSpring(isSelectionMode ? 1 : 0, DOCK_SPRING);
    if (isSelectionMode) {
      resetForceEraseState(false);
    }
  }, [isSelectionMode, resetForceEraseState, selectionProgress]);

  // Android hardware Back clears selection instead of leaving screen
  useEffect(() => {
    if (!isSelectionMode) {
      return;
    }
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      setSelectedIds(new Set());
      return true;
    });
    return () => {
      sub.remove();
    };
  }, [isSelectionMode]);

  useEffect(() => {
    return () => {
      clearHoldTimers();
    };
  }, [clearHoldTimers]);

  const handleClear = useCallback(async () => {
    if (isClearing || isActionBusy) return;
    setIsClearing(true);
    setNotice(null);
    try {
      const { clearedCount, protectedCount } = await clearVerifiedCache();
      if (clearedCount === 0 && protectedCount > 0) {
        setNotice(
          `${protectedCount} pending ${
            protectedCount === 1 ? 'photo' : 'photos'
          } cannot be cleared before server verification`
        );
      } else if (clearedCount > 0 && protectedCount > 0) {
        setNotice(
          `Cleared ${clearedCount} verified; ${protectedCount} pending protected`
        );
      } else if (clearedCount > 0) {
        setNotice(
          `Cleared ${clearedCount} verified ${clearedCount === 1 ? 'photo' : 'photos'}`
        );
      } else {
        setNotice('No verified cache leftovers to clear');
      }
    } finally {
      setIsClearing(false);
    }
  }, [clearVerifiedCache, isActionBusy, isClearing]);

  const executeForceErase = useCallback(async () => {
    if (forceEraseSettledRef.current) return;
    forceEraseSettledRef.current = true;
    clearHoldTimers();
    pressStartAtRef.current = null;
    isHoldActiveRef.current = false;
    setHoldSecondsLeft(null);
    setIsClearing(true);
    setNotice(null);

    try {
      const { deletedCount } = await forceClearAllCache();
      setSelectedIds(new Set());
      redLiquidTranslateX.value = -dockWidth;
      setNotice(`Force erased all ${deletedCount} cached photos`);
    } finally {
      setIsClearing(false);
    }
  }, [clearHoldTimers, dockWidth, forceClearAllCache, redLiquidTranslateX]);

  const executeForceEraseRef = useRef(executeForceErase);
  executeForceEraseRef.current = executeForceErase;

  const handleClearPressIn = useCallback(() => {
    if (isSelectionMode || realPhotos.length === 0 || isClearing || isActionBusy) {
      return;
    }

    clearHoldTimers();
    forceEraseSettledRef.current = false;
    isHoldActiveRef.current = false;
    const startedAt = Date.now();
    pressStartAtRef.current = startedAt;

    cancelAnimation(redLiquidTranslateX);
    redLiquidTranslateX.value = -dockWidth;
    redLiquidTranslateX.value = withDelay(
      HOLD_THRESHOLD_MS,
      withTiming(0, {
        duration: FORCE_ERASE_DURATION_MS - HOLD_THRESHOLD_MS,
        easing: Easing.linear,
      })
    );

    holdIntentTimerRef.current = setTimeout(() => {
      if (forceEraseSettledRef.current || pressStartAtRef.current === null) {
        return;
      }
      isHoldActiveRef.current = true;
      setHoldSecondsLeft(5);

      countdownIntervalRef.current = setInterval(() => {
        if (pressStartAtRef.current === null || forceEraseSettledRef.current) {
          return;
        }
        const elapsed = Date.now() - pressStartAtRef.current;
        const remaining = Math.max(
          1,
          Math.ceil((FORCE_ERASE_DURATION_MS - elapsed) / 1000)
        );
        setHoldSecondsLeft(remaining);
      }, 200);
    }, HOLD_THRESHOLD_MS);

    holdTimerRef.current = setTimeout(() => {
      void executeForceEraseRef.current();
    }, FORCE_ERASE_DURATION_MS);
  }, [
    clearHoldTimers,
    dockWidth,
    isActionBusy,
    isClearing,
    isSelectionMode,
    realPhotos.length,
    redLiquidTranslateX,
  ]);

  const handleClearPressOut = useCallback(() => {
    if (forceEraseSettledRef.current) {
      return;
    }

    const startedAt = pressStartAtRef.current;
    if (startedAt === null) {
      return;
    }

    const elapsed = Date.now() - startedAt;
    const wasHoldActive = isHoldActiveRef.current;
    resetForceEraseState(wasHoldActive);

    if (!wasHoldActive && elapsed < HOLD_THRESHOLD_MS && !isSelectionMode) {
      void handleClear();
    }
  }, [handleClear, isSelectionMode, resetForceEraseState]);

  const toggleSelectTile = useCallback((id: string) => {
    setNotice(null);
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }, []);

  const handleTileLongPress = useCallback((id: string) => {
    setNotice(null);
    setSelectedIds((prev) => {
      const next = new Set(prev);
      next.add(id);
      return next;
    });
  }, []);

  const handleTilePress = useCallback(
    (id: string) => {
      if (isSelectionMode) {
        toggleSelectTile(id);
      }
    },
    [isSelectionMode, toggleSelectTile]
  );

  const handleToggleAllSelection = useCallback(() => {
    if (selectedIds.size === realPhotos.length) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(realPhotos.map((item) => item.id)));
    }
  }, [realPhotos, selectedIds.size]);

  const sharePhotoToApps = useCallback(
    async (uri: string, dialogTitle: string): Promise<boolean> => {
      const available = await Sharing.isAvailableAsync();
      if (!available) {
        setNotice('Sharing is not available on this device');
        return false;
      }
      await Sharing.shareAsync(uri, {
        mimeType: 'image/jpeg',
        dialogTitle,
      });
      return true;
    },
    []
  );

  const handleSharePress = useCallback(() => {
    if (selectedPhotos.length === 0 || isActionBusy || isClearing) {
      return;
    }

    if (selectedPhotos.length === 1) {
      const photo = selectedPhotos[0];
      Alert.alert('Share Photo', undefined, [
        {
          text: 'Share to Apps',
          onPress: () => {
            void (async () => {
              setIsActionBusy(true);
              try {
                await sharePhotoToApps(photo.localUri, 'Share photo');
              } catch (err) {
                setNotice(
                  err instanceof Error ? err.message : 'Unable to share photo'
                );
              } finally {
                setIsActionBusy(false);
              }
            })();
          },
        },
        {
          text: 'Save to Gallery',
          onPress: () => {
            void (async () => {
              setIsActionBusy(true);
              try {
                const res = await saveToDeviceGalleryIfEnabled(photo.localUri, true);
                setNotice(
                  res.saved
                    ? 'Saved to Gallery'
                    : res.error || 'Failed to save to Gallery'
                );
              } finally {
                setIsActionBusy(false);
              }
            })();
          },
        },
        { text: 'Cancel', style: 'cancel' },
      ]);
      return;
    }

    const total = selectedPhotos.length;
    Alert.alert(
      `Share ${total} Photos`,
      'Save all to Gallery at once, or share to apps one by one.',
      [
        {
          text: 'Save All to Gallery',
          onPress: () => {
            void (async () => {
              setIsActionBusy(true);
              try {
                let savedCount = 0;
                let lastError: string | undefined;
                for (const photo of selectedPhotos) {
                  const res = await saveToDeviceGalleryIfEnabled(
                    photo.localUri,
                    true
                  );
                  if (res.saved) {
                    savedCount += 1;
                  } else if (res.error) {
                    lastError = res.error;
                  }
                }
                if (savedCount > 0) {
                  setNotice(`Saved ${savedCount} of ${total} photos to Gallery`);
                } else {
                  setNotice(lastError || 'Failed to save photos to Gallery');
                }
              } finally {
                setIsActionBusy(false);
              }
            })();
          },
        },
        {
          text: 'Share to Apps (One by One)',
          onPress: () => {
            void (async () => {
              setIsActionBusy(true);
              try {
                const available = await Sharing.isAvailableAsync();
                if (!available) {
                  setNotice('Sharing is not available on this device');
                  return;
                }
                for (let i = 0; i < selectedPhotos.length; i += 1) {
                  await Sharing.shareAsync(selectedPhotos[i].localUri, {
                    mimeType: 'image/jpeg',
                    dialogTitle: `Share photo ${i + 1} of ${total}`,
                  });
                }
              } catch (err) {
                setNotice(
                  err instanceof Error ? err.message : 'Unable to share photos'
                );
              } finally {
                setIsActionBusy(false);
              }
            })();
          },
        },
        { text: 'Cancel', style: 'cancel' },
      ]
    );
  }, [isActionBusy, isClearing, selectedPhotos, sharePhotoToApps]);

  const handleDeleteSelectedPress = useCallback(() => {
    if (selectedPhotos.length === 0 || isActionBusy || isClearing) {
      return;
    }

    const count = selectedPhotos.length;
    const unsyncedCount = selectedPhotos.filter(
      (item) => item.status !== 'SERVER_VERIFIED' && item.status !== 'COMPLETED'
    ).length;

    const title = `Delete ${count} ${count === 1 ? 'photo' : 'photos'}?`;
    const message =
      unsyncedCount > 0
        ? `${unsyncedCount} of these ${
            unsyncedCount === 1 ? 'photo is' : 'photos are'
          } NOT yet backed up to your server. Deleting will permanently remove ${
            unsyncedCount === 1 ? 'it' : 'them'
          } from this device.`
        : 'These photos are already backed up on your server. Remove local cached copies from this device?';

    const idsToDelete = selectedPhotos.map((item) => item.id);

    Alert.alert(title, message, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => {
          void (async () => {
            setIsClearing(true);
            setNotice(null);
            try {
              const { deletedCount } = await deleteSelectedCachedPhotos(idsToDelete);
              setSelectedIds(new Set());
              setNotice(
                `Deleted ${deletedCount} ${deletedCount === 1 ? 'photo' : 'photos'}`
              );
            } finally {
              setIsClearing(false);
            }
          })();
        },
      },
    ]);
  }, [deleteSelectedCachedPhotos, isActionBusy, isClearing, selectedPhotos]);

  const handleDockLayout = useCallback((event: LayoutChangeEvent) => {
    const nextWidth = Math.round(event.nativeEvent.layout.width);
    if (nextWidth > 0) {
      setMeasuredDockWidth((prev) => (prev === nextWidth ? prev : nextWidth));
    }
  }, []);

  // Morphing Reanimated styles for center Clear pill and left/right circular slots
  const compressedClearWidth = Math.max(120, dockWidth - SIDE_SLOTS_WIDTH);
  const circleOffset = Math.max(0, dockWidth / 2 - CIRCLE_SIZE / 2);

  const centerClearAnimatedStyle = useAnimatedStyle(() => ({
    width: interpolate(
      selectionProgress.value,
      [0, 1],
      [dockWidth, compressedClearWidth]
    ),
  }));

  const leftShareAnimatedStyle = useAnimatedStyle(() => ({
    opacity: selectionProgress.value,
    transform: [
      {
        translateX: interpolate(selectionProgress.value, [0, 1], [0, -circleOffset]),
      },
      {
        scale: interpolate(selectionProgress.value, [0, 1], [0.45, 1]),
      },
    ],
  }));

  const rightDeleteAnimatedStyle = useAnimatedStyle(() => ({
    opacity: selectionProgress.value,
    transform: [
      {
        translateX: interpolate(selectionProgress.value, [0, 1], [0, circleOffset]),
      },
      {
        scale: interpolate(selectionProgress.value, [0, 1], [0.45, 1]),
      },
    ],
  }));

  const redLiquidAnimatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: redLiquidTranslateX.value }],
  }));

  const renderTile = ({ item }: { item: QueuedPhotoRecord }) => {
    const statusIcon = getStatusIcon(item.status);
    const isSelected = selectedIds.has(item.id);

    return (
      <Pressable
        onLongPress={() => handleTileLongPress(item.id)}
        delayLongPress={260}
        onPress={() => handleTilePress(item.id)}
        style={[
          styles.tile,
          {
            width: tileWidth,
            borderColor: isSelected ? brandColors.syncSage : theme.specularBorder,
            borderWidth: isSelected ? 2 : 0.75,
            backgroundColor: theme.surfaceContainer,
            transform: [{ scale: isSelected ? 0.96 : 1 }],
          },
        ]}
      >
        <Image
          source={{ uri: item.localUri }}
          style={StyleSheet.absoluteFill}
          resizeMode="cover"
        />

        {isSelected && <View pointerEvents="none" style={styles.selectedScrim} />}

        {isSelected && (
          <View pointerEvents="none" style={styles.selectedBadge}>
            <Ionicons
              name="checkmark-circle"
              size={20}
              color={brandColors.syncSage}
            />
          </View>
        )}

        <View pointerEvents="none" style={styles.statusIconWrap}>
          <Ionicons
            name={statusIcon.icon}
            size={16}
            color={statusIcon.color}
            style={styles.statusIconShadow}
          />
        </View>
      </Pressable>
    );
  };

  const clearDisabled = realPhotos.length === 0 || isClearing || isActionBusy;

  return (
    <View style={styles.root}>
      <AmbientCanvas themeMode={settings.theme} blurTargetRef={blurTargetRef}>
        {/* Header */}
        <View
          style={[
            styles.header,
            {
              paddingTop: insets.top + spacing.gutterMd,
              paddingHorizontal: spacing.pageMargin,
            },
          ]}
        >
          <View style={styles.headerTopRow}>
            <View style={styles.headerLeft}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={isSelectionMode ? 'Exit selection' : 'Back'}
                onPress={() => {
                  if (isSelectionMode) {
                    setSelectedIds(new Set());
                  } else {
                    navigation.goBack();
                  }
                }}
                hitSlop={10}
                style={({ pressed }) => [
                  styles.backButton,
                  pressed && { opacity: 0.65 },
                ]}
              >
                <Ionicons name="arrow-back" size={22} color={theme.onSurface} />
              </Pressable>
              <Text style={[typography.headlineLgMobile, { color: theme.onSurface }]}>
                {isSelectionMode ? `${selectedIds.size} selected` : 'Cache'}
              </Text>
            </View>

            {isSelectionMode ? (
              <View style={styles.selectionHeaderActions}>
                <Pressable
                  accessibilityRole="button"
                  onPress={handleToggleAllSelection}
                  hitSlop={8}
                  style={({ pressed }) => [
                    styles.headerTextBtn,
                    pressed && { opacity: 0.65 },
                  ]}
                >
                  <Text style={[typography.labelLg, { color: brandColors.syncSage }]}>
                    {selectedIds.size === realPhotos.length ? 'None' : 'All'}
                  </Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => setSelectedIds(new Set())}
                  hitSlop={8}
                  style={({ pressed }) => [
                    styles.headerTextBtn,
                    pressed && { opacity: 0.65 },
                  ]}
                >
                  <Text style={[typography.labelLg, { color: theme.onSurface }]}>
                    Cancel
                  </Text>
                </Pressable>
              </View>
            ) : (
              <View style={styles.summaryRow}>
                <Text
                  style={[
                    typography.monoSm,
                    tabularNumsStyle,
                    { color: theme.onSurfaceVariant },
                  ]}
                >
                  {realPhotos.length} {realPhotos.length === 1 ? 'photo' : 'photos'}
                </Text>
                <Text style={[typography.monoSm, { color: theme.outline }]}>/</Text>
                <Text
                  style={[
                    typography.monoSm,
                    tabularNumsStyle,
                    { color: theme.onSurfaceVariant },
                  ]}
                >
                  {formatBytes(totalBytes)}
                </Text>
              </View>
            )}
          </View>

          <Text
            style={[
              typography.bodySm,
              {
                color:
                  settings.theme === 'dark'
                    ? 'rgba(126, 182, 255, 0.72)'
                    : theme.secondary,
                marginTop: 6,
              },
            ]}
          >
            {isSelectionMode
              ? 'Tap photos to select, share, or permanently delete'
              : 'Removes from this device only, server backups stay safe'}
          </Text>
        </View>

        {/* Grid or Empty State */}
        {realPhotos.length === 0 ? (
          <View style={styles.emptyContainer}>
            <GlassCard
              themeMode={settings.theme}
              style={styles.emptyCard}
              contentStyle={styles.emptyCardContent}
            >
              <View style={styles.emptyIconCircle}>
                <Ionicons
                  name="cloud-done-outline"
                  size={28}
                  color={brandColors.syncSage}
                />
              </View>
              <Text
                style={[
                  typography.titleMd,
                  { color: theme.onSurface, textAlign: 'center' },
                ]}
              >
                No temporary photos cached
              </Text>
              <Text
                style={[
                  typography.bodySm,
                  {
                    color: theme.onSurfaceVariant,
                    textAlign: 'center',
                    marginTop: spacing.gutterSm,
                  },
                ]}
              >
                Accepted photos remain safely in Click&apos;s private cache until
                your server returns SERVER_VERIFIED confirmation.
              </Text>
            </GlassCard>
          </View>
        ) : (
          <FlatList
            data={realPhotos}
            keyExtractor={(item) => item.id}
            extraData={selectedIds}
            numColumns={3}
            renderItem={renderTile}
            columnWrapperStyle={styles.gridRow}
            contentContainerStyle={[
              styles.gridContent,
              { paddingBottom: insets.bottom + 116 },
            ]}
            showsVerticalScrollIndicator={false}
          />
        )}
      </AmbientCanvas>

      {/* Bottom Notice / Force-Erase Warning & Morphing 3D Glass Dock */}
      <View
        pointerEvents="box-none"
        style={[
          styles.bottomDock,
          {
            paddingBottom: insets.bottom + spacing.gutterLg,
            paddingHorizontal: spacing.pageMargin,
          },
        ]}
      >
        {holdSecondsLeft !== null ? (
          <View style={styles.forceEraseWarningPill}>
            <Text style={[typography.bodySm, styles.forceEraseWarningText]}>
              Hold {holdSecondsLeft}s — Force erasing ALL photos (including
              unsynced)...
            </Text>
          </View>
        ) : notice ? (
          <GlassCard
            themeMode={settings.theme}
            blurTarget={blurTargetRef}
            variant="modal"
            borderRadius={radii.md}
            style={styles.noticeCard}
            contentStyle={styles.noticeContent}
          >
            <Text
              style={[
                typography.bodySm,
                { color: theme.onSurface, textAlign: 'center' },
              ]}
            >
              {notice}
            </Text>
          </GlassCard>
        ) : null}

        {/* Single centered morphing dock row */}
        <View onLayout={handleDockLayout} style={styles.morphDockRow}>
          {/* Left Share Circle (behind center Clear pill when collapsed) */}
          <Animated.View
            pointerEvents={isSelectionMode ? 'auto' : 'none'}
            style={[styles.circleSlotWrap, leftShareAnimatedStyle]}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Share selected photos"
              disabled={!isSelectionMode || isActionBusy || isClearing}
              onPress={handleSharePress}
              style={({ pressed }) => [
                styles.circleButton,
                pressed && styles.controlPressed,
              ]}
            >
              <Image
                source={require('../../assets/circle-glass-dark.png')}
                resizeMode="stretch"
                pointerEvents="none"
                style={styles.glassFillImage}
              />
              <Ionicons
                name="share-social-outline"
                size={20}
                color={brandColors.glassWhite}
                style={styles.foregroundIcon}
              />
            </Pressable>
          </Animated.View>

          {/* Right Delete Circle (behind center Clear pill when collapsed) */}
          <Animated.View
            pointerEvents={isSelectionMode ? 'auto' : 'none'}
            style={[styles.circleSlotWrap, rightDeleteAnimatedStyle]}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Delete selected photos"
              disabled={!isSelectionMode || isActionBusy || isClearing}
              onPress={handleDeleteSelectedPress}
              style={({ pressed }) => [
                styles.circleButton,
                pressed && styles.controlPressed,
              ]}
            >
              <Image
                source={require('../../assets/circle-glass-rose.png')}
                resizeMode="stretch"
                pointerEvents="none"
                style={styles.glassFillImage}
              />
              <Ionicons
                name="trash-outline"
                size={20}
                color={CANCEL_ROSE}
                style={styles.foregroundIcon}
              />
            </Pressable>
          </Animated.View>

          {/* Center 3D Convex Clear Pill (zIndex 2 above side circles) */}
          <Animated.View style={[styles.centerClearWrap, centerClearAnimatedStyle]}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={
                isSelectionMode
                  ? 'Clear verified cache'
                  : 'Clear verified cache, or hold 5 seconds to force erase all'
              }
              disabled={clearDisabled}
              onPress={
                isSelectionMode
                  ? () => {
                      void handleClear();
                    }
                  : undefined
              }
              onPressIn={!isSelectionMode ? handleClearPressIn : undefined}
              onPressOut={!isSelectionMode ? handleClearPressOut : undefined}
              style={({ pressed }) => [
                styles.centerClearPill,
                clearDisabled && styles.clearDisabled,
                pressed && !clearDisabled && styles.controlPressed,
              ]}
            >
              <Image
                source={require('../../assets/pill-glass-clear-base.png')}
                resizeMode="stretch"
                pointerEvents="none"
                style={[StyleSheet.absoluteFill, styles.glassFillImage]}
              />

              {/* Red 3D liquid capsule sweep for 5s hold-to-force-erase */}
              <Animated.Image
                source={require('../../assets/pill-glass-clear-red-liquid.png')}
                resizeMode="stretch"
                pointerEvents="none"
                style={[
                  styles.redLiquidCapsule,
                  { width: dockWidth },
                  redLiquidAnimatedStyle,
                ]}
              />

              <View style={styles.clearPillContent}>
                <MaterialCommunityIcons
                  name="delete-sweep-outline"
                  size={19}
                  color={brandColors.glassWhite}
                />
                <Text
                  style={[
                    typography.labelLg,
                    { color: brandColors.glassWhite },
                  ]}
                >
                  Clear
                </Text>
              </View>
            </Pressable>
          </Animated.View>
        </View>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  header: {
    paddingBottom: spacing.gutterMd,
  },
  headerTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.gutterMd,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.gutterSm,
  },
  backButton: {
    width: 34,
    height: 34,
    alignItems: 'center',
    justifyContent: 'center',
  },
  selectionHeaderActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.gutterMd,
  },
  headerTextBtn: {
    paddingHorizontal: 4,
    paddingVertical: 4,
  },
  summaryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  gridContent: {
    paddingHorizontal: spacing.pageMargin,
    paddingTop: spacing.gutterSm,
    gap: GRID_GAP,
  },
  gridRow: {
    gap: GRID_GAP,
  },
  tile: {
    aspectRatio: 0.75,
    borderRadius: radii.sm,
    overflow: 'hidden',
    position: 'relative',
  },
  selectedScrim: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(0, 0, 0, 0.18)',
  },
  selectedBadge: {
    position: 'absolute',
    top: 6,
    left: 6,
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: 'rgba(10, 13, 18, 0.72)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  statusIconWrap: {
    position: 'absolute',
    right: 6,
    bottom: 6,
  },
  statusIconShadow: {
    textShadowColor: 'rgba(0, 0, 0, 0.9)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 3,
  },
  emptyContainer: {
    flex: 1,
    justifyContent: 'center',
    paddingHorizontal: spacing.gutterXl,
    paddingBottom: 80,
  },
  emptyCard: {
    width: '100%',
  },
  emptyCardContent: {
    padding: spacing.gutterXl,
    alignItems: 'center',
  },
  emptyIconCircle: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: 'rgba(78, 159, 118, 0.14)',
    borderWidth: 1,
    borderColor: 'rgba(137, 196, 165, 0.30)',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.gutterMd,
  },
  bottomDock: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    gap: spacing.gutterSm,
  },
  noticeCard: {
    width: '100%',
    maxWidth: 320,
    alignSelf: 'center',
  },
  noticeContent: {
    paddingHorizontal: spacing.gutterMd,
    paddingVertical: spacing.gutterSm,
  },
  forceEraseWarningPill: {
    width: '100%',
    maxWidth: 320,
    alignSelf: 'center',
    backgroundColor: 'rgba(92, 20, 30, 0.92)',
    borderWidth: 1,
    borderColor: 'rgba(229, 161, 161, 0.5)',
    borderRadius: radii.md,
    paddingHorizontal: spacing.gutterMd,
    paddingVertical: spacing.gutterSm,
  },
  forceEraseWarningText: {
    color: '#FFE4E6',
    textAlign: 'center',
    fontWeight: '600',
  },
  morphDockRow: {
    width: '100%',
    maxWidth: 320,
    height: DOCK_HEIGHT,
    alignSelf: 'center',
    position: 'relative',
    alignItems: 'center',
    justifyContent: 'center',
  },
  circleSlotWrap: {
    position: 'absolute',
    width: CIRCLE_SIZE,
    height: CIRCLE_SIZE,
    zIndex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  circleButton: {
    width: CIRCLE_SIZE,
    height: CIRCLE_SIZE,
    borderRadius: CIRCLE_SIZE / 2,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  centerClearWrap: {
    height: DOCK_HEIGHT,
    zIndex: 2,
  },
  centerClearPill: {
    width: '100%',
    height: DOCK_HEIGHT,
    borderRadius: DOCK_RADIUS,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  glassFillImage: {
    width: '100%',
    height: '100%',
  },
  redLiquidCapsule: {
    position: 'absolute',
    left: 0,
    top: 0,
    height: DOCK_HEIGHT,
  },
  foregroundIcon: {
    zIndex: 2,
  },
  clearPillContent: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.gutterSm,
    zIndex: 2,
  },
  clearDisabled: {
    opacity: 0.45,
  },
  controlPressed: {
    opacity: 0.88,
  },
});
