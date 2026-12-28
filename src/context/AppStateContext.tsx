import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { AppState } from 'react-native';
import * as Device from 'expo-device';
import * as Network from 'expo-network';
import {
  deletePhotoRecord,
  getCachedPhotos,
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
  getDeviceToken,
  isAuthRevokedStatus,
  isFallbackEndpointPreferred,
  normalizeServerUrl,
  pairDevice,
  pingServerHealth,
  probePrimaryServerHealth,
  resetPreferredServerEndpoint,
  REVOKED_DEVICE_ERROR,
  rotateDeviceToken,
  setCustomHeaders,
  unpairDevice,
  updateDeviceName,
} from '../services/apiClient';
import {
  computeSha256,
  deleteTempFile,
  ensureTempDirectory,
  getFileSize,
  getStorageStats,
  saveToDeviceGalleryIfEnabled,
} from '../services/storageService';
import {
  clearSyncedTempPhotos,
  pruneExpiredVerifiedPhotos,
  syncScheduler,
} from '../services/syncScheduler';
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
  deviceNameDirty: false,
  isPaired: false,
  isRegistered: false,
  allowWifi: true,
  allowMobileData: true,
  autoSync: true,
  saveToGallery: false,
  uploadTimeoutSeconds: 60,
  cacheRetentionMinutes: 60,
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
  serverPingMs: number | null;
  isServerLive: boolean | null;
  uploadSuccessSeq: number;
  uploadFailureSeq: number;
  isTestingConnection: boolean;
  isPairing: boolean;
  isRotatingToken: boolean;
  registerHealthMonitor: (source: 'camera' | 'settings') => () => void;
  refreshAll: () => Promise<void>;
  toggleTheme: () => Promise<void>;
  updateAppSettings: (partial: Partial<AppSettings>) => Promise<void>;
  saveCustomHeaders: (headers: CustomHeader[]) => Promise<CustomHeader[]>;
  saveServerUrl: (rawServerUrl: string) => Promise<void>;
  renameDevice: (
    nextName: string
  ) => Promise<{ ok: boolean; synced: boolean; message: string }>;
  testServerConnection: () => Promise<{ ok: boolean; message: string }>;
  pairWithServer: (
    serverUrl: string,
    pairingCode: string,
    deviceName: string,
    qrFallbackUrl?: string
  ) => Promise<{ ok: boolean; error?: string }>;
  rotateToken: () => Promise<{ ok: boolean; message: string }>;
  disconnectServer: () => Promise<void>;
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
  const [isAppActive, setIsAppActive] = useState(AppState.currentState === 'active');
  const [settings, setSettings] = useState<AppSettings>(INITIAL_SETTINGS);
  const [customHeaders, setCustomHeadersState] = useState<CustomHeader[]>([]);
  const [syncStats, setSyncStats] = useState<SyncStats>(INITIAL_SYNC_STATS);
  const [storageStats, setStorageStats] = useState<StorageStats>(INITIAL_STORAGE_STATS);
  const [cachedPhotos, setCachedPhotos] = useState<QueuedPhotoRecord[]>([]);
  const [serverPingMs, setServerPingMs] = useState<number | null>(null);
  const [isServerLive, setIsServerLive] = useState<boolean | null>(null);
  const [uploadSuccessSeq, setUploadSuccessSeq] = useState(() =>
    syncScheduler.getUploadSuccessSeq()
  );
  const [uploadFailureSeq, setUploadFailureSeq] = useState(() =>
    syncScheduler.getUploadFailureSeq()
  );
  const [healthObserverCounts, setHealthObserverCounts] = useState({ camera: 0, settings: 0 });
  const [isTestingConnection, setIsTestingConnection] = useState(false);
  const [isPairing, setIsPairing] = useState(false);
  const [isRotatingToken, setIsRotatingToken] = useState(false);
  const isMountedRef = useRef(true);
  const uploadSuccessSeqRef = useRef(uploadSuccessSeq);
  const healthEpochRef = useRef(0);
  const triggerHealthPollRef = useRef<(() => void) | null>(null);
  const isSyncingRef = useRef(syncScheduler.getIsSyncing());
  const lastNetStateRef = useRef<{
    isConnected?: boolean;
    type?: Network.NetworkStateType;
  }>({});

  const registerHealthMonitor = useCallback((source: 'camera' | 'settings') => {
    setHealthObserverCounts((prev) => ({
      ...prev,
      [source]: prev[source] + 1,
    }));
    return () => {
      setHealthObserverCounts((prev) => ({
        ...prev,
        [source]: Math.max(0, prev[source] - 1),
      }));
    };
  }, []);

  const refreshAll = useCallback(async () => {
    isSyncingRef.current = syncScheduler.getIsSyncing();
    const [nextSettings, nextCustomHeaders, nextSyncStats, nextCached] = await Promise.all([
      getSettings(),
      getCustomHeaders(),
      getSyncStats(),
      getCachedPhotos(),
    ]);
    const nextStorage = getStorageStats();
    const nextUploadSeq = syncScheduler.getUploadSuccessSeq();
    const nextFailureSeq = syncScheduler.getUploadFailureSeq();
    isSyncingRef.current = syncScheduler.getIsSyncing();
    if (!isMountedRef.current) return;
    const hadNewSessionUpload = nextUploadSeq > uploadSuccessSeqRef.current;
    uploadSuccessSeqRef.current = nextUploadSeq;
    setSettings(nextSettings);
    setCustomHeadersState(nextCustomHeaders);
    setSyncStats(nextSyncStats);
    setStorageStats(nextStorage);
    setCachedPhotos(nextCached);
    setUploadSuccessSeq(nextUploadSeq);
    setUploadFailureSeq(nextFailureSeq);
    if (!nextSettings.isPaired) {
      setServerPingMs(null);
      setIsServerLive(null);
    } else if (nextSettings.lastConnectionStatus === 'Not Connected') {
      setServerPingMs(null);
      setIsServerLive(false);
    } else if (
      hadNewSessionUpload &&
      Boolean(normalizeServerUrl(nextSettings.serverUrl)) &&
      nextSettings.lastConnectionStatus === 'Connected'
    ) {
      setIsServerLive((prev) => (prev === false ? true : prev));
    }
  }, []);

  const applyRevokedState = useCallback(
    async (errorMessage?: string): Promise<void> => {
      const message = errorMessage || REVOKED_DEVICE_ERROR;
      healthEpochRef.current += 1;
      syncScheduler.cancelRetries();
      connectionStatusRef.current = 'Not Connected';
      connectionErrorRef.current = message;
      if (isMountedRef.current) {
        setServerPingMs(null);
        setIsServerLive(null);
        setSettings((prev) => ({
          ...prev,
          isPaired: false,
          isRegistered: false,
          lastConnectionStatus: 'Not Connected',
          lastConnectionError: message,
        }));
      }
      await clearDeviceToken();
      await updateSettings({
        isPaired: false,
        isRegistered: false,
        lastConnectionStatus: 'Not Connected',
        lastConnectionError: message,
      });
      await refreshAll();
    },
    [refreshAll]
  );

  useEffect(() => {
    isMountedRef.current = true;
    syncScheduler.setAppForeground(AppState.currentState === 'active');
    let active = true;

    (async () => {
      try {
        ensureTempDirectory();
        await initDatabase();
        if (!active) return;
        await pruneExpiredVerifiedPhotos();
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

    void Network.getNetworkStateAsync()
      .then((netState) => {
        if (!active) return;
        const prev = lastNetStateRef.current;
        if (prev.isConnected === undefined && prev.type === undefined) {
          lastNetStateRef.current = {
            isConnected: netState.isConnected,
            type: netState.type,
          };
        }
      })
      .catch(() => {
        // Ignore initial network state read errors
      });

    const unsubscribeSync = syncScheduler.subscribe(() => {
      isSyncingRef.current = syncScheduler.getIsSyncing();
      void refreshAll();
    });

    const appStateSub = AppState.addEventListener('change', (nextState) => {
      const nowActive = nextState === 'active';
      syncScheduler.setAppForeground(nowActive);
      setIsAppActive(nowActive);
      if (nowActive) {
        void Network.getNetworkStateAsync()
          .then((netState) => {
            const prev = lastNetStateRef.current;
            if (
              netState.isConnected !== prev.isConnected ||
              netState.type !== prev.type
            ) {
              lastNetStateRef.current = {
                isConnected: netState.isConnected,
                type: netState.type,
              };
              resetPreferredServerEndpoint();
            }
          })
          .catch(() => {
            // Ignore foreground network check errors
          });
        void pruneExpiredVerifiedPhotos()
          .then(() => refreshAll())
          .then(() => syncScheduler.enqueueSync());
      }
    });

    const networkSub = Network.addNetworkStateListener((netState) => {
      const prev = lastNetStateRef.current;
      const networkChanged =
        netState.isConnected !== prev.isConnected || netState.type !== prev.type;
      lastNetStateRef.current = {
        isConnected: netState.isConnected,
        type: netState.type,
      };
      if (networkChanged) {
        resetPreferredServerEndpoint();
      }

      if (netState.isConnected === false) {
        healthEpochRef.current += 1;
        syncScheduler.cancelRetries();
        const message = "Can't reach the server. Check your connection.";
        connectionStatusRef.current = 'Not Connected';
        connectionErrorRef.current = message;
        if (isMountedRef.current) {
          setServerPingMs(null);
          setIsServerLive(false);
          setSettings((prevSettings) =>
            prevSettings.isPaired
              ? {
                  ...prevSettings,
                  lastConnectionStatus: 'Not Connected',
                  lastConnectionError: message,
                }
              : prevSettings
          );
        }
        void getSettings().then((current) => {
          if (!current.isPaired) return;
          return updateSettings({
            lastConnectionStatus: 'Not Connected',
            lastConnectionError: message,
          }).then(() => refreshAll());
        });
        return;
      }
      if (netState.isConnected) {
        void refreshAll().then(() => {
          triggerHealthPollRef.current?.();
          void syncScheduler.enqueueSync();
        });
      }
    });

    return () => {
      active = false;
      isMountedRef.current = false;
      syncScheduler.setAppForeground(false);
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
      if (partial.serverUrl !== undefined || partial.fallbackServerUrl !== undefined) {
        resetPreferredServerEndpoint();
      }
      const updated = await updateSettings(partial);
      setSettings(updated);
      if (partial.cacheRetentionMinutes !== undefined) {
        await pruneExpiredVerifiedPhotos();
        await refreshAll();
        return;
      }
      const nextSyncStats = await getSyncStats();
      setSyncStats(nextSyncStats);
    },
    [refreshAll]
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
      resetPreferredServerEndpoint();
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
          deviceNameDirty: false,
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

  const renameDevice = useCallback(
    async (
      nextName: string
    ): Promise<{ ok: boolean; synced: boolean; message: string }> => {
      const trimmed = nextName.trim().slice(0, 80);
      if (!trimmed) {
        return { ok: false, synced: false, message: 'Device name cannot be empty.' };
      }

      const current = await getSettings();
      const normalized = normalizeServerUrl(current.serverUrl);
      if (!current.isPaired || !normalized) {
        await updateSettings({ deviceName: trimmed, deviceNameDirty: false });
        await refreshAll();
        return { ok: true, synced: false, message: 'Device name saved.' };
      }

      await updateSettings({ deviceName: trimmed, deviceNameDirty: true });
      await refreshAll();

      const res = await updateDeviceName(normalized, trimmed, current.fallbackServerUrl);
      if (res.ok) {
        await updateSettings({
          deviceName: res.data.deviceName || trimmed,
          deviceNameDirty: false,
          isRegistered: true,
          lastConnectionStatus: 'Connected',
          lastConnectionError: null,
          lastServerConnectionAt: Date.now(),
        });
        await refreshAll();
        return { ok: true, synced: true, message: 'Device name updated on server.' };
      }

      if (isAuthRevokedStatus(res.status, res.code)) {
        const message = res.error || REVOKED_DEVICE_ERROR;
        await applyRevokedState(message);
        return { ok: false, synced: false, message };
      }

      if (res.code === 'NETWORK' || res.code === 'TIMEOUT') {
        return {
          ok: true,
          synced: false,
          message: 'Saved locally. Will sync to server when connected.',
        };
      }

      if (res.code === 'HTTP' && (res.status === 404 || res.status === 405)) {
        return {
          ok: true,
          synced: false,
          message: 'Saved locally. Server does not support remote device rename yet.',
        };
      }

      return {
        ok: false,
        synced: false,
        message: res.error || 'Saved locally, but server rejected the rename.',
      };
    },
    [applyRevokedState, refreshAll]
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

      let nameDirty = current.deviceNameDirty;
      let syncedName = current.deviceName;
      let res = null;

      if (nameDirty) {
        const renameRes = await updateDeviceName(
          normalized,
          current.deviceName,
          current.fallbackServerUrl
        );
        if (renameRes.ok) {
          res = renameRes;
          nameDirty = false;
          syncedName = renameRes.data.deviceName || current.deviceName;
        } else if (isAuthRevokedStatus(renameRes.status, renameRes.code)) {
          const message = renameRes.error || REVOKED_DEVICE_ERROR;
          await applyRevokedState(message);
          return { ok: false, message };
        } else if (renameRes.code === 'NETWORK' || renameRes.code === 'TIMEOUT') {
          if (isMountedRef.current) {
            setIsServerLive(false);
            setServerPingMs(null);
          }
          await updateSettings({
            lastConnectionStatus: 'Not Connected',
            lastConnectionError: renameRes.error,
          });
          await refreshAll();
          return { ok: false, message: renameRes.error };
        }
      }

      if (!res) {
        res = await getDeviceMe(normalized, current.fallbackServerUrl);
      }
      if (!res.ok) {
        if (isAuthRevokedStatus(res.status, res.code)) {
          const message = res.error || REVOKED_DEVICE_ERROR;
          await applyRevokedState(message);
          return { ok: false, message };
        }
        if (isMountedRef.current) {
          setIsServerLive(false);
          setServerPingMs(null);
        }
        await updateSettings({
          lastConnectionStatus: 'Not Connected',
          lastConnectionError: res.error,
        });
        await refreshAll();
        return { ok: false, message: res.error };
      }

      if (res.data.registered === false) {
        await applyRevokedState(REVOKED_DEVICE_ERROR);
        return { ok: false, message: REVOKED_DEVICE_ERROR };
      }

      const now = Date.now();
      if (isMountedRef.current) {
        setIsServerLive(true);
      }
      await updateSettings({
        serverId: res.data.serverId || current.serverId,
        serverVersion: res.data.serverVersion ?? current.serverVersion,
        serverApiVersion: res.data.apiVersion ?? current.serverApiVersion,
        deviceId: res.data.deviceId || current.deviceId,
        deviceName: nameDirty ? syncedName : res.data.deviceName || syncedName,
        deviceNameDirty: nameDirty,
        isPaired: true,
        isRegistered: res.data.registered,
        lastConnectionStatus: 'Connected',
        lastConnectionError: null,
        lastServerConnectionAt: now,
      });
      await refreshAll();
      void syncScheduler.enqueueSync();
      return { ok: true, message: 'Connected to server.' };
    } finally {
      setIsTestingConnection(false);
    }
  }, [applyRevokedState, refreshAll]);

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
          deviceNameDirty: false,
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
        if (isAuthRevokedStatus(res.status, res.code)) {
          const message = res.error || REVOKED_DEVICE_ERROR;
          await applyRevokedState(message);
          return { ok: false, message };
        }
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
  }, [applyRevokedState, refreshAll]);

  const disconnectServer = useCallback(async (): Promise<void> => {
    healthEpochRef.current += 1;
    resetPreferredServerEndpoint();
    syncScheduler.cancelRetries();
    connectionStatusRef.current = 'Not Connected';
    connectionErrorRef.current = null;
    if (isMountedRef.current) {
      setServerPingMs(null);
      setIsServerLive(null);
      setSettings((prev) => ({
        ...prev,
        serverUrl: '',
        fallbackServerUrl: '',
        serverId: '',
        serverVersion: '',
        serverApiVersion: '',
        deviceId: '',
        deviceNameDirty: false,
        isPaired: false,
        isRegistered: false,
        lastServerConnectionAt: null,
        lastConnectionStatus: 'Not Connected',
        lastConnectionError: null,
      }));
    }
    const [current, token] = await Promise.all([getSettings(), getDeviceToken()]);
    await clearDeviceToken();
    await updateSettings({
      serverUrl: '',
      fallbackServerUrl: '',
      serverId: '',
      serverVersion: '',
      serverApiVersion: '',
      deviceId: '',
      deviceNameDirty: false,
      isPaired: false,
      isRegistered: false,
      lastServerConnectionAt: null,
      lastConnectionStatus: 'Not Connected',
      lastConnectionError: null,
    });
    await refreshAll();
    if (current.isPaired && normalizeServerUrl(current.serverUrl) && token) {
      void unpairDevice(current.serverUrl, current.fallbackServerUrl, token).catch(
        () => {
          // Best-effort unpair; never block or delay local disconnect.
        }
      );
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
        verifiedAt: null,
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
    const result = await clearSyncedTempPhotos();
    await refreshAll();
    return result;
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

  const connectionStatusRef = useRef(settings.lastConnectionStatus);
  const connectionErrorRef = useRef(settings.lastConnectionError);
  const deviceNameRef = useRef(settings.deviceName);
  const deviceNameDirtyRef = useRef(settings.deviceNameDirty);

  useEffect(() => {
    connectionStatusRef.current = settings.lastConnectionStatus;
    connectionErrorRef.current = settings.lastConnectionError;
    deviceNameRef.current = settings.deviceName;
    deviceNameDirtyRef.current = settings.deviceNameDirty;
  }, [
    settings.deviceName,
    settings.deviceNameDirty,
    settings.lastConnectionError,
    settings.lastConnectionStatus,
  ]);

  const activeHealthObserverCount =
    healthObserverCounts.camera + healthObserverCounts.settings;
  const PRIMARY_HEALTH_POLL_INTERVAL_MS = 2500;
  const FALLBACK_HEALTH_POLL_INTERVAL_MS = 4000;
  const HEALTH_PING_TIMEOUT_MS = 4000;
  const PRIMARY_REPROBE_INTERVAL_MS = 60_000;
  const PRIMARY_REPROBE_TIMEOUT_MS = 2500;
  const MAX_CONSECUTIVE_HEALTH_FAILURES = 2;

  useEffect(() => {
    const primaryUrl = normalizeServerUrl(settings.serverUrl);
    if (!isHydrated || !settings.isPaired || !primaryUrl) {
      triggerHealthPollRef.current = null;
      setServerPingMs(null);
      setIsServerLive(null);
      return;
    }

    if (!isAppActive || activeHealthObserverCount === 0) {
      triggerHealthPollRef.current = null;
      return;
    }

    let cancelled = false;
    let timerId: ReturnType<typeof setTimeout> | null = null;
    let pollInFlight = false;
    let repollRequested = false;
    let attemptedDirtyNameSync = false;
    let consecutiveNetworkFailures = 0;
    let lastUsedFallback = isFallbackEndpointPreferred(
      settings.serverUrl,
      settings.fallbackServerUrl
    );
    let lastPrimaryProbeAt = lastUsedFallback ? Date.now() : 0;

    const scheduleNextPoll = () => {
      if (cancelled) return;
      if (timerId) {
        clearTimeout(timerId);
      }
      const nextIntervalMs = lastUsedFallback
        ? FALLBACK_HEALTH_POLL_INTERVAL_MS
        : PRIMARY_HEALTH_POLL_INTERVAL_MS;
      timerId = setTimeout(() => {
        timerId = null;
        void runHealthPoll();
      }, nextIntervalMs);
    };

    const runHealthPoll = async () => {
      if (cancelled) return;
      if (pollInFlight) {
        repollRequested = true;
        return;
      }
      pollInFlight = true;
      repollRequested = false;
      if (timerId) {
        clearTimeout(timerId);
        timerId = null;
      }
      const epoch = healthEpochRef.current;
      const syncingAtStart = syncScheduler.getIsSyncing();
      isSyncingRef.current = syncingAtStart;
      let stopPolling = false;

      try {
        let result = await pingServerHealth(
          settings.serverUrl,
          settings.fallbackServerUrl,
          HEALTH_PING_TIMEOUT_MS
        );
        if (
          cancelled ||
          !isMountedRef.current ||
          epoch !== healthEpochRef.current
        ) {
          stopPolling = true;
          return;
        }

        const isUploadingNow = syncingAtStart || syncScheduler.getIsSyncing();
        isSyncingRef.current = isUploadingNow;

        if (result.ok && result.usedFallback) {
          lastUsedFallback = true;
          if (lastPrimaryProbeAt === 0) {
            lastPrimaryProbeAt = Date.now();
          } else if (
            !isUploadingNow &&
            Date.now() - lastPrimaryProbeAt >= PRIMARY_REPROBE_INTERVAL_MS
          ) {
            let currentNetType = lastNetStateRef.current.type;
            let currentConnected = lastNetStateRef.current.isConnected;
            if (currentNetType === undefined) {
              try {
                const netState = await Network.getNetworkStateAsync();
                if (
                  cancelled ||
                  !isMountedRef.current ||
                  epoch !== healthEpochRef.current
                ) {
                  stopPolling = true;
                  return;
                }
                lastNetStateRef.current = {
                  isConnected: netState.isConnected,
                  type: netState.type,
                };
                currentNetType = netState.type;
                currentConnected = netState.isConnected;
              } catch {
                // Ignore network lookup errors and skip primary reprobe this cycle
              }
            }

            if (
              currentConnected !== false &&
              currentNetType === Network.NetworkStateType.WIFI
            ) {
              lastPrimaryProbeAt = Date.now();
              const primaryProbe = await probePrimaryServerHealth(
                settings.serverUrl,
                settings.fallbackServerUrl,
                PRIMARY_REPROBE_TIMEOUT_MS
              );
              if (
                cancelled ||
                !isMountedRef.current ||
                epoch !== healthEpochRef.current
              ) {
                stopPolling = true;
                return;
              }
              if (primaryProbe.revoked) {
                stopPolling = true;
                await applyRevokedState(primaryProbe.error);
                return;
              }
              if (primaryProbe.ok) {
                result = primaryProbe;
                lastUsedFallback = false;
                lastPrimaryProbeAt = 0;
              }
            }
          }
        }

        if (result.ok) {
          consecutiveNetworkFailures = 0;
          if (!result.usedFallback) {
            lastUsedFallback = false;
            lastPrimaryProbeAt = 0;
          }
          setIsServerLive(true);
          setServerPingMs(result.pingMs);

          let syncedDeviceName: string | undefined;
          let clearedDirty = false;
          if (deviceNameDirtyRef.current && !attemptedDirtyNameSync) {
            attemptedDirtyNameSync = true;
            const renameRes = await updateDeviceName(
              settings.serverUrl,
              deviceNameRef.current,
              settings.fallbackServerUrl
            );
            if (
              cancelled ||
              !isMountedRef.current ||
              epoch !== healthEpochRef.current
            ) {
              stopPolling = true;
              return;
            }
            if (renameRes.ok) {
              syncedDeviceName =
                renameRes.data.deviceName || deviceNameRef.current;
              deviceNameRef.current = syncedDeviceName;
              deviceNameDirtyRef.current = false;
              clearedDirty = true;
            } else if (isAuthRevokedStatus(renameRes.status, renameRes.code)) {
              stopPolling = true;
              await applyRevokedState(renameRes.error);
              return;
            }
          } else if (
            !deviceNameDirtyRef.current &&
            result.deviceName &&
            result.deviceName !== deviceNameRef.current
          ) {
            syncedDeviceName = result.deviceName;
            deviceNameRef.current = syncedDeviceName;
          }

          const becameConnected = connectionStatusRef.current !== 'Connected';
          if (
            becameConnected ||
            syncedDeviceName !== undefined ||
            clearedDirty
          ) {
            connectionStatusRef.current = 'Connected';
            connectionErrorRef.current = null;
            const now = Date.now();
            const patch: Partial<AppSettings> = {
              ...(syncedDeviceName !== undefined
                ? { deviceName: syncedDeviceName }
                : {}),
              ...(clearedDirty ? { deviceNameDirty: false } : {}),
              ...(becameConnected
                ? {
                    isRegistered: true,
                    ...(result.serverVersion
                      ? { serverVersion: result.serverVersion }
                      : {}),
                    ...(result.apiVersion
                      ? { serverApiVersion: result.apiVersion }
                      : {}),
                    lastConnectionStatus: 'Connected' as const,
                    lastConnectionError: null,
                    lastServerConnectionAt: now,
                  }
                : {}),
            };
            await updateSettings(patch);
            if (
              !cancelled &&
              isMountedRef.current &&
              epoch === healthEpochRef.current
            ) {
              setSettings((prev) => ({
                ...prev,
                ...patch,
              }));
              if (becameConnected) {
                void syncScheduler.enqueueSync();
              }
            }
          }
        } else if (result.revoked) {
          stopPolling = true;
          await applyRevokedState(result.error);
          return;
        } else {
          const isNetworkOrTimeout = result.isNetworkOrTimeout !== false;
          if (!(isUploadingNow && isNetworkOrTimeout)) {
            consecutiveNetworkFailures += 1;
            if (consecutiveNetworkFailures >= MAX_CONSECUTIVE_HEALTH_FAILURES) {
              attemptedDirtyNameSync = false;
              setIsServerLive(false);
              setServerPingMs(null);
              const nextError =
                result.error || "Can't reach the server. Check your connection.";
              if (
                connectionStatusRef.current !== 'Not Connected' ||
                connectionErrorRef.current !== nextError
              ) {
                connectionStatusRef.current = 'Not Connected';
                connectionErrorRef.current = nextError;
                await updateSettings({
                  lastConnectionStatus: 'Not Connected',
                  lastConnectionError: nextError,
                });
                if (
                  !cancelled &&
                  isMountedRef.current &&
                  epoch === healthEpochRef.current
                ) {
                  setSettings((prev) => ({
                    ...prev,
                    lastConnectionStatus: 'Not Connected',
                    lastConnectionError: nextError,
                  }));
                }
              }
            }
          }
        }
      } finally {
        pollInFlight = false;
      }

      if (stopPolling || cancelled || epoch !== healthEpochRef.current) {
        repollRequested = false;
        return;
      }
      if (repollRequested) {
        repollRequested = false;
        void runHealthPoll();
        return;
      }
      scheduleNextPoll();
    };

    triggerHealthPollRef.current = () => {
      if (cancelled) return;
      consecutiveNetworkFailures = 0;
      lastUsedFallback = isFallbackEndpointPreferred(
        settings.serverUrl,
        settings.fallbackServerUrl
      );
      if (!lastUsedFallback) {
        lastPrimaryProbeAt = 0;
      }
      if (timerId) {
        clearTimeout(timerId);
        timerId = null;
      }
      void runHealthPoll();
    };

    void runHealthPoll();
    return () => {
      cancelled = true;
      triggerHealthPollRef.current = null;
      if (timerId) {
        clearTimeout(timerId);
      }
    };
  }, [
    activeHealthObserverCount,
    applyRevokedState,
    isAppActive,
    isHydrated,
    settings.fallbackServerUrl,
    settings.isPaired,
    settings.serverUrl,
  ]);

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
      settings.lastConnectionStatus === 'Connected' &&
      isServerLive !== false;
    const photoLabel = (count: number) => `${count} ${count === 1 ? 'photo' : 'photos'}`;

    if (!hasServerUrl) {
      return {
        statusDotState: 'red',
        statusSummaryText:
          pendingTotal > 0
            ? `No server set. ${photoLabel(pendingTotal)} waiting to upload.`
            : 'Not connected. Add a server in Settings.',
      };
    }

    if (!settings.isPaired) {
      if (settings.lastConnectionError) {
        return {
          statusDotState: 'red',
          statusSummaryText:
            pendingTotal > 0
              ? `${settings.lastConnectionError} ${photoLabel(pendingTotal)} waiting.`
              : settings.lastConnectionError,
        };
      }
      return {
        statusDotState: 'red',
        statusSummaryText:
          pendingTotal > 0
            ? `Device not paired. ${photoLabel(pendingTotal)} waiting to upload.`
            : 'Not connected. Pair this device in Settings.',
      };
    }

    if (!isConnected) {
      if (pendingTotal > 0) {
        if (syncStats.failedCount > 0) {
          const waitingPart =
            syncStats.waitingCount > 0 ? `, ${syncStats.waitingCount} waiting` : '';
          return {
            statusDotState: 'red',
            statusSummaryText: `Server unreachable. ${syncStats.failedCount} failed${waitingPart}.`,
          };
        }
        return {
          statusDotState: 'red',
          statusSummaryText: `Server unreachable. ${photoLabel(pendingTotal)} waiting to upload.`,
        };
      }
      return {
        statusDotState: 'red',
        statusSummaryText:
          settings.lastConnectionError || "Can't reach the server. Check your connection.",
      };
    }

    if (pendingTotal > 0) {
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

      if (syncStats.waitingCount > 0 && settings.autoSync) {
        const failedPart =
          syncStats.failedCount > 0 ? `, ${syncStats.failedCount} failed` : '';
        return {
          statusDotState: 'blue',
          statusSummaryText: `${photoLabel(syncStats.waitingCount)} waiting to upload${failedPart}.`,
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
          statusDotState: 'error',
          statusSummaryText: `${syncStats.failedCount} ${uploadWord} failed${waitingPart}. ${retryNote}`,
        };
      }

      return {
        statusDotState: 'green',
        statusSummaryText: `${photoLabel(pendingTotal)} waiting. Auto-sync is off.`,
      };
    }

    return {
      statusDotState: 'green',
      statusSummaryText: 'Connected. All photos backed up.',
    };
  }, [
    isServerLive,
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
      serverPingMs,
      isServerLive,
      uploadSuccessSeq,
      uploadFailureSeq,
      isTestingConnection,
      isPairing,
      isRotatingToken,
      registerHealthMonitor,
      refreshAll,
      toggleTheme,
      updateAppSettings,
      saveCustomHeaders,
      saveServerUrl,
      renameDevice,
      testServerConnection,
      pairWithServer,
      rotateToken,
      disconnectServer,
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
      serverPingMs,
      isServerLive,
      uploadSuccessSeq,
      uploadFailureSeq,
      isTestingConnection,
      isPairing,
      isRotatingToken,
      registerHealthMonitor,
      refreshAll,
      toggleTheme,
      updateAppSettings,
      saveCustomHeaders,
      saveServerUrl,
      renameDevice,
      testServerConnection,
      pairWithServer,
      rotateToken,
      disconnectServer,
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
