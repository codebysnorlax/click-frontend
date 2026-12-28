import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { AppState } from 'react-native';
import * as Device from 'expo-device';
import * as Network from 'expo-network';
import {
  deletePhotoRecord,
  getCachedPhotos,
  getClearablePhotos,
  getSettings,
  getSyncStats,
  initDatabase,
  insertPhoto,
  updateSettings,
} from '../db/database';
import {
  clearDeviceToken,
  getCustomHeaders,
  getDeviceMe,
  normalizeServerUrl,
  pairDevice,
  rotateDeviceToken,
  setCustomHeaders,
} from '../services/apiClient';
import {
  computeSha256,
  deleteTempFile,
  ensureTempDirectory,
  getFileSize,
  getStorageStats,
  saveToDeviceGalleryIfEnabled,
} from '../services/storageService';
import { syncScheduler } from '../services/syncScheduler';
import type { StatusDotState } from '../components/StatusDot';
import type {
  AppSettings,
  CustomHeader,
  QueuedPhotoRecord,
  StorageStats,
  SyncStats,
} from '../types/click';

const INITIAL_SETTINGS: AppSettings = {
  theme: 'dark',
  serverUrl: '',
  fallbackServerUrl: '',
  serverId: '',
  serverVersion: '',
  serverApiVersion: '',
  deviceId: '',
  deviceName: Device.deviceName || Device.modelName || 'Android Device',
  isPaired: false,
  isRegistered: false,
  allowWifi: true,
  allowMobileData: true,
  autoSync: true,
  saveToGallery: false,
  uploadTimeoutSeconds: 60,
  mirrorFrontCamera: true,
  rememberCameraPrefs: true,
  savedAspectRatio: '3:4',
  savedGrid: 'off',
  hapticShutter: true,
  lastSyncedAt: null,
  lastServerConnectionAt: null,
  lastConnectionStatus: 'Not Connected',
  lastConnectionError: null,
  uploadedCount: 0,
};

const INITIAL_SYNC_STATS: SyncStats = {
  waitingCount: 0,
  uploadingCount: 0,
  uploadedCount: 0,
  failedCount: 0,
  lastSyncedAt: null,
  lastServerConnectionAt: null,
};

const INITIAL_STORAGE_STATS: StorageStats = {
  tempPhotoCount: 0,
  tempTotalBytes: 0,
  availableDiskBytes: 0,
};

export interface AcceptedTempCapture {
  id: string;
  fileName: string;
  localUri: string;
  sizeBytes: number;
}

interface AppStateContextValue {
  isHydrated: boolean;
  settings: AppSettings;
  customHeaders: CustomHeader[];
  syncStats: SyncStats;
  storageStats: StorageStats;
  cachedPhotos: QueuedPhotoRecord[];
  statusDotState: StatusDotState;
  statusSummaryText: string;
  isTestingConnection: boolean;
  isPairing: boolean;
  isRotatingToken: boolean;
  refreshAll: () => Promise<void>;
  toggleTheme: () => Promise<void>;
  updateAppSettings: (partial: Partial<AppSettings>) => Promise<void>;
  saveCustomHeaders: (headers: CustomHeader[]) => Promise<CustomHeader[]>;
  saveServerUrl: (rawServerUrl: string) => Promise<void>;
  testServerConnection: () => Promise<{ ok: boolean; message: string }>;
  pairWithServer: (
    serverUrl: string,
    pairingCode: string,
    deviceName: string,
    qrFallbackUrl?: string
  ) => Promise<{ ok: boolean; error?: string }>;
  rotateToken: () => Promise<{ ok: boolean; message: string }>;
  acceptCapturedPhoto: (capture: AcceptedTempCapture) => Promise<{ galleryError?: string }>;
  clearVerifiedCache: () => Promise<{ clearedCount: number; protectedCount: number }>;
  deleteSelectedCachedPhotos: (
    ids: string[]
  ) => Promise<{ deletedCount: number; unsyncedDeletedCount: number }>;
  forceClearAllCache: () => Promise<{ deletedCount: number; unsyncedDeletedCount: number }>;
}

const AppStateContext = createContext<AppStateContextValue | null>(null);

export const AppStateProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [isHydrated, setIsHydrated] = useState(false);
  const [settings, setSettings] = useState<AppSettings>(INITIAL_SETTINGS);
  const [customHeaders, setCustomHeadersState] = useState<CustomHeader[]>([]);
  const [syncStats, setSyncStats] = useState<SyncStats>(INITIAL_SYNC_STATS);
  const [storageStats, setStorageStats] = useState<StorageStats>(INITIAL_STORAGE_STATS);
  const [cachedPhotos, setCachedPhotos] = useState<QueuedPhotoRecord[]>([]);
  const [isTestingConnection, setIsTestingConnection] = useState(false);
  const [isPairing, setIsPairing] = useState(false);
  const [isRotatingToken, setIsRotatingToken] = useState(false);

  const refreshAll = useCallback(async () => {
    const [nextSettings, nextCustomHeaders, nextSyncStats, nextCached] = await Promise.all([
      getSettings(),
      getCustomHeaders(),
      getSyncStats(),
      getCachedPhotos(),
    ]);
    const nextStorage = getStorageStats();
    setSettings(nextSettings);
    setCustomHeadersState(nextCustomHeaders);
    setSyncStats(nextSyncStats);
    setStorageStats(nextStorage);
    setCachedPhotos(nextCached);
  }, []);

  useEffect(() => {
    let active = true;

    (async () => {
      try {
        ensureTempDirectory();
        await initDatabase();
        if (!active) return;
        await refreshAll();
        if (!active) return;
        void syncScheduler.enqueueSync();
      } finally {
        if (active) {
          setIsHydrated(true);
        }
      }
    })();

    const unsubscribeSync = syncScheduler.subscribe(() => {
      void refreshAll();
    });

    const appStateSub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        void refreshAll().then(() => syncScheduler.enqueueSync());
      }
    });

    const networkSub = Network.addNetworkStateListener((netState) => {
      if (netState.isConnected) {
        void refreshAll().then(() => syncScheduler.enqueueSync());
      }
    });

    return () => {
      active = false;
      unsubscribeSync();
      appStateSub.remove();
      networkSub.remove();
    };
  }, [refreshAll]);

  const toggleTheme = useCallback(async () => {
    const nextTheme = settings.theme === 'dark' ? 'light' : 'dark';
    const updated = await updateSettings({ theme: nextTheme });
    setSettings(updated);
  }, [settings.theme]);

  const updateAppSettings = useCallback(
    async (partial: Partial<AppSettings>) => {
      const updated = await updateSettings(partial);
      setSettings(updated);
      const nextSyncStats = await getSyncStats();
      setSyncStats(nextSyncStats);
    },
    []
  );

  const saveCustomHeaders = useCallback(
    async (headers: CustomHeader[]): Promise<CustomHeader[]> => {
      const saved = await setCustomHeaders(headers);
      setCustomHeadersState(saved);
      return saved;
    },
    []
  );

  const saveServerUrl = useCallback(
    async (rawServerUrl: string) => {
      const trimmed = rawServerUrl.trim().replace(/\/+$/, '');
      const current = await getSettings();
      const previousNormalized = normalizeServerUrl(current.serverUrl);
      const nextNormalized = normalizeServerUrl(trimmed);
      const hostChanged = !trimmed || previousNormalized !== nextNormalized;

      if (hostChanged) {
        await clearDeviceToken();
        await updateSettings({
          serverUrl: trimmed,
          serverId: '',
          serverVersion: '',
          serverApiVersion: '',
          deviceId: '',
          isPaired: false,
          isRegistered: false,
          lastConnectionStatus: 'Not Connected',
          lastConnectionError: trimmed ? null : 'Enter a server URL to connect.',
        });
      } else {
        await updateSettings({
          serverUrl: trimmed,
          lastConnectionStatus: 'Not Connected',
          lastConnectionError: null,
        });
      }

      await refreshAll();
    },
    [refreshAll]
  );

  const testServerConnection = useCallback(async (): Promise<{ ok: boolean; message: string }> => {
    setIsTestingConnection(true);
    try {
      const current = await getSettings();
      const normalized = normalizeServerUrl(current.serverUrl);
      if (!normalized) {
        const message = 'Enter a server URL to connect.';
        await updateSettings({
          lastConnectionStatus: 'Not Connected',
          lastConnectionError: message,
        });
        await refreshAll();
        return { ok: false, message };
      }

      const res = await getDeviceMe(normalized, current.fallbackServerUrl);
      if (!res.ok) {
        await updateSettings({
          lastConnectionStatus: 'Not Connected',
          lastConnectionError: res.error,
        });
        await refreshAll();
        return { ok: false, message: res.error };
      }

      const now = Date.now();
      await updateSettings({
        serverId: res.data.serverId || current.serverId,
        serverVersion: res.data.serverVersion ?? current.serverVersion,
        serverApiVersion: res.data.apiVersion ?? current.serverApiVersion,
        deviceId: res.data.deviceId || current.deviceId,
        deviceName: res.data.deviceName || current.deviceName,
        isPaired: true,
        isRegistered: res.data.registered,
        lastConnectionStatus: 'Connected',
        lastConnectionError: null,
        lastServerConnectionAt: now,
      });
      await refreshAll();
      return { ok: true, message: 'Connected to server.' };
    } finally {
      setIsTestingConnection(false);
    }
  }, [refreshAll]);

  const pairWithServer = useCallback(
    async (
      serverUrl: string,
      pairingCode: string,
      deviceName: string,
      qrFallbackUrl?: string
    ): Promise<{ ok: boolean; error?: string }> => {
      setIsPairing(true);
      try {
        const res = await pairDevice({ serverUrl, pairingCode, deviceName });
        if (!res.ok) {
          await updateSettings({
            lastConnectionStatus: 'Not Connected',
            lastConnectionError: res.error,
          });
          await refreshAll();
          return { ok: false, error: res.error };
        }

        const current = await getSettings();
        const normalizedUrl = normalizeServerUrl(serverUrl) ?? serverUrl.trim();
        const normalizedFallback = qrFallbackUrl
          ? normalizeServerUrl(qrFallbackUrl)
          : null;
        const shouldSaveFallback =
          !current.fallbackServerUrl &&
          Boolean(normalizedFallback) &&
          normalizedFallback !== normalizedUrl;

        const now = Date.now();
        await updateSettings({
          serverUrl: normalizedUrl,
          ...(shouldSaveFallback && normalizedFallback
            ? { fallbackServerUrl: normalizedFallback }
            : {}),
          serverId: res.data.serverId,
          serverVersion: res.data.serverVersion ?? '',
          serverApiVersion: res.data.apiVersion ?? '',
          deviceId: res.data.deviceId,
          deviceName: deviceName.trim() || current.deviceName || settings.deviceName,
          isPaired: true,
          isRegistered: true,
          lastConnectionStatus: 'Connected',
          lastConnectionError: null,
          lastServerConnectionAt: now,
        });
        await refreshAll();
        void syncScheduler.enqueueSync();
        return { ok: true };
      } finally {
        setIsPairing(false);
      }
    },
    [refreshAll, settings.deviceName]
  );

  const rotateToken = useCallback(async (): Promise<{ ok: boolean; message: string }> => {
    setIsRotatingToken(true);
    try {
      const current = await getSettings();
      const res = await rotateDeviceToken(current.serverUrl, current.fallbackServerUrl);
      if (!res.ok) {
        await updateSettings({
          lastConnectionStatus: 'Not Connected',
          lastConnectionError: res.error,
        });
        await refreshAll();
        return { ok: false, message: res.error };
      }

      const now = Date.now();
      await updateSettings({
        lastConnectionStatus: 'Connected',
        lastConnectionError: null,
        lastServerConnectionAt: now,
      });
      await refreshAll();
      return { ok: true, message: 'Device token rotated.' };
    } finally {
      setIsRotatingToken(false);
    }
  }, [refreshAll]);

  const acceptCapturedPhoto = useCallback(
    async (capture: AcceptedTempCapture): Promise<{ galleryError?: string }> => {
      const [sha256, currentSettings] = await Promise.all([
        computeSha256(capture.localUri),
        getSettings(),
      ]);
      const actualSize = getFileSize(capture.localUri) || capture.sizeBytes;
      const now = Date.now();

      await insertPhoto({
        id: capture.id,
        localUri: capture.localUri,
        fileName: capture.fileName,
        sizeBytes: actualSize,
        sha256,
        status: 'QUEUED',
        serverUploadId: null,
        errorMessage: null,
        retryCount: 0,
        createdAt: now,
        updatedAt: now,
      });

      let galleryError: string | undefined;
      if (currentSettings.saveToGallery) {
        const galleryRes = await saveToDeviceGalleryIfEnabled(capture.localUri, true);
        if (!galleryRes.saved && galleryRes.error) {
          galleryError = galleryRes.error;
        }
      }

      await refreshAll();
      void syncScheduler.enqueueSync();
      return { galleryError };
    },
    [refreshAll]
  );

  const clearVerifiedCache = useCallback(async (): Promise<{
    clearedCount: number;
    protectedCount: number;
  }> => {
    const clearable = await getClearablePhotos();
    let clearedCount = 0;

    for (const item of clearable) {
      deleteTempFile(item.localUri);
      await deletePhotoRecord(item.id);
      clearedCount += 1;
    }

    const remaining = await getCachedPhotos();
    const protectedCount = remaining.filter(
      (item) =>
        item.status === 'QUEUED' ||
        item.status === 'UPLOADING' ||
        item.status === 'FAILED'
    ).length;

    await refreshAll();
    return { clearedCount, protectedCount };
  }, [refreshAll]);

  const removeCacheRecords = useCallback(
    async (
      records: QueuedPhotoRecord[]
    ): Promise<{ deletedCount: number; unsyncedDeletedCount: number }> => {
      let deletedCount = 0;
      let unsyncedDeletedCount = 0;

      for (const record of records) {
        if (record.status !== 'SERVER_VERIFIED' && record.status !== 'COMPLETED') {
          unsyncedDeletedCount += 1;
        }
        deleteTempFile(record.localUri);
        await deletePhotoRecord(record.id);
        deletedCount += 1;
      }

      await refreshAll();
      return { deletedCount, unsyncedDeletedCount };
    },
    [refreshAll]
  );

  const deleteSelectedCachedPhotos = useCallback(
    async (
      ids: string[]
    ): Promise<{ deletedCount: number; unsyncedDeletedCount: number }> => {
      if (ids.length === 0) {
        return { deletedCount: 0, unsyncedDeletedCount: 0 };
      }
      const idSet = new Set(ids);
      const cached = await getCachedPhotos();
      const targets = cached.filter((record) => idSet.has(record.id));
      return removeCacheRecords(targets);
    },
    [removeCacheRecords]
  );

  const forceClearAllCache = useCallback(async (): Promise<{
    deletedCount: number;
    unsyncedDeletedCount: number;
  }> => {
    const allCached = await getCachedPhotos();
    return removeCacheRecords(allCached);
  }, [removeCacheRecords]);

  const { statusDotState, statusSummaryText } = useMemo<{
    statusDotState: StatusDotState;
    statusSummaryText: string;
  }>(() => {
    const pendingTotal =
      syncStats.waitingCount + syncStats.uploadingCount + syncStats.failedCount;
    const hasServerUrl = Boolean(normalizeServerUrl(settings.serverUrl));
    const isConnected =
      settings.isPaired &&
      hasServerUrl &&
      settings.lastConnectionStatus === 'Connected';
    const photoLabel = (count: number) => `${count} ${count === 1 ? 'photo' : 'photos'}`;

    if (pendingTotal > 0) {
      if (!hasServerUrl) {
        return {
          statusDotState: 'blue',
          statusSummaryText: `No server set. ${photoLabel(pendingTotal)} waiting to upload.`,
        };
      }
      if (!settings.isPaired) {
        return {
          statusDotState: 'blue',
          statusSummaryText: `Device not paired. ${photoLabel(pendingTotal)} waiting to upload.`,
        };
      }
      if (!isConnected) {
        if (syncStats.failedCount > 0) {
          const waitingPart =
            syncStats.waitingCount > 0 ? `, ${syncStats.waitingCount} waiting` : '';
          return {
            statusDotState: 'blue',
            statusSummaryText: `Server unreachable. ${syncStats.failedCount} failed${waitingPart}.`,
          };
        }
        return {
          statusDotState: 'blue',
          statusSummaryText: `Server unreachable. ${photoLabel(pendingTotal)} waiting to upload.`,
        };
      }
      if (syncStats.uploadingCount > 0) {
        const extras: string[] = [];
        if (syncStats.waitingCount > 0) {
          extras.push(`${syncStats.waitingCount} waiting`);
        }
        if (syncStats.failedCount > 0) {
          extras.push(`${syncStats.failedCount} failed`);
        }
        const suffix = extras.length > 0 ? `, ${extras.join(', ')}` : '';
        return {
          statusDotState: 'blue',
          statusSummaryText: `Uploading ${photoLabel(syncStats.uploadingCount)}${suffix}.`,
        };
      }
      if (syncStats.failedCount > 0) {
        const uploadWord = syncStats.failedCount === 1 ? 'upload' : 'uploads';
        const waitingPart =
          syncStats.waitingCount > 0 ? `, ${syncStats.waitingCount} waiting` : '';
        const retryNote = settings.autoSync
          ? 'Will retry automatically.'
          : 'Auto-sync is off.';
        return {
          statusDotState: 'blue',
          statusSummaryText: `${syncStats.failedCount} ${uploadWord} failed${waitingPart}. ${retryNote}`,
        };
      }
      return {
        statusDotState: 'blue',
        statusSummaryText: settings.autoSync
          ? `${photoLabel(pendingTotal)} waiting to upload.`
          : `${photoLabel(pendingTotal)} waiting. Auto-sync is off.`,
      };
    }

    if (!hasServerUrl) {
      return {
        statusDotState: 'red',
        statusSummaryText: 'Not connected. Add a server in Settings.',
      };
    }

    if (!settings.isPaired) {
      return {
        statusDotState: 'red',
        statusSummaryText: 'Not connected. Pair this device in Settings.',
      };
    }

    if (!isConnected) {
      return {
        statusDotState: 'red',
        statusSummaryText:
          settings.lastConnectionError || "Can't reach the server. Check your connection.",
      };
    }

    return {
      statusDotState: 'green',
      statusSummaryText: 'Connected. All photos backed up.',
    };
  }, [
    settings.autoSync,
    settings.isPaired,
    settings.lastConnectionError,
    settings.lastConnectionStatus,
    settings.serverUrl,
    syncStats.failedCount,
    syncStats.uploadingCount,
    syncStats.waitingCount,
  ]);

  const value = useMemo<AppStateContextValue>(
    () => ({
      isHydrated,
      settings,
      customHeaders,
      syncStats,
      storageStats,
      cachedPhotos,
      statusDotState,
      statusSummaryText,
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
      acceptCapturedPhoto,
      clearVerifiedCache,
      deleteSelectedCachedPhotos,
      forceClearAllCache,
    }),
    [
      isHydrated,
      settings,
      customHeaders,
      syncStats,
      storageStats,
      cachedPhotos,
      statusDotState,
      statusSummaryText,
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
      acceptCapturedPhoto,
      clearVerifiedCache,
      deleteSelectedCachedPhotos,
      forceClearAllCache,
    ]
  );

  return <AppStateContext.Provider value={value}>{children}</AppStateContext.Provider>;
};

export function useAppState(): AppStateContextValue {
  const ctx = useContext(AppStateContext);
  if (!ctx) {
    throw new Error('useAppState must be used within AppStateProvider');
  }
  return ctx;
}
