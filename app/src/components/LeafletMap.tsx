import React, { useRef, useEffect, useMemo } from 'react';
import { WebView } from 'react-native-webview';
import { StyleSheet, View } from 'react-native';

export interface MapMarkerData {
  id: string;
  lat: number;
  lng: number;
  title: string;
  label?: string;
  color: string;
  emoji?: string;
  photoThumb?: string | null;
  shareId?: number;
  isMeetingPoint?: boolean;
  flashMessage?: string | null;
}

interface Props {
  centerLat: number;
  centerLng: number;
  markers: MapMarkerData[];
  onMarkerPress?: (marker: MapMarkerData) => void;
  onCenterChange?: (lat: number, lng: number) => void;
}

export interface LeafletMapRef {
  focusOn: (lat: number, lng: number, targetZoom?: number) => void;
}

const LeafletMap = React.forwardRef<LeafletMapRef, Props>(
  ({ centerLat, centerLng, markers, onMarkerPress, onCenterChange }, ref) => {
    const webViewRef = useRef<WebView>(null);
    const readyRef = useRef(false);
    const pendingFocus = useRef<{ lat: number; lng: number; targetZoom?: number } | null>(null);
    const initialCenterRef = useRef({ lat: centerLat, lng: centerLng });

    const flyTo = (lat: number, lng: number, targetZoom?: number) => {
      // Behåll alltid användarens nuvarande zoomnivå så att den aldrig återställs vid uppdateringar!
      const js = `if (typeof map !== 'undefined') {
        var z = ${targetZoom !== undefined ? targetZoom : 'map.getZoom()'};
        map.flyTo([${lat}, ${lng}], z, { animate: true, duration: 0.8 });
      }; true;`;
      webViewRef.current?.injectJavaScript(js);
    };

    React.useImperativeHandle(ref, () => ({
      focusOn: (lat: number, lng: number, targetZoom?: number) => {
        if (!readyRef.current) {
          pendingFocus.current = { lat, lng, targetZoom };
          return;
        }
        flyTo(lat, lng, targetZoom);
      },
    }));

    // htmlSource memoiseras så att WebView ALDRIG laddar om sidan och återställer kartzoomen
    const htmlSource = useMemo(
      () => ({
        baseUrl: 'https://position-614814853862.europe-north1.run.app',
        html: `
    <!DOCTYPE html>
    <html>
    <head>
      <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no" />
      <meta name="referrer" content="origin" />
      <link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" onerror="this.onerror=null;this.href='https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.css';" />
      <script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
      <script>
        if (typeof L === 'undefined') {
          document.write('<script src="https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.js"><\\/script>');
        }
      </script>
      <style>
        body { padding: 0; margin: 0; background: #e8ecef; }
        html, body, #map { height: 100vh; width: 100vw; background: #e8ecef; }
        .leaflet-tile-pane { filter: grayscale(0.18) sepia(0.11) contrast(0.98) brightness(1.01); }
        @keyframes popIn {
          0% { transform: translateX(-26%) scale(0.5) translateY(8px); opacity: 0; }
          70% { transform: translateX(-26%) scale(1.06) translateY(-2px); opacity: 1; }
          100% { transform: translateX(-26%) scale(1) translateY(0); opacity: 1; }
        }
      </style>
    </head>
    <body>
      <div id="map"></div>
      <script>
        if (typeof L === 'undefined') {
          var el = document.getElementById('map');
          if (el) el.innerHTML = '<div style="display:flex;height:100%;align-items:center;justify-content:center;padding:24px;text-align:center;font-family:-apple-system,sans-serif;color:#475569;font-size:14px;">Kartan kunde inte laddas. Kontrollera internetanslutning eller eventuell annonsblockerare/VPN.</div>';
        } else {
        var map = L.map('map', {
          zoomControl: false,
          maxZoom: 22
        }).setView([${initialCenterRef.current.lat}, ${initialCenterRef.current.lng}], 13);
        var osmLayer = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
          maxZoom: 22,
          maxNativeZoom: 19
        }).addTo(map);

        var tileErrorCount = 0;
        var switchedToFallback = false;
        osmLayer.on('tileerror', function(err) {
          tileErrorCount++;
          if (!switchedToFallback && tileErrorCount >= 2) {
            switchedToFallback = true;
            map.removeLayer(osmLayer);
            L.tileLayer('https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png', {
              subdomains: 'abcd',
              maxZoom: 22,
              maxNativeZoom: 19
            }).addTo(map);
          }
        });

        map.on('moveend', function() {
          var c = map.getCenter();
          if (window.ReactNativeWebView) {
            window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'centerChanged', lat: c.lat, lng: c.lng }));
          }
        });

        var markers = {};

        function updateMarkers(newMarkers) {
          var newIds = {};
          newMarkers.forEach(function(m) {
            newIds[m.id] = true;
            var isUser = m.id === 'me';
            var existing = markers[m.id];
            var prevThumb = existing ? (existing._photoThumb || '') : '';
            var prevEmoji = existing ? (existing._emoji || '') : '';
            var prevLabel = existing ? (existing._label || '') : '';
            var prevFlash = existing ? (existing._flash || '') : '';
            var nextThumb = m.photoThumb || '';
            var nextEmoji = m.emoji || '';
            var nextLabel = m.label || '';
            var nextFlash = m.flashMessage || '';

            if (existing && prevThumb === nextThumb && prevEmoji === nextEmoji && prevLabel === nextLabel && prevFlash === nextFlash) {
              existing.setLatLng([m.lat, m.lng]);
              if (existing.getPopup()) {
                existing.getPopup().setContent(m.title);
              }
            } else {
              if (existing) {
                map.removeLayer(existing);
                delete markers[m.id];
              }
              var marker;

              var speechBubbleHtml = '';
              if (m.flashMessage) {
                var rawFlash = String(m.flashMessage).trim();
                if (rawFlash.length > 40) {
                  rawFlash = rawFlash.slice(0, 40) + '…';
                }
                var safeFlash = rawFlash.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
                var isShortFlash = rawFlash.length <= 22;
                var spanStyle = isShortFlash
                  ? 'position:relative;z-index:2;display:block;white-space:nowrap;'
                  : 'position:relative;z-index:2;display:block;width:165px;white-space:normal;word-break:normal;overflow-wrap:break-word;';
                speechBubbleHtml = '<div style="position:absolute;bottom:100%;margin-bottom:2px;left:50%;transform:translateX(-26%);transform-origin:26% 100%;z-index:999;pointer-events:auto;width:max-content;min-width:96px;padding:10px 20px 19px 20px;box-sizing:border-box;font-size:13px;font-weight:600;color:#0f172a;line-height:1.25;text-align:center;animation:popIn 0.3s cubic-bezier(0.175,0.885,0.32,1.275) forwards;">' +
                  '<svg viewBox="0 0 100 100" preserveAspectRatio="none" style="position:absolute;top:0;left:0;width:100%;height:100%;overflow:visible;z-index:1;pointer-events:none;filter:drop-shadow(0 3px 8px rgba(0,0,0,0.18)) drop-shadow(0 1px 2px rgba(0,0,0,0.10));">' +
                    '<path d="M 50 78 Q 41 91 26 97 Q 34 86 37 76.7 A 48 37.5 0 1 1 50 78 Z" fill="#ffffff" stroke="#111827" stroke-width="1.4" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke" />' +
                  '</svg>' +
                  '<span style="' + spanStyle + '">' + safeFlash + '</span>' +
                '</div>';
              }

              if (m.photoThumb) {
                var photoBadgeText = m.label || (!isUser && m.title ? m.title.split(':')[0].split(' ')[0] : '');
                var clipId = 'photoClip-' + String(m.id).replace(/[^a-zA-Z0-9]/g, '_');
                var thumbHtml = '<svg width="46" height="54" viewBox="0 0 46 54" style="filter:drop-shadow(0 4px 6px rgba(0,0,0,0.4)) drop-shadow(0 1px 2px rgba(0,0,0,0.25));display:block;">' +
                  '<defs>' +
                    '<clipPath id="' + clipId + '">' +
                      '<circle cx="23" cy="20" r="15.5" />' +
                    '</clipPath>' +
                  '</defs>' +
                  '<path d="M 23 52 L 8.1 30.1 A 18 18 0 1 1 37.9 30.1 Z" fill="#000" />' +
                  '<circle cx="23" cy="20" r="16" fill="#fff" />' +
                  '<image href="' + m.photoThumb + '" x="7.5" y="4.5" width="31" height="31" preserveAspectRatio="xMidYMid slice" clip-path="url(#' + clipId + ')" />' +
                '</svg>';
                var photoGroundShadow = '<div style="width:18px;height:5px;background:radial-gradient(ellipse at center,rgba(0,0,0,0.5) 0%,rgba(0,0,0,0) 75%);border-radius:50%;margin-top:-3px;margin-bottom:2px;"></div>';
                var photoBadgeHtml = photoBadgeText ? '<div style="font-size:11px;font-weight:700;color:#fff;background:rgba(15,23,42,0.85);padding:2px 7px;border-radius:10px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:88px;text-align:center;box-shadow:0 2px 4px rgba(0,0,0,0.35);border:1px solid rgba(255,255,255,0.25);">' + photoBadgeText + '</div>' : '';

                marker = L.marker([m.lat, m.lng], {
                  icon: L.divIcon({
                    className: '',
                    html: '<div style="position:relative;display:flex;flex-direction:column;align-items:center;width:90px;overflow:visible;">' + speechBubbleHtml + thumbHtml + photoGroundShadow + photoBadgeHtml + '</div>',
                    iconSize: [90, 80],
                    iconAnchor: [45, 52],
                    popupAnchor: [0, -52],
                  }),
                });
                marker.on('click', function() {
                  if (window.ReactNativeWebView) {
                    window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'markerPress', id: m.id, shareId: m.shareId }));
                  }
                });
              } else if (m.emoji) {
                var isMeeting = Boolean(m.isMeetingPoint || m.emoji === '📍');
                var badgeText = m.label || (isMeeting ? 'Mötesplats' : (!isUser && m.title ? m.title.split(':')[0].split(' ')[0] : ''));
                var emojiNameHtml = badgeText ? '<div style="margin-top:1px;font-size:11px;font-weight:700;color:#fff;background:' + (isMeeting ? 'rgba(15,76,92,0.92)' : 'rgba(15,23,42,0.85)') + ';padding:2px 7px;border-radius:10px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:96px;text-align:center;box-shadow:0 2px 4px rgba(0,0,0,0.35);border:1px solid rgba(255,255,255,0.25);">' + badgeText + '</div>' : '';
                var iconInnerHtml = '<div style="font-size:46px;line-height:1.15;padding-top:4px;overflow:visible;text-align:center;filter:drop-shadow(0 6px 8px rgba(0,0,0,0.35)) drop-shadow(0 1px 2px rgba(0,0,0,0.25));">' + m.emoji + '</div>';
                var groundShadowHtml = isMeeting
                  ? '<div style="width:16px;height:5px;background:radial-gradient(ellipse at center,rgba(0,0,0,0.55) 0%,rgba(0,0,0,0) 75%);border-radius:50%;margin-top:-4px;margin-bottom:2px;"></div>'
                  : '<div style="width:26px;height:7px;background:radial-gradient(ellipse at center,rgba(0,0,0,0.45) 0%,rgba(0,0,0,0) 75%);border-radius:50%;margin-top:-6px;margin-bottom:2px;"></div>';

                marker = L.marker([m.lat, m.lng], {
                  icon: L.divIcon({
                    className: '',
                    html: '<div style="position:relative;display:flex;flex-direction:column;align-items:center;width:100px;overflow:visible;">' + speechBubbleHtml + iconInnerHtml + groundShadowHtml + emojiNameHtml + '</div>',
                    iconSize: [100, 80],
                    iconAnchor: isMeeting ? [50, 52] : [50, 46],
                    popupAnchor: isMeeting ? [0, -50] : [0, -32],
                  }),
                });
                if (m.shareId) {
                  marker.on('click', function() {
                    if (window.ReactNativeWebView) {
                      window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'markerPress', id: m.id, shareId: m.shareId }));
                    }
                  });
                } else {
                  marker.bindPopup(m.title);
                }
              } else {
                marker = L.circleMarker([m.lat, m.lng], {
                  color: m.color,
                  fillColor: m.color,
                  fillOpacity: 1,
                  radius: isUser ? 6 : 8,
                  weight: isUser ? 2 : 0,
                });
                marker.bindPopup(m.title);
              }
              marker._photoThumb = nextThumb;
              marker._emoji = nextEmoji;
              marker._label = nextLabel;
              marker._flash = nextFlash;
              marker.addTo(map);
              markers[m.id] = marker;
            }
          });

          for (var id in markers) {
            if (!newIds[id]) {
              map.removeLayer(markers[id]);
              delete markers[id];
            }
          }
        }
        }
      </script>
    </body>
    </html>
  `,
      }),
      []
    );

    // Skicka in nya markörer via JS när React-staten ändras utan att påverka kartans zoom eller vy
    useEffect(() => {
      const js = `updateMarkers(${JSON.stringify(markers)}); true;`;
      webViewRef.current?.injectJavaScript(js);
    }, [markers]);

    return (
      <View style={styles.container}>
        <WebView
          ref={webViewRef}
          originWhitelist={['*']}
          source={htmlSource}
          style={styles.map}
          scrollEnabled={false}
          onMessage={event => {
            try {
              const payload = JSON.parse(event.nativeEvent.data);
              if (payload?.type === 'markerPress' && onMarkerPress) {
                const found = markers.find(m => m.id === String(payload.id));
                if (found) onMarkerPress(found);
              } else if (payload?.type === 'centerChanged' && onCenterChange) {
                onCenterChange(Number(payload.lat), Number(payload.lng));
              }
            } catch (_) {}
          }}
          onLoadEnd={() => {
            readyRef.current = true;
            webViewRef.current?.injectJavaScript(`updateMarkers(${JSON.stringify(markers)}); true;`);
            if (pendingFocus.current) {
              const { lat, lng, targetZoom } = pendingFocus.current;
              pendingFocus.current = null;
              flyTo(lat, lng, targetZoom);
            }
          }}
          onContentProcessDidTerminate={() => {
            readyRef.current = false;
            webViewRef.current?.reload();
          }}
          onRenderProcessGone={() => {
            readyRef.current = false;
            webViewRef.current?.reload();
          }}
        />
      </View>
    );
  }
);

export default LeafletMap;

const styles = StyleSheet.create({
  container: {
    flex: 1,
    width: '100%',
  },
  map: {
    flex: 1,
  },
});
