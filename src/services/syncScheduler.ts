import * as Network from 'expo-network';
import {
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
  subscribe: (listener: () => void) => () => void;
}

const listeners = new Set<() => void>();
let activeRun: Promise<void> | null = null;
let isSyncing = false;

function notifyListeners(): void {
  for (const listener of listeners) {
    try {
      listener();
    } catch {
      // Ignore subscriber errors
    }
  }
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

async function uploadSinglePhoto(
  photo: QueuedPhotoRecord,
  serverUrl: string
): Promise<{ stopBatch: boolean }> {
  if (!tempFileExists(photo.localUri)) {
    await updatePhotoStatus(photo.id, 'FAILED', {
      errorMessage: 'This photo is no longer in local storage.',
      incrementRetry: true,
    });
    return { stopBatch: false };
  }

  await updatePhotoStatus(photo.id, 'UPLOADING', { errorMessage: null });
  notifyListeners();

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
      await updatePhotoStatus(photo.id, 'FAILED', {
        errorMessage: initRes.error,
        incrementRetry: true,
      });
      if (initRes.code === 'NETWORK' || initRes.code === 'TIMEOUT') {
        await updateSettings({
          lastConnectionStatus: 'Not Connected',
          lastConnectionError: initRes.error,
        });
        return { stopBatch: true };
      }
      return { stopBatch: false };
    }

    uploadId = initRes.data.uploadId;
    await updatePhotoStatus(photo.id, 'UPLOADING', { serverUploadId: uploadId });
  }

  const putRes = await uploadContent(
    serverUrl,
    uploadId,
    photo.localUri,
    photo.sha256,
    'image/jpeg'
  );

  if (!putRes.ok) {
    await updatePhotoStatus(photo.id, 'FAILED', {
      serverUploadId: uploadId,
      errorMessage: putRes.error,
      incrementRetry: true,
    });
    if (putRes.code === 'NETWORK' || putRes.code === 'TIMEOUT') {
      await updateSettings({
        lastConnectionStatus: 'Not Connected',
        lastConnectionError: putRes.error,
      });
      return { stopBatch: true };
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
        await updatePhotoStatus(photo.id, 'FAILED', {
          serverUploadId: uploadId,
          errorMessage: verifyRes.error,
          incrementRetry: true,
        });
        return {
          stopBatch: verifyRes.code === 'NETWORK' || verifyRes.code === 'TIMEOUT',
        };
      }

      finalStatus = verifyRes.data.status;
      statusError = verifyRes.data.error;

      if (finalStatus === 'SERVER_VERIFIED' || finalStatus === 'FAILED' || finalStatus === 'REJECTED') {
        break;
      }
    }
  }

  // Strictly gate local file deletion on explicit SERVER_VERIFIED durable confirmation
  if (finalStatus === 'SERVER_VERIFIED') {
    await updatePhotoStatus(photo.id, 'SERVER_VERIFIED', {
      serverUploadId: uploadId,
      errorMessage: null,
    });
    deleteTempFile(photo.localUri);
    await updatePhotoStatus(photo.id, 'COMPLETED', {
      serverUploadId: uploadId,
      errorMessage: null,
    });
    await incrementUploadedCount(1);
    await updatePhotoStatus(photo.id, 'LOCAL_CLEANUP', {
      serverUploadId: uploadId,
      errorMessage: null,
    });
    await updateSettings({
      lastConnectionStatus: 'Connected',
      lastConnectionError: null,
      lastServerConnectionAt: Date.now(),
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
    const serverUrl = normalizeServerUrl(settings.serverUrl);
    if (!settings.isPaired || !serverUrl) {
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

    const pending = await getPendingUploadPhotos();
    for (const photo of pending) {
      const latestSettings = await getSettings();
      const latestNet = await checkNetworkAllowed(latestSettings);
      if (!latestNet.allowed) {
        break;
      }

      const { stopBatch } = await uploadSinglePhoto(photo, serverUrl);
      notifyListeners();
      if (stopBatch) {
        break;
      }
    }
  } finally {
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

  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
};
