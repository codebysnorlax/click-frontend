# Architecture and File Structure

[← Back to README](../README.md) · Previous: [Connecting to Server](connecting-to-server.md) · Next: [Features & Settings](features-and-settings.md)

## System Overview

Click Frontend runs on Android and communicates over HTTP or HTTPS with [Click Server](https://github.com/codebysnorlax/click-server). Local photos live in app-private storage (`click_temp/`), metadata and settings live in SQLite (`click.db`), and secrets live in Android Keystore via `expo-secure-store`.

```mermaid
flowchart LR
  subgraph Phone["Android Device (Click Frontend)"]
    Cam["CameraScreen"]
    Native["instant-preview-snapshot\n(CameraX preview, mirror, UID)"]
    Temp["click_temp/\n(Full-res JPEGs + SHA-256)"]
    LocalDB["SQLite (click.db)\napp_settings + photo_queue"]
    Keystore["expo-secure-store\n(Token, UID, Custom Headers)"]
    Sync["syncScheduler\n(Foreground queue)"]
  end

  subgraph Host["Server Host (Click Server)"]
    API["HTTP API (default :8080)\n/health & /api/v1/*"]
    SrvDB["SQLite (click.db)"]
    Disk["photos/<DeviceName_shortId>/YYYY/MM/"]
  end

  Cam --> Native
  Cam --> Temp
  Temp --> LocalDB
  LocalDB --> Sync
  Keystore --> Sync
  Sync -- "LAN HTTP / Tailscale / Tunnel / HTTPS" --> API
  API --> SrvDB
  API --> Disk
```

## Photo Lifecycle

1. **Capture**: On Android native builds, `instant-preview-snapshot` grabs a `720px` JPEG preview from CameraX `PreviewView` while full-resolution capture runs in the background. In Expo Go, Click waits for `takePictureAsync` directly.
2. **Confirm (3 seconds)**: [ConfirmationOverlay.tsx](../src/components/ConfirmationOverlay.tsx) lets you cancel (deletes temp files) or accept immediately (auto-accepts after 3 seconds).
3. **Stage locally**: Accepted JPEGs move into `click_temp/`, get a SHA-256 digest via `expo-file-system`, optionally copy to the device gallery if **Also save to gallery** is enabled, and enter SQLite `photo_queue` as `QUEUED`.
4. **Upload**: [syncScheduler.ts](../src/services/syncScheduler.ts) runs behind an in-flight mutex (only while the app is foregrounded):
   - Checks Wi-Fi / mobile data toggles against `expo-network`.
   - Calls `POST /api/v1/uploads/initiate` with `clientPhotoId`, `sha256`, `sizeBytes`, `contentType`, and `capturedAt`.
   - Streams bytes via `PUT /api/v1/uploads/{uploadId}/content` with `X-Content-SHA256`.
   - Verifies `status === "SERVER_VERIFIED"`, `durable === true`, and matching `verifiedSha256` (polls `GET /api/v1/uploads/{uploadId}` up to 3 times if needed).
5. **Retention cleanup**: Verified photos stay cached in `click_temp/` until your retention timer elapses (`15m`, `30m`, `1h` default, `2h`, `3h`, or `Never`). Photos in `QUEUED`, `UPLOADING`, or `FAILED` states are never pruned automatically.

On app restart, any row stuck in `UPLOADING` is automatically reset to `QUEUED`.

## Health Polling and Failover

When the app is in the foreground on either the **Camera** or **Settings** screen:

- **Primary endpoint**: Polled every `2.5s` (`4s` timeout) using authenticated `GET /api/v1/devices/me` (detects token revocation immediately and syncs renamed device names).
- **Fallback endpoint**: If the primary endpoint fails with a network/timeout error, Click switches to the fallback URL and polls every `4s`.
- **Return to primary**: When on fallback over Wi-Fi and no upload is active, Click re-probes the primary URL every `60s` (`2.5s` timeout) and switches back when healthy.
- **Retries**: Foreground upload retries run after `1450ms`, `3500ms`, and `7000ms` (up to 3 retries for non-network failures, 1 retry pass after network failures).

## Technology Stack

- **Framework**: Expo SDK 58 (`~58.1.5`), React `19.3.0`, React Native `0.88.2`, TypeScript `~6.0.3` (strict)
- **Navigation**: `@react-navigation/native` (`^7.5.5`), `@react-navigation/native-stack` (`^7.22.0`)
- **Camera & sensors**: `expo-camera`, `expo-media-library`, `expo-sharing`, `expo-sensors`
- **Storage & crypto**: `expo-sqlite`, `expo-file-system`, `expo-secure-store`, `expo-crypto`, `expo-device`
- **Networking**: `expo-network`, `fetch` with `AbortController`
- **UI & motion**: `react-native-reanimated` (`4.7.1`), `react-native-worklets`, `expo-blur`, `react-native-svg`, `@expo/vector-icons`, `react-native-safe-area-context`, `react-native-screens`
- **Native module**: Local Kotlin Expo module ([InstantPreviewSnapshotModule.kt](../modules/instant-preview-snapshot/android/src/main/java/expo/modules/instantpreviewsnapshot/InstantPreviewSnapshotModule.kt))

## Annotated File Structure

```text
click-frontend/
├── App.tsx                             # Root providers (SafeAreaProvider, AppStateProvider) and StatusBar
├── index.ts                            # Expo registerRootComponent entry point
├── app.json                            # App name, version, Android package, permissions, config plugins
├── eas.json                            # EAS build profiles (development, preview APK, production AAB)
├── tsconfig.json                       # Strict TypeScript config extending expo/tsconfig.base
├── package.json                        # Dependencies and npm scripts
├── plugins/
│   ├── withAndroidRepositories.js      # Google Maven mirror + exclusive JitPack repo for BlurView
│   └── withLocalCleartextTraffic.js    # Sets android:usesCleartextTraffic="true" for LAN/Tailscale HTTP
├── modules/
│   └── instant-preview-snapshot/       # Android-only Kotlin Expo module
│       ├── expo-module.config.json     # Registers module for Android platform
│       ├── index.ts                    # JS wrapper with safe optional fallback for Expo Go
│       └── android/.../InstantPreviewSnapshotModule.kt
├── assets/                             # Icons, splash art, noise tile, and optical-glass textures
└── src/
    ├── navigation/
    │   └── RootNavigator.tsx           # Native stack: Camera -> Settings / TempCacheGrid
    ├── context/
    │   └── AppStateContext.tsx         # Global state, health polling, pairing, rename, cache actions
    ├── db/
    │   └── database.ts                 # SQLite WAL schema (app_settings, photo_queue) and startup recovery
    ├── services/
    │   ├── apiClient.ts                # REST client, SecureStore caching, sticky failover, QR probing
    │   ├── storageService.ts           # click_temp/ file ops, SHA-256 hashing, optional gallery export
    │   └── syncScheduler.ts            # Foreground upload mutex, retries, retention pruning
    ├── screens/
    │   ├── CameraScreen.tsx            # Viewfinder, pinch/zoom, capture orchestration, status tooltip
    │   ├── SettingsScreen.tsx          # Server URL, fallback, custom headers, sync, storage, security, theme
    │   └── TempCacheGridScreen.tsx     # Date-grouped local cache grid, preview, share, clear/force-erase
    ├── components/
    │   ├── AmbientCanvas.tsx           # Drifting ambient background glows + Android BlurTargetView host
    │   ├── CameraOptionsMenu.tsx       # Expandable aspect, timer, flash, grid, and Settings trigger
    │   ├── ConfirmationOverlay.tsx     # 3-second photo extraction and confirm/cancel overlay
    │   ├── GlassButton.tsx             # Translucent glass button component
    │   ├── GlassCard.tsx               # BlurView card container with specular border
    │   ├── GlassToastNotification.tsx  # Swipeable status toast notification
    │   ├── GlassToggle.tsx             # Custom toggle switch
    │   ├── GravityShutterButton.tsx    # Accelerometer-weighted shutter button (0°/90°/-90°)
    │   ├── PairServerModal.tsx         # QR scanner and manual pairing overlay
    │   ├── StatusDot.tsx               # Animated sync/check/X icon and live ping readout
    │   └── ZoomDialOverlay.tsx         # Rotary scrubbable zoom dial synchronized with pinch gestures
    ├── theme/
    │   └── tokens.ts                   # Dark/light palettes, spacing, radii, typography, blur values
    └── types/
        └── click.ts                    # Shared TypeScript models and REST API contracts
```

> [!NOTE]
> `AGENTS.md` in the repository root is generic Expo template guidance referencing Expo Router (`src/app/`). The real codebase uses React Navigation in [RootNavigator.tsx](../src/navigation/RootNavigator.tsx).

See the backend counterpart in [Click Server Architecture](https://github.com/codebysnorlax/click-server/blob/main/docs/architecture.md).
