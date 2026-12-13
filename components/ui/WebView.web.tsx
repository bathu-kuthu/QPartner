import React, { forwardRef, useImperativeHandle, useRef, useEffect } from 'react';
import { View, StyleSheet } from 'react-native';

export interface WebViewProps {
  source?: { html?: string; uri?: string };
  style?: any;
  onMessage?: (event: { nativeEvent: { data: string } }) => void;
  injectedJavaScript?: string;
  javaScriptEnabled?: boolean;
  domStorageEnabled?: boolean;
  scrollEnabled?: boolean;
  nestedScrollEnabled?: boolean;
  originWhitelist?: string[];
  [key: string]: any;
}

export const WebView = forwardRef<any, WebViewProps>((props, ref) => {
  const iframeRef = useRef<HTMLIFrameElement | null>(null);

  useImperativeHandle(ref, () => ({
    postMessage: (data: string) => {
      try {
        if (iframeRef.current?.contentWindow) {
          iframeRef.current.contentWindow.postMessage(data, '*');
        }
      } catch (e) {
        console.warn('[WebView.web] postMessage error:', e);
      }
    },
    injectJavaScript: (script: string) => {
      try {
        if (iframeRef.current?.contentWindow) {
          (iframeRef.current.contentWindow as any).eval(script);
        }
      } catch (e) {
        console.warn('[WebView.web] injectJavaScript error:', e);
      }
    },
    reload: () => {
      if (iframeRef.current) {
        iframeRef.current.src = iframeRef.current.src;
      }
    },
  }));

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (props.onMessage && event.data) {
        if (iframeRef.current?.contentWindow && event.source !== iframeRef.current.contentWindow) {
          return;
        }
        const data = typeof event.data === 'string' ? event.data : JSON.stringify(event.data);
        props.onMessage({ nativeEvent: { data } });
      }
    };

    window.addEventListener('message', handleMessage);
    return () => {
      window.removeEventListener('message', handleMessage);
    };
  }, [props.onMessage]);

  const htmlContent = props.source?.html
    ? `<!DOCTYPE html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no" />
    <style>
      html, body {
        margin: 0;
        padding: 0;
        width: 100%;
        height: 100%;
        overflow: hidden;
      }
    </style>
    <script>
      window.ReactNativeWebView = {
        postMessage: function(data) {
          window.parent.postMessage(data, '*');
        }
      };
    </script>
  </head>
  <body>
    ${props.source.html}
  </body>
</html>`
    : undefined;

  return (
    <View style={[styles.container, props.style]}>
      <iframe
        ref={iframeRef}
        src={props.source?.uri}
        srcDoc={htmlContent}
        title="QPartner Map View"
        style={{
          width: '100%',
          height: '100%',
          border: 'none',
          pointerEvents: 'auto',
        }}
        sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-modals"
        allow="geolocation; microphone; camera; payment"
      />
    </View>
  );
});

WebView.displayName = 'WebView';

const styles = StyleSheet.create({
  container: {
    flex: 1,
    overflow: 'hidden',
  },
});

export default WebView;
