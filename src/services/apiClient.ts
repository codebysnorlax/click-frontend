import * as Crypto from 'expo-crypto';
import { File } from 'expo-file-system';
import * as SecureStore from 'expo-secure-store';
import { getDeviceUidAsync } from '../../modules/instant-preview-snapshot';
import type {
  ApiErrorCode,
  ApiResult,
  CustomHeader,
  DeviceMeResponse,
  PairDeviceRequest,
  PairDeviceResponse,
  RotateTokenResponse,
  UnpairDeviceResponse,
  UploadInitiateRequest,
  UploadInitiateResponse,
  UploadStatusResponse,
} from '../types/click';

const DEVICE_TOKEN_KEY = 'click_device_token';
const DEVICE_UID_KEY = 'click_device_uid';
const CUSTOM_HEADERS_KEY = 'click_custom_headers';
const MAX_CUSTOM_HEADERS = 3;
const METADATA_TIMEOUT_MS = 10_000;
const CONTENT_UPLOAD_TIMEOUT_MS = 60_000;
export const REVOKED_DEVICE_ERROR =
  'Device access was revoked on the server. Pair this device again.';

export function isAuthRevokedStatus(
  status?: number,
  code?: ApiErrorCode
): boolean {
  return status === 401 || code === 'NO_TOKEN';
}

const RESERVED_HEADER_NAMES = new Set([
  'authorization',
  'content-type',
  'x-content-sha256',
  'x-device-uid',
  'accept',
  'host',
  'content-length',
]);

export function isReservedHeaderName(name: string): boolean {
  return RESERVED_HEADER_NAMES.has(name.trim().toLowerCase());
}

function sanitizeCustomHeaders(raw: unknown): CustomHeader[] {
  if (!Array.isArray(raw)) {
    return [];
  }

  const deduped = new Map<string, CustomHeader>();
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const candidate = item as { name?: unknown; value?: unknown };
    if (typeof candidate.name !== 'string' || typeof candidate.value !== 'string') {
      continue;
    }

    const name = candidate.name.trim();
    const value = candidate.value.trim();
    if (!name || !value) continue;
    if (/[\r\n\0]/.test(name) || /[\r\n\0]/.test(value)) continue;
    if (!/^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/.test(name)) continue;
    if (isReservedHeaderName(name)) continue;

    const key = name.toLowerCase();
    if (deduped.size >= MAX_CUSTOM_HEADERS && !deduped.has(key)) {
      continue;
    }
    deduped.set(key, { name, value });
  }

  return Array.from(deduped.values()).slice(0, MAX_CUSTOM_HEADERS);
}

const CUSTOM_HEADERS_PARSE_EMPTY: CustomHeader[] = [];
let cachedCustomHeaders: CustomHeader[] | undefined;
let customHeadersLoadPromise: Promise<CustomHeader[]> | null = null;
let customHeadersEpoch = 0;

function parseStoredCustomHeaders(raw: string | null): CustomHeader[] {
  if (!raw) return CUSTOM_HEADERS_PARSE_EMPTY;
  try {
    return sanitizeCustomHeaders(JSON.parse(raw));
  } catch {
    return CUSTOM_HEADERS_PARSE_EMPTY;
  }
}

export async function getCustomHeaders(): Promise<CustomHeader[]> {
  if (cachedCustomHeaders !== undefined) {
    return cachedCustomHeaders.map((header) => ({ ...header }));
  }
  if (!customHeadersLoadPromise) {
    const loadEpoch = customHeadersEpoch;
    customHeadersLoadPromise = SecureStore.getItemAsync(CUSTOM_HEADERS_KEY)
      .then((raw) => {
        const parsed = parseStoredCustomHeaders(raw);
        if (customHeadersEpoch === loadEpoch) {
          cachedCustomHeaders = parsed;
          return parsed.map((header) => ({ ...header }));
        }
        return (cachedCustomHeaders ?? []).map((header) => ({ ...header }));
      })
      .catch(() => [])
      .finally(() => {
        customHeadersLoadPromise = null;
      });
  }
  return customHeadersLoadPromise;
}

export async function setCustomHeaders(
  headers: CustomHeader[]
): Promise<CustomHeader[]> {
  const sanitized = sanitizeCustomHeaders(headers);
  customHeadersEpoch += 1;
  customHeadersLoadPromise = null;
  if (sanitized.length === 0) {
    try {
      await SecureStore.deleteItemAsync(CUSTOM_HEADERS_KEY);
    } catch {
      // Ignore if absent
    }
    cachedCustomHeaders = [];
    return [];
  }
  try {
    await SecureStore.setItemAsync(CUSTOM_HEADERS_KEY, JSON.stringify(sanitized));
    cachedCustomHeaders = sanitized;
  } catch (err) {
    cachedCustomHeaders = undefined;
    throw err;
  }
  return sanitized.map((header) => ({ ...header }));
}

async function buildRequestHeaders(
  baseHeaders: Record<string, string>
): Promise<Record<string, string>> {
  const customHeaders = await getCustomHeaders();
  const merged: Record<string, string> = {};
  for (const header of customHeaders) {
    if (!isReservedHeaderName(header.name)) {
      merged[header.name] = header.value;
    }
  }
  return {
    ...merged,
    ...baseHeaders,
  };
}

let cachedDeviceToken: string | null | undefined;
let deviceTokenLoadPromise: Promise<string | null> | null = null;
let deviceTokenEpoch = 0;

export async function getDeviceToken(): Promise<string | null> {
  if (cachedDeviceToken !== undefined) {
    return cachedDeviceToken;
  }
  if (!deviceTokenLoadPromise) {
    const loadEpoch = deviceTokenEpoch;
    deviceTokenLoadPromise = SecureStore.getItemAsync(DEVICE_TOKEN_KEY)
      .then((token) => {
        const normalized = token ?? null;
        if (deviceTokenEpoch === loadEpoch) {
          cachedDeviceToken = normalized;
          return normalized;
        }
        return cachedDeviceToken ?? null;
      })
      .catch(() => null)
      .finally(() => {
        deviceTokenLoadPromise = null;
      });
  }
  return deviceTokenLoadPromise;
}

export async function setDeviceToken(token: string): Promise<void> {
  deviceTokenEpoch += 1;
  deviceTokenLoadPromise = null;
  try {
    await SecureStore.setItemAsync(DEVICE_TOKEN_KEY, token);
    cachedDeviceToken = token;
  } catch (err) {
    cachedDeviceToken = undefined;
    throw err;
  }
}

export async function clearDeviceToken(): Promise<void> {
  deviceTokenEpoch += 1;
  cachedDeviceToken = null;
  deviceTokenLoadPromise = null;
  try {
    await SecureStore.deleteItemAsync(DEVICE_TOKEN_KEY);
  } catch {
    // Ignore if absent
  }
}

let cachedDeviceUidPromise: Promise<string> | null = null;

async function resolveStableDeviceUid(): Promise<string> {
  const nativeUid = await getDeviceUidAsync();
  if (nativeUid && nativeUid.trim()) {
    const trimmed = nativeUid.trim();
    try {
      const stored = await SecureStore.getItemAsync(DEVICE_UID_KEY);
      if (stored !== trimmed) {
        await SecureStore.setItemAsync(DEVICE_UID_KEY, trimmed);
      }
    } catch {
      // Non-fatal if SecureStore backup fails; native ANDROID_ID remains deterministic.
    }
    return trimmed;
  }

  try {
    const existing = await SecureStore.getItemAsync(DEVICE_UID_KEY);
    if (existing && existing.trim()) {
      return existing.trim();
    }
  } catch {
    // Fall through to UUID generation if Keystore read fails.
  }

  const generated = `app_${Crypto.randomUUID().replace(/-/g, '')}`;
  try {
    await SecureStore.setItemAsync(DEVICE_UID_KEY, generated);
  } catch {
    // Non-fatal; cached in memory for the current session.
  }
  return generated;
}

export async function getStableDeviceUid(): Promise<string> {
  if (!cachedDeviceUidPromise) {
    cachedDeviceUidPromise = resolveStableDeviceUid().catch((err) => {
      cachedDeviceUidPromise = null;
      throw err;
    });
  }
  return cachedDeviceUidPromise;
}

export function normalizeServerUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim().replace(/\/+$/, '');
  if (!trimmed) return null;
  if (!/^https?:\/\/.+/i.test(trimmed)) {
    return null;
  }
  return trimmed;
}

let preferFallbackEndpoint = false;
let preferredScopePrimaryUrl: string | null = null;
let preferredScopeFallbackUrl: string | null = null;

function normalizeDistinctFallback(
  primaryUrl: string,
  fallbackServerUrl?: string
): string | null {
  const rawFallback = fallbackServerUrl
    ? normalizeServerUrl(fallbackServerUrl)
    : null;
  return rawFallback && rawFallback !== primaryUrl ? rawFallback : null;
}

function syncPreferredEndpointScope(
  primaryUrl: string | null,
  fallbackUrl: string | null
): void {
  if (
    primaryUrl !== preferredScopePrimaryUrl ||
    fallbackUrl !== preferredScopeFallbackUrl
  ) {
    preferFallbackEndpoint = false;
    preferredScopePrimaryUrl = primaryUrl;
    preferredScopeFallbackUrl = fallbackUrl;
  }
}

export function resetPreferredServerEndpoint(): void {
  preferFallbackEndpoint = false;
}

export function isFallbackEndpointPreferred(
  serverUrl: string,
  fallbackServerUrl?: string
): boolean {
  const primaryUrl = normalizeServerUrl(serverUrl);
  if (!primaryUrl) {
    return false;
  }
  const fallbackUrl = normalizeDistinctFallback(primaryUrl, fallbackServerUrl);
  if (!fallbackUrl) {
    return false;
  }
  syncPreferredEndpointScope(primaryUrl, fallbackUrl);
  return preferFallbackEndpoint;
}

export interface ResolvedServerEndpoint {
  primaryUrl: string;
  fallbackUrl: string | null;
  activeUrl: string;
  secondaryUrl: string | null;
  usingFallback: boolean;
}

export function resolveActiveServerEndpoint(
  serverUrl: string,
  fallbackServerUrl?: string
): ResolvedServerEndpoint | null {
  const primaryUrl = normalizeServerUrl(serverUrl);
  if (!primaryUrl) {
    return null;
  }
  const fallbackUrl = normalizeDistinctFallback(primaryUrl, fallbackServerUrl);
  syncPreferredEndpointScope(primaryUrl, fallbackUrl);

  if (fallbackUrl && preferFallbackEndpoint) {
    return {
      primaryUrl,
      fallbackUrl,
      activeUrl: fallbackUrl,
      secondaryUrl: primaryUrl,
      usingFallback: true,
    };
  }

  return {
    primaryUrl,
    fallbackUrl,
    activeUrl: primaryUrl,
    secondaryUrl: fallbackUrl,
    usingFallback: false,
  };
}

export function markServerEndpointReachable(
  serverUrl: string,
  fallbackServerUrl: string | undefined,
  reachableUrl: string
): void {
  const primaryUrl = normalizeServerUrl(serverUrl);
  if (!primaryUrl) {
    return;
  }
  const fallbackUrl = normalizeDistinctFallback(primaryUrl, fallbackServerUrl);
  syncPreferredEndpointScope(primaryUrl, fallbackUrl);

  const normalizedUsed = normalizeServerUrl(reachableUrl);
  if (!normalizedUsed) {
    return;
  }
  if (fallbackUrl && normalizedUsed === fallbackUrl) {
    preferFallbackEndpoint = true;
  } else if (normalizedUsed === primaryUrl) {
    preferFallbackEndpoint = false;
  }
}

const UNCONFIGURED_URL_ERROR = 'Enter a server URL to connect.';

function formatHttpStatusError(status: number): string {
  if (status === 401 || status === 403) {
    return 'Authentication failed. Check your pairing status or code.';
  }
  if (status === 404) {
    return 'Server endpoint not found. Check your server URL.';
  }
  if (status >= 500) {
    return `Server error (${status}). Try again shortly.`;
  }
  return `Request failed (HTTP ${status}).`;
}

function formatNetworkError(err: unknown, fallback: string): string {
  const rawMessage =
    err instanceof Error
      ? err.message
      : typeof err === 'string'
        ? err
        : '';
  const message = rawMessage.trim();
  if (message) {
    if (/SSLException|Unable to parse TLS packet header/i.test(message)) {
      return 'TLS error: this server appears to use HTTP, not HTTPS. Try http:// instead of https://.';
    }
    if (!/^network request failed$/i.test(message)) {
      return /[.!?]$/.test(message) ? message : `${message}.`;
    }
  }
  return fallback;
}

async function parseErrorMessage(response: Response): Promise<string> {
  try {
    const text = await response.text();
    if (!text) return formatHttpStatusError(response.status);
    try {
      const parsed = JSON.parse(text) as { error?: string; message?: string };
      return parsed.error || parsed.message || formatHttpStatusError(response.status);
    } catch {
      return text.trim().slice(0, 180) || formatHttpStatusError(response.status);
    }
  } catch {
    return formatHttpStatusError(response.status);
  }
}

async function executeJsonRequest<T>(
  url: string,
  init: RequestInit,
  timeoutMs: number
): Promise<ApiResult<T>> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(url, {
      ...init,
      signal: controller.signal,
    });

    if (!response.ok) {
      const msg = await parseErrorMessage(response);
      return {
        ok: false,
        code: 'HTTP',
        status: response.status,
        error: msg,
      };
    }

    const text = await response.text();
    if (!text) {
      return {
        ok: false,
        code: 'INVALID_RESPONSE',
        status: response.status,
        error: 'The server sent an empty response.',
      };
    }

    try {
      const data = JSON.parse(text) as T;
      return {
        ok: true,
        status: response.status,
        data,
      };
    } catch {
      return {
        ok: false,
        code: 'INVALID_RESPONSE',
        status: response.status,
        error: 'The server sent an invalid response.',
      };
    }
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      return {
        ok: false,
        code: 'TIMEOUT',
        error: 'Connection timed out. Make sure the server is running and reachable.',
      };
    }
    return {
      ok: false,
      code: 'NETWORK',
      error: formatNetworkError(
        err,
        "Couldn't reach the server. Check your connection and server URL."
      ),
    };
  } finally {
    clearTimeout(timeoutId);
  }
}

export async function pairDevice(
  req: PairDeviceRequest
): Promise<ApiResult<PairDeviceResponse>> {
  const baseUrl = normalizeServerUrl(req.serverUrl);
  if (!baseUrl) {
    return {
      ok: false,
      code: 'UNCONFIGURED',
      error: 'Enter a valid server URL starting with http:// or https://.',
    };
  }
  if (!req.pairingCode.trim()) {
    return {
      ok: false,
      code: 'UNCONFIGURED',
      error: 'Enter your one-time pairing code.',
    };
  }

  const deviceUid = (req.deviceUid?.trim() || (await getStableDeviceUid())).trim();
  const headers = await buildRequestHeaders({
    'Content-Type': 'application/json',
    Accept: 'application/json',
    'X-Device-UID': deviceUid,
  });

  const result = await executeJsonRequest<PairDeviceResponse>(
    `${baseUrl}/api/v1/devices/pair`,
    {
      method: 'POST',
      headers,
      body: JSON.stringify({
        pairingCode: req.pairingCode.trim(),
        deviceName: req.deviceName.trim() || 'Android Device',
        deviceUid,
      }),
    },
    METADATA_TIMEOUT_MS
  );

  if (result.ok) {
    if (!result.data.deviceToken) {
      return {
        ok: false,
        code: 'INVALID_RESPONSE',
        status: result.status,
        error: "Pairing failed because the server didn't return a device token. Try again.",
      };
    }
    resetPreferredServerEndpoint();
    await setDeviceToken(result.data.deviceToken);
  }

  return result;
}

async function executeDeviceAuthRequest<T>(
  path: string,
  method: 'GET' | 'POST' | 'PATCH',
  serverUrl: string,
  fallbackServerUrl: string | undefined,
  missingTokenError: string,
  timeoutMs = METADATA_TIMEOUT_MS,
  jsonBody?: unknown,
  tokenOverride?: string | null
): Promise<ApiResult<T>> {
  const resolved = resolveActiveServerEndpoint(serverUrl, fallbackServerUrl);
  if (!resolved) {
    return {
      ok: false,
      code: 'UNCONFIGURED',
      error: UNCONFIGURED_URL_ERROR,
    };
  }

  const [storedToken, deviceUid] = await Promise.all([
    tokenOverride !== undefined ? Promise.resolve(tokenOverride) : getDeviceToken(),
    getStableDeviceUid(),
  ]);
  const token = storedToken;
  if (!token) {
    return {
      ok: false,
      code: 'NO_TOKEN',
      error: missingTokenError,
    };
  }

  const baseHeaders: Record<string, string> = {
    Accept: 'application/json',
    Authorization: `Bearer ${token}`,
    'X-Device-UID': deviceUid,
  };
  let body: string | undefined;
  if (jsonBody !== undefined) {
    baseHeaders['Content-Type'] = 'application/json';
    body = JSON.stringify(jsonBody);
  }

  const headers = await buildRequestHeaders(baseHeaders);
  const init: RequestInit = {
    method,
    headers,
    ...(body !== undefined ? { body } : {}),
  };

  const firstRes = await executeJsonRequest<T>(
    `${resolved.activeUrl}${path}`,
    init,
    timeoutMs
  );
  if (firstRes.ok) {
    markServerEndpointReachable(serverUrl, fallbackServerUrl, resolved.activeUrl);
    return firstRes;
  }

  if (
    resolved.secondaryUrl &&
    (firstRes.code === 'NETWORK' || firstRes.code === 'TIMEOUT')
  ) {
    const secondRes = await executeJsonRequest<T>(
      `${resolved.secondaryUrl}${path}`,
      init,
      timeoutMs
    );
    if (secondRes.ok) {
      markServerEndpointReachable(
        serverUrl,
        fallbackServerUrl,
        resolved.secondaryUrl
      );
    }
    return secondRes;
  }

  return firstRes;
}

export async function getDeviceMe(
  serverUrl: string,
  fallbackServerUrl?: string
): Promise<ApiResult<DeviceMeResponse>> {
  return executeDeviceAuthRequest<DeviceMeResponse>(
    '/api/v1/devices/me',
    'GET',
    serverUrl,
    fallbackServerUrl,
    "This device isn't paired yet. Pair it in Security settings."
  );
}

export async function updateDeviceName(
  serverUrl: string,
  deviceName: string,
  fallbackServerUrl?: string
): Promise<ApiResult<DeviceMeResponse>> {
  const trimmed = deviceName.trim();
  if (!trimmed) {
    return {
      ok: false,
      code: 'UNCONFIGURED',
      error: 'Device name cannot be empty.',
    };
  }

  return executeDeviceAuthRequest<DeviceMeResponse>(
    '/api/v1/devices/me',
    'PATCH',
    serverUrl,
    fallbackServerUrl,
    "This device isn't paired yet. Pair it in Security settings.",
    METADATA_TIMEOUT_MS,
    { deviceName: trimmed }
  );
}

export async function rotateDeviceToken(
  serverUrl: string,
  fallbackServerUrl?: string
): Promise<ApiResult<RotateTokenResponse>> {
  const result = await executeDeviceAuthRequest<RotateTokenResponse>(
    '/api/v1/devices/rotate-token',
    'POST',
    serverUrl,
    fallbackServerUrl,
    'No active device token found. Pair this device again.'
  );

  if (result.ok) {
    if (!result.data.deviceToken) {
      return {
        ok: false,
        code: 'INVALID_RESPONSE',
        status: result.status,
        error: "Couldn't rotate the token because the server didn't return a new one. Try again.",
      };
    }
    await setDeviceToken(result.data.deviceToken);
  }

  return result;
}

export async function unpairDevice(
  serverUrl: string,
  fallbackServerUrl?: string,
  tokenOverride?: string | null
): Promise<ApiResult<UnpairDeviceResponse>> {
  return executeDeviceAuthRequest<UnpairDeviceResponse>(
    '/api/v1/devices/unpair',
    'POST',
    serverUrl,
    fallbackServerUrl,
    'No active device token found.',
    3000,
    undefined,
    tokenOverride
  );
}

const UNPAIRED_DEVICE_ERROR = "This device isn't paired with a server.";

async function resolveUploadAuth(
  serverUrl: string
): Promise<
  | { ok: true; baseUrl: string; token: string }
  | { ok: false; code: 'UNCONFIGURED' | 'NO_TOKEN'; error: string }
> {
  const baseUrl = normalizeServerUrl(serverUrl);
  if (!baseUrl) {
    return {
      ok: false,
      code: 'UNCONFIGURED',
      error: UNCONFIGURED_URL_ERROR,
    };
  }

  const token = await getDeviceToken();
  if (!token) {
    return {
      ok: false,
      code: 'NO_TOKEN',
      error: UNPAIRED_DEVICE_ERROR,
    };
  }

  return { ok: true, baseUrl, token };
}

export async function initiateUpload(
  serverUrl: string,
  payload: UploadInitiateRequest
): Promise<ApiResult<UploadInitiateResponse>> {
  const auth = await resolveUploadAuth(serverUrl);
  if (!auth.ok) {
    return auth;
  }

  const headers = await buildRequestHeaders({
    'Content-Type': 'application/json',
    Accept: 'application/json',
    Authorization: `Bearer ${auth.token}`,
  });

  return executeJsonRequest<UploadInitiateResponse>(
    `${auth.baseUrl}/api/v1/uploads/initiate`,
    {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    },
    METADATA_TIMEOUT_MS
  );
}

export async function uploadContent(
  serverUrl: string,
  uploadId: string,
  localUri: string,
  sha256: string,
  contentType = 'image/jpeg',
  timeoutMs = CONTENT_UPLOAD_TIMEOUT_MS
): Promise<ApiResult<UploadStatusResponse>> {
  const auth = await resolveUploadAuth(serverUrl);
  if (!auth.ok) {
    return auth;
  }

  const headers = await buildRequestHeaders({
    'Content-Type': contentType,
    'X-Content-SHA256': sha256,
    Accept: 'application/json',
    Authorization: `Bearer ${auth.token}`,
  });

  const controller = new AbortController();
  const effectiveTimeoutMs =
    Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : CONTENT_UPLOAD_TIMEOUT_MS;
  const timeoutId = setTimeout(() => controller.abort(), effectiveTimeoutMs);

  try {
    const file = new File(localUri);
    if (!file.exists) {
      return {
        ok: false,
        code: 'NETWORK',
        error: 'This photo is no longer in local storage.',
      };
    }

    const bodyBuffer = await file.arrayBuffer();
    const response = await fetch(
      `${auth.baseUrl}/api/v1/uploads/${encodeURIComponent(uploadId)}/content`,
      {
        method: 'PUT',
        headers,
        body: bodyBuffer,
        signal: controller.signal,
      }
    );

    if (!response.ok) {
      const msg = await parseErrorMessage(response);
      return {
        ok: false,
        code: 'HTTP',
        status: response.status,
        error: msg,
      };
    }

    const text = await response.text();
    if (!text) {
      // HTTP 200 without JSON body must NOT be treated as SERVER_VERIFIED
      return {
        ok: true,
        status: response.status,
        data: { uploadId, status: 'UPLOADED_UNVERIFIED' },
      };
    }

    try {
      const parsed = JSON.parse(text) as UploadStatusResponse;
      return {
        ok: true,
        status: response.status,
        data: {
          uploadId: parsed.uploadId || uploadId,
          status: parsed.status || 'UPLOADED_UNVERIFIED',
          verifiedSha256: parsed.verifiedSha256,
          durable: parsed.durable,
          error: parsed.error,
        },
      };
    } catch {
      return {
        ok: true,
        status: response.status,
        data: { uploadId, status: 'UPLOADED_UNVERIFIED' },
      };
    }
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      return {
        ok: false,
        code: 'TIMEOUT',
        error: 'Upload timed out. Check your connection.',
      };
    }
    return {
      ok: false,
      code: 'NETWORK',
      error: formatNetworkError(err, "Upload failed. Couldn't reach the server."),
    };
  } finally {
    clearTimeout(timeoutId);
  }
}

export async function getUploadStatus(
  serverUrl: string,
  uploadId: string
): Promise<ApiResult<UploadStatusResponse>> {
  const auth = await resolveUploadAuth(serverUrl);
  if (!auth.ok) {
    return auth;
  }

  const headers = await buildRequestHeaders({
    Accept: 'application/json',
    Authorization: `Bearer ${auth.token}`,
  });

  return executeJsonRequest<UploadStatusResponse>(
    `${auth.baseUrl}/api/v1/uploads/${encodeURIComponent(uploadId)}`,
    {
      method: 'GET',
      headers,
    },
    METADATA_TIMEOUT_MS
  );
}

/**
 * Probes `/health` across candidate server URLs in parallel and returns the
 * highest-priority URL that responds with HTTP 200, falling back to `candidates[0]`.
 */
export async function probeReachableServerUrl(
  candidateUrls: string[],
  timeoutMs = 2500
): Promise<string> {
  const candidates: string[] = [];
  const seen = new Set<string>();
  for (const raw of candidateUrls) {
    const normalized = normalizeServerUrl(raw);
    if (normalized && !seen.has(normalized)) {
      seen.add(normalized);
      candidates.push(normalized);
    }
  }
  if (candidates.length === 0) {
    return '';
  }

  const headers = await buildRequestHeaders({ Accept: 'application/json' });

  return new Promise<string>((resolve) => {
    let finished = false;
    let bestSuccessIdx = -1;
    let graceTimer: ReturnType<typeof setTimeout> | null = null;
    const states: Array<'pending' | 'ok' | 'fail'> = candidates.map(() => 'pending');
    const controllers: AbortController[] = [];
    const reqTimers: Array<ReturnType<typeof setTimeout>> = [];

    const finish = (selectedUrl: string) => {
      if (finished) return;
      finished = true;
      if (graceTimer) {
        clearTimeout(graceTimer);
        graceTimer = null;
      }
      for (const timer of reqTimers) {
        clearTimeout(timer);
      }
      for (const ctrl of controllers) {
        try {
          ctrl.abort();
        } catch {
          // Ignore abort cleanup errors
        }
      }
      resolve(selectedUrl);
    };

    const tryCompleteFromState = () => {
      if (finished) return;
      if (bestSuccessIdx !== -1) {
        const higherPriorityPending = states
          .slice(0, bestSuccessIdx)
          .some((state) => state === 'pending');
        if (!higherPriorityPending) {
          finish(candidates[bestSuccessIdx]);
          return;
        }
        if (!graceTimer) {
          graceTimer = setTimeout(() => {
            if (bestSuccessIdx !== -1) {
              finish(candidates[bestSuccessIdx]);
            }
          }, 120);
        }
        return;
      }

      if (states.every((state) => state === 'fail')) {
        finish(candidates[0]);
      }
    };

    candidates.forEach((baseUrl, index) => {
      const controller = new AbortController();
      controllers.push(controller);
      const timer = setTimeout(() => {
        controller.abort();
      }, timeoutMs);
      reqTimers.push(timer);

      fetch(`${baseUrl}/health`, {
        method: 'GET',
        headers,
        signal: controller.signal,
      })
        .then((res) => {
          if (res.status === 200) {
            states[index] = 'ok';
            if (bestSuccessIdx === -1 || index < bestSuccessIdx) {
              bestSuccessIdx = index;
            }
          } else {
            states[index] = 'fail';
          }
        })
        .catch(() => {
          states[index] = 'fail';
        })
        .finally(() => {
          clearTimeout(timer);
          tryCompleteFromState();
        });
    });
  });
}

export interface ServerHealthPingResult {
  ok: boolean;
  pingMs: number | null;
  usedFallback?: boolean;
  isNetworkOrTimeout?: boolean;
  revoked?: boolean;
  error?: string;
  serverId?: string;
  serverVersion?: string;
  apiVersion?: string;
  deviceName?: string;
}

type AuthPingAttempt =
  | {
      ok: true;
      pingMs: number;
      serverId?: string;
      serverVersion?: string;
      apiVersion?: string;
      deviceName?: string;
    }
  | { ok: false; isNetworkOrTimeout: boolean; revoked: boolean; error: string };

async function attemptAuthHealthPing(
  baseUrl: string,
  headers: Record<string, string>,
  timeoutMs: number
): Promise<AuthPingAttempt> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const nowFn =
    typeof globalThis.performance?.now === 'function'
      ? () => globalThis.performance.now()
      : () => Date.now();
  const startedAt = nowFn();

  try {
    const res = await fetch(`${baseUrl}/api/v1/devices/me`, {
      method: 'GET',
      headers,
      signal: controller.signal,
    });
    const elapsed = nowFn() - startedAt;
    const pingMs = Math.min(999, Math.max(0, Math.round(elapsed)));

    if (res.status === 401) {
      const msg = await parseErrorMessage(res);
      return {
        ok: false,
        isNetworkOrTimeout: false,
        revoked: true,
        error: msg || REVOKED_DEVICE_ERROR,
      };
    }

    if (!res.ok) {
      const msg = await parseErrorMessage(res);
      return {
        ok: false,
        isNetworkOrTimeout: false,
        revoked: false,
        error: msg,
      };
    }

    const text = await res.text();
    if (!text) {
      return { ok: true, pingMs };
    }
    try {
      const parsed = JSON.parse(text) as Partial<DeviceMeResponse>;
      if (parsed.registered === false) {
        return {
          ok: false,
          isNetworkOrTimeout: false,
          revoked: true,
          error: REVOKED_DEVICE_ERROR,
        };
      }
      return {
        ok: true,
        pingMs,
        serverId: parsed.serverId,
        serverVersion: parsed.serverVersion,
        apiVersion: parsed.apiVersion,
        deviceName: parsed.deviceName,
      };
    } catch {
      return { ok: true, pingMs };
    }
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      return {
        ok: false,
        isNetworkOrTimeout: true,
        revoked: false,
        error: 'Connection timed out. Make sure the server is running and reachable.',
      };
    }
    return {
      ok: false,
      isNetworkOrTimeout: true,
      revoked: false,
      error: formatNetworkError(
        err,
        "Couldn't reach the server. Check your connection and server URL."
      ),
    };
  } finally {
    clearTimeout(timer);
  }
}

async function prepareHealthPingHeaders(): Promise<
  | { ok: true; headers: Record<string, string> }
  | { ok: false; result: ServerHealthPingResult }
> {
  const [token, deviceUid] = await Promise.all([
    getDeviceToken(),
    getStableDeviceUid(),
  ]);
  if (!token) {
    return {
      ok: false,
      result: {
        ok: false,
        pingMs: null,
        isNetworkOrTimeout: false,
        revoked: true,
        error: REVOKED_DEVICE_ERROR,
      },
    };
  }
  const headers = await buildRequestHeaders({
    Accept: 'application/json',
    Authorization: `Bearer ${token}`,
    'X-Device-UID': deviceUid,
  });
  return { ok: true, headers };
}

function mapAttemptToHealthResult(
  attempt: AuthPingAttempt,
  usedFallback: boolean
): ServerHealthPingResult {
  if (attempt.ok) {
    return {
      ok: true,
      pingMs: attempt.pingMs,
      usedFallback,
      serverId: attempt.serverId,
      serverVersion: attempt.serverVersion,
      apiVersion: attempt.apiVersion,
      deviceName: attempt.deviceName,
    };
  }
  return {
    ok: false,
    pingMs: null,
    usedFallback,
    isNetworkOrTimeout: attempt.isNetworkOrTimeout,
    revoked: attempt.revoked,
    error: attempt.error,
  };
}

export async function pingServerHealth(
  serverUrl: string,
  fallbackServerUrl?: string,
  timeoutMs = 4000
): Promise<ServerHealthPingResult> {
  const resolved = resolveActiveServerEndpoint(serverUrl, fallbackServerUrl);
  if (!resolved) {
    return {
      ok: false,
      pingMs: null,
      isNetworkOrTimeout: false,
      error: UNCONFIGURED_URL_ERROR,
    };
  }

  const prep = await prepareHealthPingHeaders();
  if (!prep.ok) {
    return prep.result;
  }

  const first = await attemptAuthHealthPing(resolved.activeUrl, prep.headers, timeoutMs);
  if (first.ok) {
    markServerEndpointReachable(serverUrl, fallbackServerUrl, resolved.activeUrl);
    return mapAttemptToHealthResult(first, resolved.usingFallback);
  }

  if (first.isNetworkOrTimeout && resolved.secondaryUrl) {
    const second = await attemptAuthHealthPing(
      resolved.secondaryUrl,
      prep.headers,
      timeoutMs
    );
    const secondIsFallback = resolved.secondaryUrl === resolved.fallbackUrl;
    if (second.ok) {
      markServerEndpointReachable(
        serverUrl,
        fallbackServerUrl,
        resolved.secondaryUrl
      );
      return mapAttemptToHealthResult(second, secondIsFallback);
    }
    return mapAttemptToHealthResult(second, secondIsFallback);
  }

  return mapAttemptToHealthResult(first, resolved.usingFallback);
}

/**
 * Directly probes the primary server URL without modifying fallback state unless
 * the primary server responds cleanly, so callers can switch back to LAN seamlessly.
 */
export async function probePrimaryServerHealth(
  serverUrl: string,
  fallbackServerUrl?: string,
  timeoutMs = 2500
): Promise<ServerHealthPingResult> {
  const primaryUrl = normalizeServerUrl(serverUrl);
  if (!primaryUrl) {
    return {
      ok: false,
      pingMs: null,
      isNetworkOrTimeout: false,
      error: UNCONFIGURED_URL_ERROR,
    };
  }

  const prep = await prepareHealthPingHeaders();
  if (!prep.ok) {
    return prep.result;
  }

  const attempt = await attemptAuthHealthPing(primaryUrl, prep.headers, timeoutMs);
  if (attempt.ok) {
    markServerEndpointReachable(serverUrl, fallbackServerUrl, primaryUrl);
  }
  return mapAttemptToHealthResult(attempt, false);
}
