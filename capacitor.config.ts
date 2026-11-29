import type { CapacitorConfig } from '@capacitor/cli';

/**
 * The Capacitor shell of the app, read by `npx cap add` and `npx cap sync`. `appId` and `appName` name the generated
 * projects and `capacitor.config.json`; the Android and iOS builds take their own id and name (README, "Native app").
 */
const config: CapacitorConfig = {
  appId: process.env.HOPWATCH_APP_ID || 'net.hopwatch.app',
  appName: process.env.HOPWATCH_APP_NAME || 'Hopwatch',
  webDir: 'app/dist',
  plugins: {
    // Every fetch and XHR of the WebView goes through the native HTTP stack: no CORS, native cookie store.
    CapacitorHttp: { enabled: true },
    LocalNotifications: { smallIcon: 'ic_stat_hopwatch', iconColor: '#075757' },
  },
};

export default config;
