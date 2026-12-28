const { withAndroidManifest, AndroidConfig } = require('expo/config-plugins');

/**
 * Enables cleartext HTTP traffic in standalone Android APKs so users can connect
 * to self-hosted `click-server` instances over local LAN IPv4 (192.168.x.x),
 * Tailscale (100.x.x.x), or Termux (127.0.0.1), while HTTPS VPS URLs remain supported.
 */
module.exports = function withLocalCleartextTraffic(config) {
  return withAndroidManifest(config, (modConfig) => {
    const application = AndroidConfig.Manifest.getMainApplicationOrThrow(
      modConfig.modResults
    );
    application.$['android:usesCleartextTraffic'] = 'true';
    return modConfig;
  });
};
