import { supabase } from '@/config/supabase';
import { DRIVER_PROFILE_COLUMNS } from '@/services/auth.service';
import { Driver } from '@/types';
import AsyncStorage from '@react-native-async-storage/async-storage';
import React, { createContext, ReactNode, useCallback, useContext, useEffect, useRef, useState } from 'react';

interface AuthContextType {
    driver: Driver | null;
    loading: boolean;
    setDriverData: (driver: Driver | null) => Promise<void>;
    logout: () => Promise<void>;
    refreshDriver: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType>({
    driver: null,
    loading: true,
    setDriverData: async () => { },
    logout: async () => { },
    refreshDriver: async () => { },
});

const DRIVER_STORAGE_KEY = '@quickora_driver';
const DB_SYNC_TIMEOUT_MS = 6000;

function sanitizeDriver(d: Driver | null): Driver | null {
    if (!d) return null;
    return {
        ...d,
        rider_status: (d.rider_status ? d.rider_status.trim().toLowerCase() : d.rider_status) as Driver['rider_status'],
        vehicle_category: (d.vehicle_category ? d.vehicle_category.trim().toLowerCase() : d.vehicle_category) as Driver['vehicle_category'],
        vehicle_type: d.vehicle_type ? d.vehicle_type.trim().toLowerCase() : d.vehicle_type,
    };
}

function withBoundedTimeout<T>(promise: PromiseLike<T>, ms = DB_SYNC_TIMEOUT_MS): Promise<T> {
    return new Promise<T>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('REQUEST_TIMEOUT')), ms);
        Promise.resolve(promise).then(
            (val) => {
                clearTimeout(timer);
                resolve(val);
            },
            (err) => {
                clearTimeout(timer);
                reject(err);
            }
        );
    });
}

export function AuthProvider({ children }: { children: ReactNode }) {
    const [driver, setDriverState] = useState<Driver | null>(null);
    const [loading, setLoading] = useState(true);
    const inFlightSyncRef = useRef<Promise<Driver | null> | null>(null);

    const setDriverData = useCallback(async (driverData: Driver | null) => {
        try {
            if (driverData) {
                const clean = sanitizeDriver(driverData)!;
                setDriverState(clean);
                await AsyncStorage.setItem(DRIVER_STORAGE_KEY, JSON.stringify(clean));
            } else {
                setDriverState(null);
                await AsyncStorage.removeItem(DRIVER_STORAGE_KEY);
            }
        } catch (e) {
            console.error('Failed to update driver data:', e);
        }
    }, []);

    const syncDriverFromDb = useCallback(async (driverId: string): Promise<Driver | null> => {
        if (!driverId) return null;
        if (inFlightSyncRef.current) {
            return inFlightSyncRef.current;
        }

        const task = (async (): Promise<Driver | null> => {
            try {
                const res = await withBoundedTimeout(
                    supabase
                        .from('users')
                        .select(DRIVER_PROFILE_COLUMNS)
                        .eq('id', driverId)
                        .single(),
                    DB_SYNC_TIMEOUT_MS
                );
                if (res.data) {
                    const clean = sanitizeDriver(res.data as Driver)!;
                    await AsyncStorage.setItem(DRIVER_STORAGE_KEY, JSON.stringify(clean));
                    setDriverState(clean);
                    return clean;
                }
                return null;
            } catch (e) {
                console.warn('Driver DB sync failed/timed out (using cached session):', (e as any)?.message ?? e);
                return null;
            } finally {
                inFlightSyncRef.current = null;
            }
        })();

        inFlightSyncRef.current = task;
        return task;
    }, []);

    useEffect(() => {
        initialize();
    }, []);

    // Subscribe to realtime changes on this driver's row in users table.
    // This means: when you change rider_status to 'verified' in Supabase,
    // the app will automatically redirect the driver — no restart needed.
    useEffect(() => {
        if (!driver?.id) return;

        const channel = supabase
            .channel(`driver_status_${driver.id}`)
            .on(
                'postgres_changes',
                {
                    event: 'UPDATE',
                    schema: 'public',
                    table: 'users',
                    filter: `id=eq.${driver.id}`,
                },
                async (payload) => {
                    try {
                        const fresh = await syncDriverFromDb(driver.id);
                        if (!fresh && payload.new) {
                            await setDriverData({ ...driver, ...payload.new } as Driver);
                        }
                    } catch (e) {
                        console.error('Failed to update driver from realtime event:', e);
                        if (payload.new) {
                            await setDriverData({ ...driver, ...payload.new } as Driver);
                        }
                    }
                }
            )
            .subscribe();

        return () => {
            channel.unsubscribe();
        };
    }, [driver?.id, setDriverData, syncDriverFromDb]);

    const initialize = async () => {
        try {
            const stored = await AsyncStorage.getItem(DRIVER_STORAGE_KEY);
            if (stored) {
                const parsed = sanitizeDriver(JSON.parse(stored) as Driver)!;
                // 0ms instant cached session hydration
                setDriverState(parsed);
                setLoading(false);

                // Background DB refresh with bounded timeout (never blocks initial render)
                if (parsed?.id) {
                    syncDriverFromDb(parsed.id).catch(() => {});
                }
                return;
            }
        } catch (e) {
            console.error('Failed to load driver:', e);
        }
        setLoading(false);
    };

    const refreshDriver = useCallback(async () => {
        if (!driver?.id) return;
        await syncDriverFromDb(driver.id);
    }, [driver?.id, syncDriverFromDb]);

    const logout = async () => {
        try {
            // Stop any active incoming order alerts and ongoing foreground service immediately
            try {
                const [{ NotificationEngine }, { NotificationService }, { clearBackgroundTaskData }] =
                    await Promise.all([
                        import('@/services/notification-engine.service'),
                        import('@/services/notification.service'),
                        import('@/services/background-task'),
                    ]);
                NotificationEngine.stop();
                await NotificationService.stopOnlineForegroundService();
                await clearBackgroundTaskData();
            } catch (cleanupErr) {
                console.warn('Failed to stop background services on logout:', cleanupErr);
            }

            if (driver?.id) {
                // Set driver offline in DB so they don't appear in dispatch pool
                try {
                    await supabase
                        .from('users')
                        .update({ is_online: false })
                        .eq('id', driver.id);
                } catch {
                    // Ignore offline update failure on network loss
                }

                // Clear FCM token so this device stops receiving pushes
                const { unregisterDriverPushToken } = await import('@/services/push-token.service');
                unregisterDriverPushToken(driver.id).catch((e) =>
                    console.warn('Failed to clear FCM token on logout:', e)
                );
            }
            await AsyncStorage.removeItem(DRIVER_STORAGE_KEY);
            setDriverState(null);
        } catch (e) {
            console.error('Logout error:', e);
        }
    };

    return (
        <AuthContext.Provider value={{ driver, loading, setDriverData, logout, refreshDriver }}>
            {children}
        </AuthContext.Provider>
    );
}

export const useAuth = () => useContext(AuthContext);