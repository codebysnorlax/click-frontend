import { File } from 'expo-file-system';
import * as SecureStore from 'expo-secure-store';
import type {
  ApiResult,
  DeviceMeResponse,
  PairDeviceRequest,
  PairDeviceResponse,
  RotateTokenResponse,
  UploadInitiateRequest,
  UploadInitiateResponse,
  UploadStatusResponse,
} from '../types/click';

const DEVICE_TOKEN_KEY = 'click_device_token';
const METADATA_TIMEOUT_MS = 10_000;
const CONTENT_UPLOAD_TIMEOUT_MS = 60_000;

export async function getDeviceToken(): Promise<string | null> {
  try {
    return await SecureStore.getItemAsync(DEVICE_TOKEN_KEY);
  } catch {
    return null;
  }
}

export async function setDeviceToken(token: string): Promise<void> {
  await SecureStore.setItemAsync(DEVICE_TOKEN_KEY, token);
}

export async function clearDeviceToken(): Promise<void> {
  try {
    await SecureStore.deleteItemAsync(DEVICE_TOKEN_KEY);
  } catch {
    // Ignore if absent
  }
}

export function normalizeServerUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim().replace(/\/+$/, '');
  if (!trimmed) return null;
  if (!/^https?:\/\/.+/i.test(trimmed)) {
    return null;
  }
  return trimmed;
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
  if (err instanceof Error) {
    const message = err.message.trim();
    if (!message || /^network request failed$/i.test(message)) {
      return fallback;
    }
    return /[.!?]$/.test(message) ? message : `${message}.`;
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

  const result = await executeJsonRequest<PairDeviceResponse>(
    `${baseUrl}/api/v1/devices/pair`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        pairingCode: req.pairingCode.trim(),
        deviceName: req.deviceName.trim() || 'Android Device',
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
    await setDeviceToken(result.data.deviceToken);
  }

  return result;
}

export async function getDeviceMe(
  serverUrl: string
): Promise<ApiResult<DeviceMeResponse>> {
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
      error: "This device isn't paired yet. Pair it in Security settings.",
    };
  }

  return executeJsonRequest<DeviceMeResponse>(
    `${baseUrl}/api/v1/devices/me`,
    {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${token}`,
      },
    },
    METADATA_TIMEOUT_MS
  );
}

export async function rotateDeviceToken(
  serverUrl: string
): Promise<ApiResult<RotateTokenResponse>> {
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
      error: 'No active device token found. Pair this device again.',
    };
  }

  const result = await executeJsonRequest<RotateTokenResponse>(
    `${baseUrl}/api/v1/devices/rotate-token`,
    {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${token}`,
      },
    },
    METADATA_TIMEOUT_MS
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

  return executeJsonRequest<UploadInitiateResponse>(
    `${auth.baseUrl}/api/v1/uploads/initiate`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Authorization: `Bearer ${auth.token}`,
      },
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
  contentType = 'image/jpeg'
): Promise<ApiResult<UploadStatusResponse>> {
  const auth = await resolveUploadAuth(serverUrl);
  if (!auth.ok) {
    return auth;
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), CONTENT_UPLOAD_TIMEOUT_MS);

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
        headers: {
          'Content-Type': contentType,
          'X-Content-SHA256': sha256,
          Accept: 'application/json',
          Authorization: `Bearer ${auth.token}`,
        },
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

  return executeJsonRequest<UploadStatusResponse>(
    `${auth.baseUrl}/api/v1/uploads/${encodeURIComponent(uploadId)}`,
    {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${auth.token}`,
      },
    },
    METADATA_TIMEOUT_MS
  );
}
