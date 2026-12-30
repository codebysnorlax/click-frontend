import { requireOptionalNativeModule } from 'expo-modules-core';

export interface PreviewSnapshotResult {
  uri: string;
  width: number;
  height: number;
}

interface InstantPreviewSnapshotNativeModule {
  capturePreviewAsync(viewTag?: number): Promise<PreviewSnapshotResult | null>;
  flipJpegHorizontalAsync(sourceUri: string, destUri: string): Promise<string>;
  getDeviceUidAsync?(): Promise<string | null>;
  focusAtPointAsync?(
    viewTag: number | undefined,
    normX: number,
    normY: number,
    lockFocus: boolean
  ): Promise<boolean>;
  setExposureCompensationAsync?(
    viewTag: number | undefined,
    normalizedBias: number
  ): Promise<boolean>;
  cancelFocusAsync?(viewTag?: number): Promise<boolean>;
}

const NativeModule =
  requireOptionalNativeModule<InstantPreviewSnapshotNativeModule>(
    'InstantPreviewSnapshot'
  );

export function isInstantPreviewAvailable(): boolean {
  return NativeModule !== null;
}

export function isExposureControlAvailable(): boolean {
  return typeof NativeModule?.setExposureCompensationAsync === 'function';
}

export async function getDeviceUidAsync(): Promise<string | null> {
  if (!NativeModule?.getDeviceUidAsync) {
    return null;
  }
  try {
    return await NativeModule.getDeviceUidAsync();
  } catch {
    return null;
  }
}

export async function capturePreviewAsync(
  viewTag?: number
): Promise<PreviewSnapshotResult | null> {
  if (!NativeModule) {
    return null;
  }
  try {
    return await NativeModule.capturePreviewAsync(viewTag);
  } catch {
    return null;
  }
}

export async function flipJpegHorizontalAsync(
  sourceUri: string,
  destUri: string
): Promise<string> {
  if (!NativeModule) {
    return sourceUri;
  }
  return NativeModule.flipJpegHorizontalAsync(sourceUri, destUri);
}

export async function focusAtPointAsync(
  viewTag: number | undefined,
  normX: number,
  normY: number,
  lockFocus: boolean
): Promise<boolean> {
  if (!NativeModule?.focusAtPointAsync) {
    return false;
  }
  try {
    return await NativeModule.focusAtPointAsync(viewTag, normX, normY, lockFocus);
  } catch {
    return false;
  }
}

export async function setExposureCompensationAsync(
  viewTag: number | undefined,
  normalizedBias: number
): Promise<boolean> {
  if (!NativeModule?.setExposureCompensationAsync) {
    return false;
  }
  try {
    return await NativeModule.setExposureCompensationAsync(viewTag, normalizedBias);
  } catch {
    return false;
  }
}

export async function cancelFocusAsync(viewTag?: number): Promise<boolean> {
  if (!NativeModule?.cancelFocusAsync) {
    return false;
  }
  try {
    return await NativeModule.cancelFocusAsync(viewTag);
  } catch {
    return false;
  }
}
