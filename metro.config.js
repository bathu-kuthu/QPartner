const { getDefaultConfig } = require('expo/metro-config');
const path = require('path');
const os = require('os');

/** @type {import('expo/metro-config').MetroConfig} */
const config = getDefaultConfig(__dirname);

// Prevent Windows V8 heap OOM across Metro worker threads
config.maxWorkers = Math.min(2, Math.max(1, os.cpus().length - 1));

// Direct react-native-webview to WebView.web.tsx when running on web platform
const defaultResolveRequest = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (platform === 'web' && moduleName === 'react-native-webview') {
    return {
      filePath: path.resolve(__dirname, 'components/ui/WebView.web.tsx'),
      type: 'sourceFile',
    };
  }
  if (defaultResolveRequest) {
    return defaultResolveRequest(context, moduleName, platform);
  }
  return context.resolveRequest(context, moduleName, platform);
};

module.exports = config;
