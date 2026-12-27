import React, { useCallback, useMemo, useRef, useState } from 'react';
import {
  FlatList,
  Image,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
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

const GRID_GAP = 8;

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
        color: '#E5A1A1',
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
  const { settings, cachedPhotos, refreshAll, clearVerifiedCache } = useAppState();
  const theme = getTheme(settings.theme);

  const tileWidth = useMemo(
    () => Math.floor((windowWidth - spacing.pageMargin * 2 - GRID_GAP * 2) / 3),
    [windowWidth]
  );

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
    const statusIcon = getStatusIcon(item.status);

    return (
      <View
        style={[
          styles.tile,
          {
            width: tileWidth,
            borderColor: theme.specularBorder,
            backgroundColor: theme.surfaceContainer,
          },
        ]}
      >
        <Image source={{ uri: item.localUri }} style={StyleSheet.absoluteFill} resizeMode="cover" />
        <View pointerEvents="none" style={styles.statusIconWrap}>
          <Ionicons
            name={statusIcon.icon}
            size={16}
            color={statusIcon.color}
            style={styles.statusIconShadow}
          />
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
    aspectRatio: 0.75,
    borderRadius: radii.sm,
    overflow: 'hidden',
    borderWidth: 0.75,
    position: 'relative',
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
  clearButton: {
    width: '100%',
    maxWidth: 320,
    alignSelf: 'center',
    height: 50,
  },
});
