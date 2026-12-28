# Features and Settings Reference

[← Back to README](../README.md) · Previous: [Architecture](architecture.md) · Next: [Android & Security](android-and-security.md)

## Camera Screen

- **Shutter button**: Accelerometer-weighted button ([GravityShutterButton.tsx](../src/components/GravityShutterButton.tsx)) that tracks `0°`, `90°`, and `-90°` device orientation.
- **Options menu** (top-left chevron):
  - Aspect ratio: `Full`, `9:16`, `3:4` (default), `1:1`
  - Timer: `Off`, `3s`, `5s`, `10s` (tap shutter during countdown to cancel)
  - Flash: `Off`, `On`, `Auto`
  - Grid: `Off`, `3x3`
  - Shortcut button to **Settings**
- **Zoom**: Two-finger pinch on the viewfinder reveals a scrubbable rotary zoom dial (`1×` to `MAX`).
- **Camera switch**: Toggles between rear and front cameras.
- **Instant confirmation overlay**: Shows each captured photo for 3 seconds. Tap **Cancel** to discard without saving, or **Done** to accept immediately.
- **Temporary cache shortcut**: Bottom-left cloud icon opens the Temporary Local Storage grid.

### Top-right status indicator (`StatusDot`)

| Visual state | Meaning |
| --- | --- |
| Red dot | Unpaired, revoked, or server unreachable (2 consecutive failed checks) |
| Blue animated database + rotating arrow | Photos waiting or actively uploading |
| Green checkmark animation (0.7s) | Photo just verified durably on Click Server |
| Red X animation | An upload failed (will retry in foreground when auto-sync is enabled) |
| Monospace ping (`18ms`) | Connected and idle — green `< 150ms`, amber `< 500ms`, red `>= 500ms` |

Tap the indicator to open a tooltip summarizing the current connection and queue state.

## Temporary Local Storage Grid

Accessed from the bottom-left cloud icon on the Camera screen or **Settings → Storage Information → Temporary Local Storage**.

- Groups cached `click_temp/` files by date (`Today`, `Yesterday`, `This Week`, `Past Month`, etc.) with collapsible headers.
- Displays sync status icons and remaining retention countdowns on `SERVER_VERIFIED` photos.
- **Tap a photo**: Opens full preview with status label, Share button, and Delete button (verified photos animate a liquid countdown bar toward auto-deletion time).
- **Long-press**: Enters multi-select mode to Share or Delete multiple photos.
- **Clear button (short tap)**: Deletes **only** backed-up (`SERVER_VERIFIED` / `COMPLETED`) photos. Unsynced photos are protected.
- **Clear button (hold 5 seconds)**: Force-erases **all** locally cached photos in `click_temp/`, including unsynced ones.

## Settings Reference

All settings persist locally in SQLite (`app_settings`), except secrets which live in `expo-secure-store`.

| Section | Setting | Default | Notes |
| --- | --- | --- | --- |
| **Server Connection** | Server URL | Empty | Primary HTTP/HTTPS URL; changing host clears token & pairing |
| | Test Connection | Action | Syncs pending rename, calls `GET /api/v1/devices/me`, triggers queue |
| **Advanced Connection** | Fallback Server URL | Empty | Used automatically on network/timeout errors |
| | Upload Timeout | `60s` | Options: `30s`, `60s`, `120s` |
| | Custom Headers | None | Up to 3 headers stored in Android Keystore |
| **Device Information** | Device Name | OS device name | Max 80 chars; syncs to server folder name via `PATCH /api/v1/devices/me` |
| **Network Preferences** | Allow uploads over Wi-Fi | On | Controls queue uploads on Wi-Fi |
| | Allow uploads over mobile data | On | Controls queue uploads on cellular |
| | Automatic sync | On | Automatically runs foreground upload queue |
| **Storage Information** | Also save to gallery | Off | Requests gallery write permission only when enabled |
| **Security** | Pair / Re-pair Device | Action | Opens QR scanner or manual pairing form |
| | Rotate Device Token | Action | Replaces token on server and Keystore immediately |
| | Remove Connection | Action | Two-step confirmation; clears local token and sends best-effort unpair |
| **Camera & Cache** | Mirror Front Camera | On | Mirrors selfies horizontally like the preview |
| | Remember Ratio & Grid | On | Persists last aspect ratio and `3x3` grid across launches |
| | Haptic Shutter | On | Subtle vibration (`12ms`) on Android shutter press |
| | Delete Backed-Up Photos After | `1h` | Options: `15m`, `30m`, `1h`, `2h`, `3h`, `Never` |
| **Appearance** | Theme toggle (header icon) | `dark` | Switches between dark and light optical-glass themes |
