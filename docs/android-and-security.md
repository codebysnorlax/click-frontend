# Android, Security, and Limitations

[← Back to README](../README.md) · Previous: [Features & Settings](features-and-settings.md) · Next: [Troubleshooting](troubleshooting.md)

## Expo Go vs. Native Builds

Click includes an Android-only Kotlin module (`modules/instant-preview-snapshot`) and two Expo config plugins (`plugins/`).

| Feature | Expo Go | Development / Preview APK / Production Build |
| --- | --- | --- |
| Camera capture, zoom, timer, flash, grid | Yes | Yes |
| SQLite queue, SecureStore, sync, QR pairing | Yes | Yes |
| Instant `720px` CameraX preview snapshot | No (waits for full-res photo) | Yes |
| Horizontal selfie mirror preserving EXIF tags | No (uses Expo Camera fallback) | Yes |
| Deterministic Android ID UID (`and_<24hex>`) | No (uses random `app_<uuid>` in SecureStore) | Yes |
| `android:usesCleartextTraffic="true"` | Controlled by Expo Go | Enabled via plugin |
| JitPack `dimezisBlurView` native blur | Depends on Expo Go build | Configured via plugin |

## Custom Native Module and Plugins

- **[InstantPreviewSnapshotModule.kt](../modules/instant-preview-snapshot/android/src/main/java/expo/modules/instantpreviewsnapshot/InstantPreviewSnapshotModule.kt)**:
  - `capturePreviewAsync`: Captures a `720px`-max JPEG (quality `75`) from CameraX `PreviewView` into app cache for instant confirmation preview.
  - `flipJpegHorizontalAsync`: Mirrors front-camera JPEGs horizontally (quality `98`), normalizes EXIF orientation, and copies camera EXIF metadata tags.
  - `getDeviceUidAsync`: Computes `and_` + first 24 hex characters of SHA-256(`"click-device-uid:" + ANDROID_ID`), allowing Click Server to recognize the same phone across revocations and re-pairings.
- **[withLocalCleartextTraffic.js](../plugins/withLocalCleartextTraffic.js)**: Sets `android:usesCleartextTraffic="true"` on the Android `<application>` element so standalone APKs can connect to plain HTTP LAN/Tailscale/Termux servers.
- **[withAndroidRepositories.js](../plugins/withAndroidRepositories.js)**: Prepends Google's Maven Central mirror and adds an `exclusiveContent` JitPack repository scoped to `com.github.Dimezis` so `expo-blur` resolves reliably without Maven Central HTTP `429` throttling on cloud CI runners.

## Android Permissions ([app.json](../app.json))

| Permission | Reason |
| --- | --- |
| `CAMERA` | Taking photos and scanning pairing QR codes |
| `VIBRATE` | Optional shutter haptic feedback |
| `READ_MEDIA_IMAGES`, `READ_MEDIA_VISUAL_USER_SELECTED`, `READ_EXTERNAL_STORAGE`, `WRITE_EXTERNAL_STORAGE` | Only used when **Also save to gallery** is turned on |
| `RECORD_AUDIO` | Declared in `app.json`; Click currently captures still photos only (`mode="picture"`) |

## Security and Privacy

- **Keystore storage**: The 256-bit bearer token, persistent device UID, and custom HTTP headers are stored in Android Keystore via `expo-secure-store` — never in SQLite or UI logs.
- **No `.env` secrets**: Nothing secret is compiled into the JavaScript bundle.
- **Header sanitization**: Custom headers reject CR/LF/NUL characters, validate HTTP token syntax, and block overriding reserved headers (`authorization`, `content-type`, `x-content-sha256`, `x-device-uid`, `accept`, `host`, `content-length`).
- **Private capture by default**: Photos remain inside app-private `click_temp/` unless **Also save to gallery** is enabled.
- **Checksum integrity**: Every accepted photo is SHA-256 hashed locally and checked against the server's `verifiedSha256` and `durable: true` confirmation before automatic retention cleanup runs.
- **Cleartext HTTP trade-off**: Because `withLocalCleartextTraffic` enables HTTP globally for LAN/Tailscale convenience, never connect over plain HTTP on public Wi-Fi or the open internet. Use HTTPS (Caddy, Cloudflare Tunnel, `tailscale serve`) or a private Tailscale mesh.
- **Force-erase warning**: Holding **Clear** for 5 seconds in Temporary Local Storage permanently deletes local copies of both backed-up and unsynced photos.

## Known Limitations

- **Foreground sync only**: `syncScheduler` uses a WorkManager-ready boundary without OS background jobs. Automatic uploads run while Click is open in the foreground (on launch, foreground resume, network change, capture acceptance, and foreground retries).
- **Android-primary**: iOS and web scripts exist from Expo defaults, but the custom native module and config plugins are Android-only.
- **No server gallery browser**: You can manage locally cached `click_temp/` files, not browse or download files already stored on Click Server.
- **In-memory upload buffering**: `uploadContent()` reads each JPEG into memory via `file.arrayBuffer()` before sending the `PUT` request.
- **System trust store only**: Self-signed HTTPS certificates require installation in Android's trust store (no custom CA pinning in-app).
- **Unused `RECORD_AUDIO` permission**: Declared in `app.json` despite photo-only capture.
- **No automated test suite**: Verified via `npx tsc --noEmit` and device testing; no Jest/E2E runner is configured.

For backend security details, see [Click Server Security and Troubleshooting](https://github.com/codebysnorlax/click-server/blob/main/docs/security-and-troubleshooting.md).
