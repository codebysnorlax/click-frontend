import * as Network from 'expo-network';
import {
  deletePhotoRecord,
  getCachedPhotos,
  getClearablePhotos,
  getExpiredVerifiedPhotos,
  getPendingUploadPhotos,
  getSettings,
  incrementUploadedCount,
  updatePhotoStatus,
  updateSettings,
} from '../db/database';
import type { AppSettings, QueuedPhotoRecord } from '../types/click';
import {
  getDeviceToken,
  getUploadStatus,
  initiateUpload,
  normalizeServerUrl,
  uploadContent,
} from './apiClient';
import { deleteTempFile, tempFileExists } from './storageService';

export interface SyncScheduler {
  enqueueSync: () => Promise<void>;
  processPendingOnce: () => Promise<void>;
  getIsSyncing: () => boolean;
  getUploadSuccessSeq: () => number;
  subscribe: (listener: () => void) => () => void;
}

const listeners = new Set<() => void>();
let activeRun: Promise<void> | null = null;
let pruneRun: Promise<number> | null = null;
let isSyncing = false;
let uploadSuccessSeq = 0;

function notifyListeners(): void {
  for (const listener of listeners) {
    try {
      listener();
    } catch {
      // Ignore subscriber errors
    }
  }
}

/**
 * Deletes local cached copies ONLY for SERVER_VERIFIED photos whose cache retention
 * period has elapsed. Never touches unsynced photos (`QUEUED`, `UPLOADING`, `FAILED`, `ACCEPTED`).
 */
export async function pruneExpiredVerifiedPhotos(): Promise<number> {
  if (pruneRun) {
    return pruneRun;
  }

  pruneRun = (async () => {
    const settings = await getSettings();
    const retentionMinutes = settings.cacheRetentionMinutes;
    if (retentionMinutes === 0) {
      return 0;
    }

    const cutoffMs = Date.now() - retentionMinutes * 60_000;
    const candidates = await getExpiredVerifiedPhotos(cutoffMs);
    let prunedCount = 0;

    for (const photo of candidates) {
      if (photo.status !== 'SERVER_VERIFIED') {
        continue;
      }
      const verifiedAt = photo.verifiedAt ?? photo.updatedAt;
      if (verifiedAt > cutoffMs) {
        continue;
      }
      deleteTempFile(photo.localUri);
      await updatePhotoStatus(photo.id, 'LOCAL_CLEANUP', { errorMessage: null });
      prunedCount += 1;
    }

    if (prunedCount > 0) {
      notifyListeners();
    }
    return prunedCount;
  })().finally(() => {
    pruneRun = null;
  });

  return pruneRun;
}

/**
 * Manually removes only verified/completed backed-up local cache files without
 * double-counting `uploadedCount`. Unsynced photos are strictly preserved.
 */
export async function clearSyncedTempPhotos(): Promise<{
  clearedCount: number;
  protectedCount: number;
}> {
  const clearable = await getClearablePhotos();
  let clearedCount = 0;

  for (const item of clearable) {
    if (item.status !== 'SERVER_VERIFIED' && item.status !== 'COMPLETED') {
      continue;
    }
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
  notifyListeners();
  return { clearedCount, protectedCount };
}

async function checkNetworkAllowed(
  settings: AppSettings
): Promise<{ allowed: boolean; reason?: string }> {
  try {
    const net = await Network.getNetworkStateAsync();
    if (!net.isConnected) {
      return { allowed: false, reason: 'Offline. Waiting for a network connection.' };
    }
    if (net.type === Network.NetworkStateType.WIFI && !settings.allowWifi) {
      return { allowed: false, reason: 'Wi-Fi uploads are turned off.' };
    }
    if (net.type === Network.NetworkStateType.CELLULAR && !settings.allowMobileData) {
      return { allowed: false, reason: 'Mobile data uploads are turned off.' };
    }
    if (
      net.type !== Network.NetworkStateType.WIFI &&
      net.type !== Network.NetworkStateType.CELLULAR &&
      !settings.allowWifi &&
      !settings.allowMobileData
    ) {
      return { allowed: false, reason: 'Uploads are turned off for all networks.' };
    }
    return { allowed: true };
  } catch {
    return { allowed: false, reason: "Couldn't check network status." };
  }
}

interface UploadAttemptOutcome {
  stopBatch: boolean;
  networkFailed?: boolean;
  photo?: QueuedPhotoRecord;
}

async function uploadSinglePhoto(
  photo: QueuedPhotoRecord,
  serverUrl: string,
  uploadTimeoutMs: number,
  deferFailureOnNetworkError: boolean
): Promise<UploadAttemptOutcome> {
  if (!tempFileExists(photo.localUri)) {
    await updatePhotoStatus(photo.id, 'FAILED', {
      errorMessage: 'This photo is no longer in local storage.',
      incrementRetry: true,
    });
    return { stopBatch: false };
  }

  await updatePhotoStatus(photo.id, 'UPLOADING', { errorMessage: null });
  notifyListeners();

  let currentPhoto = photo;
  let uploadId = photo.serverUploadId;

  if (!uploadId) {
    const initRes = await initiateUpload(serverUrl, {
      clientPhotoId: photo.id,
      sha256: photo.sha256,
      sizeBytes: photo.sizeBytes,
      contentType: 'image/jpeg',
      capturedAt: new Date(photo.createdAt).toISOString(),
    });

    if (!initRes.ok) {
      const isNetworkErr = initRes.code === 'NETWORK' || initRes.code === 'TIMEOUT';
      if (isNetworkErr && deferFailureOnNetworkError) {
        return { stopBatch: false, networkFailed: true, photo: currentPhoto };
      }
      await updatePhotoStatus(photo.id, 'FAILED', {
        errorMessage: initRes.error,
        incrementRetry: true,
      });
      if (isNetworkErr) {
        await updateSettings({
          lastConnectionStatus: 'Not Connected',
          lastConnectionError: initRes.error,
        });
        return { stopBatch: true, networkFailed: true };
      }
      return { stopBatch: false };
    }

    uploadId = initRes.data.uploadId;
    currentPhoto = { ...photo, serverUploadId: uploadId };
    await updatePhotoStatus(photo.id, 'UPLOADING', { serverUploadId: uploadId });
  }

  const putRes = await uploadContent(
    serverUrl,
    uploadId,
    photo.localUri,
    photo.sha256,
    'image/jpeg',
    uploadTimeoutMs
  );

  if (!putRes.ok) {
    const isNetworkErr = putRes.code === 'NETWORK' || putRes.code === 'TIMEOUT';
    if (isNetworkErr && deferFailureOnNetworkError) {
      return { stopBatch: false, networkFailed: true, photo: currentPhoto };
    }
    await updatePhotoStatus(photo.id, 'FAILED', {
      serverUploadId: uploadId,
      errorMessage: putRes.error,
      incrementRetry: true,
    });
    if (isNetworkErr) {
      await updateSettings({
        lastConnectionStatus: 'Not Connected',
        lastConnectionError: putRes.error,
      });
      return { stopBatch: true, networkFailed: true };
    }
    return { stopBatch: false };
  }

  let finalStatus = putRes.data.status;
  let statusError = putRes.data.error;

  if (finalStatus !== 'SERVER_VERIFIED') {
    const MAX_VERIFY_POLLS = 3;
    const VERIFY_POLL_DELAY_MS = 1000;

    for (let attempt = 0; attempt < MAX_VERIFY_POLLS; attempt += 1) {
      if (attempt > 0) {
        await new Promise<void>((resolve) => setTimeout(resolve, VERIFY_POLL_DELAY_MS));
      }

      const verifyRes = await getUploadStatus(serverUrl, uploadId);
      if (!verifyRes.ok) {
        const isNetworkErr = verifyRes.code === 'NETWORK' || verifyRes.code === 'TIMEOUT';
        if (isNetworkErr && deferFailureOnNetworkError) {
          return { stopBatch: false, networkFailed: true, photo: currentPhoto };
        }
        await updatePhotoStatus(photo.id, 'FAILED', {
          serverUploadId: uploadId,
          errorMessage: verifyRes.error,
          incrementRetry: true,
        });
        if (isNetworkErr) {
          await updateSettings({
            lastConnectionStatus: 'Not Connected',
            lastConnectionError: verifyRes.error,
          });
        }
        return {
          stopBatch: isNetworkErr,
          networkFailed: isNetworkErr,
        };
      }

      finalStatus = verifyRes.data.status;
      statusError = verifyRes.data.error;

      if (finalStatus === 'SERVER_VERIFIED' || finalStatus === 'FAILED' || finalStatus === 'REJECTED') {
        break;
      }
    }
  }

  // Strictly mark SERVER_VERIFIED and record verifiedAt; defer file deletion to retention pruning
  if (finalStatus === 'SERVER_VERIFIED') {
    const verifiedAt = Date.now();
    await updatePhotoStatus(photo.id, 'SERVER_VERIFIED', {
      serverUploadId: uploadId,
      errorMessage: null,
      verifiedAt,
    });
    await incrementUploadedCount(1);
    uploadSuccessSeq += 1;
    await updateSettings({
      lastConnectionStatus: 'Connected',
      lastConnectionError: null,
      lastServerConnectionAt: verifiedAt,
    });
  } else {
    await updatePhotoStatus(photo.id, 'FAILED', {
      serverUploadId: uploadId,
      errorMessage: statusError || "The server hasn't confirmed this upload was saved yet.",
      incrementRetry: true,
    });
  }

  return { stopBatch: false };
}

async function runSyncBatch(): Promise<void> {
  isSyncing = true;
  notifyListeners();

  try {
    const settings = await getSettings();
    const primaryUrl = normalizeServerUrl(settings.serverUrl);
    if (!settings.isPaired || !primaryUrl) {
      return;
    }

    const token = await getDeviceToken();
    if (!token) {
      return;
    }

    const networkCheck = await checkNetworkAllowed(settings);
    if (!networkCheck.allowed) {
      return;
    }

    const fallbackUrl = normalizeServerUrl(settings.fallbackServerUrl);
    let activeBaseUrl = primaryUrl;
    let switchedToFallback = false;

    const pending = await getPendingUploadPhotos();
    for (const photo of pending) {
      const latestSettings = await getSettings();
      const latestNet = await checkNetworkAllowed(latestSettings);
      if (!latestNet.allowed) {
        break;
      }

      const uploadTimeoutMs = (latestSettings.uploadTimeoutSeconds || 60) * 1000;
      const latestFallback = normalizeServerUrl(latestSettings.fallbackServerUrl) ?? fallbackUrl;
      const canFallback =
        !switchedToFallback && Boolean(latestFallback && latestFallback !== activeBaseUrl);

      let outcome = await uploadSinglePhoto(
        photo,
        activeBaseUrl,
        uploadTimeoutMs,
        canFallback
      );

      if (outcome.networkFailed && canFallback && latestFallback) {
        activeBaseUrl = latestFallback;
        switchedToFallback = true;
        outcome = await uploadSinglePhoto(
          outcome.photo ?? photo,
          activeBaseUrl,
          uploadTimeoutMs,
          false
        );
      }

      notifyListeners();
      if (outcome.stopBatch) {
        break;
      }
    }
  } finally {
    await pruneExpiredVerifiedPhotos();
    isSyncing = false;
    activeRun = null;
    notifyListeners();
  }
}

/**
 * WorkManager-ready sync scheduler boundary.
 * Uses zero background `setInterval` timers; foreground triggers run behind an in-flight mutex.
 */
export const syncScheduler: SyncScheduler = {
  async enqueueSync(): Promise<void> {
    const settings = await getSettings();
    if (!settings.autoSync || !settings.isPaired || !normalizeServerUrl(settings.serverUrl)) {
      notifyListeners();
      return;
    }
    const token = await getDeviceToken();
    if (!token) {
      notifyListeners();
      return;
    }
    await this.processPendingOnce();
  },

  async processPendingOnce(): Promise<void> {
    if (activeRun) {
      return activeRun;
    }
    activeRun = runSyncBatch();
    return activeRun;
  },

  getIsSyncing(): boolean {
    return isSyncing;
  },

  getUploadSuccessSeq(): number {
    return uploadSuccessSeq;
  },

  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
};
