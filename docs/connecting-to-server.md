# Connecting to Click Server

[← Back to README](../README.md) · Previous: [Installation](installation.md) · Next: [Architecture](architecture.md)

Click Frontend (on your Android phone) and Click Server (on your PC, home server, NAS, or VPS) are separate apps that work together over HTTP or HTTPS.

## 1. Set Up Your Server First

Before pairing in the app, make sure Click Server is running and reachable. Choose the guide in the **Click Server repository** that matches how you host it:

| Hosting setup | Best for | Click Server guide |
| --- | --- | --- |
| Home PC / Ubuntu Server (LAN) | Fast backups on home Wi-Fi | [Home Server (LAN)](https://github.com/codebysnorlax/click-server/blob/main/docs/deployment-guides.md#1-home-server--ubuntu-pc-lan) |
| NAS (Linux / TrueNAS / OMV / Unraid) | Dedicated storage boxes | [NAS Setup](https://github.com/codebysnorlax/click-server/blob/main/docs/deployment-guides.md#2-nas-setup) |
| Tailscale | Private remote access without opening router ports | [Tailscale Setup](https://github.com/codebysnorlax/click-server/blob/main/docs/deployment-guides.md#3-tailscale-private-mesh) |
| Cloudflare Tunnel | Public HTTPS without port forwarding (supports Zero Trust) | [Cloudflare Tunnel](https://github.com/codebysnorlax/click-server/blob/main/docs/deployment-guides.md#4-cloudflare-tunnel-cloudflared) |
| VPS + Caddy | Always-on cloud server with automatic HTTPS | [VPS + Caddy](https://github.com/codebysnorlax/click-server/blob/main/docs/deployment-guides.md#5-vps-with-caddy-reverse-proxy) |

If you have not installed Click Server yet, start with [Click Server Installation](https://github.com/codebysnorlax/click-server/blob/main/docs/installation.md).

## 2. Verify the Server Is Reachable

From your **phone's browser**, open:

- Local LAN / Tailscale HTTP: `http://<server-ip>:8080/health`
- Remote HTTPS (Cloudflare / Caddy / `tailscale serve`): `https://<your-domain>/health`

Replace `<server-ip>` or `<your-domain>` with the address shown in your Click Server startup panel (or your configured domain).

**Expected result**: You see JSON containing `"status":"ok"` and `"apiVersion":"v1"`.

If the page does not load:
- Confirm the phone and server are on the same Wi-Fi (avoid guest Wi-Fi with client isolation).
- Check that TCP port `8080` is allowed by your host firewall (see [Click Server firewall setup](https://github.com/codebysnorlax/click-server/blob/main/docs/deployment-guides.md#firewall-rules-for-lan)).

## 3. Generate a Pairing Code and QR

On the server host:
- **First run** (0 paired devices): Click Server automatically prints a one-time `XXXX-XXXX` pairing code (valid for 10 minutes) and a QR code.
- **Additional devices**: Press `p` in the running server terminal, or run `./bin/click-server pair` in another terminal.

## 4. Pair in Click Frontend

On your phone, open Click and navigate to: **top-left chevron → Settings → Security → Pair / Re-pair Device**.

### Option A: Pair with QR (Recommended)

1. Tap **Pair with QR** and allow camera permission if prompted.
2. Scan the QR code shown in the Click Server terminal.
3. Click probes all candidate URLs in the QR code against `GET /health` in parallel (`2.5s` timeout), connects to the highest-priority reachable address, and saves the optional public URL as your **Fallback Server URL** if one is not already set.

### Option B: Manual Pairing

1. Enter **Server URL** including `http://` or `https://` and the port if needed (e.g., `http://<server-ip>:8080` or `https://<your-domain>`).
2. Enter the **One-time Pairing Code** (`XXXX-XXXX`).
3. Confirm or edit **Device Name** (up to 80 characters).
4. Tap **Pair**.

### Verify pairing succeeded

- Settings → Server Connection shows:
  - **Connection Status**: `Connected`
  - **Ping**: live latency in `ms`
  - **Pairing Status**: `Paired`
  - **Server ID** and **Server Version**
- Camera screen top-right indicator shows a monospace ping value (green `< 150ms`, amber `< 500ms`, red `>= 500ms`).

## 5. Fallback URL (Home Wi-Fi + Remote Access)

If you use a fast LAN address at home and a remote URL when away (Tailscale, Cloudflare Tunnel, or VPS):

1. Set **Server URL** to your primary address (typically LAN, `http://<server-lan-ip>:8080`).
2. Go to **Settings → Advanced Connection → Fallback Server URL**.
3. Enter your remote address (e.g., `https://<your-domain>` or `http://<tailscale-ip>:8080`) and tap **Save**.

How failover behaves:
- When the primary URL fails with a network or timeout error, Click automatically switches to the fallback URL.
- The active endpoint stays sticky so requests do not stall waiting on an unreachable host.
- While on fallback over Wi-Fi (and not actively uploading), Click re-probes the primary URL every 60 seconds and switches back when it responds.

## 6. Custom Headers (Cloudflare Access / Reverse Proxy Auth)

If your server sits behind Cloudflare Access or another proxy requiring extra authentication headers:

1. Go to **Settings → Advanced Connection → Custom Headers**.
2. Tap **Add Custom Header** and enter the name and value (for example `CF-Access-Client-Id` and `CF-Access-Client-Secret`).
3. Up to 3 headers can be saved. Values are stored in Android Keystore via `expo-secure-store` and masked in the UI.

Reserved headers managed automatically by Click cannot be overridden: `authorization`, `content-type`, `x-content-sha256`, `x-device-uid`, `accept`, `host`, and `content-length`.

See the [Cloudflare Tunnel + Access guide](https://github.com/codebysnorlax/click-server/blob/main/docs/deployment-guides.md#optional-protecting-with-cloudflare-access) in Click Server for matching server setup.

## 7. Switching to a Different Server

1. Go to **Settings → Server Connection → Server URL**.
2. Enter the new server's URL and tap **Save**.
3. Changing the host clears the old device token and resets pairing status automatically.
4. Pair again using a code from the new server.

## 8. What Happens When the Server Is Offline or Revoked

- **Server unreachable**: Photos still capture into private `click_temp/` storage and wait in SQLite as `QUEUED`. After two consecutive failed health checks (when not uploading), the indicator turns red (`Not Connected`). Uploads resume automatically when the app is in the foreground on a reachable network, on network change, or when you tap **Test Connection**.
- **Device revoked**: If the server returns HTTP `401`, Click immediately clears the stored token, marks the device unpaired, cancels retries, and prompts you to pair again. Re-pairing with the same persistent device UID reuses your existing folder on Click Server.

> [!WARNING]
> Plain HTTP is enabled in Android standalone builds for LAN and Tailscale use (`plugins/withLocalCleartextTraffic.js`). Always use HTTPS (Caddy, Cloudflare Tunnel, or `tailscale serve`) or a private Tailscale mesh when connecting outside a trusted local network.
