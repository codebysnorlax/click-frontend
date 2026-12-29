# Installation and Builds

[← Back to README](../README.md) · Next: [Connecting to Click Server](connecting-to-server.md)

This guide covers installing the prebuilt Android APK (fastest path) as well as running and building Click Frontend from source.

## Option 1: Install the Prebuilt APK (Recommended for Users)

If you just want to use Click on your Android phone, you do not need Node.js, Android Studio, or Expo.

1. On your Android phone, open the [latest Click Frontend release](https://github.com/codebysnorlax/click-frontend/releases/latest) and download the `.apk` asset.
2. Tap the downloaded APK file to install it (allow "Install unknown apps" for your browser or file manager if Android prompts you).
3. Open Click, then follow [Connecting to Click Server](connecting-to-server.md) to pair with your server.

**Verify**: Open Click and check **Settings → About → App Version** matches the release you downloaded.

---

For building or running from source, continue with the steps below.

## Prerequisites

### Required for all setups

- **Node.js** — verified with `v22.22.1` (npm 12+ recommends `>=22.22.2`, `>=24.15.0`, or `>=26.0.0`).
- **npm** — included with Node.js.
- **A running Click Server** — needed to test pairing and backup. Follow [Click Server Installation](https://github.com/codebysnorlax/click-server/blob/main/docs/installation.md).
- **Physical Android phone** — recommended for camera, accelerometer, and Android Keystore testing.

### Required depending on build method

- **Cloud builds (easiest, no Android Studio needed)**: An Expo account and `eas-cli` (`npx eas-cli@latest`).
- **Local Android native builds**: Android Studio, Android SDK, Java JDK (compatible with Gradle/Expo SDK 58), and USB debugging enabled on your phone.

### Optional

- **Expo Go on Android** — useful for fast JavaScript UI checks, but custom native Android features are disabled (see [Android, Security, and Limitations](android-and-security.md#expo-go-vs-native-builds)).

---

## Step-by-Step Setup

### 1. Clone the repository (Required)

- **What**: Downloads the Click Frontend source code.
- **Why**: You need the project files locally to install packages, typecheck, and run or build the app.

```bash
git clone https://github.com/codebysnorlax/click-frontend.git
cd click-frontend
```

- **Verify**: Run `ls` and confirm `package.json`, `app.json`, `App.tsx`, and `src/` are present.

### 2. Install dependencies (Required)

- **What**: Installs exact package versions from `package-lock.json`.
- **Why**: Metro, Expo CLI, and TypeScript need these packages before anything can run.

```bash
npm ci
```

If you are updating packages, use `npm install` instead.

- **Verify**: Run the TypeScript check:

```bash
npx tsc --noEmit
```

It should finish with exit code `0` and no errors.

### 3. Check Expo SDK compatibility (Optional, recommended)

- **What**: Validates installed packages and `app.json` plugins against Expo SDK 58.
- **Why**: Catches version mismatches before a slow native build.

```bash
npx expo-doctor
```

- **Verify**: Confirm there are no critical dependency or config-plugin errors.

---

## Running the App (Development)

### Option A: Quick start with Metro (Development-only)

- **What**: Starts the Expo Metro bundler.
- **Why**: Serves the JavaScript bundle to Expo Go or an installed Click development client.

```bash
npm start
```

- **Verify**: Metro prints a QR code and menu without errors. Press `a` to launch on a connected Android device/emulator, or run `npm run android`.

> [!NOTE]
> Expo Go skips Click's custom Kotlin module (`instant-preview-snapshot`) and `withLocalCleartextTraffic` manifest plugin. For instant camera preview, mirrored selfies with EXIF tags, deterministic device UIDs, and standalone APK HTTP access, build a development client or preview APK below.

### Available npm scripts

| Command | Purpose |
| --- | --- |
| `npm start` | Start the Metro dev server (`expo start`) |
| `npm run android` | Start Metro and open on Android (`expo start --android`) |
| `npm run ios` | Start Metro and open on iOS (`expo start --ios`; native module is Android-only) |
| `npm run web` | Start Metro for web (`expo start --web`; not a primary target) |
| `npx tsc --noEmit` | Strict TypeScript typecheck |
| `npx expo-doctor` | Check Expo SDK 58 compatibility |
| `npx expo install <pkg>` | Install an SDK 58-compatible package |

---

## Building an Installable Android App

### Option A: Cloud builds with EAS (Recommended)

> [!NOTE]
> `app.json` contains `extra.eas.projectId` for the original maintainer's Expo account. If building under your own account, configure your own EAS project ID first.

1. Sign in to Expo:

```bash
npx eas-cli@latest login
```

2. Run one of the build profiles from [eas.json](../eas.json):

```bash
# Development client (internal, connects to Metro)
npx eas-cli@latest build --platform android --profile development

# Standalone APK you can install directly on your phone
npx eas-cli@latest build --platform android --profile preview

# Production Android App Bundle (.aab for Play Store)
npx eas-cli@latest build --platform android --profile production
```

3. **Verify**: Download and install the APK (`preview` profile) on your Android phone, open Click, and confirm `Settings -> About -> App Version` shows `v1.1.21`.

### Option B: Local native Android build

- **What**: Runs Expo Prebuild and compiles the Android app on your machine using Gradle.
- **Why**: Lets you build and debug native Kotlin code without cloud build queues.

```bash
npx expo run:android
```

- **Verify**: Gradle completes without errors and Click opens on your connected phone or emulator with instant preview active.

> [!IMPORTANT]
> Do not hand-edit generated `android/` or `ios/` folders (both are listed in `.gitignore`). Put native configuration changes in `app.json` or config plugins under `plugins/`.

---

## Environment Variables

Click Frontend uses **no** `.env` files, `process.env`, or `EXPO_PUBLIC_*` variables. All runtime configuration (server URL, fallback URL, custom headers, sync preferences) is entered in the app's Settings screen.

See [Connecting to Click Server](connecting-to-server.md) next to pair your phone.
