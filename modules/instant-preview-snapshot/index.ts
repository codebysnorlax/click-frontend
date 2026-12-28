import { requireOptionalNativeModule } from 'expo-modules-core';

export interface PreviewSnapshotResult {
  uri: string;
  width: number;
  height: number;
}

interface InstantPreviewSnapshotNativeModule {
  capturePreviewAsync(viewTag?: number): Promise<PreviewSnapshotResult | null>;
  flipJpegHorizontalAsync(sourceUri: string, destUri: string): Promise<string>;
}

const NativeModule =
  requireOptionalNativeModule<InstantPreviewSnapshotNativeModule>(
    'InstantPreviewSnapshot'
  );

export function isInstantPreviewAvailable(): boolean {
  return NativeModule !== null;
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
