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
import type { ApiErrorCode, AppSettings, QueuedPhotoRecord } from '../types/click';
import {
  clearDeviceToken,
  getDeviceToken,
  getUploadStatus,
  initiateUpload,
  isAuthRevokedStatus,
  markServerEndpointReachable,
  normalizeServerUrl,
  resolveActiveServerEndpoint,
  REVOKED_DEVICE_ERROR,
  uploadContent,
} from './apiClient';
import { deleteTempFile, tempFileExists } from './storageService';

export interface SyncScheduler {
  enqueueSync: () => Promise<void>;
  processPendingOnce: () => Promise<void>;
  getIsSyncing: () => boolean;
  getUploadSuccessSeq: () => number;
  getUploadFailureSeq: () => number;
  setAppForeground: (active: boolean) => void;
  cancelRetries: () => void;
  subscribe: (listener: () => void) => () => void;
}

const listeners = new Set<() => void>();
let activeRun: Promise<void> | null = null;
let pruneRun: Promise<number> | null = null;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let isSyncing = false;
let isForegroundActive = true;
let uploadSuccessSeq = 0;
let uploadFailureSeq = 0;

function clearScheduledRetry(): void {
  if (retryTimer) {
    clearTimeout(retryTimer);
    retryTimer = null;
  }
}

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
  failed?: boolean;
  revoked?: boolean;
  photo?: QueuedPhotoRecord;
}

function isDurablyStoredOnServer(
  status: string | undefined,
  durable: boolean | undefined,
  verifiedSha256: string | undefined,
  expectedSha256: string
): boolean {
  if (status !== 'SERVER_VERIFIED' || durable !== true) {
    return false;
  }
  if (
    verifiedSha256 &&
    verifiedSha256.toLowerCase() !== expectedSha256.toLowerCase()
  ) {
    return false;
  }
  return true;
}

async function markPhotoUploadFailed(
  photoId: string,
  errorMessage: string,
  serverUploadId?: string | null
): Promise<void> {
  await updatePhotoStatus(photoId, 'FAILED', {
    serverUploadId,
    errorMessage,
    incrementRetry: true,
  });
  uploadFailureSeq += 1;
}

async function handleUploadStepFailure(
  photoId: string,
  res: { status?: number; code: ApiErrorCode; error: string },
  currentPhoto: QueuedPhotoRecord,
  deferFailureOnNetworkError: boolean,
  serverUploadId?: string | null
): Promise<UploadAttemptOutcome> {
  if (isAuthRevokedStatus(res.status, res.code)) {
    const msg = res.error || REVOKED_DEVICE_ERROR;
    await updatePhotoStatus(photoId, 'FAILED', {
      serverUploadId,
      errorMessage: msg,
    });
    await clearDeviceToken();
    await updateSettings({
      isPaired: false,
      isRegistered: false,
      lastConnectionStatus: 'Not Connected',
      lastConnectionError: msg,
    });
    clearScheduledRetry();
    return { stopBatch: true, failed: true, revoked: true };
  }

  const isNetworkErr = res.code === 'NETWORK' || res.code === 'TIMEOUT';
  if (isNetworkErr && deferFailureOnNetworkError) {
    return { stopBatch: false, networkFailed: true, photo: currentPhoto };
  }

  if (isNetworkErr) {
    await updatePhotoStatus(photoId, 'FAILED', {
      serverUploadId,
      errorMessage: res.error,
      incrementRetry: true,
    });
    await updateSettings({
      lastConnectionStatus: 'Not Connected',
      lastConnectionError: res.error,
    });
    return { stopBatch: true, networkFailed: true, failed: true };
  }

  await markPhotoUploadFailed(photoId, res.error, serverUploadId);
  return { stopBatch: false, failed: true };
}

async function uploadSinglePhoto(
  photo: QueuedPhotoRecord,
  serverUrl: string,
  uploadTimeoutMs: number,
  deferFailureOnNetworkError: boolean
): Promise<UploadAttemptOutcome> {
  if (!tempFileExists(photo.localUri)) {
    await markPhotoUploadFailed(
      photo.id,
      'This photo is no longer in local storage.'
    );
    return { stopBatch: false, failed: true };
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
      return handleUploadStepFailure(
        photo.id,
        initRes,
        currentPhoto,
        deferFailureOnNetworkError
      );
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
    return handleUploadStepFailure(
      photo.id,
      putRes,
      currentPhoto,
      deferFailureOnNetworkError,
      uploadId
    );
  }

  let finalStatus = putRes.data.status;
  let finalDurable = putRes.data.durable;
  let finalSha256 = putRes.data.verifiedSha256;
  let statusError = putRes.data.error;

  if (!isDurablyStoredOnServer(finalStatus, finalDurable, finalSha256, photo.sha256)) {
    const MAX_VERIFY_POLLS = 3;
    const VERIFY_POLL_DELAY_MS = 1000;

    for (let attempt = 0; attempt < MAX_VERIFY_POLLS; attempt += 1) {
      if (attempt > 0) {
        await new Promise<void>((resolve) => setTimeout(resolve, VERIFY_POLL_DELAY_MS));
      }

      const verifyRes = await getUploadStatus(serverUrl, uploadId);
      if (!verifyRes.ok) {
        return handleUploadStepFailure(
          photo.id,
          verifyRes,
          currentPhoto,
          deferFailureOnNetworkError,
          uploadId
        );
      }

      finalStatus = verifyRes.data.status;
      finalDurable = verifyRes.data.durable;
      finalSha256 = verifyRes.data.verifiedSha256;
      statusError = verifyRes.data.error;

      if (
        isDurablyStoredOnServer(finalStatus, finalDurable, finalSha256, photo.sha256) ||
        finalStatus === 'FAILED' ||
        finalStatus === 'REJECTED'
      ) {
        break;
      }
    }
  }

  // Only count as verified after both durable server DB storage and local SQLite persistence succeed
  if (isDurablyStoredOnServer(finalStatus, finalDurable, finalSha256, photo.sha256)) {
    const verifiedAt = Date.now();
    await updatePhotoStatus(photo.id, 'SERVER_VERIFIED', {
      serverUploadId: uploadId,
      errorMessage: null,
      verifiedAt,
    });
    await incrementUploadedCount(1);
    await updateSettings({
      lastConnectionStatus: 'Connected',
      lastConnectionError: null,
      lastServerConnectionAt: verifiedAt,
    });
    uploadSuccessSeq += 1;
    return { stopBatch: false };
  }

  await markPhotoUploadFailed(
    photo.id,
    statusError || "The server hasn't confirmed durable storage in its database yet.",
    uploadId
  );
  return { stopBatch: false, failed: true };
}

async function scheduleForegroundRetryIfNeeded(
  hadNetworkFailure: boolean
): Promise<void> {
  if (!isForegroundActive) {
    return;
  }

  const latestSettings = await getSettings();
  if (
    !latestSettings.autoSync ||
    !latestSettings.isPaired ||
    !normalizeServerUrl(latestSettings.serverUrl)
  ) {
    return;
  }

  const pending = (await getPendingUploadPhotos()).filter((p) =>
    tempFileExists(p.localUri)
  );
  if (pending.length === 0) {
    return;
  }

  const hasFreshQueued = pending.some((p) => p.status === 'QUEUED');
  let delayMs: number | null = null;

  if (hasFreshQueued) {
    delayMs = 250;
  } else {
    const minRetryCount = pending.reduce(
      (min, p) => Math.min(min, p.retryCount),
      Number.POSITIVE_INFINITY
    );
    const maxAutoRetries = hadNetworkFailure ? 1 : 3;
    if (minRetryCount <= maxAutoRetries) {
      delayMs = minRetryCount <= 1 ? 1450 : minRetryCount === 2 ? 3500 : 7000;
    }
  }

  if (delayMs === null || !isForegroundActive) {
    return;
  }

  clearScheduledRetry();
  retryTimer = setTimeout(() => {
    retryTimer = null;
    if (isForegroundActive) {
      void syncScheduler.enqueueSync();
    }
  }, delayMs);
}

async function runSyncBatch(): Promise<void> {
  clearScheduledRetry();
  isSyncing = true;
  notifyListeners();

  let batchHadFailure = false;
  let batchHadNetworkFailure = false;
  let batchHadRevocation = false;

  try {
    const settings = await getSettings();
    const primaryUrl = normalizeServerUrl(settings.serverUrl);
    if (!settings.isPaired || !primaryUrl) {
      return;
    }

    const token = await getDeviceToken();
    if (!token) {
      await updateSettings({
        isPaired: false,
        isRegistered: false,
        lastConnectionStatus: 'Not Connected',
        lastConnectionError: REVOKED_DEVICE_ERROR,
      });
      return;
    }

    const networkCheck = await checkNetworkAllowed(settings);
    if (!networkCheck.allowed) {
      return;
    }

    const initialEndpoint = resolveActiveServerEndpoint(
      settings.serverUrl,
      settings.fallbackServerUrl
    );
    let activeBaseUrl = initialEndpoint ? initialEndpoint.activeUrl : primaryUrl;
    let switchedEndpoint = false;

    const pending = await getPendingUploadPhotos();
    for (const photo of pending) {
      const latestSettings = await getSettings();
      const latestNet = await checkNetworkAllowed(latestSettings);
      if (!latestNet.allowed) {
        break;
      }

      const uploadTimeoutMs = (latestSettings.uploadTimeoutSeconds || 60) * 1000;
      const latestEndpoint =
        resolveActiveServerEndpoint(
          latestSettings.serverUrl,
          latestSettings.fallbackServerUrl
        ) ?? initialEndpoint;

      if (!switchedEndpoint && latestEndpoint && latestEndpoint.activeUrl !== activeBaseUrl) {
        activeBaseUrl = latestEndpoint.activeUrl;
      }

      const secondaryUrl =
        latestEndpoint && latestEndpoint.primaryUrl === activeBaseUrl
          ? latestEndpoint.fallbackUrl
          : latestEndpoint?.primaryUrl ?? null;
      const canFallback =
        !switchedEndpoint && Boolean(secondaryUrl && secondaryUrl !== activeBaseUrl);

      let outcome = await uploadSinglePhoto(
        photo,
        activeBaseUrl,
        uploadTimeoutMs,
        canFallback
      );

      if (outcome.networkFailed && canFallback && secondaryUrl) {
        activeBaseUrl = secondaryUrl;
        switchedEndpoint = true;
        outcome = await uploadSinglePhoto(
          outcome.photo ?? photo,
          activeBaseUrl,
          uploadTimeoutMs,
          false
        );
      }

      if (!outcome.failed && !outcome.networkFailed && !outcome.revoked) {
        markServerEndpointReachable(
          latestSettings.serverUrl,
          latestSettings.fallbackServerUrl,
          activeBaseUrl
        );
      }

      if (outcome.revoked) {
        batchHadRevocation = true;
      }
      if (outcome.failed) {
        batchHadFailure = true;
        if (outcome.networkFailed) {
          batchHadNetworkFailure = true;
        }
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
    if (batchHadFailure && !batchHadRevocation) {
      void scheduleForegroundRetryIfNeeded(batchHadNetworkFailure);
    }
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
      await updateSettings({
        isPaired: false,
        isRegistered: false,
        lastConnectionStatus: 'Not Connected',
        lastConnectionError: REVOKED_DEVICE_ERROR,
      });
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

  getUploadFailureSeq(): number {
    return uploadFailureSeq;
  },

  setAppForeground(active: boolean): void {
    isForegroundActive = active;
    if (!active) {
      clearScheduledRetry();
    }
  },

  cancelRetries(): void {
    clearScheduledRetry();
  },

  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
};
