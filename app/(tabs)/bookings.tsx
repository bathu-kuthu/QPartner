import { supabase } from '@/config/supabase';
import { colors, Fonts } from '@/constants/colors';
import { useAuth } from '@/contexts/auth-context';
import { setBackgroundTaskData } from '@/services/background-task';
import { DriverService, getServiceTypesForDriver } from '@/services/driver.service';
import { FoodDriverService } from '@/services/food-driver.service';
import { GroceryDriverService } from '@/services/grocery-driver.service';
import { NativeBridgeService } from '@/services/native-bridge.service';
import { NotificationEngine } from '@/services/notification-engine.service';
import { NotificationService } from '@/services/notification.service';
import { registerDriverPushToken } from '@/services/push-token.service';
import { getNearestLocalityLabel, PUNJAI_PULIYAMPATTI_CENTER, useLocalPois } from '@/services/poi.service';
import { RouteOverviewMapModal, RouteOverviewPoint } from '@/components/RouteOverviewMapModal';
import { FoodOrder, GroceryOrder, Ride } from '@/types';
import { Feather, MaterialCommunityIcons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import NetInfo from '@react-native-community/netinfo';
import * as Location from 'expo-location';
import { router } from 'expo-router';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
    ActivityIndicator, Alert,
    AppState, AppStateStatus,
    DeviceEventEmitter,
    Linking,
    Platform,
    RefreshControl,
    ScrollView,
    StyleSheet,
    Switch,
    Text, TouchableOpacity,
    View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

const ACCEPT_BOTH_KEY = '@quickora_accept_both';

const SERVICE_LABELS: Record<string, { label: string; icon: string; color: string }> = {
    taxi_bike: { label: 'Bike Taxi / Delivery', icon: '🏍️', color: '#FF6B35' },
    taxi_auto: { label: 'Auto', icon: '🛺', color: '#2196F3' },
    taxi_car: { label: 'Cab', icon: '🚗', color: '#4CAF50' },
    cab: { label: 'Cab', icon: '🚗', color: '#4CAF50' },
    log_cab: { label: 'Cab Logistics', icon: '🚗', color: '#4CAF50' },
    log_car: { label: 'Cab Logistics', icon: '🚗', color: '#4CAF50' },
    log_bike: { label: 'Bike Delivery', icon: '🏍️', color: '#FF6B35' },
    log_mini_auto: { label: 'Tata Ace / Mini Truck', icon: '🛻', color: '#9C27B0' },
    log_mini_truck: { label: 'Mini Truck', icon: '🛻', color: '#9C27B0' },
    log_truck: { label: 'Pickup Truck', icon: '🚚', color: '#795548' },
    parcel: { label: 'Parcel', icon: '📦', color: '#FF9800' },
    bike_taxi: { label: 'Bike Taxi', icon: '🏍️', color: '#FF6B35' },
    car: { label: 'Cab', icon: '🚗', color: '#4CAF50' },
    taxi: { label: 'Cab', icon: '🚗', color: '#4CAF50' },
    auto: { label: 'Auto', icon: '🛺', color: '#2196F3' },
    bike: { label: 'Bike Taxi', icon: '🏍️', color: '#FF6B35' },
    mini_truck: { label: 'Mini Truck', icon: '🛻', color: '#9C27B0' },
    truck: { label: 'Truck', icon: '🚚', color: '#795548' },
    custom: { label: 'Custom', icon: '⚡', color: '#607D8B' },
};

export default function BookingsScreen() {
    const insets = useSafeAreaInsets();
    const { driver, setDriverData } = useAuth();
    const { t, i18n } = useTranslation();

    const [isOnline, setIsOnline] = useState(driver?.is_online ?? false);
    const [activeRide, setActiveRide] = useState<Ride | null>(null);
    const [availableRides, setAvailableRides] = useState<Ride[]>([]);
    const [availableFoodOrders, setAvailableFoodOrders] = useState<FoodOrder[]>([]);
    const [availableGroceryOrders, setAvailableGroceryOrders] = useState<GroceryOrder[]>([]);
    const [loading, setLoading] = useState(true);
    const [refreshing, setRefreshing] = useState(false);
    const [accepting, setAccepting] = useState<string | null>(null);
    const [acceptBoth, setAcceptBoth] = useState(true);   // cross-category for bikes enabled by default
    const [driverLat, setDriverLat] = useState<number | undefined>(driver?.current_lat ?? undefined);
    const [driverLng, setDriverLng] = useState<number | undefined>(driver?.current_lng ?? undefined);
    const [networkError, setNetworkError] = useState(false);
    const pois = useLocalPois();
    const [mapModalState, setMapModalState] = useState<{
        visible: boolean;
        title: string;
        pickup?: RouteOverviewPoint | null;
        drop?: RouteOverviewPoint | null;
        initialZoomOut?: boolean;
    }>({ visible: false, title: 'Punjai Puliyampatti Zone Map' });

    const channelRef = useRef<any>(null);
    const foodChannelRef = useRef<any>(null);
    const groceryChannelRef = useRef<any>(null);
    const locationSubRef = useRef<any>(null);
    const inFlightLoadRef = useRef<Promise<void> | null>(null);
    const coordsRef = useRef<{ lat?: number; lng?: number }>({
        lat: driver?.current_lat ?? undefined,
        lng: driver?.current_lng ?? undefined,
    });
    const driverRef = useRef(driver);
    driverRef.current = driver;
    const lastLocationDbUpdateRef = useRef<number>(0);

    const activeRideRef = useRef<Ride | null>(null);
    activeRideRef.current = activeRide;

    // ── Derived service types ──────────────────────────────────────────────
    const serviceTypes = getServiceTypesForDriver(
        driver?.vehicle_category ?? 'taxi',
        driver?.vehicle_type ?? 'bike',
        acceptBoth
    );

    // Is this driver a bike driver? (cross-category toggle & food/grocery orders)
    const isBikeDriver =
        (driver?.vehicle_type ?? '').trim().toLowerCase().includes('bike') ||
        (driver?.vehicle_category ?? '').trim().toLowerCase() === 'bike';

    const crossCategoryLabel = (driver?.vehicle_category ?? '').trim().toLowerCase() === 'taxi'
        ? '📦 Low rides? Also accept Bike Logistics'
        : '🏍️ Low rides? Also accept Bike Taxi';

    // ── Load persisted acceptBoth pref ────────────────────────────────────
    useEffect(() => {
        AsyncStorage.getItem(ACCEPT_BOTH_KEY).then((val) => {
            if (val === 'false') setAcceptBoth(false);
            else setAcceptBoth(true);
        });
    }, []);

    // ── Keep isOnline synced with driver context updates ─────────────────
    useEffect(() => {
        if (driver?.is_online !== undefined) {
            setIsOnline(driver.is_online);
        }
    }, [driver?.is_online]);

    const toggleAcceptBoth = async (val: boolean) => {
        setAcceptBoth(val);
        await AsyncStorage.setItem(ACCEPT_BOTH_KEY, val ? 'true' : 'false');
        if (driver?.id) {
            const types = getServiceTypesForDriver(
                driver.vehicle_category ?? 'taxi',
                driver.vehicle_type ?? 'bike',
                val
            );
            await setBackgroundTaskData(driver.id, types, isBikeDriver, isOnline);
        }
    };

    // ── Location services ─────────────────────────────────────────────────
    useEffect(() => {
        if (Platform.OS === 'web') {
            if (coordsRef.current.lat == null || coordsRef.current.lng == null) {
                setDriverLat(PUNJAI_PULIYAMPATTI_CENTER.lat);
                setDriverLng(PUNJAI_PULIYAMPATTI_CENTER.lng);
                coordsRef.current = { ...PUNJAI_PULIYAMPATTI_CENTER };
            }
            return;
        }
        (async () => {
            try {
                const { status } = await Location.requestForegroundPermissionsAsync();
                if (status !== 'granted') {
                    console.warn('Foreground location permission not granted.');
                    return;
                }

                // Get initial position — safely handle GPS unavailable
                try {
                    const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
                    setDriverLat(pos.coords.latitude);
                    setDriverLng(pos.coords.longitude);
                    coordsRef.current = { lat: pos.coords.latitude, lng: pos.coords.longitude };
                } catch (gpsErr) {
                    // GPS not ready yet — try last known position as fallback
                    try {
                        const last = await Location.getLastKnownPositionAsync();
                        if (last) {
                            setDriverLat(last.coords.latitude);
                            setDriverLng(last.coords.longitude);
                            coordsRef.current = { lat: last.coords.latitude, lng: last.coords.longitude };
                        }
                    } catch { /* silently skip */ }
                }

                // Watch position
                locationSubRef.current = await Location.watchPositionAsync(
                    { accuracy: Location.Accuracy.Balanced, distanceInterval: 50 },
                    (loc) => {
                        setDriverLat(loc.coords.latitude);
                        setDriverLng(loc.coords.longitude);
                        coordsRef.current = { lat: loc.coords.latitude, lng: loc.coords.longitude };

                        // Update in DB if online, throttled by distance (50m) and time (15s)
                        const currentDriver = driverRef.current;
                        const now = Date.now();
                        if (currentDriver?.id && currentDriver?.is_online && (now - lastLocationDbUpdateRef.current > 15000)) {
                            lastLocationDbUpdateRef.current = now;
                            DriverService.setOnlineStatus(
                                currentDriver.id, true,
                                loc.coords.latitude,
                                loc.coords.longitude
                            ).catch((e) => console.warn('DB location update failed:', e?.message));
                        }
                    }
                );
            } catch (err: any) {
                console.warn('Location setup failed:', err?.message ?? err);
            }
        })();

        return () => { locationSubRef.current?.remove?.(); };
    }, []);

    // ── Load rides + food/grocery + subscribe (coalesced) ─────────────────
    const loadData = useCallback(async () => {
        if (!driver?.id) {
            setLoading(false);
            setRefreshing(false);
            return;
        }
        if (inFlightLoadRef.current) {
            return inFlightLoadRef.current;
        }

        const task = (async () => {
            setNetworkError(false);
            try {
                const currentCoords = coordsRef.current;
                const [active, available, food, grocery] = await Promise.all([
                    DriverService.getActiveRide(driver.id),
                    DriverService.getAvailableRides(serviceTypes, currentCoords.lat, currentCoords.lng),
                    isBikeDriver ? FoodDriverService.getAvailableOrders(currentCoords.lat, currentCoords.lng) : Promise.resolve([]),
                    isBikeDriver ? GroceryDriverService.getAvailableOrders(currentCoords.lat, currentCoords.lng) : Promise.resolve([]),
                ]);
                setActiveRide(active);
                if (!active) {
                    setAvailableRides(available);
                    setAvailableFoodOrders(food);
                    setAvailableGroceryOrders(grocery);
                }
            } catch (e: any) {
                if (e.message === 'NETWORK_ERROR') setNetworkError(true);
            } finally {
                setLoading(false);
                setRefreshing(false);
                inFlightLoadRef.current = null;
            }
        })();

        inFlightLoadRef.current = task;
        return task;
    }, [driver?.id, serviceTypes.join(','), isBikeDriver]);

    useEffect(() => {
        loadData();

        // Unsubscribe old channels before creating new ones
        channelRef.current?.unsubscribe?.();
        foodChannelRef.current?.unsubscribe?.();
        groceryChannelRef.current?.unsubscribe?.();

        channelRef.current = DriverService.subscribeToPendingRides(
            (rides) => {
                try {
                    if (!activeRideRef.current) setAvailableRides(rides);
                } catch (e) {
                    console.warn('Error updating available rides:', e);
                }
            },
            serviceTypes,
            () => coordsRef.current
        );

        if (isBikeDriver) {
            foodChannelRef.current = FoodDriverService.subscribeToPendingOrders(
                (orders) => {
                    try {
                        if (!activeRideRef.current) setAvailableFoodOrders(orders);
                    } catch (e) {
                        console.warn('Error updating available food:', e);
                    }
                },
                () => coordsRef.current
            );

            groceryChannelRef.current = GroceryDriverService.subscribeToPendingOrders(
                (orders) => {
                    try {
                        if (!activeRideRef.current) setAvailableGroceryOrders(orders);
                    } catch (e) {
                        console.warn('Error updating available grocery:', e);
                    }
                },
                () => coordsRef.current
            );
        }

        return () => {
            channelRef.current?.unsubscribe?.();
            foodChannelRef.current?.unsubscribe?.();
            groceryChannelRef.current?.unsubscribe?.();
        };
    }, [loadData, isBikeDriver]);

    // Subscribe to active ride changes
    useEffect(() => {
        if (!activeRide?.id) return;
        const sub = DriverService.subscribeToRide(activeRide.id, (updated) => {
            setActiveRide(updated);
            if (updated.status === 'completed' || updated.status === 'cancelled') loadData();
        });
        return () => { sub.unsubscribe?.(); };
    }, [activeRide?.id]);

    // ── AppState, NetInfo Recovery & Widget Refresh listener ────────────────
    useEffect(() => {
        const sub = AppState.addEventListener('change', (nextAppState: AppStateStatus) => {
            if (nextAppState === 'active') {
                loadData();
            }
        });

        let wasDisconnected = false;
        const netSub = NetInfo.addEventListener((state) => {
            if (!state.isConnected) {
                wasDisconnected = true;
                setNetworkError(true);
            } else if (wasDisconnected) {
                wasDisconnected = false;
                setNetworkError(false);
                loadData();
            }
        });

        // Listen for manual refresh from the native floating widget
        const refreshSub = DeviceEventEmitter.addListener('onWidgetRefresh', () => {
            loadData();
        });

        return () => {
            sub.remove();
            netSub();
            refreshSub.remove();
        };
    }, [loadData]);

    // ── Resilient Polling Fallback ─────────────────────────────────────────────
    useEffect(() => {
        if (!isOnline || activeRide) return;
        const interval = setInterval(() => {
            loadData();
        }, 10000);
        return () => clearInterval(interval);
    }, [isOnline, activeRide, loadData]);

    // ── Floating Widget Sync (Reacts to state changes across Rides, Food & Grocery) ──
    useEffect(() => {
        if (!isOnline) return;

        const firstRide = availableRides[0];
        const firstFood = availableFoodOrders[0];
        const firstGrocery = availableGroceryOrders[0];

        if (activeRide) {
            NativeBridgeService.updateFloatingWidgetData(JSON.stringify({
                status: 'searching',
                activeRideId: activeRide.id,
            }));
        } else if (firstRide && !NotificationEngine.isHandled(firstRide.id)) {
            NativeBridgeService.updateFloatingWidgetData(JSON.stringify({
                status: 'order',
                orderId: firstRide.id,
                domain: 'transport',
                serviceType: firstRide.service_type,
                pickup: firstRide.pickup_address,
                drop: firstRide.drop_address,
                fare: `₹${firstRide.fare}`,
                distance: firstRide.distance_km ? `${firstRide.distance_km} km` : '',
            }));
        } else if (firstFood && !NotificationEngine.isHandled(firstFood.id)) {
            NativeBridgeService.updateFloatingWidgetData(JSON.stringify({
                status: 'order',
                orderId: firstFood.id,
                domain: 'food',
                serviceType: 'food',
                pickup: firstFood.store?.name || 'Food Store Pickup',
                drop: firstFood.delivery_address,
                fare: `₹${Math.round(firstFood.delivery_fee || 35)}`,
                distance: firstFood.distance_km ? `${firstFood.distance_km} km` : '',
            }));
        } else if (firstGrocery && !NotificationEngine.isHandled(firstGrocery.id)) {
            NativeBridgeService.updateFloatingWidgetData(JSON.stringify({
                status: 'order',
                orderId: firstGrocery.id,
                domain: 'grocery',
                serviceType: 'grocery',
                pickup: firstGrocery.store?.name || 'Grocery Store Pickup',
                drop: firstGrocery.delivery_address,
                fare: `₹${Math.round(firstGrocery.delivery_fee || 35)}`,
                distance: firstGrocery.distance_km ? `${firstGrocery.distance_km} km` : '',
            }));
        } else {
            NativeBridgeService.updateFloatingWidgetData(JSON.stringify({
                status: 'searching',
            }));
        }
    }, [isOnline, activeRide, availableRides, availableFoodOrders, availableGroceryOrders]);

    // ── Online toggle ─────────────────────────────────────────────────────
    const toggleOnline = async (value: boolean) => {
        if (!driver?.id) return;

        const isVerified =
            driver.is_driver &&
            (driver.rider_status ?? '').trim().toLowerCase() === 'verified';
        if (value && !isVerified) {
            Alert.alert(
                'Verification Required',
                'Your partner profile must be verified before going online to receive orders.'
            );
            return;
        }

        // Block going offline/logout while active ride exists
        if (!value && activeRide) {
            Alert.alert(
                'Cannot Go Offline',
                'You have an active ride. Complete or cancel it first.',
                [{ text: 'OK' }]
            );
            return;
        }
        if (value && (driverLat == null || driverLng == null)) {
            Alert.alert('Locating...', 'Please wait until a GPS location fix is obtained before going online.');
            return;
        }

        if (value) {
            // Verify notification permission so background alerts work reliably
            const hasNotifPerm = await NotificationService.hasNotificationPermission();
            if (!hasNotifPerm) {
                const granted = await NotificationService.requestPermissions();
                if (!granted) {
                    Alert.alert(
                        'Notifications Disabled',
                        'Order alert notifications are disabled. Enable notifications in Android Settings so you hear incoming order alerts while QPartner is in the background.',
                        [
                            { text: 'Continue Anyway', style: 'cancel' },
                            { text: 'Open Settings', onPress: () => Linking.openSettings() },
                        ]
                    );
                }
            }

            if (NativeBridgeService.isNativeModuleAvailable()) {
                const canDraw = await NativeBridgeService.checkDrawOverAppsPermission();
                if (!canDraw) {
                    Alert.alert(
                        'Enable Floating Order Card',
                        'Allow QPartner to display over other apps so incoming order cards pop up on your screen even when QPartner is closed or you are using another app.',
                        [
                            { text: 'Later', style: 'cancel' },
                            {
                                text: 'Enable Now',
                                onPress: () => NativeBridgeService.requestDrawOverAppsPermission(),
                            },
                        ]
                    );
                }
            }
        }

        setIsOnline(value);
        try {
            await DriverService.setOnlineStatus(driver.id, value, driverLat, driverLng);
            if (driver) await setDriverData({ ...driver, is_online: value });
        } catch (dbErr: any) {
            setIsOnline(!value);
            Alert.alert('Connection Error', 'Could not update your online status. Please check your internet connection.');
            return;
        }

        // Handle Foreground Service & Persistent Online Notification ─────────
        try {
            if (value) {
                // Ensure FCM token is fresh in DB for server-side push dispatch
                registerDriverPushToken(driver.id).catch(console.warn);

                await NotificationService.startOnlineForegroundService(
                    driver.id,
                    serviceTypes,
                    isBikeDriver,
                    "You're Online — Searching for orders"
                );
                loadData();
            } else {
                NotificationEngine.stop();
                await NotificationService.stopOnlineForegroundService();
                setAvailableRides([]);
                setAvailableFoodOrders([]);
                setAvailableGroceryOrders([]);
            }
        } catch (taskErr: any) {
            console.warn('Background task setup failed:', taskErr?.message);
        }
    };

    // ── Language toggle ───────────────────────────────────────────────────
    const toggleLanguage = async () => {
        const newLang = i18n.language === 'en' ? 'ta' : 'en';
        await i18n.changeLanguage(newLang);
        await AsyncStorage.setItem('user-language', newLang);
    };

    // ── Accept ride ───────────────────────────────────────────────────────
    const handleAccept = async (rideId: string) => {
        if (!driver?.id) return;
        setAccepting(rideId);
        try {
            const ride = await DriverService.acceptRide(rideId, driver.id);
            setActiveRide(ride);
            setAvailableRides([]);
            router.push(`/active-ride/${rideId}`);
        } catch (e: any) {
            if (e.message === 'NETWORK_ERROR') {
                Alert.alert('No Internet', 'Check your connection and try again.');
            } else {
                Alert.alert('Cannot Accept', e.message ?? 'This ride is no longer available.');
            }
            loadData();
        } finally {
            setAccepting(null);
        }
    };

    // ── Accept Food Order ──────────────────────────────────────────────────
    const handleAcceptFood = async (orderId: string) => {
        if (!driver?.id) return;
        setAccepting(orderId);
        try {
            const claimed = await FoodDriverService.claimOrder(orderId, driver.id);
            setAvailableFoodOrders([]);
            if (claimed) {
                router.push(`/active-food/${orderId}` as any);
            }
        } catch (e: any) {
            if (e.message === 'NETWORK_ERROR') {
                Alert.alert('No Internet', 'Check your connection and try again.');
            } else {
                Alert.alert('Cannot Accept', e.message ?? 'This food order is no longer available.');
            }
            loadData();
        } finally {
            setAccepting(null);
        }
    };

    // ── Accept Grocery Order ───────────────────────────────────────────────
    const handleAcceptGrocery = async (orderId: string) => {
        if (!driver?.id) return;
        setAccepting(orderId);
        try {
            const claimed = await GroceryDriverService.claimOrder(orderId, driver.id);
            setAvailableGroceryOrders([]);
            if (claimed) {
                router.push(`/active-grocery/${orderId}` as any);
            }
        } catch (e: any) {
            if (e.message === 'NETWORK_ERROR') {
                Alert.alert('No Internet', 'Check your connection and try again.');
            } else {
                Alert.alert('Cannot Accept', e.message ?? 'This grocery order is no longer available.');
            }
            loadData();
        } finally {
            setAccepting(null);
        }
    };

    const handleOpenActiveRide = () => {
        if (activeRide) router.push(`/active-ride/${activeRide.id}`);
    };

    const onRefresh = () => { setRefreshing(true); loadData(); };

    const serviceInfo = (type: string) =>
        SERVICE_LABELS[type] ?? { label: type, icon: '🚗', color: colors.primary };

    if (loading) {
        return (
            <View style={[styles.container, { paddingTop: insets.top }]} accessibilityRole="progressbar" accessibilityLabel="Loading dispatch feed">
                <View style={styles.header}>
                    <View style={{ flex: 1, gap: 6 }}>
                        <View style={{ width: 140, height: 18, borderRadius: 6, backgroundColor: colors.border }} />
                        <View style={{ width: 110, height: 12, borderRadius: 5, backgroundColor: colors.border }} />
                    </View>
                    <View style={{ width: 92, height: 36, borderRadius: 12, backgroundColor: colors.border }} />
                </View>
                <View style={styles.scroll}>
                    {[1, 2].map((idx) => (
                        <View key={idx} style={styles.rideCard}>
                            <View style={styles.rideCardHeader}>
                                <View style={{ width: 110, height: 24, borderRadius: 12, backgroundColor: colors.background }} />
                                <View style={{ width: 64, height: 24, borderRadius: 8, backgroundColor: colors.background }} />
                            </View>
                            <View style={{ width: '90%', height: 14, borderRadius: 6, backgroundColor: colors.background, marginBottom: 10 }} />
                            <View style={{ width: '75%', height: 14, borderRadius: 6, backgroundColor: colors.background, marginBottom: 16 }} />
                            <View style={{ width: '100%', height: 48, borderRadius: 14, backgroundColor: colors.background }} />
                        </View>
                    ))}
                </View>
            </View>
        );
    }

    return (
        <View style={[styles.container, { paddingTop: insets.top }]}>
            {/* Header */}
            <View style={styles.header}>
                <View style={{ flex: 1 }}>
                    <Text style={styles.greeting} numberOfLines={1}>
                        {t('bookings.hello', { name: driver?.name?.split(' ')[0] })}
                    </Text>
                    <Text style={styles.ratingRow}>
                        ⭐ {driver?.rating?.toFixed(1)} · {driver?.total_rides} {t('bookings.totalRides')}
                    </Text>
                </View>
                <View style={styles.headerRight}>
                    <TouchableOpacity
                        style={styles.zoneMapBtn}
                        onPress={() =>
                            setMapModalState({
                                visible: true,
                                title: 'Punjai Puliyampatti Zone Map',
                                pickup: null,
                                drop: null,
                                initialZoomOut: true,
                            })
                        }
                        accessibilityRole="button"
                        accessibilityLabel="Open zone villages map"
                    >
                        <Feather name="map" size={16} color={colors.primary} />
                    </TouchableOpacity>
                    <TouchableOpacity
                        style={styles.langBadge}
                        onPress={toggleLanguage}
                        accessibilityRole="button"
                        accessibilityLabel={i18n.language === 'en' ? 'Switch to Tamil' : 'Switch to English'}
                    >
                        <Text style={styles.langBadgeText}>{i18n.language === 'en' ? 'தமிழ்' : 'EN'}</Text>
                    </TouchableOpacity>
                    <View style={styles.onlineToggle}>
                        {driverLat == null || driverLng == null ? (
                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                                <ActivityIndicator size="small" color={colors.primary} />
                                <Text style={{ fontFamily: Fonts.medium, fontSize: 12, color: colors.textMuted }}>
                                    Locating...
                                </Text>
                            </View>
                        ) : (
                            <>
                                <Text style={[styles.onlineLabel, isOnline && styles.onlineLabelActive]}>
                                    {isOnline ? t('bookings.online') : t('bookings.offline')}
                                </Text>
                                <Switch
                                    value={isOnline}
                                    onValueChange={toggleOnline}
                                    trackColor={{ false: colors.border, true: colors.success }}
                                    thumbColor={colors.white}
                                />
                            </>
                        )}
                    </View>
                </View>
            </View>

            {/* Network error banner */}
            {networkError && (
                <View style={styles.networkBanner}>
                    <Feather name="wifi-off" size={14} color={colors.white} />
                    <Text style={styles.networkBannerText}>No internet connection</Text>
                    <TouchableOpacity onPress={loadData}>
                        <Text style={styles.networkRetry}>Retry</Text>
                    </TouchableOpacity>
                </View>
            )}

            <ScrollView
                contentContainerStyle={styles.scroll}
                showsVerticalScrollIndicator={false}
                refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.primary} />}
            >
                {/* Active Ride Banner */}
                {activeRide && (
                    <TouchableOpacity style={styles.activeRideBanner} onPress={handleOpenActiveRide} activeOpacity={0.85}>
                        <View style={styles.activeRideLeft}>
                            <View style={styles.activePulse}>
                                <View style={styles.activeDot} />
                            </View>
                            <View>
                                <Text style={styles.activeRideTitle}>{t('bookings.activeRide')}</Text>
                                <Text style={styles.activeRideStatus}>
                                    {activeRide.status === 'accepted' ? t('bookings.headToPickup') :
                                        activeRide.status === 'picked_up' ? t('bookings.passengerOnBoard') :
                                            activeRide.status === 'on_ride' ? t('bookings.enRoute') : activeRide.status}
                                </Text>
                            </View>
                        </View>
                        <View style={styles.activeRideRight}>
                            <Text style={styles.activeRideFare}>₹{activeRide.fare}</Text>
                            <Feather name="chevron-right" size={20} color={colors.white} />
                        </View>
                    </TouchableOpacity>
                )}

                {/* Cross-category toggle — only for bike drivers, only when online and no active ride */}
                {isBikeDriver && isOnline && !activeRide && (
                    <TouchableOpacity
                        style={[styles.acceptBothCard, acceptBoth && styles.acceptBothCardActive]}
                        onPress={() => toggleAcceptBoth(!acceptBoth)}
                        activeOpacity={0.8}
                    >
                        <Text style={styles.acceptBothIcon}>{driver?.vehicle_category === 'taxi' ? '-' : '-'}</Text>
                        <Text style={[styles.acceptBothText, acceptBoth && styles.acceptBothTextActive]}>
                            {crossCategoryLabel}
                        </Text>
                        <View style={[styles.acceptBothPill, acceptBoth && styles.acceptBothPillActive]}>
                            <Text style={[styles.acceptBothPillText, acceptBoth && styles.acceptBothPillTextActive]}>
                                {acceptBoth ? 'ON' : 'OFF'}
                            </Text>
                        </View>
                    </TouchableOpacity>
                )}

                {/* Offline state */}
                {!isOnline && !activeRide && (
                    <View style={styles.offlineCard}>
                        <Feather name="moon" size={36} color={colors.textMuted} />
                        <Text style={styles.offlineTitle}>{t('bookings.youAreOffline')}</Text>
                        <Text style={styles.offlineSubtitle}>{t('bookings.offlineSubtitle')}</Text>
                        {driverLat == null || driverLng == null ? (
                            <View style={{ alignItems: 'center', gap: 8, marginTop: 10 }}>
                                <ActivityIndicator color={colors.primary} />
                                <Text style={{ fontFamily: Fonts.medium, fontSize: 14, color: colors.textSecondary }}>
                                    Getting your location...
                                </Text>
                            </View>
                        ) : (
                            <TouchableOpacity style={styles.goOnlineBtn} onPress={() => toggleOnline(true)}>
                                <Text style={styles.goOnlineText}>{t('bookings.goOnline')}</Text>
                            </TouchableOpacity>
                        )}
                    </View>
                )}

                {/* Available transport rides */}
                {isOnline && !activeRide && availableRides.length > 0 && (
                    <>
                        <View style={styles.sectionHeader}>
                            <Text style={styles.sectionTitle}>{t('bookings.newBooking')}</Text>
                            <View style={styles.newBadge}><Text style={styles.newBadgeText}>{t('bookings.new')}</Text></View>
                        </View>

                        {availableRides.map((ride) => {
                            const svc = serviceInfo(ride.service_type);
                            // Distance from driver to pickup
                            const pickupDist = driverLat != null && driverLng != null
                                ? (() => {
                                    const km = require('@/services/driver.service').haversineKm?.(
                                        driverLat, driverLng,
                                        ride.pickup_location?.latitude ?? 0,
                                        ride.pickup_location?.longitude ?? 0
                                    );
                                    return km ? `${km.toFixed(1)} km away` : null;
                                })()
                                : null;

                            return (
                                <View key={ride.id} style={styles.rideCard}>
                                    <View style={styles.rideCardHeader}>
                                        <View style={[styles.serviceTag, { backgroundColor: svc.color + '20' }]}>
                                            <Text style={styles.serviceTagIcon}>{svc.icon}</Text>
                                            <Text style={[styles.serviceTagLabel, { color: svc.color }]}>{svc.label}</Text>
                                        </View>
                                        <Text style={styles.rideFare}>₹{ride.fare}</Text>
                                    </View>

                                    <View style={styles.routeSection}>
                                        <View style={styles.routeRow}>
                                            <View style={[styles.routeDot, { backgroundColor: colors.success }]} />
                                            <View style={{ flex: 1 }}>
                                                <Text style={styles.routeAddress} numberOfLines={2}>{ride.pickup_address}</Text>
                                                {(() => {
                                                    const loc = getNearestLocalityLabel(ride.pickup_location?.latitude, ride.pickup_location?.longitude, pois);
                                                    return loc ? <Text style={styles.poiContextText}>📍 {loc}</Text> : null;
                                                })()}
                                            </View>
                                        </View>
                                        <View style={styles.routeLine} />
                                        <View style={styles.routeRow}>
                                            <View style={[styles.routeDot, { backgroundColor: colors.error }]} />
                                            <View style={{ flex: 1 }}>
                                                <Text style={styles.routeAddress} numberOfLines={2}>{ride.drop_address}</Text>
                                                {(() => {
                                                    const loc = getNearestLocalityLabel(ride.drop_location?.latitude, ride.drop_location?.longitude, pois);
                                                    return loc ? <Text style={styles.poiContextText}>🏁 {loc}</Text> : null;
                                                })()}
                                            </View>
                                        </View>
                                    </View>

                                    <View style={styles.rideStats}>
                                        <View style={styles.stat}>
                                            <Feather name="map-pin" size={14} color={colors.textMuted} />
                                            <Text style={styles.statText}>{ride.distance_km} km trip</Text>
                                        </View>

                                        {pickupDist && (
                                            <>
                                                <View style={styles.statDivider} />
                                                <View style={styles.stat}>
                                                    <Feather name="navigation" size={14} color={colors.primary} />
                                                    <Text style={[styles.statText, { color: colors.primary }]}>{pickupDist}</Text>
                                                </View>
                                            </>
                                        )}

                                        {(ride.pickup_location?.latitude != null || ride.drop_location?.latitude != null) && (
                                            <>
                                                <View style={styles.statDivider} />
                                                <TouchableOpacity
                                                    style={styles.mapChipBtn}
                                                    onPress={() =>
                                                        setMapModalState({
                                                            visible: true,
                                                            title: `${svc.label} Route Overview`,
                                                            pickup: ride.pickup_location?.latitude
                                                                ? { lat: ride.pickup_location.latitude, lng: ride.pickup_location.longitude, label: ride.pickup_address }
                                                                : null,
                                                            drop: ride.drop_location?.latitude
                                                                ? { lat: ride.drop_location.latitude, lng: ride.drop_location.longitude, label: ride.drop_address }
                                                                : null,
                                                            initialZoomOut: false,
                                                        })
                                                    }
                                                    accessibilityRole="button"
                                                    accessibilityLabel="View ride route on map"
                                                >
                                                    <Feather name="map" size={13} color={colors.primary} />
                                                    <Text style={styles.mapChipText}>Map</Text>
                                                </TouchableOpacity>
                                            </>
                                        )}
                                    </View>

                                    {ride.details ? (
                                        <View style={styles.detailsRow}>
                                            <Feather name="info" size={13} color={colors.primary} />
                                            <Text style={styles.detailsText} numberOfLines={2}>{ride.details}</Text>
                                        </View>
                                    ) : null}

                                    <TouchableOpacity
                                        style={[styles.acceptBtn, accepting === ride.id && styles.acceptBtnLoading]}
                                        onPress={() => handleAccept(ride.id)}
                                        disabled={accepting !== null}
                                        activeOpacity={0.85}
                                    >
                                        {accepting === ride.id ? (
                                            <ActivityIndicator color={colors.white} />
                                        ) : (
                                            <>
                                                <Feather name="check" size={18} color={colors.white} />
                                                <Text style={styles.acceptBtnText}>{t('bookings.acceptRide')}</Text>
                                            </>
                                        )}
                                    </TouchableOpacity>
                                </View>
                            );
                        })}
                    </>
                )}

                {/* Available Food Orders */}
                {isOnline && !activeRide && availableFoodOrders.length > 0 && (
                    <>
                        <View style={styles.sectionHeader}>
                            <Text style={styles.sectionTitle}>Food Delivery Requests</Text>
                            <View style={[styles.newBadge, { backgroundColor: '#FF6B35' }]}>
                                <Text style={styles.newBadgeText}>FOOD</Text>
                            </View>
                        </View>
                        {availableFoodOrders.map((fOrder) => {
                            const isBatch = (fOrder.batch_stops?.length ?? 0) > 1;
                            return (
                            <View key={fOrder.id} style={[styles.rideCard, { borderColor: isBatch ? colors.primary : '#FF6B35' }]}>
                                <View style={styles.rideCardHeader}>
                                    <View style={[styles.serviceTag, { backgroundColor: isBatch ? colors.primaryLight : '#FFF7ED' }]}>
                                        <MaterialCommunityIcons name="food-fork-drink" size={16} color={isBatch ? colors.primary : '#FF6B35'} />
                                        <Text style={[styles.serviceTagLabel, { color: isBatch ? colors.primary : '#FF6B35', marginLeft: 4 }]}>
                                            {isBatch ? `${fOrder.batch_stops!.length}-Stop Batch` : 'Food Delivery'}
                                        </Text>
                                    </View>
                                    <Text style={[styles.rideFare, { color: isBatch ? colors.primary : '#FF6B35' }]}>₹{fOrder.delivery_fee || 35}</Text>
                                </View>

                                <View style={styles.routeSection}>
                                    {isBatch ? (
                                        fOrder.batch_stops!.map((stop, sIdx) => (
                                            <React.Fragment key={stop.order_id}>
                                                <View style={styles.routeRow}>
                                                    <View style={[styles.routeDot, { backgroundColor: colors.primary }]} />
                                                    <Text style={styles.routeAddress} numberOfLines={2}>
                                                        Stop {sIdx + 1}: {stop.store_name}{stop.store_address ? ` (${stop.store_address})` : ''}
                                                    </Text>
                                                </View>
                                                <View style={styles.routeLine} />
                                            </React.Fragment>
                                        ))
                                    ) : (
                                        <>
                                            <View style={styles.routeRow}>
                                                <View style={[styles.routeDot, { backgroundColor: '#8B5CF6' }]} />
                                                <Text style={styles.routeAddress} numberOfLines={2}>
                                                    {fOrder.store?.name ? `${fOrder.store.name} (${fOrder.store.address})` : 'Restaurant Pickup'}
                                                </Text>
                                            </View>
                                            <View style={styles.routeLine} />
                                        </>
                                    )}
                                    <View style={styles.routeRow}>
                                        <View style={[styles.routeDot, { backgroundColor: '#10B981' }]} />
                                        <View style={{ flex: 1 }}>
                                            <Text style={styles.routeAddress} numberOfLines={2}>{fOrder.delivery_address}</Text>
                                            {(() => {
                                                const loc = getNearestLocalityLabel(fOrder.delivery_lat, fOrder.delivery_lng, pois);
                                                return loc ? <Text style={styles.poiContextText}>🏁 {loc}</Text> : null;
                                            })()}
                                        </View>
                                    </View>
                                </View>

                                <View style={styles.rideStats}>
                                    <View style={styles.stat}>
                                        <Feather name="package" size={14} color={colors.textMuted} />
                                        <Text style={styles.statText}>{fOrder.items?.length || 1} Items</Text>
                                    </View>
                                    <View style={styles.statDivider} />
                                    <View style={styles.stat}>
                                        <Feather name="dollar-sign" size={14} color={isBatch ? colors.primary : '#FF6B35'} />
                                        <Text style={[styles.statText, { color: isBatch ? colors.primary : '#FF6B35' }]}>
                                            {isBatch ? 'Full Multi-Stop Payout' : 'Direct Payout'}
                                        </Text>
                                    </View>
                                    {(fOrder.store_lat || fOrder.store?.latitude || fOrder.delivery_lat) && (
                                        <>
                                            <View style={styles.statDivider} />
                                            <TouchableOpacity
                                                style={styles.mapChipBtn}
                                                onPress={() =>
                                                    setMapModalState({
                                                        visible: true,
                                                        title: 'Food Delivery Route Overview',
                                                        pickup: (fOrder.store_lat ?? fOrder.store?.latitude)
                                                            ? {
                                                                  lat: Number(fOrder.store_lat ?? fOrder.store?.latitude),
                                                                  lng: Number(fOrder.store_lng ?? fOrder.store?.longitude),
                                                                  label: fOrder.store?.name || 'Restaurant',
                                                              }
                                                            : null,
                                                        drop: fOrder.delivery_lat
                                                            ? { lat: Number(fOrder.delivery_lat), lng: Number(fOrder.delivery_lng), label: fOrder.delivery_address }
                                                            : null,
                                                        initialZoomOut: false,
                                                    })
                                                }
                                                accessibilityRole="button"
                                                accessibilityLabel="View food route on map"
                                            >
                                                <Feather name="map" size={13} color={colors.primary} />
                                                <Text style={styles.mapChipText}>Map</Text>
                                            </TouchableOpacity>
                                        </>
                                    )}
                                </View>

                                <TouchableOpacity
                                    style={[styles.acceptBtn, { backgroundColor: isBatch ? colors.primary : '#FF6B35' }, accepting === fOrder.id && styles.acceptBtnLoading]}
                                    onPress={() => handleAcceptFood(fOrder.id)}
                                    disabled={accepting !== null}
                                    activeOpacity={0.85}
                                >
                                    {accepting === fOrder.id ? (
                                        <ActivityIndicator color={colors.white} />
                                    ) : (
                                        <>
                                            <Feather name="check" size={18} color={colors.white} />
                                            <Text style={styles.acceptBtnText}>
                                                {isBatch ? `ACCEPT ${fOrder.batch_stops!.length}-STOP BATCH` : 'ACCEPT FOOD ORDER'}
                                            </Text>
                                        </>
                                    )}
                                </TouchableOpacity>
                            </View>
                            );
                        })}
                    </>
                )}

                {/* Available Grocery Orders */}
                {isOnline && !activeRide && availableGroceryOrders.length > 0 && (
                    <>
                        <View style={styles.sectionHeader}>
                            <Text style={styles.sectionTitle}>Grocery Delivery Requests</Text>
                            <View style={[styles.newBadge, { backgroundColor: '#10B981' }]}>
                                <Text style={styles.newBadgeText}>GROCERY</Text>
                            </View>
                        </View>
                        {availableGroceryOrders.map((gOrder) => {
                            const isBatch = (gOrder.batch_stops?.length ?? 0) > 1;
                            return (
                            <View key={gOrder.id} style={[styles.rideCard, { borderColor: isBatch ? colors.primary : '#10B981' }]}>
                                <View style={styles.rideCardHeader}>
                                    <View style={[styles.serviceTag, { backgroundColor: isBatch ? colors.primaryLight : '#ECFDF5' }]}>
                                        <MaterialCommunityIcons name="shopping" size={16} color={isBatch ? colors.primary : '#10B981'} />
                                        <Text style={[styles.serviceTagLabel, { color: isBatch ? colors.primary : '#10B981', marginLeft: 4 }]}>
                                            {isBatch ? `${gOrder.batch_stops!.length}-Stop Batch` : 'Grocery Delivery'}
                                        </Text>
                                    </View>
                                    <Text style={[styles.rideFare, { color: isBatch ? colors.primary : '#10B981' }]}>₹{gOrder.delivery_fee || 35}</Text>
                                </View>

                                <View style={styles.routeSection}>
                                    {isBatch ? (
                                        gOrder.batch_stops!.map((stop, sIdx) => (
                                            <React.Fragment key={stop.order_id}>
                                                <View style={styles.routeRow}>
                                                    <View style={[styles.routeDot, { backgroundColor: colors.primary }]} />
                                                    <Text style={styles.routeAddress} numberOfLines={2}>
                                                        Stop {sIdx + 1}: {stop.store_name}{stop.store_address ? ` (${stop.store_address})` : ''}
                                                    </Text>
                                                </View>
                                                <View style={styles.routeLine} />
                                            </React.Fragment>
                                        ))
                                    ) : (
                                        <>
                                            <View style={styles.routeRow}>
                                                <View style={[styles.routeDot, { backgroundColor: '#10B981' }]} />
                                                <Text style={styles.routeAddress} numberOfLines={2}>
                                                    {gOrder.store?.name ? `${gOrder.store.name} (${gOrder.store.address})` : 'Supermarket Pickup'}
                                                </Text>
                                            </View>
                                            <View style={styles.routeLine} />
                                        </>
                                    )}
                                    <View style={styles.routeRow}>
                                        <View style={[styles.routeDot, { backgroundColor: '#10B981' }]} />
                                        <View style={{ flex: 1 }}>
                                            <Text style={styles.routeAddress} numberOfLines={2}>{gOrder.delivery_address}</Text>
                                            {(() => {
                                                const loc = getNearestLocalityLabel(gOrder.delivery_lat, gOrder.delivery_lng, pois);
                                                return loc ? <Text style={styles.poiContextText}>🏁 {loc}</Text> : null;
                                            })()}
                                        </View>
                                    </View>
                                </View>

                                <View style={styles.rideStats}>
                                    <View style={styles.stat}>
                                        <Feather name="package" size={14} color={colors.textMuted} />
                                        <Text style={styles.statText}>{gOrder.items?.length || 1} Packages</Text>
                                    </View>
                                    <View style={styles.statDivider} />
                                    <View style={styles.stat}>
                                        <Feather name="dollar-sign" size={14} color={isBatch ? colors.primary : '#10B981'} />
                                        <Text style={[styles.statText, { color: isBatch ? colors.primary : '#10B981' }]}>
                                            {isBatch ? 'Full Multi-Stop Payout' : 'Direct Payout'}
                                        </Text>
                                    </View>
                                    {(gOrder.store_lat || gOrder.store?.latitude || gOrder.delivery_lat) && (
                                        <>
                                            <View style={styles.statDivider} />
                                            <TouchableOpacity
                                                style={styles.mapChipBtn}
                                                onPress={() =>
                                                    setMapModalState({
                                                        visible: true,
                                                        title: 'Grocery Delivery Route Overview',
                                                        pickup: (gOrder.store_lat ?? gOrder.store?.latitude)
                                                            ? {
                                                                  lat: Number(gOrder.store_lat ?? gOrder.store?.latitude),
                                                                  lng: Number(gOrder.store_lng ?? gOrder.store?.longitude),
                                                                  label: gOrder.store?.name || 'Supermarket',
                                                              }
                                                            : null,
                                                        drop: gOrder.delivery_lat
                                                            ? { lat: Number(gOrder.delivery_lat), lng: Number(gOrder.delivery_lng), label: gOrder.delivery_address }
                                                            : null,
                                                        initialZoomOut: false,
                                                    })
                                                }
                                                accessibilityRole="button"
                                                accessibilityLabel="View grocery route on map"
                                            >
                                                <Feather name="map" size={13} color={colors.primary} />
                                                <Text style={styles.mapChipText}>Map</Text>
                                            </TouchableOpacity>
                                        </>
                                    )}
                                </View>

                                <TouchableOpacity
                                    style={[styles.acceptBtn, { backgroundColor: isBatch ? colors.primary : '#10B981' }, accepting === gOrder.id && styles.acceptBtnLoading]}
                                    onPress={() => handleAcceptGrocery(gOrder.id)}
                                    disabled={accepting !== null}
                                    activeOpacity={0.85}
                                >
                                    {accepting === gOrder.id ? (
                                        <ActivityIndicator color={colors.white} />
                                    ) : (
                                        <>
                                            <Feather name="check" size={18} color={colors.white} />
                                            <Text style={styles.acceptBtnText}>
                                                {isBatch ? `ACCEPT ${gOrder.batch_stops!.length}-STOP BATCH` : 'ACCEPT GROCERY ORDER'}
                                            </Text>
                                        </>
                                    )}
                                </TouchableOpacity>
                            </View>
                            );
                        })}
                    </>
                )}

                {/* Online, no rides or deliveries */}
                {isOnline && !activeRide && availableRides.length === 0 && availableFoodOrders.length === 0 && availableGroceryOrders.length === 0 && (
                    <View style={styles.waitingCard}>
                        <View style={styles.waitingIcon}>
                            <Feather name="search" size={28} color={colors.primary} />
                        </View>
                        <Text style={styles.waitingTitle}>{t('bookings.lookingForRides')}</Text>
                        <Text style={styles.waitingSubtitle}>{t('bookings.waitingSubtitle')}</Text>
                        <ActivityIndicator color={colors.primary} style={{ marginTop: 16 }} />
                    </View>
                )}

                {/* Quick stats */}
                <View style={styles.statsRow}>
                    <View style={styles.statCard}>
                        <Feather name="star" size={20} color={colors.warning} />
                        <Text style={styles.statCardValue}>{driver?.rating?.toFixed(1)}</Text>
                        <Text style={styles.statCardLabel}>{t('bookings.rating')}</Text>
                    </View>
                    <View style={styles.statCard}>
                        <Feather name="navigation" size={20} color={colors.primary} />
                        <Text style={styles.statCardValue}>{driver?.total_rides}</Text>
                        <Text style={styles.statCardLabel}>{t('bookings.totalRides')}</Text>
                    </View>
                    <View style={styles.statCard}>
                        <Feather name="shield" size={20} color={colors.success} />
                        <Text style={[styles.statCardValue, { fontSize: 12 }]}>
                            {driver?.vehicle_type?.toUpperCase() ?? '—'}
                        </Text>
                        <Text style={styles.statCardLabel}>{t('bookings.vehicle')}</Text>
                    </View>
                </View>
            </ScrollView>

            <RouteOverviewMapModal
                visible={mapModalState.visible}
                onClose={() => setMapModalState((prev) => ({ ...prev, visible: false }))}
                title={mapModalState.title}
                pickup={mapModalState.pickup}
                drop={mapModalState.drop}
                driverCoords={{ lat: driverLat, lng: driverLng }}
                initialZoomOut={mapModalState.initialZoomOut}
            />
        </View>
    );
}

const styles = StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    center: { justifyContent: 'center', alignItems: 'center' },

    header: {
        flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
        paddingHorizontal: 20, paddingVertical: 14,
        backgroundColor: colors.surface, borderBottomWidth: 1, borderBottomColor: colors.border,
    },
    greeting: { fontFamily: Fonts.bold, fontSize: 17, color: colors.text },
    ratingRow: { fontFamily: Fonts.regular, fontSize: 13, color: colors.textSecondary, marginTop: 2 },
    headerRight: { flexDirection: 'row', alignItems: 'center', gap: 10 },
    zoneMapBtn: {
        minWidth: 44, minHeight: 44, borderRadius: 12,
        backgroundColor: colors.primaryLight, alignItems: 'center', justifyContent: 'center',
        borderWidth: 1, borderColor: colors.primary + '30',
    },
    langBadge: {
        backgroundColor: colors.background, paddingHorizontal: 12, minHeight: 44,
        borderRadius: 10, borderWidth: 1, borderColor: colors.border, justifyContent: 'center', alignItems: 'center',
    },
    langBadgeText: { fontFamily: Fonts.bold, fontSize: 12, color: colors.text },
    poiContextText: { fontFamily: Fonts.medium, fontSize: 11, color: colors.primary, marginTop: 2 },
    mapChipBtn: {
        flexDirection: 'row', alignItems: 'center', gap: 4,
        backgroundColor: colors.primaryLight, paddingHorizontal: 10, paddingVertical: 6,
        borderRadius: 10, minHeight: 34,
    },
    mapChipText: { fontFamily: Fonts.bold, fontSize: 12, color: colors.primary },
    onlineToggle: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    onlineLabel: { fontFamily: Fonts.medium, fontSize: 13, color: colors.textMuted },
    onlineLabelActive: { color: colors.success },

    // Network error banner
    networkBanner: {
        flexDirection: 'row', alignItems: 'center', gap: 8,
        backgroundColor: colors.error, paddingHorizontal: 16, paddingVertical: 10,
    },
    networkBannerText: { flex: 1, fontFamily: Fonts.medium, fontSize: 13, color: colors.white },
    networkRetry: { fontFamily: Fonts.bold, fontSize: 13, color: colors.white, textDecorationLine: 'underline' },

    scroll: { padding: 16, paddingBottom: 32 },

    // Active ride banner
    activeRideBanner: {
        backgroundColor: colors.primary, borderRadius: 16,
        padding: 16, flexDirection: 'row', alignItems: 'center',
        justifyContent: 'space-between', marginBottom: 12,
        shadowColor: colors.primary, shadowOffset: { width: 0, height: 4 },
        shadowOpacity: 0.3, shadowRadius: 8, elevation: 6,
    },
    activeRideLeft: { flexDirection: 'row', alignItems: 'center', gap: 12 },
    activePulse: {
        width: 32, height: 32, borderRadius: 16,
        backgroundColor: 'rgba(255,255,255,0.2)', alignItems: 'center', justifyContent: 'center',
    },
    activeDot: { width: 12, height: 12, borderRadius: 6, backgroundColor: '#4AE54A' },
    activeRideTitle: { fontFamily: Fonts.bold, fontSize: 14, color: colors.white },
    activeRideStatus: { fontFamily: Fonts.regular, fontSize: 13, color: 'rgba(255,255,255,0.8)', marginTop: 2 },
    activeRideRight: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    activeRideFare: { fontFamily: Fonts.black, fontSize: 18, color: colors.white },

    // Cross-category toggle
    acceptBothCard: {
        flexDirection: 'row', alignItems: 'center', gap: 10,
        backgroundColor: colors.surface, borderRadius: 14, padding: 14,
        borderWidth: 1.5, borderColor: colors.border,
        marginBottom: 12,
    },
    acceptBothCardActive: {
        borderColor: colors.primary, backgroundColor: colors.primaryLight,
    },
    acceptBothIcon: { fontSize: 18 },
    acceptBothText: { flex: 1, fontFamily: Fonts.medium, fontSize: 13, color: colors.textSecondary },
    acceptBothTextActive: { color: colors.primary },
    acceptBothPill: {
        backgroundColor: colors.border, borderRadius: 10,
        paddingHorizontal: 10, paddingVertical: 3,
    },
    acceptBothPillActive: { backgroundColor: colors.primary },
    acceptBothPillText: { fontFamily: Fonts.bold, fontSize: 11, color: colors.textMuted },
    acceptBothPillTextActive: { color: colors.white },

    // Offline state
    offlineCard: {
        backgroundColor: colors.surface, borderRadius: 20, padding: 32,
        alignItems: 'center', marginBottom: 16,
    },
    offlineTitle: { fontFamily: Fonts.bold, fontSize: 18, color: colors.text, marginTop: 12, marginBottom: 6 },
    offlineSubtitle: { fontFamily: Fonts.regular, fontSize: 14, color: colors.textSecondary, textAlign: 'center', lineHeight: 20, marginBottom: 20 },
    goOnlineBtn: { backgroundColor: colors.success, borderRadius: 12, paddingVertical: 12, paddingHorizontal: 28 },
    goOnlineText: { fontFamily: Fonts.bold, fontSize: 15, color: colors.white },

    // Section header
    sectionHeader: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 12 },
    sectionTitle: { fontFamily: Fonts.bold, fontSize: 16, color: colors.text },
    newBadge: { backgroundColor: colors.error, borderRadius: 6, paddingHorizontal: 8, paddingVertical: 2 },
    newBadgeText: { fontFamily: Fonts.bold, fontSize: 11, color: colors.white, letterSpacing: 0.5 },

    // Ride card
    rideCard: {
        backgroundColor: colors.surface, borderRadius: 20, padding: 18,
        marginBottom: 16, borderWidth: 1, borderColor: colors.border,
        shadowColor: '#000', shadowOffset: { width: 0, height: 2 },
        shadowOpacity: 0.06, shadowRadius: 8, elevation: 2,
    },
    rideCardHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 },
    serviceTag: { flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: 20, paddingHorizontal: 12, paddingVertical: 5 },
    serviceTagIcon: { fontSize: 14 },
    serviceTagLabel: { fontFamily: Fonts.bold, fontSize: 13 },
    rideFare: { fontFamily: Fonts.black, fontSize: 22, color: colors.text },

    routeSection: { marginBottom: 14 },
    routeRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
    routeDot: { width: 10, height: 10, borderRadius: 5, marginTop: 4, flexShrink: 0 },
    routeLine: { width: 1.5, backgroundColor: colors.border, height: 14, marginLeft: 4, marginVertical: 3 },
    routeAddress: { flex: 1, fontFamily: Fonts.medium, fontSize: 14, color: colors.text, lineHeight: 20 },

    rideStats: {
        flexDirection: 'row', alignItems: 'center',
        backgroundColor: colors.background, borderRadius: 12, padding: 12, marginBottom: 12,
    },
    stat: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 5 },
    statText: { fontFamily: Fonts.medium, fontSize: 12, color: colors.textSecondary },
    statDivider: { width: 1, height: 16, backgroundColor: colors.border },

    detailsRow: {
        flexDirection: 'row', gap: 8, backgroundColor: colors.primaryLight,
        borderRadius: 10, padding: 10, marginBottom: 12, alignItems: 'flex-start',
    },
    detailsText: { flex: 1, fontFamily: Fonts.regular, fontSize: 13, color: colors.primary, lineHeight: 18 },

    acceptBtn: {
        backgroundColor: colors.success, borderRadius: 14, paddingVertical: 15,
        flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
        shadowColor: colors.success, shadowOffset: { width: 0, height: 3 },
        shadowOpacity: 0.3, shadowRadius: 6, elevation: 3,
    },
    acceptBtnLoading: { opacity: 0.7 },
    acceptBtnText: { fontFamily: Fonts.bold, fontSize: 16, color: colors.white },

    // Waiting state
    waitingCard: {
        backgroundColor: colors.surface, borderRadius: 20, padding: 32,
        alignItems: 'center', marginBottom: 16,
    },
    waitingIcon: {
        width: 64, height: 64, borderRadius: 32,
        backgroundColor: colors.primaryLight, alignItems: 'center', justifyContent: 'center',
        marginBottom: 14,
    },
    waitingTitle: { fontFamily: Fonts.bold, fontSize: 17, color: colors.text, marginBottom: 6 },
    waitingSubtitle: { fontFamily: Fonts.regular, fontSize: 14, color: colors.textSecondary, textAlign: 'center', lineHeight: 20 },

    // Bottom stats
    statsRow: { flexDirection: 'row', gap: 10, marginTop: 4 },
    statCard: {
        flex: 1, backgroundColor: colors.surface, borderRadius: 16, padding: 14,
        alignItems: 'center', gap: 6,
        shadowColor: '#000', shadowOffset: { width: 0, height: 1 },
        shadowOpacity: 0.04, shadowRadius: 4, elevation: 1,
    },
    statCardValue: { fontFamily: Fonts.black, fontSize: 18, color: colors.text },
    statCardLabel: { fontFamily: Fonts.regular, fontSize: 12, color: colors.textMuted },
});