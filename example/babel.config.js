// The library itself (`@kesha-antonov/react-native-chat`) resolves to its source in metro.config.js,
// not through a Babel alias: an alias rewrites the import to an absolute path on the build machine,
// and Metro keeps import names in the bundle.
module.exports = function (api) {
  api.cache(true)

  return {
    presets: ['babel-preset-expo'],
    plugins: [
      [
        'react-native-worklets/plugin',
        {
          // react-native-streamdown runs remend on a worklet runtime, which needs Bundle Mode
          // and remend forwarded into the generated worklets.
          bundleMode: true,
          importForwarding: {
            moduleNames: ['remend'],
          },
        },
      ],
    ],
  }
}
