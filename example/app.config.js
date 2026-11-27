// Metro's port for debug iOS builds, baked into Info.plist at prebuild time:
// `RCT_METRO_PORT=8082 npx expo prebuild --clean`. Without it the app looks for Metro on 8081.
// (Android takes the port at build time instead: `-PreactNativeDevServerPort=8082`.)
module.exports = ({ config }) => {
  // 热更新: the chat service's manifest endpoint, the same server as EXPO_PUBLIC_OPENIM_CHAT_URL
  // (features/im/config.ts), and the channel this build follows. Both are baked in at prebuild.
  const chat = (process.env.EXPO_PUBLIC_OPENIM_CHAT_URL || 'http://127.0.0.1:10008').replace(/\/$/, '')
  config = {
    ...config,
    updates: {
      ...config.updates,
      requestHeaders: { 'expo-channel-name': process.env.XIM_UPDATES_CHANNEL || 'production' },
      url: `${chat}/app_update/manifest`,
    },
  }
  if (process.env.OPENIM_LOCAL_QA === '1')
    config = { ...config, plugins: [...(config.plugins || []), './plugins/withLocalQaNetwork.cjs'] }

  const port = process.env.RCT_METRO_PORT
  if (!port)
    return config

  return {
    ...config,
    ios: {
      ...config.ios,
      infoPlist: { ...config.ios?.infoPlist, RCTMetroPort: String(port) },
    },
  }
}
