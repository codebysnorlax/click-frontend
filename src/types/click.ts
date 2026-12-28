import type { ThemeMode } from '../theme/tokens';

export type PhotoLifecycleState =
  | 'CAPTURED'
  | 'TEMPORARY'
  | 'ACCEPTED'
  | 'QUEUED'
  | 'UPLOADING'
  | 'SERVER_VERIFIED'
  | 'COMPLETED'
  | 'LOCAL_CLEANUP'
  | 'FAILED';

export interface QueuedPhotoRecord {
  id: string;
  localUri: string;
  fileName: string;
  sizeBytes: number;
  sha256: string;
  status: PhotoLifecycleState;
  serverUploadId: string | null;
  errorMessage: string | null;
  retryCount: number;
  createdAt: number;
  updatedAt: number;
  verifiedAt: number | null;
}

export type ConnectionStatus = 'Not Connected' | 'Connected';
export type UploadTimeoutSeconds = 30 | 60 | 120;
export type CacheRetentionMinutes = 15 | 30 | 60 | 120 | 180 | 0;

export interface CustomHeader {
  name: string;
  value: string;
}

export interface AppSettings {
  theme: ThemeMode;
  serverUrl: string;
  fallbackServerUrl: string;
  serverId: string;
  serverVersion: string;
  serverApiVersion: string;
  deviceId: string;
  deviceName: string;
  deviceNameDirty: boolean;
  isPaired: boolean;
  isRegistered: boolean;
  allowWifi: boolean;
  allowMobileData: boolean;
  autoSync: boolean;
  saveToGallery: boolean;
  uploadTimeoutSeconds: UploadTimeoutSeconds;
  cacheRetentionMinutes: CacheRetentionMinutes;
  mirrorFrontCamera: boolean;
  rememberCameraPrefs: boolean;
  savedAspectRatio: CameraAspectOption;
  savedGrid: CameraGridOption;
  hapticShutter: boolean;
  lastSyncedAt: number | null;
  lastServerConnectionAt: number | null;
  lastConnectionStatus: ConnectionStatus;
  lastConnectionError: string | null;
  uploadedCount: number;
}

export interface SyncStats {
  waitingCount: number;
  uploadingCount: number;
  uploadedCount: number;
  failedCount: number;
  lastSyncedAt: number | null;
  lastServerConnectionAt: number | null;
}

export interface StorageStats {
  tempPhotoCount: number;
  tempTotalBytes: number;
  availableDiskBytes: number;
}

// REST API Contracts (Go/Ubuntu Backend)

export interface PairDeviceRequest {
  serverUrl: string;
  pairingCode: string;
  deviceName: string;
  deviceUid?: string;
}

export interface PairDeviceResponse {
  deviceId: string;
  serverId: string;
  deviceToken: string;
  storageDir?: string;
  reconnected?: boolean;
  serverName?: string;
  serverVersion?: string;
  apiVersion?: string;
  pairedAt?: string;
}

export interface DeviceMeResponse {
  deviceId: string;
  deviceName: string;
  storageDir?: string;
  serverId: string;
  serverName?: string;
  registered: boolean;
  serverVersion?: string;
  apiVersion?: string;
  serverTime?: string;
}

export interface RotateTokenResponse {
  deviceToken: string;
  rotatedAt?: string;
}

export interface UnpairDeviceResponse {
  unpaired: boolean;
  deviceId: string;
}

export interface UploadInitiateRequest {
  clientPhotoId: string;
  sha256: string;
  sizeBytes: number;
  contentType: string;
  capturedAt: string;
}

export interface UploadInitiateResponse {
  uploadId: string;
  status?: string;
}

export interface UploadStatusResponse {
  uploadId: string;
  status: string;
  verifiedSha256?: string;
  durable?: boolean;
  error?: string;
}

export type ApiErrorCode =
  | 'UNCONFIGURED'
  | 'NO_TOKEN'
  | 'NETWORK'
  | 'TIMEOUT'
  | 'HTTP'
  | 'INVALID_RESPONSE';

export type ApiResult<T> =
  | {
      ok: true;
      data: T;
      status: number;
    }
  | {
      ok: false;
      error: string;
      status?: number;
      code: ApiErrorCode;
    };

export type RootStackParamList = {
  Camera: undefined;
  Settings: undefined;
  TempCacheGrid: undefined;
};

export type CameraAspectOption = 'Full' | '9:16' | '3:4' | '1:1';
export type CameraTimerOption = 0 | 3 | 5 | 10;
export type CameraFlashOption = 'off' | 'on' | 'auto';
export type CameraGridOption = 'off' | '3x3';
