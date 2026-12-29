# Click Frontend

Click Frontend is an Expo and React Native camera app (`v1.1.21`) built primarily for Android. It saves captured photos in private app storage instead of your device gallery, verifies them with SHA-256 checksums, and backs up original-quality JPEGs to a self-hosted [Click Server](https://github.com/codebysnorlax/click-server).

After the server confirms durable storage, Click automatically removes old local copies on a schedule you control. Unsynced photos are never deleted automatically.

## Quick Start

1. Download and install the latest Android APK from [GitHub Releases](https://github.com/codebysnorlax/click-frontend/releases/latest) (or build from source using [Installation and Builds](docs/installation.md)).
2. Set up and start the backend: follow the [Click Server Installation Guide](https://github.com/codebysnorlax/click-server/blob/main/docs/installation.md).
3. Pair your phone via QR code or pairing code: follow [Connecting to Click Server](docs/connecting-to-server.md).

## Documentation

| Guide | What it covers |
| --- | --- |
| [Installation and Builds](docs/installation.md) | Prebuilt APK install, prerequisites, local setup, Expo Go vs. native builds, EAS APK/AAB builds, and dev commands |
| [Connecting to Click Server](docs/connecting-to-server.md) | QR & manual pairing, LAN/Tailscale/Cloudflare/VPS links, fallback URL, custom headers, offline behavior |
| [Architecture and File Structure](docs/architecture.md) | How the app works end-to-end, Mermaid diagram, sync lifecycle, and annotated folder layout |
| [Features and Settings](docs/features-and-settings.md) | Camera controls, instant preview, cache manager (clear vs. force-erase), status indicators, and settings defaults |
| [Android, Security, and Limitations](docs/android-and-security.md) | Native Kotlin module, config plugins, permissions, Keystore security, and known limitations |
| [Troubleshooting](docs/troubleshooting.md) | Common connection, pairing, upload, build, and permission fixes |

## Related Repository

- **Backend**: [Click Server](https://github.com/codebysnorlax/click-server) — zero-CGo Go HTTP server with SQLite (WAL), QR pairing, and atomic photo storage.
  - [Server Deployment Guides (Home Server, NAS, Tailscale, Cloudflare Tunnel, VPS)](https://github.com/codebysnorlax/click-server/blob/main/docs/deployment-guides.md)
  - [Server API Reference](https://github.com/codebysnorlax/click-server/blob/main/docs/api-reference.md)

## At a Glance

- **Stack**: Expo SDK 58 (`~58.1.5`), React `19.3.0`, React Native `0.88.2`, TypeScript `~6.0.3` (strict), Kotlin native module (Android)
- **Storage**: App-private `click_temp/`, SQLite (`click.db`), Android Keystore (`expo-secure-store`)
- **Env files**: None — all configuration is entered in Settings and saved on-device
- **License**: [MIT](LICENSE) (note: `LICENSE` currently retains boilerplate Expo copyright text; confirm with maintainer before redistributing)

## Contributing

1. Branch from `main` and keep changes focused.
2. Use `npx expo install <package>` for Expo/React Native dependencies.
3. Run `npx tsc --noEmit` and `npx expo-doctor` before opening a pull request.
4. Do not commit generated native folders (`android/`, `ios/`), `.env` files, keystores, or SQLite databases.
