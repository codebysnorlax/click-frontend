import * as Device from 'expo-device';
import * as SQLite from 'expo-sqlite';
import type { ThemeMode } from '../theme/tokens';
import type {
  AppSettings,
  CacheRetentionMinutes,
  CameraAspectOption,
  CameraGridOption,
  ConnectionStatus,
  PhotoLifecycleState,
  QueuedPhotoRecord,
  SyncStats,
  UploadTimeoutSeconds,
} from '../types/click';

const DB_NAME = 'click.db';

interface SettingRow {
  key: string;
  value: string;
}

interface PhotoQueueRow {
  id: string;
  local_uri: string;
  file_name: string;
  size_bytes: number;
  sha256: string;
  status: string;
  server_upload_id: string | null;
  error_message: string | null;
  retry_count: number;
  created_at: number;
  updated_at: number;
  verified_at: number | null;
}

let dbInstance: SQLite.SQLiteDatabase | null = null;
let initPromise: Promise<SQLite.SQLiteDatabase> | null = null;

function getDefaultDeviceName(): string {
  return Device.deviceName || Device.modelName || 'Android Device';
}

function parseBoolean(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined) return fallback;
  return value === 'true';
}

function parseNullableNumber(value: string | undefined): number | null {
  if (!value) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function parseThemeMode(value: string | undefined): ThemeMode {
  return value === 'light' ? 'light' : 'dark';
}

function parseConnectionStatus(value: string | undefined): ConnectionStatus {
  return value === 'Connected' ? 'Connected' : 'Not Connected';
}

function parseUploadTimeoutSeconds(value: string | undefined): UploadTimeoutSeconds {
  const num = Number(value);
  if (num === 30 || num === 60 || num === 120) return num;
  return 60;
}

function parseCacheRetentionMinutes(value: string | undefined): CacheRetentionMinutes {
  if (value === undefined || value === '') return 60;
  const num = Number(value);
  if (num === 0 || num === 15 || num === 30 || num === 60 || num === 120 || num === 180) {
    return num;
  }
  return 60;
}

function parseAspectOption(value: string | undefined): CameraAspectOption {
  if (value === 'Full' || value === '9:16' || value === '3:4' || value === '1:1') {
    return value;
  }
  return '3:4';
}

function parseGridOption(value: string | undefined): CameraGridOption {
  return value === '3x3' ? '3x3' : 'off';
}

function mapPhotoRow(row: PhotoQueueRow): QueuedPhotoRecord {
  return {
    id: row.id,
    localUri: row.local_uri,
    fileName: row.file_name,
    sizeBytes: row.size_bytes,
    sha256: row.sha256,
    status: row.status as PhotoLifecycleState,
    serverUploadId: row.server_upload_id,
    errorMessage: row.error_message,
    retryCount: row.retry_count,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    verifiedAt: row.verified_at ?? null,
  };
}

async function ensureDatabase(): Promise<SQLite.SQLiteDatabase> {
  if (dbInstance) {
    return dbInstance;
  }

  if (!initPromise) {
    initPromise = (async () => {
      const db = await SQLite.openDatabaseAsync(DB_NAME);

      await db.execAsync(`
        PRAGMA journal_mode = WAL;
        CREATE TABLE IF NOT EXISTS app_settings (
          key TEXT PRIMARY KEY NOT NULL,
          value TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS photo_queue (
          id TEXT PRIMARY KEY NOT NULL,
          local_uri TEXT NOT NULL,
          file_name TEXT NOT NULL,
          size_bytes INTEGER NOT NULL,
          sha256 TEXT NOT NULL,
          status TEXT NOT NULL,
          server_upload_id TEXT,
          error_message TEXT,
          retry_count INTEGER NOT NULL DEFAULT 0,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          verified_at INTEGER
        );
        CREATE INDEX IF NOT EXISTS idx_photo_queue_status_created
          ON photo_queue (status, created_at);
      `);

      const columns = await db.getAllAsync<{ name: string }>('PRAGMA table_info(photo_queue)');
      if (!columns.some((col) => col.name === 'verified_at')) {
        await db.execAsync('ALTER TABLE photo_queue ADD COLUMN verified_at INTEGER');
      }

      const defaultEntries: [string, string][] = [
        ['theme', 'dark'],
        ['server_url', ''],
        ['fallback_server_url', ''],
        ['server_id', ''],
        ['device_id', ''],
        ['device_name', getDefaultDeviceName()],
        ['device_name_dirty', 'false'],
        ['is_paired', 'false'],
        ['is_registered', 'false'],
        ['allow_wifi', 'true'],
        ['allow_mobile_data', 'true'],
        ['auto_sync', 'true'],
        ['save_to_gallery', 'false'],
        ['upload_timeout_seconds', '60'],
        ['cache_retention_minutes', '60'],
        ['mirror_front_camera', 'true'],
        ['remember_camera_prefs', 'true'],
        ['saved_aspect_ratio', '3:4'],
        ['saved_grid', 'off'],
        ['haptic_shutter', 'true'],
        ['last_synced_at', ''],
        ['last_server_connection_at', ''],
        ['last_connection_status', 'Not Connected'],
        ['last_connection_error', ''],
        ['uploaded_count', '0'],
      ];

      await db.withExclusiveTransactionAsync(async (txn) => {
        for (const [key, value] of defaultEntries) {
          await txn.runAsync(
            'INSERT OR IGNORE INTO app_settings (key, value) VALUES (?, ?)',
            [key, value]
          );
        }

        // Recover any uploads interrupted mid-flight when the process exited
        const now = Date.now();
        await txn.runAsync(
          "UPDATE photo_queue SET status = 'QUEUED', updated_at = ? WHERE status = 'UPLOADING'",
          [now]
        );
      });

      dbInstance = db;
      return db;
    })().catch((err) => {
      initPromise = null;
      throw err;
    });
  }

  return initPromise;
}

export async function initDatabase(): Promise<void> {
  await ensureDatabase();
}

export async function getSettings(): Promise<AppSettings> {
  const db = await ensureDatabase();
  const rows = await db.getAllAsync<SettingRow>('SELECT key, value FROM app_settings');
  const map = new Map<string, string>();
  for (const row of rows) {
    map.set(row.key, row.value);
  }

  const uploadedParsed = Number(map.get('uploaded_count') ?? '0');

  return {
    theme: parseThemeMode(map.get('theme')),
    serverUrl: map.get('server_url') ?? '',
    fallbackServerUrl: map.get('fallback_server_url') ?? '',
    serverId: map.get('server_id') ?? '',
    serverVersion: map.get('server_version') ?? '',
    serverApiVersion: map.get('server_api_version') ?? '',
    deviceId: map.get('device_id') ?? '',
    deviceName: map.get('device_name') || getDefaultDeviceName(),
    deviceNameDirty: parseBoolean(map.get('device_name_dirty'), false),
    isPaired: parseBoolean(map.get('is_paired'), false),
    isRegistered: parseBoolean(map.get('is_registered'), false),
    allowWifi: parseBoolean(map.get('allow_wifi'), true),
    allowMobileData: parseBoolean(map.get('allow_mobile_data'), true),
    autoSync: parseBoolean(map.get('auto_sync'), true),
    saveToGallery: parseBoolean(map.get('save_to_gallery'), false),
    uploadTimeoutSeconds: parseUploadTimeoutSeconds(map.get('upload_timeout_seconds')),
    cacheRetentionMinutes: parseCacheRetentionMinutes(map.get('cache_retention_minutes')),
    mirrorFrontCamera: parseBoolean(map.get('mirror_front_camera'), true),
    rememberCameraPrefs: parseBoolean(map.get('remember_camera_prefs'), true),
    savedAspectRatio: parseAspectOption(map.get('saved_aspect_ratio')),
    savedGrid: parseGridOption(map.get('saved_grid')),
    hapticShutter: parseBoolean(map.get('haptic_shutter'), true),
    lastSyncedAt: parseNullableNumber(map.get('last_synced_at')),
    lastServerConnectionAt: parseNullableNumber(map.get('last_server_connection_at')),
    lastConnectionStatus: parseConnectionStatus(map.get('last_connection_status')),
    lastConnectionError: map.get('last_connection_error') || null,
    uploadedCount: Number.isFinite(uploadedParsed) ? uploadedParsed : 0,
  };
}

export async function updateSettings(partial: Partial<AppSettings>): Promise<AppSettings> {
  const db = await ensureDatabase();
  const entries: [string, string][] = [];

  if (partial.theme !== undefined) entries.push(['theme', partial.theme]);
  if (partial.serverUrl !== undefined) entries.push(['server_url', partial.serverUrl]);
  if (partial.fallbackServerUrl !== undefined) {
    entries.push(['fallback_server_url', partial.fallbackServerUrl]);
  }
  if (partial.serverId !== undefined) entries.push(['server_id', partial.serverId]);
  if (partial.serverVersion !== undefined) entries.push(['server_version', partial.serverVersion]);
  if (partial.serverApiVersion !== undefined) {
    entries.push(['server_api_version', partial.serverApiVersion]);
  }
  if (partial.deviceId !== undefined) entries.push(['device_id', partial.deviceId]);
  if (partial.deviceName !== undefined) entries.push(['device_name', partial.deviceName]);
  if (partial.deviceNameDirty !== undefined) {
    entries.push(['device_name_dirty', String(partial.deviceNameDirty)]);
  }
  if (partial.isPaired !== undefined) entries.push(['is_paired', String(partial.isPaired)]);
  if (partial.isRegistered !== undefined) {
    entries.push(['is_registered', String(partial.isRegistered)]);
  }
  if (partial.allowWifi !== undefined) entries.push(['allow_wifi', String(partial.allowWifi)]);
  if (partial.allowMobileData !== undefined) {
    entries.push(['allow_mobile_data', String(partial.allowMobileData)]);
  }
  if (partial.autoSync !== undefined) entries.push(['auto_sync', String(partial.autoSync)]);
  if (partial.saveToGallery !== undefined) {
    entries.push(['save_to_gallery', String(partial.saveToGallery)]);
  }
  if (partial.uploadTimeoutSeconds !== undefined) {
    entries.push(['upload_timeout_seconds', String(partial.uploadTimeoutSeconds)]);
  }
  if (partial.cacheRetentionMinutes !== undefined) {
    entries.push(['cache_retention_minutes', String(partial.cacheRetentionMinutes)]);
  }
  if (partial.mirrorFrontCamera !== undefined) {
    entries.push(['mirror_front_camera', String(partial.mirrorFrontCamera)]);
  }
  if (partial.rememberCameraPrefs !== undefined) {
    entries.push(['remember_camera_prefs', String(partial.rememberCameraPrefs)]);
  }
  if (partial.savedAspectRatio !== undefined) {
    entries.push(['saved_aspect_ratio', partial.savedAspectRatio]);
  }
  if (partial.savedGrid !== undefined) {
    entries.push(['saved_grid', partial.savedGrid]);
  }
  if (partial.hapticShutter !== undefined) {
    entries.push(['haptic_shutter', String(partial.hapticShutter)]);
  }
  if (partial.lastSyncedAt !== undefined) {
    entries.push(['last_synced_at', partial.lastSyncedAt ? String(partial.lastSyncedAt) : '']);
  }
  if (partial.lastServerConnectionAt !== undefined) {
    entries.push([
      'last_server_connection_at',
      partial.lastServerConnectionAt ? String(partial.lastServerConnectionAt) : '',
    ]);
  }
  if (partial.lastConnectionStatus !== undefined) {
    entries.push(['last_connection_status', partial.lastConnectionStatus]);
  }
  if (partial.lastConnectionError !== undefined) {
    entries.push(['last_connection_error', partial.lastConnectionError ?? '']);
  }
  if (partial.uploadedCount !== undefined) {
    entries.push(['uploaded_count', String(partial.uploadedCount)]);
  }

  if (entries.length > 0) {
    await db.withExclusiveTransactionAsync(async (txn) => {
      for (const [key, value] of entries) {
        await txn.runAsync(
          'INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
          [key, value]
        );
      }
    });
  }

  return getSettings();
}

export async function insertPhoto(
  record: Omit<QueuedPhotoRecord, 'updatedAt' | 'verifiedAt'> & {
    updatedAt?: number;
    verifiedAt?: number | null;
  }
): Promise<QueuedPhotoRecord> {
  const db = await ensureDatabase();
  const updatedAt = record.updatedAt ?? record.createdAt;
  const verifiedAt = record.verifiedAt ?? null;
  await db.runAsync(
    `INSERT INTO photo_queue (
      id, local_uri, file_name, size_bytes, sha256, status,
      server_upload_id, error_message, retry_count, created_at, updated_at, verified_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      record.id,
      record.localUri,
      record.fileName,
      record.sizeBytes,
      record.sha256,
      record.status,
      record.serverUploadId,
      record.errorMessage,
      record.retryCount,
      record.createdAt,
      updatedAt,
      verifiedAt,
    ]
  );

  return {
    ...record,
    updatedAt,
    verifiedAt,
  };
}

export async function updatePhotoStatus(
  id: string,
  status: PhotoLifecycleState,
  options?: {
    serverUploadId?: string | null;
    errorMessage?: string | null;
    incrementRetry?: boolean;
    verifiedAt?: number | null;
  }
): Promise<void> {
  const db = await ensureDatabase();
  const now = Date.now();
  const existing = await getPhotoById(id);
  if (!existing) return;

  const nextServerUploadId =
    options?.serverUploadId !== undefined ? options.serverUploadId : existing.serverUploadId;
  const nextErrorMessage =
    options?.errorMessage !== undefined ? options.errorMessage : existing.errorMessage;
  const nextRetryCount = options?.incrementRetry ? existing.retryCount + 1 : existing.retryCount;
  const nextVerifiedAt =
    options?.verifiedAt !== undefined ? options.verifiedAt : existing.verifiedAt;

  await db.runAsync(
    `UPDATE photo_queue
     SET status = ?, server_upload_id = ?, error_message = ?, retry_count = ?, updated_at = ?, verified_at = ?
     WHERE id = ?`,
    [status, nextServerUploadId, nextErrorMessage, nextRetryCount, now, nextVerifiedAt, id]
  );
}

export async function getPhotoById(id: string): Promise<QueuedPhotoRecord | null> {
  const db = await ensureDatabase();
  const row = await db.getFirstAsync<PhotoQueueRow>(
    'SELECT * FROM photo_queue WHERE id = ?',
    [id]
  );
  return row ? mapPhotoRow(row) : null;
}

export async function getPendingUploadPhotos(): Promise<QueuedPhotoRecord[]> {
  const db = await ensureDatabase();
  const rows = await db.getAllAsync<PhotoQueueRow>(
    "SELECT * FROM photo_queue WHERE status IN ('QUEUED', 'FAILED') ORDER BY created_at ASC"
  );
  return rows.map(mapPhotoRow);
}

export async function getCachedPhotos(): Promise<QueuedPhotoRecord[]> {
  const db = await ensureDatabase();
  const rows = await db.getAllAsync<PhotoQueueRow>(
    "SELECT * FROM photo_queue WHERE status IN ('QUEUED', 'UPLOADING', 'FAILED', 'SERVER_VERIFIED', 'COMPLETED') ORDER BY created_at DESC"
  );
  return rows.map(mapPhotoRow);
}

export async function getClearablePhotos(): Promise<QueuedPhotoRecord[]> {
  const db = await ensureDatabase();
  const rows = await db.getAllAsync<PhotoQueueRow>(
    "SELECT * FROM photo_queue WHERE status IN ('SERVER_VERIFIED', 'COMPLETED') ORDER BY created_at ASC"
  );
  return rows.map(mapPhotoRow);
}

export async function getExpiredVerifiedPhotos(cutoffMs: number): Promise<QueuedPhotoRecord[]> {
  const db = await ensureDatabase();
  const rows = await db.getAllAsync<PhotoQueueRow>(
    "SELECT * FROM photo_queue WHERE status = 'SERVER_VERIFIED' AND COALESCE(verified_at, updated_at) <= ? ORDER BY created_at ASC",
    [cutoffMs]
  );
  return rows.map(mapPhotoRow);
}

export async function deletePhotoRecord(id: string): Promise<void> {
  const db = await ensureDatabase();
  await db.runAsync('DELETE FROM photo_queue WHERE id = ?', [id]);
}

export async function incrementUploadedCount(delta = 1): Promise<number> {
  const settings = await getSettings();
  const next = settings.uploadedCount + delta;
  await updateSettings({
    uploadedCount: next,
    lastSyncedAt: Date.now(),
  });
  return next;
}

export async function getSyncStats(): Promise<SyncStats> {
  const db = await ensureDatabase();
  const counts = await db.getAllAsync<{ status: string; cnt: number }>(
    'SELECT status, COUNT(*) as cnt FROM photo_queue GROUP BY status'
  );
  const settings = await getSettings();

  let waitingCount = 0;
  let uploadingCount = 0;
  let failedCount = 0;
  let completedRowCount = 0;

  for (const row of counts) {
    if (row.status === 'QUEUED' || row.status === 'ACCEPTED') {
      waitingCount += row.cnt;
    } else if (row.status === 'UPLOADING') {
      uploadingCount += row.cnt;
    } else if (row.status === 'FAILED') {
      failedCount += row.cnt;
    } else if (
      row.status === 'SERVER_VERIFIED' ||
      row.status === 'COMPLETED' ||
      row.status === 'LOCAL_CLEANUP'
    ) {
      completedRowCount += row.cnt;
    }
  }

  return {
    waitingCount,
    uploadingCount,
    uploadedCount: Math.max(settings.uploadedCount, completedRowCount),
    failedCount,
    lastSyncedAt: settings.lastSyncedAt,
    lastServerConnectionAt: settings.lastServerConnectionAt,
  };
}
