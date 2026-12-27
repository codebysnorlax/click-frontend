import React, { useCallback, useMemo, useRef, useState } from 'react';
import {
  Dimensions,
  FlatList,
  Image,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AmbientCanvas } from '../components/AmbientCanvas';
import { GlassButton } from '../components/GlassButton';
import { GlassCard } from '../components/GlassCard';
import { useAppState } from '../context/AppStateContext';
import { formatBytes, getFileSize, tempFileExists } from '../services/storageService';
import {
  brandColors,
  getTheme,
  radii,
  spacing,
  tabularNumsStyle,
  typography,
} from '../theme/tokens';
import type { PhotoLifecycleState, QueuedPhotoRecord, RootStackParamList } from '../types/click';

type Props = NativeStackScreenProps<RootStackParamList, 'TempCacheGrid'>;

const SCREEN_WIDTH = Dimensions.get('window').width;
const GRID_GAP = 8;
const TILE_WIDTH = Math.floor((SCREEN_WIDTH - spacing.pageMargin * 2 - GRID_GAP * 2) / 3);

function getBadgeStyle(status: PhotoLifecycleState): {
  label: string;
  dotColor: string;
  icon: keyof typeof Ionicons.glyphMap;
} {
  switch (status) {
    case 'UPLOADING':
      return {
        label: 'UPLOADING',
        dotColor: brandColors.infoBlue,
        icon: 'cloud-upload-outline',
      };
    case 'FAILED':
      return {
        label: 'FAILED',
        dotColor: brandColors.cancelMuted,
        icon: 'cloud-offline-outline',
      };
    case 'SERVER_VERIFIED':
      return {
        label: 'SERVER_VERIFIED',
        dotColor: brandColors.syncSage,
        icon: 'cloud-done-outline',
      };
    case 'QUEUED':
    default:
      return {
        label: 'QUEUED',
        dotColor: brandColors.infoBlue,
        icon: 'cloud-outline',
      };
  }
}

export const TempCacheGridScreen: React.FC<Props> = ({ navigation }) => {
  const insets = useSafeAreaInsets();
  const blurTargetRef = useRef<React.ComponentRef<typeof View> | null>(null);
  const { settings, cachedPhotos, refreshAll, clearVerifiedCache } = useAppState();
  const theme = getTheme(settings.theme);

  const [isClearing, setIsClearing] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  useFocusEffect(
    useCallback(() => {
      setNotice(null);
      void refreshAll();
    }, [refreshAll])
  );

  // Only render real click_temp/ files tracked in SQLite
  const realPhotos = useMemo(
    () => cachedPhotos.filter((item) => tempFileExists(item.localUri)),
    [cachedPhotos]
  );

  const totalBytes = useMemo(
    () =>
      realPhotos.reduce((acc, item) => {
        const size = getFileSize(item.localUri) || item.sizeBytes;
        return acc + size;
      }, 0),
    [realPhotos]
  );

  const handleClear = async () => {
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
  };

  const renderTile = ({ item }: { item: QueuedPhotoRecord }) => {
    const badge = getBadgeStyle(item.status);
    const actualSize = getFileSize(item.localUri) || item.sizeBytes;

    return (
      <View
        style={[
          styles.tile,
          {
            width: TILE_WIDTH,
            borderColor: theme.specularBorder,
            backgroundColor: theme.surfaceContainer,
          },
        ]}
      >
        <Image source={{ uri: item.localUri }} style={StyleSheet.absoluteFill} resizeMode="cover" />

        <View style={styles.tileScrimTop}>
          <View style={styles.badgePill}>
            <View style={[styles.badgeDot, { backgroundColor: badge.dotColor }]} />
            <Text style={styles.badgeText} numberOfLines={1}>
              {badge.label}
            </Text>
          </View>
        </View>

        <View style={styles.tileScrimBottom}>
          <Text style={[styles.sizeText, tabularNumsStyle]} numberOfLines={1}>
            {formatBytes(actualSize)}
          </Text>
          <Ionicons name={badge.icon} size={15} color="#FFFFFF" />
        </View>
      </View>
    );
  };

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
                accessibilityLabel="Back"
                onPress={() => navigation.goBack()}
                hitSlop={10}
                style={({ pressed }) => [styles.backButton, pressed && { opacity: 0.65 }]}
              >
                <Ionicons name="arrow-back" size={22} color={theme.onSurface} />
              </Pressable>
              <Text style={[typography.headlineLgMobile, { color: theme.onSurface }]}>
                Cache
              </Text>
            </View>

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
            Removes from this device only, server backups stay safe
          </Text>
        </View>

        {/* Grid or Empty State */}
        {realPhotos.length === 0 ? (
          <View style={styles.emptyContainer}>
            <GlassCard
              themeMode={settings.theme}
              blurTarget={blurTargetRef}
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
              <Text style={[typography.titleMd, { color: theme.onSurface, textAlign: 'center' }]}>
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
                Accepted photos remain safely in Click&apos;s private cache until your server returns SERVER_VERIFIED confirmation.
              </Text>
            </GlassCard>
          </View>
        ) : (
          <FlatList
            data={realPhotos}
            keyExtractor={(item) => item.id}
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

      {/* Bottom Notice & Guarded Clear Button */}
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
        {notice && (
          <GlassCard
            themeMode={settings.theme}
            blurTarget={blurTargetRef}
            variant="modal"
            borderRadius={radii.md}
            style={styles.noticeCard}
            contentStyle={styles.noticeContent}
          >
            <Text style={[typography.bodySm, { color: theme.onSurface, textAlign: 'center' }]}>
              {notice}
            </Text>
          </GlassCard>
        )}

        <GlassButton
          themeMode={settings.theme}
          blurTarget={blurTargetRef}
          title="Clear"
          loading={isClearing}
          disabled={realPhotos.length === 0}
          leftIcon={<Ionicons name="trash-outline" size={17} color={theme.onSurface} />}
          onPress={() => {
            void handleClear();
          }}
          style={styles.clearButton}
        />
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
    aspectRatio: 0.78,
    borderRadius: radii.default,
    overflow: 'hidden',
    borderWidth: 1,
    justifyContent: 'space-between',
  },
  tileScrimTop: {
    padding: 6,
    alignItems: 'flex-start',
  },
  badgePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 6,
    paddingVertical: 3,
    borderRadius: radii.full,
    backgroundColor: 'rgba(10, 13, 18, 0.72)',
  },
  badgeDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  badgeText: {
    fontSize: 9,
    fontWeight: '600',
    color: '#EDF1F5',
    letterSpacing: 0.2,
  },
  tileScrimBottom: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 8,
    paddingVertical: 6,
    backgroundColor: 'rgba(10, 13, 18, 0.54)',
  },
  sizeText: {
    fontSize: 10,
    fontWeight: '600',
    color: '#FFFFFF',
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
  },
  noticeContent: {
    paddingHorizontal: spacing.gutterMd,
    paddingVertical: spacing.gutterSm,
  },
  clearButton: {
    width: '100%',
    height: 50,
  },
});
