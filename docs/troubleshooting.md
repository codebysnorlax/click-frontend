# Troubleshooting

[← Back to README](../README.md) · Previous: [Android & Security](android-and-security.md)

For server-side errors, see [Click Server Security and Troubleshooting](https://github.com/codebysnorlax/click-server/blob/main/docs/security-and-troubleshooting.md).

## Connection and Pairing

### `Couldn't reach the server` or `Connection timed out`
- **Possible cause**: Server is stopped, phone and server are on different Wi-Fi networks (or guest Wi-Fi with client isolation), wrong IP/port, or firewall blocking TCP `8080`.
- **Solution**: Confirm Click Server is running, open `http://<server-ip>:8080/health` from your phone's browser, check your URL scheme and port, and allow TCP `8080` through `ufw` on the server host.
- **Verification**: Browser shows `"status":"ok"`, and **Settings → Test Connection** reports `Connected to server.`.

### `TLS error: this server appears to use HTTP, not HTTPS`
- **Possible cause**: You entered `https://` for a direct LAN or Tailscale Click Server address that serves plain HTTP.
- **Solution**: Switch `https://` to `http://`, or terminate TLS with Caddy, Cloudflare Tunnel, or `tailscale serve`.
- **Verification**: **Test Connection** succeeds without a TLS error.

### `Pairing code has expired` or `Pairing code has already been used`
- **Possible cause**: Pairing codes expire after 10 minutes by default and can only be used once.
- **Solution**: Generate a new code on the server host (press `p` in the running terminal or run `./bin/click-server pair`).
- **Verification**: Pairing returns `Connected` and stores a new token in Android Keystore.

### `Too many pairing attempts` (HTTP `429`)
- **Possible cause**: Click Server limits pairing attempts to 10 per 5 minutes per source IP. Behind a reverse proxy on `127.0.0.1`, all clients share one bucket.
- **Solution**: Wait 5 minutes, double-check the URL and code, and try again once.
- **Verification**: Pairing succeeds with HTTP `200`.

### `Device access was revoked on the server`
- **Possible cause**: The device was revoked on Click Server (`devices revoke` / `remove` or interactive `r`) or unpaired with that token.
- **Solution**: Go to **Settings → Security → Pair / Re-pair Device** and pair with a fresh code. With the same persistent device UID, Click Server reuses your existing folder.
- **Verification**: Status becomes `Paired` / `Connected` and queued photos begin uploading.

## Uploads and Storage

### `Upload exceeds maximum allowed size` (HTTP `413`)
- **Possible cause**: Image size exceeds the server's `CLICK_MAX_UPLOAD_MB` limit (default `50` MiB).
- **Solution**: Raise `CLICK_MAX_UPLOAD_MB` on Click Server and restart it.
- **Verification**: Next foreground retry marks the photo `SERVER_VERIFIED`.

### Gallery export fails when **Also save to gallery** is on
- **Possible cause**: Photo/media permission was denied or turned off in Android settings.
- **Solution**: Enable Photos/Media access under Android **App Info → Click → Permissions**, then toggle **Also save to gallery** off and back on.
- **Verification**: Newly accepted photos appear in your device gallery and `click_temp/`.

### Photos stay in `Waiting` while phone is locked or app is closed
- **Possible cause**: Expected behavior — Click currently runs foreground sync only (no OS WorkManager background jobs).
- **Solution**: Open Click while on Wi-Fi or allowed mobile data so `syncScheduler` finishes the queue.
- **Verification**: The top-right status indicator animates blue and shows a green checkmark once verified.

## Builds

### Android build fails resolving `com.github.Dimezis:BlurView`
- **Possible cause**: Gradle tried fetching `BlurView` from Maven Central (HTTP `429`) or a stale `android/` folder is missing the config plugin patch.
- **Solution**: Regenerate native files with `npx expo prebuild --clean` (or run a clean EAS build) so [withAndroidRepositories.js](../plugins/withAndroidRepositories.js) patches `android/build.gradle`.
- **Verification**: Gradle resolves `com.github.Dimezis:BlurView` from `https://www.jitpack.io`.
