import React, { useMemo, useRef, useState } from 'react';
import {
    Alert,
    Linking,
    Modal,
    Platform,
    StyleSheet,
    Text,
    TouchableOpacity,
    View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Feather } from '@expo/vector-icons';
import WebView from 'react-native-webview';
import { colors, Fonts } from '@/constants/colors';
import { PoiItem, PUNJAI_PULIYAMPATTI_CENTER, useLocalPois } from '@/services/poi.service';

export interface RouteOverviewPoint {
    lat: number;
    lng: number;
    label: string;
}

interface RouteOverviewMapModalProps {
    visible: boolean;
    onClose: () => void;
    title?: string;
    pickup?: RouteOverviewPoint | null;
    drop?: RouteOverviewPoint | null;
    driverCoords?: { lat?: number | null; lng?: number | null } | null;
    initialZoomOut?: boolean;
}

const QPARTNER_VECTOR_STYLE = {
    version: 8,
    glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
    sources: {
        openmaptiles: {
            type: 'vector',
            url: 'https://tiles.openfreemap.org/planet',
            attribution: '© OpenStreetMap contributors | OpenMapTiles',
        },
    },
    layers: [
        { id: 'bg', type: 'background', paint: { 'background-color': '#E5E7EB' } },
        {
            id: 'landcover',
            type: 'fill',
            source: 'openmaptiles',
            'source-layer': 'landcover',
            filter: ['in', ['get', 'class'], ['literal', ['wood', 'forest', 'grass', 'farmland', 'wetland']]],
            paint: { 'fill-color': '#79BF82', 'fill-opacity': 0.55 },
        },
        {
            id: 'water',
            type: 'fill',
            source: 'openmaptiles',
            'source-layer': 'water',
            paint: { 'fill-color': '#62A3CE' },
        },
        {
            id: 'roads-major-casing',
            type: 'line',
            source: 'openmaptiles',
            'source-layer': 'transportation',
            filter: ['in', ['get', 'class'], ['literal', ['motorway', 'trunk', 'primary', 'secondary', 'tertiary']]],
            layout: { 'line-cap': 'round', 'line-join': 'round' },
            paint: { 'line-color': '#9DA6B5', 'line-width': ['interpolate', ['linear'], ['zoom'], 9, 2, 14, 7] },
        },
        {
            id: 'roads-major',
            type: 'line',
            source: 'openmaptiles',
            'source-layer': 'transportation',
            filter: ['in', ['get', 'class'], ['literal', ['motorway', 'trunk', 'primary', 'secondary', 'tertiary']]],
            layout: { 'line-cap': 'round', 'line-join': 'round' },
            paint: { 'line-color': '#FFFFFF', 'line-width': ['interpolate', ['linear'], ['zoom'], 9, 1.2, 14, 5] },
        },
        {
            id: 'roads-minor',
            type: 'line',
            source: 'openmaptiles',
            'source-layer': 'transportation',
            minzoom: 12,
            filter: ['in', ['get', 'class'], ['literal', ['minor', 'service', 'track']]],
            layout: { 'line-cap': 'round', 'line-join': 'round' },
            paint: { 'line-color': '#FFFFFF', 'line-width': ['interpolate', ['linear'], ['zoom'], 12, 0.8, 15, 3] },
        },
        {
            id: 'road-labels',
            type: 'symbol',
            source: 'openmaptiles',
            'source-layer': 'transportation_name',
            minzoom: 12,
            layout: {
                'symbol-placement': 'line',
                'text-field': ['coalesce', ['get', 'name:en'], ['get', 'name']],
                'text-font': ['Noto Sans Bold'],
                'text-size': 11,
            },
            paint: { 'text-color': '#1E293B', 'text-halo-color': '#FFFFFF', 'text-halo-width': 2 },
        },
    ],
};

function buildOverviewMapHtml(
    pois: PoiItem[],
    pickup?: RouteOverviewPoint | null,
    drop?: RouteOverviewPoint | null,
    driverCoords?: { lat?: number | null; lng?: number | null } | null,
    initialZoomOut: boolean = false
): string {
    const centerLat = pickup?.lat ?? drop?.lat ?? driverCoords?.lat ?? PUNJAI_PULIYAMPATTI_CENTER.lat;
    const centerLng = pickup?.lng ?? drop?.lng ?? driverCoords?.lng ?? PUNJAI_PULIYAMPATTI_CENTER.lng;
    const initialZoom = initialZoomOut ? 11.4 : 12.2;

    const payload = JSON.stringify({
        center: [centerLng, centerLat],
        zoneCenter: [PUNJAI_PULIYAMPATTI_CENTER.lng, PUNJAI_PULIYAMPATTI_CENTER.lat],
        initialZoom,
        pickup: pickup ?? null,
        drop: drop ?? null,
        driver:
            driverCoords?.lat != null && driverCoords?.lng != null
                ? { lat: Number(driverCoords.lat), lng: Number(driverCoords.lng) }
                : null,
        pois: pois.map((p) => ({
            name: p.name,
            nameTa: p.nameTa || '',
            lat: p.lat,
            lng: p.lng,
            poiType: p.poiType || 'village',
            zoomTier: p.zoomTier || 1,
        })),
    })
        .replace(/</g, '\\u003c')
        .replace(/>/g, '\\u003e')
        .replace(/&/g, '\\u0026')
        .replace(/\u2028/g, '\\u2028')
        .replace(/\u2029/g, '\\u2029');

    return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1,user-scalable=no" />
<link rel="stylesheet" href="https://unpkg.com/maplibre-gl@3.6.2/dist/maplibre-gl.css" />
<style>
  * { margin: 0; padding: 0; box-sizing: border-box; }
  html, body, #map { width: 100%; height: 100%; overflow: hidden; background: #E5E7EB; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
  .maplibregl-ctrl-bottom-left { display: none; }
  .poi-container { display: flex; flex-direction: column; align-items: center; transform: translate(0, -50%); pointer-events: none; user-select: none; }
  .poi-pill { text-align: center; white-space: nowrap; padding: 2px 7px; border-radius: 999px; background: rgba(255,255,255,0.9); border: 1px solid rgba(15,23,42,0.12); box-shadow: 0 1px 4px rgba(15,23,42,0.14); transition: opacity 0.15s ease; }
  .poi-pill-town { background: #9E00B5; border-color: #7C008E; }
  .poi-en { font-size: 11px; font-weight: 700; color: #0F172A; line-height: 1.2; }
  .poi-pill-town .poi-en { color: #FFFFFF; font-size: 12px; }
  .poi-ta { font-size: 9.5px; font-weight: 600; color: #475569; line-height: 1.2; }
  .poi-pill-town .poi-ta { color: #FDE7FF; }
  .pin-wrap { display: flex; flex-direction: column; align-items: center; }
  .pin-badge { color: #FFFFFF; font-size: 10px; font-weight: 700; padding: 3px 8px; border-radius: 8px; box-shadow: 0 2px 6px rgba(0,0,0,0.28); margin-bottom: 4px; max-width: 170px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .pin-dot { width: 14px; height: 14px; border-radius: 50%; border: 3px solid #FFFFFF; box-shadow: 0 2px 6px rgba(0,0,0,0.3); }
</style>
</head>
<body>
<div id="map"></div>
<script src="https://unpkg.com/maplibre-gl@3.6.2/dist/maplibre-gl.js"></script>
<script>
const DATA = ${payload};
const mapContainer = document.getElementById('map');

function renderOfflineVillageFallback() {
  const root = document.createElement('div');
  root.style.cssText = 'position:relative;width:100%;height:100%;background:radial-gradient(circle at 50% 50%, #F3E8FF 0%, #E5E7EB 68%);overflow:hidden;';

  const ring = document.createElement('div');
  ring.style.cssText = 'position:absolute;left:50%;top:50%;width:78vmin;height:78vmin;transform:translate(-50%,-50%);border-radius:50%;border:2px dashed rgba(158,0,181,0.45);background:rgba(158,0,181,0.04);pointer-events:none;';
  root.appendChild(ring);

  const cLat = DATA.zoneCenter[1];
  const cLng = DATA.zoneCenter[0];
  const span = 0.11;
  const projectPt = (lat, lng) => ({
    x: 50 + ((lng - cLng) / span) * 42,
    y: 50 - ((lat - cLat) / span) * 42,
  });

  const placed = [];
  const tier1 = DATA.pois.filter((p) => (p.zoomTier || 1) === 1).slice(0, 40);
  tier1.forEach((p) => {
    const pt = projectPt(p.lat, p.lng);
    if (pt.x < 6 || pt.x > 94 || pt.y < 6 || pt.y > 94) return;
    if (placed.some((q) => Math.abs(q.x - pt.x) < 15 && Math.abs(q.y - pt.y) < 8)) return;
    placed.push(pt);

    const pill = document.createElement('div');
    pill.className = 'poi-pill' + (p.poiType === 'town' ? ' poi-pill-town' : '');
    pill.style.cssText = 'position:absolute;left:' + pt.x + '%;top:' + pt.y + '%;transform:translate(-50%,-50%);';
    const en = document.createElement('div');
    en.className = 'poi-en';
    en.textContent = p.name;
    pill.appendChild(en);
    if (p.nameTa) {
      const ta = document.createElement('div');
      ta.className = 'poi-ta';
      ta.textContent = p.nameTa;
      pill.appendChild(ta);
    }
    root.appendChild(pill);
  });

  const addFallbackPin = (ptObj, label, color) => {
    if (!ptObj) return;
    const pt = projectPt(ptObj.lat, ptObj.lng);
    const wrap = document.createElement('div');
    wrap.className = 'pin-wrap';
    wrap.style.cssText = 'position:absolute;left:' + Math.min(92, Math.max(8, pt.x)) + '%;top:' + Math.min(92, Math.max(8, pt.y)) + '%;transform:translate(-50%,-100%);z-index:5;';
    const badge = document.createElement('div');
    badge.className = 'pin-badge';
    badge.style.background = color;
    badge.textContent = label;
    const dot = document.createElement('div');
    dot.className = 'pin-dot';
    dot.style.background = color;
    wrap.appendChild(badge);
    wrap.appendChild(dot);
    root.appendChild(wrap);
  };

  if (DATA.driver) addFallbackPin(DATA.driver, 'You', '#2563EB');
  if (DATA.pickup) addFallbackPin(DATA.pickup, 'Pickup: ' + DATA.pickup.label, '#00897B');
  if (DATA.drop) addFallbackPin(DATA.drop, 'Drop: ' + DATA.drop.label, '#E53935');

  mapContainer.appendChild(root);
}

if (typeof window.maplibregl === 'undefined') {
  renderOfflineVillageFallback();
} else {
const map = new maplibregl.Map({
  container: 'map',
  style: ${JSON.stringify(QPARTNER_VECTOR_STYLE)},
  center: DATA.center,
  zoom: DATA.initialZoom,
  attributionControl: true
});
map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');

function makeCircleGeoJson(centerLng, centerLat, radiusKm) {
  const pts = [];
  const steps = 64;
  for (let i = 0; i <= steps; i++) {
    const angle = (i / steps) * 2 * Math.PI;
    const dLat = (radiusKm / 111.32) * Math.cos(angle);
    const dLng = (radiusKm / (111.32 * Math.cos(centerLat * Math.PI / 180))) * Math.sin(angle);
    pts.push([centerLng + dLng, centerLat + dLat]);
  }
  return { type: 'Feature', geometry: { type: 'Polygon', coordinates: [pts] } };
}

function addPin(lat, lng, title, color) {
  const wrap = document.createElement('div');
  wrap.className = 'pin-wrap';
  const badge = document.createElement('div');
  badge.className = 'pin-badge';
  badge.style.background = color;
  badge.textContent = title;
  const dot = document.createElement('div');
  dot.className = 'pin-dot';
  dot.style.background = color;
  wrap.appendChild(badge);
  wrap.appendChild(dot);
  new maplibregl.Marker({ element: wrap, anchor: 'bottom' }).setLngLat([lng, lat]).addTo(map);
}

const poiMarkers = [];
function mountPois() {
  const sorted = [...DATA.pois].sort((a, b) => (a.zoomTier || 1) - (b.zoomTier || 1));
  sorted.forEach((p) => {
    const el = document.createElement('div');
    el.className = 'poi-container';
    const pill = document.createElement('div');
    pill.className = 'poi-pill' + (p.poiType === 'town' ? ' poi-pill-town' : '');
    const en = document.createElement('div');
    en.className = 'poi-en';
    en.textContent = p.name;
    pill.appendChild(en);
    if (p.nameTa) {
      const ta = document.createElement('div');
      ta.className = 'poi-ta';
      ta.textContent = p.nameTa;
      pill.appendChild(ta);
    }
    el.appendChild(pill);
    const marker = new maplibregl.Marker({ element: el, anchor: 'center' })
      .setLngLat([p.lng, p.lat])
      .addTo(map);
    poiMarkers.push({ marker, pill, lat: p.lat, lng: p.lng, tier: p.zoomTier || 1, type: p.poiType });
  });
  updateCollisions();
}

function updateCollisions() {
  const z = map.getZoom();
  const occupied = [];
  const pad = z < 12 ? 12 : 8;
  poiMarkers.forEach((item) => {
    let minZ = 9.0;
    if (item.type === 'town') minZ = 8.0;
    else if (item.tier === 2) minZ = 12.5;
    else if (item.tier >= 3) minZ = 14.2;

    if (z < minZ) {
      item.pill.style.opacity = '0';
      item.pill.style.visibility = 'hidden';
      return;
    }
    const pos = map.project([item.lng, item.lat]);
    const rect = item.pill.getBoundingClientRect();
    const w = rect.width || 90;
    const h = rect.height || 26;
    const box = { left: pos.x - w / 2 - pad, right: pos.x + w / 2 + pad, top: pos.y - h / 2 - pad, bottom: pos.y + h / 2 + pad };
    const hit = occupied.some((b) => !(box.right < b.left || box.left > b.right || box.bottom < b.top || box.top > b.bottom));
    if (hit) {
      item.pill.style.opacity = '0';
      item.pill.style.visibility = 'hidden';
    } else {
      item.pill.style.opacity = '1';
      item.pill.style.visibility = 'visible';
      occupied.push(box);
    }
  });
}

function fitRoute() {
  const pts = [];
  if (DATA.pickup) pts.push([DATA.pickup.lng, DATA.pickup.lat]);
  if (DATA.drop) pts.push([DATA.drop.lng, DATA.drop.lat]);
  if (DATA.driver) pts.push([DATA.driver.lng, DATA.driver.lat]);
  if (pts.length >= 2) {
    const bounds = pts.reduce((b, c) => b.extend(c), new maplibregl.LngLatBounds(pts[0], pts[0]));
    map.fitBounds(bounds, { padding: 64, maxZoom: 13.5, duration: 500 });
  } else if (pts.length === 1) {
    map.flyTo({ center: pts[0], zoom: 12.6, duration: 500 });
  } else {
    map.flyTo({ center: DATA.zoneCenter, zoom: 11.4, duration: 500 });
  }
}

map.on('load', () => {
  map.addSource('zone-10km', { type: 'geojson', data: makeCircleGeoJson(DATA.zoneCenter[0], DATA.zoneCenter[1], 10) });
  map.addLayer({ id: 'zone-fill', type: 'fill', source: 'zone-10km', paint: { 'fill-color': '#9E00B5', 'fill-opacity': 0.05 } });
  map.addLayer({ id: 'zone-line', type: 'line', source: 'zone-10km', paint: { 'line-color': '#9E00B5', 'line-width': 2, 'line-dasharray': [3, 3], 'line-opacity': 0.65 } });

  if (DATA.pickup && DATA.drop) {
    map.addSource('route-line', {
      type: 'geojson',
      data: { type: 'Feature', geometry: { type: 'LineString', coordinates: [[DATA.pickup.lng, DATA.pickup.lat], [DATA.drop.lng, DATA.drop.lat]] } }
    });
    map.addLayer({ id: 'route-line-layer', type: 'line', source: 'route-line', paint: { 'line-color': '#9E00B5', 'line-width': 3.5, 'line-dasharray': [2, 1.5] } });
  }

  if (DATA.driver) addPin(DATA.driver.lat, DATA.driver.lng, 'You', '#2563EB');
  if (DATA.pickup) addPin(DATA.pickup.lat, DATA.pickup.lng, 'Pickup: ' + DATA.pickup.label, '#00897B');
  if (DATA.drop) addPin(DATA.drop.lat, DATA.drop.lng, 'Drop: ' + DATA.drop.label, '#E53935');

  mountPois();
  if (!DATA.initialZoomOut && (DATA.pickup || DATA.drop)) {
    fitRoute();
  }
});

map.on('move', updateCollisions);
map.on('zoom', updateCollisions);

function handleMsg(raw) {
  try {
    const msg = JSON.parse(typeof raw === 'string' ? raw : raw.data);
    if (msg.type === 'zoom_villages') {
      map.flyTo({ center: DATA.zoneCenter, zoom: 11.2, duration: 550 });
    } else if (msg.type === 'fit_route') {
      fitRoute();
    }
  } catch (e) {}
}
window.addEventListener('message', handleMsg);
document.addEventListener('message', handleMsg);
}
</script>
</body>
</html>`;
}

export function RouteOverviewMapModal({
    visible,
    onClose,
    title = 'Route & Village Overview',
    pickup,
    drop,
    driverCoords,
    initialZoomOut = false,
}: RouteOverviewMapModalProps) {
    const pois = useLocalPois();
    const webViewRef = useRef<any>(null);
    const [viewMode, setViewMode] = useState<'route' | 'villages'>(
        initialZoomOut ? 'villages' : 'route'
    );

    const html = useMemo(
        () => buildOverviewMapHtml(pois, pickup, drop, driverCoords, initialZoomOut),
        [pois, pickup, drop, driverCoords, initialZoomOut]
    );

    const sendMapCommand = (type: 'zoom_villages' | 'fit_route') => {
        setViewMode(type === 'zoom_villages' ? 'villages' : 'route');
        try {
            webViewRef.current?.postMessage(JSON.stringify({ type }));
        } catch {
            // Ignore
        }
    };

    const openExternalGoogleMaps = () => {
        const target = drop || pickup;
        if (!target) {
            Linking.openURL(
                `https://www.google.com/maps/search/?api=1&query=${PUNJAI_PULIYAMPATTI_CENTER.lat},${PUNJAI_PULIYAMPATTI_CENTER.lng}`
            ).catch(() => Alert.alert('Error', 'Unable to open Google Maps.'));
            return;
        }
        const url =
            pickup && drop
                ? `https://www.google.com/maps/dir/?api=1&origin=${pickup.lat},${pickup.lng}&destination=${drop.lat},${drop.lng}`
                : Platform.select({
                      ios: `maps://app?daddr=${target.lat},${target.lng}`,
                      android: `google.navigation:q=${target.lat},${target.lng}`,
                      default: `https://www.google.com/maps/dir/?api=1&destination=${target.lat},${target.lng}`,
                  });
        Linking.openURL(url!).catch(() =>
            Alert.alert('Error', 'Unable to open Google Maps.')
        );
    };

    return (
        <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
            <SafeAreaView style={styles.container}>
                <View style={styles.header}>
                    <TouchableOpacity
                        style={styles.closeBtn}
                        onPress={onClose}
                        accessibilityRole="button"
                        accessibilityLabel="Close map overview"
                    >
                        <Feather name="x" size={22} color={colors.text} />
                    </TouchableOpacity>
                    <View style={styles.titleWrap}>
                        <Text style={styles.title} numberOfLines={1}>{title}</Text>
                        <Text style={styles.subtitle} numberOfLines={1}>
                            Punjai Puliyampatti · 10 km Service Zone ({pois.length} POIs)
                        </Text>
                    </View>
                    <TouchableOpacity
                        style={styles.extBtn}
                        onPress={openExternalGoogleMaps}
                        accessibilityRole="button"
                        accessibilityLabel="Open route in Google Maps"
                    >
                        <Feather name="external-link" size={16} color={colors.primary} />
                        <Text style={styles.extBtnText}>Maps</Text>
                    </TouchableOpacity>
                </View>

                <View style={styles.modeRow}>
                    <TouchableOpacity
                        style={[styles.modeChip, viewMode === 'route' && styles.modeChipActive]}
                        onPress={() => sendMapCommand('fit_route')}
                        accessibilityRole="button"
                        accessibilityLabel="Fit route pins"
                    >
                        <Feather
                            name="navigation"
                            size={14}
                            color={viewMode === 'route' ? colors.white : colors.textSecondary}
                        />
                        <Text style={[styles.modeChipText, viewMode === 'route' && styles.modeChipTextActive]}>
                            Route Fit
                        </Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                        style={[styles.modeChip, viewMode === 'villages' && styles.modeChipActive]}
                        onPress={() => sendMapCommand('zoom_villages')}
                        accessibilityRole="button"
                        accessibilityLabel="Zoom out to show surrounding villages"
                    >
                        <Feather
                            name="map"
                            size={14}
                            color={viewMode === 'villages' ? colors.white : colors.textSecondary}
                        />
                        <Text style={[styles.modeChipText, viewMode === 'villages' && styles.modeChipTextActive]}>
                            Zoom-Out Villages
                        </Text>
                    </TouchableOpacity>
                </View>

                <View style={styles.mapWrap}>
                    <WebView
                        ref={webViewRef}
                        source={{ html }}
                        style={styles.webview}
                        javaScriptEnabled
                        domStorageEnabled
                        originWhitelist={['*']}
                    />
                </View>
            </SafeAreaView>
        </Modal>
    );
}

const styles = StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    header: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        paddingHorizontal: 16,
        paddingVertical: 12,
        backgroundColor: colors.surface,
        borderBottomWidth: 1,
        borderBottomColor: colors.border,
    },
    closeBtn: {
        minWidth: 44,
        minHeight: 44,
        borderRadius: 12,
        backgroundColor: colors.background,
        alignItems: 'center',
        justifyContent: 'center',
        borderWidth: 1,
        borderColor: colors.border,
    },
    titleWrap: { flex: 1 },
    title: { fontFamily: Fonts.bold, fontSize: 16, color: colors.text },
    subtitle: { fontFamily: Fonts.regular, fontSize: 12, color: colors.textSecondary, marginTop: 2 },
    extBtn: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        minHeight: 44,
        paddingHorizontal: 12,
        borderRadius: 12,
        backgroundColor: colors.primaryLight,
    },
    extBtnText: { fontFamily: Fonts.bold, fontSize: 13, color: colors.primary },
    modeRow: {
        flexDirection: 'row',
        gap: 10,
        paddingHorizontal: 16,
        paddingVertical: 10,
        backgroundColor: colors.surface,
        borderBottomWidth: 1,
        borderBottomColor: colors.border,
    },
    modeChip: {
        flex: 1,
        minHeight: 44,
        borderRadius: 12,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 6,
        backgroundColor: colors.background,
        borderWidth: 1,
        borderColor: colors.border,
    },
    modeChipActive: {
        backgroundColor: colors.primary,
        borderColor: colors.primary,
    },
    modeChipText: { fontFamily: Fonts.bold, fontSize: 13, color: colors.textSecondary },
    modeChipTextActive: { color: colors.white },
    mapWrap: { flex: 1 },
    webview: { flex: 1 },
});
