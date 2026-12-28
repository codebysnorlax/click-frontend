import * as Crypto from 'expo-crypto';
import { Directory, File, Paths } from 'expo-file-system';
import * as MediaLibrary from 'expo-media-library';
import type { StorageStats } from '../types/click';

const TEMP_DIR_NAME = 'click_temp';

export function getTempDirectory(): Directory {
  return new Directory(Paths.document, TEMP_DIR_NAME);
}

export function ensureTempDirectory(): Directory {
  const dir = getTempDirectory();
  if (!dir.exists) {
    dir.create({ intermediates: true, idempotent: true });
  }
  return dir;
}

export interface TempCaptureResult {
  id: string;
  fileName: string;
  localUri: string;
  sizeBytes: number;
}

/**
 * Moves a freshly captured camera image into Click's app-private `click_temp/` directory.
 */
export async function moveCaptureToTemp(
  sourceUri: string,
  captureId?: string
): Promise<TempCaptureResult> {
  const tempDir = ensureTempDirectory();
  const id = captureId || Crypto.randomUUID();
  const fileName = `${id}.jpg`;
  const sourceFile = new File(sourceUri);
  const destFile = new File(tempDir, fileName);

  try {
    await sourceFile.move(destFile);
  } catch {
    await sourceFile.copy(destFile);
    if (sourceFile.exists) {
      try {
        sourceFile.delete();
      } catch {
        // Best-effort cleanup of transient camera cache source
      }
    }
  }

  return {
    id,
    fileName,
    localUri: destFile.uri,
    sizeBytes: destFile.exists ? destFile.size : 0,
  };
}

export async function computeSha256(localUri: string): Promise<string> {
  const file = new File(localUri);
  return file.digest('SHA-256');
}

export function getFileSize(localUri: string): number {
  try {
    const file = new File(localUri);
    return file.exists ? file.size : 0;
  } catch {
    return 0;
  }
}

export function tempFileExists(localUri: string): boolean {
  try {
    return new File(localUri).exists;
  } catch {
    return false;
  }
}

export function deleteTempFile(localUri: string): void {
  try {
    const file = new File(localUri);
    if (file.exists) {
      file.delete();
    }
  } catch {
    // Ignore if already removed
  }
}

export function getTempStorageUsage(): { count: number; totalBytes: number } {
  try {
    const tempDir = ensureTempDirectory();
    const entries = tempDir.list();
    let count = 0;
    let totalBytes = 0;

    for (const entry of entries) {
      if (entry instanceof File && entry.exists) {
        count += 1;
        totalBytes += entry.size;
      }
    }

    return { count, totalBytes };
  } catch {
    return { count: 0, totalBytes: 0 };
  }
}

export function getAvailableDiskSpace(): number {
  try {
    const space = Paths.availableDiskSpace;
    return Number.isFinite(space) && space > 0 ? space : 0;
  } catch {
    return 0;
  }
}

export function getStorageStats(): StorageStats {
  const usage = getTempStorageUsage();
  return {
    tempPhotoCount: usage.count,
    tempTotalBytes: usage.totalBytes,
    availableDiskBytes: getAvailableDiskSpace(),
  };
}

export async function requestGalleryWritePermission(): Promise<{
  granted: boolean;
  error?: string;
}> {
  try {
    let permission = await MediaLibrary.getPermissionsAsync(true);
    if (!permission.granted) {
      permission = await MediaLibrary.requestPermissionsAsync(true);
    }
    if (!permission.granted) {
      return {
        granted: false,
        error: permission.canAskAgain
          ? 'Allow photo access to save copies to your device gallery.'
          : 'Photo access is turned off. Enable Photos permission for Click in your device settings.',
      };
    }
    return { granted: true };
  } catch {
    return {
      granted: false,
      error: "Couldn't request gallery permission. Try again.",
    };
  }
}

export async function saveToDeviceGalleryIfEnabled(
  localUri: string,
  saveToGallery: boolean
): Promise<{ saved: boolean; error?: string }> {
  if (!saveToGallery) {
    return { saved: false };
  }

  try {
    const file = new File(localUri);
    if (!file.exists) {
      return {
        saved: false,
        error: "Couldn't save to gallery because the photo file is missing.",
      };
    }

    const perm = await requestGalleryWritePermission();
    if (!perm.granted) {
      return { saved: false, error: perm.error };
    }

    const normalizedUri = file.uri.startsWith('file://')
      ? file.uri
      : `file://${file.uri}`;
    await MediaLibrary.Asset.create(normalizedUri);
    return { saved: true };
  } catch {
    return {
      saved: false,
      error: "Couldn't save this photo to your device gallery.",
    };
  }
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return '0 B';
  }
  if (bytes < 1024) {
    return `${Math.round(bytes)} B`;
  }
  const kb = bytes / 1024;
  if (kb < 1024) {
    return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`;
  }
  const mb = kb / 1024;
  if (mb < 1024) {
    return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
  }
  const gb = mb / 1024;
  return `${gb.toFixed(1)} GB`;
}
