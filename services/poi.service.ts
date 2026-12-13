import { useEffect, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase } from '@/config/supabase';
import { haversineKm } from '@/services/driver.service';
import rawFallbackPois from '@/data/localPoisFallback.json';

export type PoiType = 'town' | 'village' | 'village_location' | 'landmark' | 'street';

export interface PoiItem {
    id?: number | string;
    name: string;
    nameTa?: string;
    lat: number;
    lng: number;
    poiType?: PoiType;
    zoomTier?: 1 | 2 | 3;
    parentLocality?: string;
    searchAliases?: string[];
}

export const PUNJAI_PULIYAMPATTI_CENTER = {
    lat: 11.3528,
    lng: 77.1686,
};

const POI_CACHE_KEY = '@quickora_qpartner_pois_v1';

function parseExplicitPoiType(raw: any): PoiType | undefined {
    const val = String(raw?.poi_type ?? raw?.poiType ?? '').trim().toLowerCase();
    if (
        val === 'town' ||
        val === 'village' ||
        val === 'village_location' ||
        val === 'landmark' ||
        val === 'street'
    ) {
        return val;
    }
    return undefined;
}

function parseExplicitZoomTier(raw: any): 1 | 2 | 3 | undefined {
    const rawTier = Number(raw?.zoom_tier ?? raw?.zoomTier);
    if (rawTier === 1 || rawTier === 2 || rawTier === 3) return rawTier;
    return undefined;
}

function inferPoiType(raw: any): PoiType {
    const explicit = parseExplicitPoiType(raw);
    if (explicit) return explicit;
    const name = String(raw?.name ?? '').toLowerCase();
    if (name === 'punjai puliyampatti') return 'town';
    if (/\b(rd|road|st|street|nagar|colony|lane|salai)\b/i.test(name)) return 'street';
    return 'village';
}

function inferZoomTier(raw: any, poiType: PoiType): 1 | 2 | 3 {
    const explicit = parseExplicitZoomTier(raw);
    if (explicit) return explicit;
    if (poiType === 'town' || poiType === 'village') return 1;
    if (poiType === 'street') return 3;
    return 2;
}

interface NormalizedPoiInternal extends PoiItem {
    _explicitPoiType?: PoiType;
    _explicitZoomTier?: 1 | 2 | 3;
}

function normalizePoiRow(raw: any): NormalizedPoiInternal | null {
    const name = String(raw?.name ?? '').trim().replace(/[\r\n]+/g, ' ');
    const lat = Number(raw?.lat);
    const lng = Number(raw?.lng);
    if (!name || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;

    const explicitPoiType = parseExplicitPoiType(raw);
    const explicitZoomTier = parseExplicitZoomTier(raw);
    const poiType = explicitPoiType ?? inferPoiType(raw);
    const zoomTier = explicitZoomTier ?? inferZoomTier(raw, poiType);
    const nameTa = String(raw?.name_ta ?? raw?.nameTa ?? '').trim().replace(/[\r\n]+/g, ' ');
    const parentLocality = String(raw?.parent_locality ?? raw?.parentLocality ?? '').trim() || undefined;
    const rawAliases = raw?.search_aliases ?? raw?.searchAliases;
    const searchAliases = Array.isArray(rawAliases)
        ? rawAliases.map((a: any) => String(a).trim()).filter(Boolean)
        : undefined;

    return {
        id: raw?.id,
        name,
        nameTa: nameTa || undefined,
        lat,
        lng,
        poiType,
        zoomTier,
        parentLocality,
        searchAliases,
        _explicitPoiType: explicitPoiType,
        _explicitZoomTier: explicitZoomTier,
    };
}

function stripInternalMeta(p: NormalizedPoiInternal): PoiItem {
    const { _explicitPoiType, _explicitZoomTier, ...rest } = p;
    return rest;
}

export const FALLBACK_POIS: PoiItem[] = (Array.isArray(rawFallbackPois) ? rawFallbackPois : [])
    .map(normalizePoiRow)
    .filter((p): p is NormalizedPoiInternal => p !== null)
    .map(stripInternalMeta);

let _memoryCachedPois: PoiItem[] | null = null;
let _inFlightPoisPromise: Promise<PoiItem[]> | null = null;

function mergeWithFallbackPois(dbPois: NormalizedPoiInternal[]): PoiItem[] {
    const merged = new Map<string, PoiItem>();
    const byName = new Map<string, PoiItem>();

    // Seed with bundled fallback POIs first (canonical rich metadata)
    for (const p of FALLBACK_POIS) {
        const key = `${p.name.toLowerCase()}@${p.lat.toFixed(4)},${p.lng.toFixed(4)}`;
        merged.set(key, p);
        if (!byName.has(p.name.toLowerCase())) {
            byName.set(p.name.toLowerCase(), p);
        }
    }

    // Override/enrich with live DB POIs while preserving fallback metadata when DB lacks extended columns
    for (const rawDb of dbPois) {
        const key = `${rawDb.name.toLowerCase()}@${rawDb.lat.toFixed(4)},${rawDb.lng.toFixed(4)}`;
        const existing = merged.get(key) ?? byName.get(rawDb.name.toLowerCase());
        const cleanDb = stripInternalMeta(rawDb);

        if (existing) {
            const resolvedType = rawDb._explicitPoiType ?? existing.poiType ?? cleanDb.poiType;
            const resolvedTier =
                rawDb._explicitZoomTier ??
                existing.zoomTier ??
                cleanDb.zoomTier;

            merged.set(key, {
                ...existing,
                ...cleanDb,
                nameTa: cleanDb.nameTa || existing.nameTa,
                poiType: resolvedType,
                zoomTier: resolvedTier,
                parentLocality: cleanDb.parentLocality || existing.parentLocality,
                searchAliases:
                    cleanDb.searchAliases && cleanDb.searchAliases.length > 0
                        ? cleanDb.searchAliases
                        : existing.searchAliases,
            });
        } else {
            merged.set(key, cleanDb);
        }
    }

    return Array.from(merged.values());
}

export function getCachedPoisSync(): PoiItem[] {
    if (_memoryCachedPois && _memoryCachedPois.length > 0) {
        return _memoryCachedPois;
    }
    return FALLBACK_POIS;
}

export class PoiService {
    static async getPois(forceRefresh = false): Promise<PoiItem[]> {
        if (!forceRefresh && _memoryCachedPois && _memoryCachedPois.length > 0) {
            return _memoryCachedPois;
        }

        if (!forceRefresh && _inFlightPoisPromise) {
            return _inFlightPoisPromise;
        }

        const task = (async (): Promise<PoiItem[]> => {
            try {
                // Hydrate from AsyncStorage first if memory cache is empty
                if (!_memoryCachedPois) {
                    try {
                        const stored = await AsyncStorage.getItem(POI_CACHE_KEY);
                        if (stored) {
                            const parsed = JSON.parse(stored);
                            if (Array.isArray(parsed) && parsed.length > 0) {
                                _memoryCachedPois = mergeWithFallbackPois(
                                    parsed.map(normalizePoiRow).filter((p): p is NormalizedPoiInternal => p !== null)
                                );
                            }
                        }
                    } catch {
                        // Ignore storage hydration errors
                    }
                }

                // Step 1: Extended schema query with poi_type, zoom_tier, parent_locality, search_aliases
                let res = await supabase
                    .from('local_pois')
                    .select('id, name, name_ta, lat, lng, is_active, poi_type, zoom_tier, parent_locality, search_aliases')
                    .eq('is_active', true)
                    .order('name');

                // Step 2: Automatic fallback to baseline columns if remote migration not yet pushed
                if (
                    res.error &&
                    (res.error.code === '42703' ||
                        res.error.code === 'PGRST204' ||
                        res.error.message?.includes('column') ||
                        res.error.message?.includes('poi_type') ||
                        res.error.message?.includes('zoom_tier'))
                ) {
                    res = await supabase
                        .from('local_pois')
                        .select('id, name, name_ta, lat, lng, is_active')
                        .eq('is_active', true)
                        .order('name') as any;
                }

                if (res.error || !res.data || res.data.length === 0) {
                    const fallback = _memoryCachedPois || FALLBACK_POIS;
                    _memoryCachedPois = fallback;
                    return fallback;
                }

                const normalizedDb = res.data
                    .map(normalizePoiRow)
                    .filter((p): p is NormalizedPoiInternal => p !== null);

                const combined = mergeWithFallbackPois(normalizedDb);
                _memoryCachedPois = combined;

                try {
                    await AsyncStorage.setItem(POI_CACHE_KEY, JSON.stringify(combined));
                } catch {
                    // Ignore storage persistence errors
                }

                return combined;
            } catch (err) {
                console.warn('[PoiService] getPois failed, using fallback POIs:', err);
                const fallback = _memoryCachedPois || FALLBACK_POIS;
                _memoryCachedPois = fallback;
                return fallback;
            } finally {
                _inFlightPoisPromise = null;
            }
        })();

        if (!forceRefresh) {
            _inFlightPoisPromise = task;
        }
        return task;
    }
}

/**
 * Resolves the nearest village/landmark locality label for any pickup/drop coordinate.
 * Returns null if coordinates are missing/invalid or farther than 18 km from any known POI.
 */
export function getNearestLocalityLabel(
    lat?: number | null,
    lng?: number | null,
    pois: PoiItem[] = getCachedPoisSync()
): string | null {
    if (lat == null || lng == null || !Number.isFinite(Number(lat)) || !Number.isFinite(Number(lng))) {
        return null;
    }
    const targetLat = Number(lat);
    const targetLng = Number(lng);
    if (targetLat === 0 && targetLng === 0) return null;

    const list = pois.length > 0 ? pois : FALLBACK_POIS;
    let nearest: PoiItem | null = null;
    let minKm = Infinity;

    for (const poi of list) {
        const d = haversineKm(targetLat, targetLng, poi.lat, poi.lng);
        if (d < minKm) {
            minKm = d;
            nearest = poi;
        }
    }

    if (!nearest || minKm > 18) return null;

    const parent =
        nearest.parentLocality && nearest.parentLocality !== nearest.name
            ? ` · ${nearest.parentLocality}`
            : '';

    if (minKm <= 0.35) {
        return `${nearest.name}${parent}`;
    }
    return `Near ${nearest.name}${parent} (${minKm.toFixed(1)} km)`;
}

export function useLocalPois(): PoiItem[] {
    const [pois, setPois] = useState<PoiItem[]>(getCachedPoisSync);

    useEffect(() => {
        let cancelled = false;
        PoiService.getPois().then((data) => {
            if (!cancelled && data.length > 0) {
                setPois(data);
            }
        });
        return () => {
            cancelled = true;
        };
    }, []);

    return pois;
}
