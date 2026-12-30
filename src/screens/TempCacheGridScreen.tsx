import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  AppState,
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
import { useFocusEffect, useIsFocused } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { type ViewRef } from 'dissolve-ui';
import * as Sharing from 'expo-sharing';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AmbientCanvas } from '../components/AmbientCanvas';
import { GlassCard } from '../components/GlassCard';
import { useThanosDissolve } from '../components/ThanosDissolveOverlay';
import { useAppState } from '../context/AppStateContext';
import { normalizeServerUrl } from '../services/apiClient';
import {
  formatBytes,
  getFileSize,
  tempFileExists,
} from '../services/storageService';
import { pruneExpiredVerifiedPhotos } from '../services/syncScheduler';
import {
  brandColors,
  getTheme,
  radii,
  spacing,
  tabularNumsStyle,
  typography,
} from '../theme/tokens';
import type {
  CacheRetentionMinutes,
  PhotoLifecycleState,
  QueuedPhotoRecord,
  RootStackParamList,
} from '../types/click';

type Props = NativeStackScreenProps<RootStackParamList, 'TempCacheGrid'>;

const AnimatedRollingCount: React.FC<{ count: number; color: string }> = ({
  count,
  color,
}) => {
  const prevCountRef = useRef(count);
  const [display, setDisplay] = useState<{
    current: number;
    previous: number;
    dir: 1 | -1;
  }>({
    current: count,
    previous: count,
    dir: 1,
  });
  const anim = useSharedValue(1);

  useEffect(() => {
    const prev = prevCountRef.current;
    if (prev === count) return;
    const dir: 1 | -1 = count > prev ? 1 : -1;
    prevCountRef.current = count;
    setDisplay({ current: count, previous: prev, dir });
    anim.value = 0;
    anim.value = withTiming(1, {
      duration: 180,
      easing: Easing.out(Easing.cubic),
    });
  }, [anim, count]);

  const incomingStyle = useAnimatedStyle(() => ({
    opacity: anim.value,
    transform: [
      {
        translateY: interpolate(anim.value, [0, 1], [display.dir * 16, 0]),
      },
    ],
  }));

  const outgoingStyle = useAnimatedStyle(() => ({
    opacity: 1 - anim.value,
    transform: [
      {
        translateY: interpolate(anim.value, [0, 1], [0, -display.dir * 16]),
      },
    ],
  }));

  return (
    <View style={styles.rollingCountRow}>
      <View style={styles.rollingCountSlot}>
        {display.previous !== display.current && (
          <Animated.Text
            style={[
              typography.headlineLgMobile,
              tabularNumsStyle,
              styles.rollingCountAbsolute,
              { color },
              outgoingStyle,
            ]}
          >
            {display.previous}
          </Animated.Text>
        )}
        <Animated.Text
          style={[
            typography.headlineLgMobile,
            tabularNumsStyle,
            { color },
            incomingStyle,
          ]}
        >
          {display.current}
        </Animated.Text>
      </View>
      <Text style={[typography.headlineLgMobile, { color }]}> selected</Text>
    </View>
  );
};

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

function getPreviewStatusLabel(status: PhotoLifecycleState): string {
  switch (status) {
    case 'SERVER_VERIFIED':
    case 'COMPLETED':
      return 'Backed up';
    case 'UPLOADING':
      return 'Uploading';
    case 'FAILED':
      return 'Upload failed';
    case 'QUEUED':
    default:
      return 'Waiting to upload';
  }
}

function formatRetentionLabel(
  photo: QueuedPhotoRecord,
  retentionMinutes: CacheRetentionMinutes,
  nowMs: number
): string | null {
  if (photo.status !== 'SERVER_VERIFIED') {
    return null;
  }
  if (retentionMinutes === 0) {
    return 'Kept';
  }
  const verifiedBaseMs = photo.verifiedAt ?? photo.updatedAt;
  const expiresAtMs = verifiedBaseMs + retentionMinutes * 60_000;
  const remainingMs = expiresAtMs - nowMs;
  if (remainingMs < 60_000) {
    return '<1m';
  }
  const totalMinutes = Math.ceil(remainingMs / 60_000);
  if (totalMinutes < 60) {
    return `${totalMinutes}m left`;
  }
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  if (mins === 0) {
    return `${hours}h left`;
  }
  return `${hours}h ${mins}m left`;
}

function formatExactDeleteTime(deleteAtMs: number, nowMs: number): string {
  const target = new Date(deleteAtMs);
  const now = new Date(nowMs);
  const timeText = target.toLocaleTimeString(undefined, {
    hour: 'numeric',
    minute: '2-digit',
  });
  const isSameDay =
    target.getFullYear() === now.getFullYear() &&
    target.getMonth() === now.getMonth() &&
    target.getDate() === now.getDate();
  if (isSameDay) {
    return timeText;
  }
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  const isTomorrow =
    target.getFullYear() === tomorrow.getFullYear() &&
    target.getMonth() === tomorrow.getMonth() &&
    target.getDate() === tomorrow.getDate();
  if (isTomorrow) {
    return `Tomorrow, ${timeText}`;
  }
  const dateText = target.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
  });
  return `${dateText}, ${timeText}`;
}

type TimelineListItem =
  | {
      type: 'header';
      key: string;
      sectionKey: string;
      label: string;
      count: number;
      collapsed: boolean;
      isFirst: boolean;
    }
  | { type: 'row'; key: string; items: QueuedPhotoRecord[] };

function getTimelineBucket(
  timestampMs: number,
  now: Date
): { key: string; label: string } {
  const d = new Date(timestampMs);
  const startOfToday = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate()
  ).getTime();
  const startOfPhotoDay = new Date(
    d.getFullYear(),
    d.getMonth(),
    d.getDate()
  ).getTime();

  const diffDays = Math.floor((startOfToday - startOfPhotoDay) / 86_400_000);
  if (diffDays <= 0) {
    return { key: 'today', label: 'Today' };
  }
  if (diffDays === 1) {
    return { key: 'yesterday', label: 'Yesterday' };
  }
  if (diffDays < 7) {
    return { key: 'this-week', label: 'This Week' };
  }
  if (diffDays < 30) {
    return { key: 'past-month', label: 'Past Month' };
  }

  const monthsAgo =
    (now.getFullYear() - d.getFullYear()) * 12 + (now.getMonth() - d.getMonth());
  if (monthsAgo <= 1) {
    return { key: 'past-month', label: 'Past Month' };
  }
  if (monthsAgo < 12) {
    return { key: `months-${monthsAgo}`, label: `${monthsAgo} Months Ago` };
  }

  const yearsAgo = Math.floor(monthsAgo / 12);
  if (yearsAgo === 1) {
    return { key: 'year-1', label: 'A Year Ago' };
  }
  return { key: `years-${yearsAgo}`, label: `${yearsAgo} Years Ago` };
}

function buildTimelineItems(
  photos: QueuedPhotoRecord[],
  collapsedSections: Set<string>
): TimelineListItem[] {
  if (photos.length === 0) return [];

  const sorted = [...photos].sort((a, b) => b.createdAt - a.createdAt);
  const now = new Date();

  const sections: { key: string; label: string; photos: QueuedPhotoRecord[] }[] = [];
  for (const photo of sorted) {
    const bucket = getTimelineBucket(photo.createdAt, now);
    const last = sections[sections.length - 1];
    if (last && last.key === bucket.key) {
      last.photos.push(photo);
    } else {
      sections.push({ key: bucket.key, label: bucket.label, photos: [photo] });
    }
  }

  const listItems: TimelineListItem[] = [];
  sections.forEach((section, sectionIdx) => {
    const collapsed = collapsedSections.has(section.key);
    listItems.push({
      type: 'header',
      key: `header-${section.key}`,
      sectionKey: section.key,
      label: section.label,
      count: section.photos.length,
      collapsed,
      isFirst: sectionIdx === 0,
    });
    if (collapsed) {
      return;
    }
    for (let i = 0; i < section.photos.length; i += 3) {
      const rowItems = section.photos.slice(i, i + 3);
      listItems.push({
        type: 'row',
        key: `row-${section.key}-${i}`,
        items: rowItems,
      });
    }
  });

  return listItems;
}

export const TempCacheGridScreen: React.FC<Props> = ({ navigation }) => {
  const insets = useSafeAreaInsets();
  const isFocused = useIsFocused();
  const { width: windowWidth } = useWindowDimensions();
  const screenRootRef = useRef<ViewRef | null>(null);
  const previewDissolveRef = useRef<ViewRef | null>(null);
  const blurTargetRef = useRef<React.ComponentRef<typeof View> | null>(null);
  const {
    settings,
    isServerLive,
    cachedPhotos,
    refreshAll,
    clearVerifiedCache,
    deleteSelectedCachedPhotos,
    forceClearAllCache,
  } = useAppState();
  const theme = getTheme(settings.theme);
  const isServerConnected =
    settings.isPaired &&
    Boolean(normalizeServerUrl(settings.serverUrl)) &&
    settings.lastConnectionStatus === 'Connected' &&
    isServerLive !== false;

  const [isAppActive, setIsAppActive] = useState(
    () => AppState.currentState === 'active'
  );
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [previewPhotoId, setPreviewPhotoId] = useState<string | null>(null);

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

  const { dissolveTargets, overlay: thanosOverlay } = useThanosDissolve(screenRootRef);
  const tileRefsMap = useRef<Map<string, ViewRef | null>>(new Map());
  const [isPreviewDissolving, setIsPreviewDissolving] = useState(false);
  const [dissolvingIds, setDissolvingIds] = useState<Set<string>>(() => new Set());

  const [isClearing, setIsClearing] = useState(false);
  const [isActionBusy, setIsActionBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [holdSecondsLeft, setHoldSecondsLeft] = useState<number | null>(null);
  const [previewDeletePillWidth, setPreviewDeletePillWidth] = useState<number>(0);

  useEffect(() => {
    setIsPreviewDissolving(false);
  }, [previewPhotoId]);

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
  const previewDeleteLiquidX = useSharedValue(-200);

  // Only render real click_temp/ files tracked in SQLite
  const realPhotos = useMemo(
    () => cachedPhotos.filter((item) => tempFileExists(item.localUri)),
    [cachedPhotos]
  );

  const previewPhoto = useMemo(
    () =>
      previewPhotoId
        ? realPhotos.find((item) => item.id === previewPhotoId) ?? null
        : null,
    [previewPhotoId, realPhotos]
  );

  const [collapsedSections, setCollapsedSections] = useState<Set<string>>(
    () => new Set()
  );

  const toggleSection = useCallback((sectionKey: string) => {
    setCollapsedSections((prev) => {
      const next = new Set(prev);
      if (next.has(sectionKey)) {
        next.delete(sectionKey);
      } else {
        next.add(sectionKey);
      }
      return next;
    });
  }, []);

  const timelineItems = useMemo(
    () => buildTimelineItems(realPhotos, collapsedSections),
    [realPhotos, collapsedSections]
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

  const handlePreviewDeleteLayout = useCallback((event: LayoutChangeEvent) => {
    const nextWidth = Math.round(event.nativeEvent.layout.width);
    if (nextWidth > 0) {
      setPreviewDeletePillWidth((prev) => (prev === nextWidth ? prev : nextWidth));
    }
  }, []);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (nextState) => {
      setIsAppActive(nextState === 'active');
    });
    return () => {
      subscription.remove();
    };
  }, []);

  useEffect(() => {
    if (!isFocused || !isAppActive) {
      return;
    }
    const tick = async () => {
      setNowMs(Date.now());
      const pruned = await pruneExpiredVerifiedPhotos();
      if (pruned > 0) {
        await refreshAll();
      }
    };
    void tick();
    const intervalId = setInterval(() => {
      void tick();
    }, 30_000);
    return () => {
      clearInterval(intervalId);
    };
  }, [isAppActive, isFocused, refreshAll]);

  useEffect(() => {
    cancelAnimation(previewDeleteLiquidX);

    if (
      !previewPhoto ||
      previewPhoto.status !== 'SERVER_VERIFIED' ||
      settings.cacheRetentionMinutes === 0 ||
      previewDeletePillWidth <= 0
    ) {
      previewDeleteLiquidX.value = -Math.max(previewDeletePillWidth, 200);
      return;
    }

    const totalMs = settings.cacheRetentionMinutes * 60_000;
    const verifiedAt = previewPhoto.verifiedAt ?? previewPhoto.updatedAt;
    const elapsedMs = Math.max(0, Math.min(totalMs, Date.now() - verifiedAt));
    const remainingMs = Math.max(0, totalMs - elapsedMs);
    const remainingRatio = totalMs > 0 ? remainingMs / totalMs : 0;

    previewDeleteLiquidX.value = -previewDeletePillWidth * remainingRatio;

    if (remainingMs > 0 && isFocused && isAppActive) {
      previewDeleteLiquidX.value = withTiming(0, {
        duration: remainingMs,
        easing: Easing.linear,
      });
    }

    return () => {
      cancelAnimation(previewDeleteLiquidX);
    };
  }, [
    isAppActive,
    isFocused,
    previewDeleteLiquidX,
    previewDeletePillWidth,
    previewPhoto,
    settings.cacheRetentionMinutes,
  ]);

  useFocusEffect(
    useCallback(() => {
      setNotice(null);
      setNowMs(Date.now());
      void refreshAll();
      return () => {
        setSelectedIds(new Set());
        setPreviewPhotoId(null);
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

  // Android hardware Back closes preview or clears selection instead of leaving screen
  useEffect(() => {
    if (!previewPhoto && !isSelectionMode) {
      return;
    }
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (previewPhoto) {
        setPreviewPhotoId(null);
        return true;
      }
      setSelectedIds(new Set());
      return true;
    });
    return () => {
      sub.remove();
    };
  }, [isSelectionMode, previewPhoto]);

  useEffect(() => {
    return () => {
      clearHoldTimers();
    };
  }, [clearHoldTimers]);

  useEffect(() => {
    setDissolvingIds((prev) => {
      if (prev.size === 0) return prev;
      const activeIds = new Set(realPhotos.map((item) => item.id));
      let changed = false;
      const next = new Set<string>();
      for (const id of prev) {
        if (activeIds.has(id)) {
          next.add(id);
        } else {
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [realPhotos]);

  const dissolvePhotosById = useCallback(
    async (ids: string[]) => {
      await dissolveTargets(
        ids.map((id) => ({ id, node: tileRefsMap.current.get(id) ?? null })),
        {
          duration: 820,
        },
        (startedIds) => {
          setDissolvingIds((prev) => {
            const next = new Set(prev);
            for (const id of startedIds) {
              next.add(id);
            }
            return next;
          });
        }
      );
    },
    [dissolveTargets]
  );

  const handleClear = useCallback(async () => {
    if (isClearing || isActionBusy) return;
    setIsClearing(true);
    setNotice(null);
    try {
      const clearableIds = realPhotos
        .filter(
          (item) => item.status === 'SERVER_VERIFIED' || item.status === 'COMPLETED'
        )
        .map((item) => item.id);
      if (clearableIds.length > 0) {
        await dissolvePhotosById(clearableIds);
      }
      const { clearedCount, protectedCount } = await clearVerifiedCache();
      if (clearedCount === 0 && protectedCount > 0) {
        setNotice(
          `${protectedCount} pending ${
            protectedCount === 1
              ? "photo can't be cleared until it's"
              : "photos can't be cleared until they're"
          } backed up.`
        );
      } else if (clearedCount > 0 && protectedCount > 0) {
        setNotice(
          `Cleared ${clearedCount} backed-up ${
            clearedCount === 1 ? 'photo' : 'photos'
          }. Kept ${protectedCount} still pending.`
        );
      } else if (clearedCount > 0) {
        setNotice(
          `Cleared ${clearedCount} backed-up ${clearedCount === 1 ? 'photo' : 'photos'}.`
        );
      } else {
        setNotice('No backed-up photos to clear.');
      }
    } finally {
      setIsClearing(false);
    }
  }, [clearVerifiedCache, dissolvePhotosById, isActionBusy, isClearing, realPhotos]);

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
      const idsToDissolve = realPhotos.map((item) => item.id);
      if (idsToDissolve.length > 0) {
        await dissolvePhotosById(idsToDissolve);
      }
      const { deletedCount } = await forceClearAllCache();
      setSelectedIds(new Set());
      redLiquidTranslateX.value = -dockWidth;
      setNotice(
        deletedCount === 0
          ? 'No cached photos to delete.'
          : `Deleted ${deletedCount} ${deletedCount === 1 ? 'photo' : 'photos'} from this device.`
      );
    } finally {
      setIsClearing(false);
    }
  }, [
    clearHoldTimers,
    dissolvePhotosById,
    dockWidth,
    forceClearAllCache,
    realPhotos,
    redLiquidTranslateX,
  ]);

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
        return;
      }
      setPreviewPhotoId(id);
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

  const sharePhotosList = useCallback(
    async (targets: QueuedPhotoRecord[]) => {
      if (targets.length === 0 || isActionBusy || isClearing) {
        return;
      }

      setIsActionBusy(true);
      setNotice(null);
      try {
        const available = await Sharing.isAvailableAsync();
        if (!available) {
          setNotice("Sharing isn't supported on this device.");
          return;
        }

        if (targets.length === 1) {
          await Sharing.shareAsync(targets[0].localUri, {
            mimeType: 'image/jpeg',
            dialogTitle: 'Share photo',
          });
        } else {
          for (let i = 0; i < targets.length; i += 1) {
            await Sharing.shareAsync(targets[i].localUri, {
              mimeType: 'image/jpeg',
              dialogTitle: `Share photo ${i + 1} of ${targets.length}`,
            });
          }
        }
      } catch {
        setNotice(
          `Couldn't share ${
            targets.length === 1 ? 'this photo' : 'these photos'
          }. Try again.`
        );
      } finally {
        setIsActionBusy(false);
      }
    },
    [isActionBusy, isClearing]
  );

  const confirmDeletePhotos = useCallback(
    (
      targets: QueuedPhotoRecord[],
      onDeleted?: () => void,
      beforeDelete?: () => Promise<void>
    ) => {
      if (targets.length === 0 || isActionBusy || isClearing) {
        return;
      }

      const count = targets.length;
      const unsyncedCount = targets.filter(
        (item) => item.status !== 'SERVER_VERIFIED' && item.status !== 'COMPLETED'
      ).length;

      const title = `Delete ${count === 1 ? 'this photo' : `${count} photos`}?`;
      let message: string;
      if (unsyncedCount > 0) {
        if (count === 1) {
          message =
            "This photo hasn't been backed up yet. Deleting it permanently removes it from this device.";
        } else if (unsyncedCount === count) {
          message =
            'None of these photos are backed up yet. Deleting them permanently removes them from this device.';
        } else {
          message = `${unsyncedCount} of these ${count} photos ${
            unsyncedCount === 1 ? "hasn't" : "haven't"
          } been backed up yet. Unbacked-up photos will be permanently deleted from this device.`;
        }
      } else {
        message =
          count === 1
            ? 'This photo is backed up on your server. Deleting it only removes the local copy from this device.'
            : 'These photos are backed up on your server. Deleting them only removes the local copies from this device.';
      }

      const idsToDelete = targets.map((item) => item.id);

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
                if (beforeDelete) {
                  try {
                    await beforeDelete();
                  } catch {
                    // Ensure deletion still runs even if animation snapshot fails.
                  }
                }
                const { deletedCount } = await deleteSelectedCachedPhotos(idsToDelete);
                onDeleted?.();
                setNotice(
                  deletedCount === 0
                    ? 'Selected photos were already cleared.'
                    : `Deleted ${deletedCount} ${
                        deletedCount === 1 ? 'photo' : 'photos'
                      } from this device.`
                );
              } finally {
                setIsClearing(false);
              }
            })();
          },
        },
      ]);
    },
    [deleteSelectedCachedPhotos, isActionBusy, isClearing]
  );

  const handleSharePress = useCallback(() => {
    void sharePhotosList(selectedPhotos);
  }, [selectedPhotos, sharePhotosList]);

  const handleDeleteSelectedPress = useCallback(() => {
    const idsToDelete = selectedPhotos.map((item) => item.id);
    confirmDeletePhotos(
      selectedPhotos,
      () => setSelectedIds(new Set()),
      () => dissolvePhotosById(idsToDelete)
    );
  }, [confirmDeletePhotos, dissolvePhotosById, selectedPhotos]);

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

  const previewDeleteLiquidAnimatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: previewDeleteLiquidX.value }],
  }));

  const renderTile = ({ item }: { item: QueuedPhotoRecord }) => {
    const statusIcon = getStatusIcon(item.status);
    const isSelected = selectedIds.has(item.id);
    const isDissolving = dissolvingIds.has(item.id);
    const retentionLabel = formatRetentionLabel(
      item,
      settings.cacheRetentionMinutes,
      nowMs
    );

    return (
      <Pressable
        onLongPress={() => handleTileLongPress(item.id)}
        delayLongPress={260}
        onPress={() => handleTilePress(item.id)}
        disabled={isDissolving}
        style={{ width: tileWidth }}
      >
        <View
          ref={(node) => {
            if (node) {
              tileRefsMap.current.set(item.id, node);
            } else {
              tileRefsMap.current.delete(item.id);
            }
          }}
          collapsable={false}
          style={[
            styles.tile,
            {
              width: tileWidth,
              borderColor: theme.specularBorder,
              borderWidth: 0.75,
              backgroundColor: theme.surfaceContainer,
              opacity: isDissolving ? 0 : 1,
            },
          ]}
        >
          <Image
            source={{ uri: item.localUri }}
            style={StyleSheet.absoluteFill}
            resizeMode="cover"
          />

          {isSelected && (
            <View pointerEvents="none" style={styles.selectedBadge}>
              <Ionicons
                name="checkmark-circle"
                size={20}
                color={brandColors.syncSage}
              />
            </View>
          )}

          {retentionLabel && (
            <View pointerEvents="none" style={styles.retentionBadge}>
              <Text style={[styles.retentionBadgeText, tabularNumsStyle]}>
                {retentionLabel}
              </Text>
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
        </View>
      </Pressable>
    );
  };

  const renderTimelineItem = ({ item }: { item: TimelineListItem }) => {
    if (item.type === 'header') {
      return (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${item.label}, ${item.count} ${
            item.count === 1 ? 'photo' : 'photos'
          }`}
          accessibilityState={{ expanded: !item.collapsed }}
          onPress={() => toggleSection(item.sectionKey)}
          hitSlop={6}
          style={({ pressed }) => [
            styles.timelineHeaderRow,
            !item.isFirst && styles.timelineHeaderSpacing,
            pressed && { opacity: 0.7 },
          ]}
        >
          <Ionicons
            name={item.collapsed ? 'chevron-forward' : 'chevron-down'}
            size={14}
            color={theme.onSurfaceVariant}
          />
          <Text style={[typography.labelMd, { color: theme.onSurfaceVariant }]}>
            {item.collapsed ? `${item.label} (${item.count})` : item.label}
          </Text>
          <View
            style={[
              styles.timelineDottedRule,
              { borderColor: theme.outline },
            ]}
          />
        </Pressable>
      );
    }

    return (
      <View style={styles.gridRow}>
        {item.items.map((photo) => (
          <React.Fragment key={photo.id}>
            {renderTile({ item: photo })}
          </React.Fragment>
        ))}
      </View>
    );
  };

  const clearDisabled = realPhotos.length === 0 || isClearing || isActionBusy;

  return (
    <View ref={screenRootRef} collapsable={false} style={styles.root}>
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
              {isSelectionMode ? (
                <AnimatedRollingCount
                  count={selectedIds.size}
                  color={theme.onSurface}
                />
              ) : (
                <Text style={[typography.headlineLgMobile, { color: theme.onSurface }]}>
                  Cache
                </Text>
              )}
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
              ? 'Tap photos to select, share, or delete.'
              : 'Local copies only. Server backups stay safe.'}
          </Text>
        </View>

        {/* Grid or Free Empty State */}
        {realPhotos.length === 0 ? (
          <View style={styles.emptyContainer}>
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
              No cached photos
            </Text>
            <Text
              style={[
                typography.bodySm,
                styles.emptyDescription,
                { color: theme.onSurfaceVariant },
              ]}
            >
              Photos stay in Click&apos;s private cache until your server
              confirms they&apos;re backed up.
            </Text>
          </View>
        ) : (
          <FlatList
            data={timelineItems}
            keyExtractor={(item) => item.key}
            extraData={`${Array.from(selectedIds).join(',')}-${Array.from(dissolvingIds).join(',')}-${nowMs}-${settings.cacheRetentionMinutes}`}
            renderItem={renderTimelineItem}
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
              Hold {holdSecondsLeft}s to delete all local photos, including ones
              not backed up.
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
                styles.circleButtonDark,
                pressed && styles.controlPressed,
              ]}
            >
              <View pointerEvents="none" style={styles.circleSurfaceClip}>
                <Image
                  source={require('../../assets/circle-glass-dark.png')}
                  resizeMode="stretch"
                  style={StyleSheet.absoluteFill}
                />
              </View>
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
                styles.circleButtonRose,
                pressed && styles.controlPressed,
              ]}
            >
              <View pointerEvents="none" style={styles.circleSurfaceClip}>
                <Image
                  source={require('../../assets/circle-glass-rose.png')}
                  resizeMode="stretch"
                  style={StyleSheet.absoluteFill}
                />
              </View>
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
                  ? 'Clear backed-up photos'
                  : 'Clear backed-up photos, or hold for 5 seconds to delete all cached photos'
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
              <View pointerEvents="none" style={styles.pillSurfaceClip}>
                <Image
                  source={require('../../assets/pill-glass-clear-base.png')}
                  resizeMode="stretch"
                  style={StyleSheet.absoluteFill}
                />

                {/* Red 3D liquid capsule sweep for 5s hold-to-force-erase */}
                <Animated.View
                  style={[
                    styles.redLiquidCapsuleWrap,
                    { width: dockWidth },
                    redLiquidAnimatedStyle,
                  ]}
                >
                  <Image
                    source={require('../../assets/pill-glass-clear-red-liquid.png')}
                    resizeMode="stretch"
                    style={StyleSheet.absoluteFill}
                  />
                </Animated.View>
              </View>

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

      {previewPhoto && (() => {
        const previewStatusIcon = getStatusIcon(previewPhoto.status);
        const previewStatusText = getPreviewStatusLabel(previewPhoto.status);
        const showDeleteProgress =
          previewPhoto.status === 'SERVER_VERIFIED' &&
          settings.cacheRetentionMinutes > 0;
        const showKeptBadge =
          previewPhoto.status === 'SERVER_VERIFIED' &&
          settings.cacheRetentionMinutes === 0;
        const exactDeleteTimeText = showDeleteProgress
          ? formatExactDeleteTime(
              (previewPhoto.verifiedAt ?? previewPhoto.updatedAt) +
                settings.cacheRetentionMinutes * 60_000,
              nowMs
            )
          : null;
        const unbackedDeleteNote =
          previewPhoto.status !== 'SERVER_VERIFIED'
            ? isServerConnected
              ? 'Not backed up yet, so it cannot be deleted automatically.'
              : 'Not connected to the server and not backed up yet, so it cannot be deleted automatically.'
            : null;
        const previewSizeBytes =
          getFileSize(previewPhoto.localUri) || previewPhoto.sizeBytes;
        const previewDateText = new Date(previewPhoto.createdAt).toLocaleString(
          undefined,
          {
            month: 'short',
            day: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
          }
        );

        return (
          <View style={[StyleSheet.absoluteFill, styles.previewOverlay]}>
            <View
              style={[
                styles.previewTopBar,
                {
                  paddingTop: insets.top + spacing.gutterMd,
                  paddingHorizontal: spacing.pageMargin,
                },
              ]}
            >
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Close photo preview"
                onPress={() => setPreviewPhotoId(null)}
                style={({ pressed }) => [
                  styles.circleButton,
                  styles.circleButtonDark,
                  pressed && styles.controlPressed,
                ]}
              >
                <View pointerEvents="none" style={styles.circleSurfaceClip}>
                  <Image
                    source={require('../../assets/circle-glass-dark.png')}
                    resizeMode="stretch"
                    style={StyleSheet.absoluteFill}
                  />
                </View>
                <Ionicons
                  name="close"
                  size={21}
                  color={brandColors.glassWhite}
                  style={styles.foregroundIcon}
                />
              </Pressable>

              <View style={styles.previewBadgeGroup}>
                <View style={styles.previewStatusPill}>
                  <Ionicons
                    name={previewStatusIcon.icon}
                    size={15}
                    color={previewStatusIcon.color}
                  />
                  <Text style={styles.previewBadgeText}>{previewStatusText}</Text>
                </View>
                {showKeptBadge && (
                  <View style={styles.previewRetentionPill}>
                    <Ionicons
                      name="time-outline"
                      size={14}
                      color={brandColors.syncSage}
                    />
                    <Text style={styles.previewRetentionText}>Kept</Text>
                  </View>
                )}
              </View>
            </View>

            <View
              ref={previewDissolveRef}
              collapsable={false}
              style={[
                styles.previewImageStage,
                { opacity: isPreviewDissolving ? 0 : 1 },
              ]}
            >
              <Image
                source={{ uri: previewPhoto.localUri }}
                resizeMode="contain"
                fadeDuration={0}
                style={styles.previewImage}
              />
            </View>

            <View
              style={[
                styles.previewBottomBar,
                {
                  paddingBottom: insets.bottom + spacing.gutterLg,
                  paddingHorizontal: spacing.pageMargin,
                },
              ]}
            >
              <Text style={[typography.monoSm, tabularNumsStyle, styles.previewMetaText]}>
                {formatBytes(previewSizeBytes)} · {previewDateText}
              </Text>

              <View style={styles.previewActionRow}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Share photo"
                  disabled={isActionBusy || isClearing}
                  onPress={() => {
                    void sharePhotosList([previewPhoto]);
                  }}
                  style={({ pressed }) => [
                    styles.previewActionPill,
                    pressed && !isActionBusy && !isClearing && styles.controlPressed,
                  ]}
                >
                  <Image
                    source={require('../../assets/pill-glass-done-base.png')}
                    resizeMode="stretch"
                    pointerEvents="none"
                    style={[StyleSheet.absoluteFill, styles.previewPillBgImage]}
                  />
                  <View style={styles.clearPillContent}>
                    <Ionicons
                      name="share-social-outline"
                      size={18}
                      color={brandColors.glassWhite}
                    />
                    <Text style={[typography.labelLg, { color: brandColors.glassWhite }]}>
                      Share
                    </Text>
                  </View>
                </Pressable>

                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Delete local photo"
                  disabled={isActionBusy || isClearing}
                  onLayout={handlePreviewDeleteLayout}
                  onPress={() => {
                    confirmDeletePhotos(
                      [previewPhoto],
                      () => {
                        setPreviewPhotoId(null);
                      },
                      () =>
                        dissolveTargets(
                          [{ id: previewPhoto.id, node: previewDissolveRef.current }],
                          {
                            duration: 820,
                          },
                          () => {
                            setIsPreviewDissolving(true);
                          }
                        )
                    );
                  }}
                  style={({ pressed }) => [
                    styles.previewActionPill,
                    pressed && !isActionBusy && !isClearing && styles.controlPressed,
                  ]}
                >
                  <Image
                    source={require('../../assets/pill-glass-cancel.png')}
                    resizeMode="stretch"
                    pointerEvents="none"
                    style={[StyleSheet.absoluteFill, styles.previewPillBgImage]}
                  />
                  {showDeleteProgress && previewDeletePillWidth > 0 && (
                    <Animated.View
                      pointerEvents="none"
                      style={[
                        styles.previewDeleteLiquidWrap,
                        { width: previewDeletePillWidth },
                        previewDeleteLiquidAnimatedStyle,
                      ]}
                    >
                      <Image
                        source={require('../../assets/pill-glass-clear-red-liquid.png')}
                        resizeMode="stretch"
                        style={styles.previewPillBgImage}
                      />
                    </Animated.View>
                  )}
                  {exactDeleteTimeText ? (
                    <View style={styles.previewDeleteContent}>
                      <Text
                        numberOfLines={1}
                        adjustsFontSizeToFit
                        minimumFontScale={0.82}
                        style={[
                          typography.labelLg,
                          styles.previewDeleteTimeText,
                          tabularNumsStyle,
                        ]}
                      >
                        Deletes at {exactDeleteTimeText}
                      </Text>
                    </View>
                  ) : (
                    <View style={styles.clearPillContent}>
                      <Ionicons
                        name="trash-outline"
                        size={18}
                        color={CANCEL_ROSE}
                      />
                      <Text style={[typography.labelLg, { color: CANCEL_ROSE }]}>
                        Delete
                      </Text>
                    </View>
                  )}
                </Pressable>
              </View>

              {unbackedDeleteNote && (
                <Text style={[typography.bodySm, styles.previewDeleteNote]}>
                  {unbackedDeleteNote}
                </Text>
              )}
            </View>
          </View>
        );
      })()}

      {thanosOverlay}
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
  timelineHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.gutterSm,
    marginBottom: 2,
  },
  timelineHeaderSpacing: {
    marginTop: spacing.gutterSm,
  },
  timelineDottedRule: {
    flex: 1,
    height: 1,
    borderBottomWidth: 1,
    borderStyle: 'dotted',
    opacity: 0.45,
  },
  gridRow: {
    flexDirection: 'row',
    gap: GRID_GAP,
  },
  tile: {
    aspectRatio: 0.75,
    borderRadius: radii.sm,
    overflow: 'hidden',
    position: 'relative',
  },
  rollingCountRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  rollingCountSlot: {
    overflow: 'hidden',
    position: 'relative',
    justifyContent: 'center',
  },
  rollingCountAbsolute: {
    position: 'absolute',
    left: 0,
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
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.gutterXl,
    paddingBottom: 80,
  },
  emptyDescription: {
    textAlign: 'center',
    marginTop: spacing.gutterSm,
    maxWidth: 280,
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
    borderWidth: 1,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  circleButtonDark: {
    borderColor: 'rgba(224, 232, 242, 0.30)',
  },
  circleButtonRose: {
    borderColor: 'rgba(229, 161, 161, 0.44)',
  },
  circleSurfaceClip: {
    ...StyleSheet.absoluteFill,
    borderRadius: CIRCLE_SIZE / 2,
    overflow: 'hidden',
  },
  centerClearWrap: {
    height: DOCK_HEIGHT,
    zIndex: 2,
  },
  centerClearPill: {
    width: '100%',
    height: DOCK_HEIGHT,
    borderRadius: DOCK_RADIUS,
    borderWidth: 1,
    borderColor: 'rgba(224, 232, 242, 0.30)',
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  pillSurfaceClip: {
    ...StyleSheet.absoluteFill,
    borderRadius: DOCK_RADIUS,
    overflow: 'hidden',
  },
  redLiquidCapsuleWrap: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    borderRadius: DOCK_RADIUS,
    borderWidth: 1,
    borderColor: 'rgba(245, 178, 186, 0.45)',
    overflow: 'hidden',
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
  retentionBadge: {
    position: 'absolute',
    left: 6,
    bottom: 6,
  },
  retentionBadgeText: {
    color: brandColors.glassWhite,
    fontSize: 10,
    fontWeight: '600',
    lineHeight: 13,
    textShadowColor: 'rgba(0, 0, 0, 0.92)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 4,
  },
  previewOverlay: {
    backgroundColor: 'rgba(6, 9, 13, 0.96)',
    zIndex: 50,
    justifyContent: 'space-between',
  },
  previewTopBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.gutterMd,
  },
  previewBadgeGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.gutterXs,
    flexShrink: 1,
  },
  previewStatusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: radii.full,
    backgroundColor: 'rgba(255, 255, 255, 0.10)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.16)',
  },
  previewBadgeText: {
    color: brandColors.glassWhite,
    fontSize: 12,
    fontWeight: '600',
  },
  previewRetentionPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: radii.full,
    backgroundColor: 'rgba(78, 159, 118, 0.16)',
    borderWidth: 1,
    borderColor: 'rgba(137, 196, 165, 0.34)',
  },
  previewRetentionText: {
    color: brandColors.syncSage,
    fontSize: 12,
    fontWeight: '600',
  },
  previewImageStage: {
    flex: 1,
    paddingVertical: spacing.gutterMd,
    paddingHorizontal: spacing.gutterXs,
  },
  previewImage: {
    width: '100%',
    height: '100%',
  },
  previewBottomBar: {
    alignItems: 'center',
    gap: spacing.gutterMd,
  },
  previewMetaText: {
    color: 'rgba(224, 232, 242, 0.78)',
    textAlign: 'center',
  },
  previewActionRow: {
    flexDirection: 'row',
    width: '100%',
    maxWidth: 340,
    gap: spacing.gutterMd,
  },
  previewActionPill: {
    flex: 1,
    height: DOCK_HEIGHT,
    borderRadius: DOCK_RADIUS,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  previewPillBgImage: {
    width: '100%',
    height: '100%',
  },
  previewDeleteLiquidWrap: {
    position: 'absolute',
    left: 0,
    top: 0,
    height: DOCK_HEIGHT,
    borderRadius: DOCK_RADIUS,
    overflow: 'hidden',
  },
  previewDeleteContent: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 10,
    zIndex: 2,
  },
  previewDeleteTimeText: {
    color: '#FFE4E6',
    fontSize: 13,
    textAlign: 'center',
    textShadowColor: 'rgba(0, 0, 0, 0.55)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 3,
  },
  previewDeleteNote: {
    color: 'rgba(229, 161, 161, 0.88)',
    textAlign: 'center',
    maxWidth: 340,
  },
});
