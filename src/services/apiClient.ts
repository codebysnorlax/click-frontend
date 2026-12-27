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

async function parseErrorMessage(response: Response): Promise<string> {
  try {
    const text = await response.text();
    if (!text) return `HTTP ${response.status}`;
    try {
      const parsed = JSON.parse(text) as { error?: string; message?: string };
      return parsed.error || parsed.message || `HTTP ${response.status}`;
    } catch {
      return text.slice(0, 180);
    }
  } catch {
    return `HTTP ${response.status}`;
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
        error: 'Empty JSON response from server',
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
        error: 'Invalid JSON response from server',
      };
    }
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      return {
        ok: false,
        code: 'TIMEOUT',
        error: 'Request timed out — server unreachable',
      };
    }
    return {
      ok: false,
      code: 'NETWORK',
      error: err instanceof Error ? err.message : 'Not connected — server unreachable',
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
      error: 'Enter a valid http:// or https:// Server URL',
    };
  }
  if (!req.pairingCode.trim()) {
    return {
      ok: false,
      code: 'UNCONFIGURED',
      error: 'One-time Pairing Code is required',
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
        error: 'Server response missing device token',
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
      error: 'Server URL not configured',
    };
  }

  const token = await getDeviceToken();
  if (!token) {
    return {
      ok: false,
      code: 'NO_TOKEN',
      error: 'Device not paired — pair with your server first',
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
      error: 'Server URL not configured',
    };
  }

  const token = await getDeviceToken();
  if (!token) {
    return {
      ok: false,
      code: 'NO_TOKEN',
      error: 'Device not paired — no active token to rotate',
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
        error: 'Server response missing rotated device token',
      };
    }
    await setDeviceToken(result.data.deviceToken);
  }

  return result;
}

export async function initiateUpload(
  serverUrl: string,
  payload: UploadInitiateRequest
): Promise<ApiResult<UploadInitiateResponse>> {
  const baseUrl = normalizeServerUrl(serverUrl);
  if (!baseUrl) {
    return {
      ok: false,
      code: 'UNCONFIGURED',
      error: 'Server URL not configured',
    };
  }

  const token = await getDeviceToken();
  if (!token) {
    return {
      ok: false,
      code: 'NO_TOKEN',
      error: 'Device not paired',
    };
  }

  return executeJsonRequest<UploadInitiateResponse>(
    `${baseUrl}/api/v1/uploads/initiate`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Authorization: `Bearer ${token}`,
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
  const baseUrl = normalizeServerUrl(serverUrl);
  if (!baseUrl) {
    return {
      ok: false,
      code: 'UNCONFIGURED',
      error: 'Server URL not configured',
    };
  }

  const token = await getDeviceToken();
  if (!token) {
    return {
      ok: false,
      code: 'NO_TOKEN',
      error: 'Device not paired',
    };
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), CONTENT_UPLOAD_TIMEOUT_MS);

  try {
    const file = new File(localUri);
    if (!file.exists) {
      return {
        ok: false,
        code: 'NETWORK',
        error: 'Local temporary photo file missing',
      };
    }

    const bodyBuffer = await file.arrayBuffer();
    const response = await fetch(
      `${baseUrl}/api/v1/uploads/${encodeURIComponent(uploadId)}/content`,
      {
        method: 'PUT',
        headers: {
          'Content-Type': contentType,
          'X-Content-SHA256': sha256,
          Accept: 'application/json',
          Authorization: `Bearer ${token}`,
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
        error: 'Upload timed out',
      };
    }
    return {
      ok: false,
      code: 'NETWORK',
      error: err instanceof Error ? err.message : 'Upload failed — network unreachable',
    };
  } finally {
    clearTimeout(timeoutId);
  }
}

export async function getUploadStatus(
  serverUrl: string,
  uploadId: string
): Promise<ApiResult<UploadStatusResponse>> {
  const baseUrl = normalizeServerUrl(serverUrl);
  if (!baseUrl) {
    return {
      ok: false,
      code: 'UNCONFIGURED',
      error: 'Server URL not configured',
    };
  }

  const token = await getDeviceToken();
  if (!token) {
    return {
      ok: false,
      code: 'NO_TOKEN',
      error: 'Device not paired',
    };
  }

  return executeJsonRequest<UploadStatusResponse>(
    `${baseUrl}/api/v1/uploads/${encodeURIComponent(uploadId)}`,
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
