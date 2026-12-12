import { supabase } from '@/config/supabase';
import { Ride, DriverEarning, Notification, Review, RideStop, SosAlert, DriverPlatformFee, CommissionSettlement } from '@/types';

// ─── Service type mapping ────────────────────────────────────────────────────
export function getServiceTypesForDriver(
    category: 'taxi' | 'logistics' | string,
    vehicleType: string,
    acceptBoth: boolean = true
): string[] {
    const cat = (category || 'taxi').trim().toLowerCase();
    const vType = (vehicleType || '').trim().toLowerCase();

    if (vType.includes('bike') || cat === 'bike') {
        if (cat === 'logistics') {
            const base = ['log_bike', 'taxi_bike', 'bike_taxi', 'bike', 'parcel'];
            return acceptBoth ? base : ['log_bike', 'taxi_bike', 'bike', 'parcel'];
        }
        const base = ['taxi_bike', 'bike_taxi', 'bike', 'log_bike'];
        return acceptBoth ? [...base, 'parcel'] : base;
    }

    if (vType === 'auto' || vType === 'mini_auto') {
        if (cat === 'logistics') {
            return ['log_mini_auto', 'log_mini_truck', 'taxi_auto', 'auto'];
        }
        return acceptBoth ? ['taxi_auto', 'auto', 'log_mini_auto'] : ['taxi_auto', 'auto'];
    }

    if (vType === 'cab' || vType === 'car' || vType.includes('sedan') || vType.includes('suv')) {
        if (cat === 'logistics') {
            return ['taxi_car', 'log_cab', 'log_car', 'cab', 'car', 'taxi', 'log_mini_auto'];
        }
        return acceptBoth ? ['taxi_car', 'log_cab', 'log_car', 'cab', 'car', 'taxi'] : ['taxi_car', 'cab', 'car', 'taxi'];
    }

    if (vType === 'mini_truck' || vType === 'tata_ace') {
        return ['log_mini_auto', 'log_mini_truck', 'mini_truck'];
    }

    if (vType === 'truck' || vType === 'pickup') {
        return ['log_truck', 'truck'];
    }

    return [];
}

// ─── Distance helper (Haversine, km) ────────────────────────────────────────
export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
    const R = 6371;
    const dLat = ((lat2 - lat1) * Math.PI) / 180;
    const dLng = ((lng2 - lng1) * Math.PI) / 180;
    const a =
        Math.sin(dLat / 2) ** 2 +
        Math.cos((lat1 * Math.PI) / 180) *
        Math.cos((lat2 * Math.PI) / 180) *
        Math.sin(dLng / 2) ** 2;
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

// ─── Rides SELECT columns ────────────────────────────────────────────────────
export const RIDE_COLUMNS = 'id, user_id, service_type, pickup_location, drop_location, pickup_address, drop_address, distance_km, fare, base_fare, distance_fare, waiting_charge, status, driver_id, details, is_reviewed, cancel_reason, sender_phone, receiver_phone, is_multi_stop, stop_count, created_at, updated_at';
export const RIDE_COLUMNS_WITH_USER = `${RIDE_COLUMNS}, user:users!user_id(phone, name)`;

export class DriverService {
    // ── Fetch available rides, filtered & sorted by proximity ────────────────
    static async getAvailableRides(
        serviceTypes: string[],
        driverLat?: number,
        driverLng?: number
    ): Promise<Ride[]> {
        try {
            if (serviceTypes.length === 0) return [];

            if (__DEV__) {
                console.log('[DriverService] getAvailableRides() querying for serviceTypes:', serviceTypes);
            }

            const { data, error } = await supabase
                .from('rides')
                .select(RIDE_COLUMNS)
                .eq('status', 'pending')
                .is('driver_id', null)
                .in('service_type', serviceTypes)
                .order('created_at', { ascending: false });

            if (error) {
                if (__DEV__) {
                    console.warn('[DriverService] Supabase error in getAvailableRides():', error.message);
                }
                if (error.message?.includes('Failed to fetch') || error.message?.includes('network')) {
                    throw new Error('NETWORK_ERROR');
                }
                return [];
            }

            const rawRides = (data ?? []) as Ride[];
            if (__DEV__) {
                console.log(`[DriverService] Fetched ${rawRides.length} available pending rides from DB.`);
            }

            if (driverLat == null || driverLng == null) return rawRides;
            
            const rides = [...rawRides];

            rides.sort((a, b) => {
                const dA = haversineKm(driverLat, driverLng, a.pickup_location?.latitude ?? 0, a.pickup_location?.longitude ?? 0);
                const dB = haversineKm(driverLat, driverLng, b.pickup_location?.latitude ?? 0, b.pickup_location?.longitude ?? 0);
                return dA - dB;
            });

            return rides;
        } catch (err: any) {
            if (err.message === 'NETWORK_ERROR') throw err;
            return [];
        }
    }

    // ── Accept a ride (atomic via RPC) ───────────────────────────────────────
    static async acceptRide(rideId: string, driverId: string): Promise<Ride> {
        const { data, error } = await supabase
            .rpc('accept_ride', { p_ride_id: rideId, p_driver_id: driverId });

        if (error) {
            if (error.message?.includes('Failed to fetch') || error.message?.includes('network')) {
                throw new Error('NETWORK_ERROR');
            }
            throw new Error(error.message || 'Ride no longer available');
        }
        if (!data) throw new Error('Ride no longer available');
        return data as Ride;
    }

    // ── Get driver's active ride ─────────────────────────────────────────────
    static async getActiveRide(driverId: string): Promise<Ride | null> {
        try {
            const { data, error } = await supabase
                .from('rides')
                .select(RIDE_COLUMNS_WITH_USER)
                .eq('driver_id', driverId)
                .in('status', ['accepted', 'picked_up', 'on_ride'])
                .maybeSingle();

            if (error) {
                if (error.message?.includes('Failed to fetch') || error.message?.includes('network')) {
                    throw new Error('NETWORK_ERROR');
                }
                return null;
            }
            return (data as unknown as Ride) ?? null;
        } catch (err: any) {
            if (err.message === 'NETWORK_ERROR') throw err;
            return null;
        }
    }

    // ── Update ride status ───────────────────────────────────────────────────
    static async updateRideStatus(
        rideId: string,
        status: 'picked_up' | 'on_ride' | 'completed' | 'cancelled',
        cancelReason?: string
    ): Promise<void> {
        if (status === 'completed') {
            const { data: ride, error: rideError } = await supabase
                .from('rides')
                .select('fare, driver_id')
                .eq('id', rideId)
                .single();

            if (rideError) {
                throw new Error(rideError.message || 'Failed to fetch ride details for completion');
            }

            if (ride?.driver_id) {
                // Flat Rs 5 platform commission per completed ride
                const driverNetAmount = Math.max(0, Math.round((Number(ride.fare || 0) - 5) * 100) / 100);
                const { error: txError } = await supabase.rpc('complete_driver_ride', {
                    p_ride_id: rideId,
                    p_driver_id: ride.driver_id,
                    p_earnings_amount: Number(ride.fare || 0),
                });

                if (txError) {
                    // Fallback insert; DB trigger trg_charge_ride_commission handles idempotency
                    await supabase.from('driver_earnings').insert({
                        driver_id: ride.driver_id,
                        ride_id: rideId,
                        amount: driverNetAmount,
                        gross_amount: Number(ride.fare || 0),
                        commission_amount: 5,
                        driver_net_amount: driverNetAmount,
                        created_at: new Date().toISOString(),
                    });
                }
            }
        }

        const update: any = { status, updated_at: new Date().toISOString() };
        if (cancelReason) update.cancel_reason = cancelReason;

        const { error } = await supabase
            .from('rides')
            .update(update)
            .eq('id', rideId);

        if (error) {
            if (error.message?.includes('Failed to fetch') || error.message?.includes('network')) {
                throw new Error('NETWORK_ERROR');
            }
            throw new Error('Failed to update ride status');
        }
    }

    // ── Realtime: pending rides ──────────────────────────────────────────────
    static subscribeToPendingRides(
        callback: (rides: Ride[]) => void,
        serviceTypes: string[],
        driverLatOrGetter?: number | (() => { lat?: number; lng?: number } | undefined),
        driverLng?: number
    ) {
        const channelName = `pending_rides_${Date.now()}`;
        if (__DEV__) {
            console.log(`[DriverService] Subscribing to realtime pending rides (channel: ${channelName})`);
        }
        return supabase
            .channel(channelName)
            .on(
                'postgres_changes',
                { event: '*', schema: 'public', table: 'rides' },
                async (payload) => {
                    if (__DEV__) {
                        console.log('[DriverService] Realtime pending ride event received:', payload.eventType);
                    }
                    try {
                        let lat: number | undefined;
                        let lng: number | undefined;

                        if (typeof driverLatOrGetter === 'function') {
                            const resolved = driverLatOrGetter();
                            lat = resolved?.lat;
                            lng = resolved?.lng;
                        } else {
                            lat = driverLatOrGetter;
                            lng = driverLng;
                        }

                        const rides = await DriverService.getAvailableRides(serviceTypes, lat, lng);
                        callback(rides);
                    } catch {
                        // ignore realtime fetch errors silently
                    }
                }
            )
            .subscribe((status) => {
                if (__DEV__) {
                    console.log(`[DriverService] Pending rides Realtime status: ${status}`);
                }
            });
    }

    // ── Realtime: specific ride ──────────────────────────────────────────────
    static subscribeToRide(rideId: string, callback: (ride: Ride) => void) {
        const channelName = `ride_${rideId}_${Date.now()}`;
        return supabase
            .channel(channelName)
            .on(
                'postgres_changes',
                { event: 'UPDATE', schema: 'public', table: 'rides', filter: `id=eq.${rideId}` },
                async () => {
                    const { data } = await supabase
                        .from('rides')
                        .select(RIDE_COLUMNS_WITH_USER)
                        .eq('id', rideId)
                        .single();
                    if (data) callback(data as unknown as Ride);
                }
            )
            .subscribe();
    }

    // ── Earnings ─────────────────────────────────────────────────────────────
    static async getEarnings(driverId: string): Promise<DriverEarning[]> {
        try {
            const { data, error } = await supabase
                .from('driver_earnings')
                .select('*, ride:rides(*)')
                .eq('driver_id', driverId)
                .order('created_at', { ascending: false });
            if (error) return [];
            return (data ?? []) as DriverEarning[];
        } catch { return []; }
    }

    static async getTodayEarnings(driverId: string): Promise<number> {
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        try {
            // 1. Ride earnings (from driver_earnings referencing rides.id)
            const { data: rideEarnings } = await supabase
                .from('driver_earnings')
                .select('amount')
                .eq('driver_id', driverId)
                .gte('created_at', today.toISOString());
            const rideTotal = (rideEarnings ?? []).reduce((s: number, e: any) => s + (Number(e.amount) || 0), 0);

            // 2. Order delivery earnings (from delivered orders in orders table)
            const { data: orderEarnings } = await supabase
                .from('orders')
                .select('delivery_fee')
                .eq('driver_id', driverId)
                .eq('status', 'delivered')
                .gte('updated_at', today.toISOString());
            const orderTotal = (orderEarnings ?? []).reduce((s: number, o: any) => s + (Number(o.delivery_fee) || 0), 0);

            return rideTotal + orderTotal;
        } catch { return 0; }
    }

    static async getRideHistory(driverId: string): Promise<Ride[]> {
        try {
            const { data, error } = await supabase
                .from('rides')
                .select(RIDE_COLUMNS)
                .eq('driver_id', driverId)
                .in('status', ['completed', 'cancelled'])
                .order('created_at', { ascending: false });
            if (error) return [];
            return (data ?? []) as Ride[];
        } catch { return []; }
    }

    // ── Online status + location ─────────────────────────────────────────────
    static async setOnlineStatus(
        driverId: string,
        isOnline: boolean,
        lat?: number,
        lng?: number
    ): Promise<void> {
        const update: any = { is_online: isOnline };
        if (lat != null && lng != null) {
            update.current_lat = lat;
            update.current_lng = lng;
        }
        await supabase.from('users').update(update).eq('id', driverId);
    }

    // ── Notifications ────────────────────────────────────────────────────────
    static async getNotifications(driverId: string): Promise<Notification[]> {
        try {
            const { data } = await supabase
                .from('notifications')
                .select('*')
                .eq('user_id', driverId)
                .order('created_at', { ascending: false })
                .limit(50);
            return (data ?? []) as Notification[];
        } catch { return []; }
    }

    static async markNotificationRead(notificationId: string): Promise<void> {
        await supabase
            .from('notifications')
            .update({ is_read: true })
            .eq('id', notificationId);
    }

    static async markAllNotificationsRead(driverId: string): Promise<void> {
        await supabase
            .from('notifications')
            .update({ is_read: true })
            .eq('user_id', driverId)
            .eq('is_read', false);
    }

    static subscribeToNotifications(driverId: string, callback: (n: Notification) => void) {
        return supabase
            .channel(`notifications_${driverId}_${Date.now()}`)
            .on(
                'postgres_changes',
                { event: 'INSERT', schema: 'public', table: 'notifications', filter: `user_id=eq.${driverId}` },
                (payload) => callback(payload.new as Notification)
            )
            .subscribe();
    }

    // ── Reviews ──────────────────────────────────────────────────────────────
    static async getMyReviews(driverId: string): Promise<Review[]> {
        try {
            const { data } = await supabase
                .from('reviews')
                .select('*')
                .eq('driver_id', driverId)
                .eq('review_target', 'driver')
                .order('created_at', { ascending: false });
            return (data ?? []) as Review[];
        } catch { return []; }
    }

    // ── Ride stops (multi-stop rides) ────────────────────────────────────────
    static async getRideStops(rideId: string): Promise<RideStop[]> {
        try {
            const { data } = await supabase
                .from('ride_stops')
                .select('*')
                .eq('ride_id', rideId)
                .order('seq', { ascending: true });
            return (data ?? []) as RideStop[];
        } catch { return []; }
    }

    static async updateStopStatus(
        stopId: string,
        status: 'arrived' | 'completed' | 'skipped'
    ): Promise<void> {
        const update: any = { status, updated_at: new Date().toISOString() };
        if (status === 'arrived') update.arrived_at = new Date().toISOString();
        if (status === 'completed') update.completed_at = new Date().toISOString();
        await supabase.from('ride_stops').update(update).eq('id', stopId);
    }

    // ── SOS Alert ────────────────────────────────────────────────────────────
    static async triggerSOS(
        driverId: string,
        rideId?: string,
        lat?: number,
        lng?: number,
        message?: string
    ): Promise<void> {
        await supabase.from('sos_alerts').insert({
            triggered_by: driverId,
            ride_id: rideId ?? null,
            lat: lat ?? null,
            lng: lng ?? null,
            message: message ?? 'SOS triggered by driver',
            status: 'active',
        });
    }

    // ── Platform Fees & Rs 5/ride Commission ─────────────────────────────────
    static async getMyPlatformFees(driverId: string): Promise<DriverPlatformFee[]> {
        try {
            const { data } = await supabase
                .from('driver_platform_fees')
                .select('*')
                .eq('user_id', driverId)
                .order('payment_date', { ascending: false });
            return (data ?? []) as DriverPlatformFee[];
        } catch { return []; }
    }

    static async getCommissionSummary(driverId: string): Promise<{
        pendingCommission: number;
        totalCommissionPaid: number;
        lastSettledAt: string | null;
    }> {
        try {
            const { data } = await supabase
                .from('users')
                .select('pending_commission, total_commission_paid, last_commission_settled_at')
                .eq('id', driverId)
                .maybeSingle();
            return {
                pendingCommission: Number(data?.pending_commission ?? 0),
                totalCommissionPaid: Number(data?.total_commission_paid ?? 0),
                lastSettledAt: data?.last_commission_settled_at ?? null,
            };
        } catch {
            return { pendingCommission: 0, totalCommissionPaid: 0, lastSettledAt: null };
        }
    }

    static async getCommissionSettlements(driverId: string): Promise<CommissionSettlement[]> {
        try {
            const { data } = await supabase
                .from('driver_commission_settlements')
                .select('*')
                .eq('driver_id', driverId)
                .order('settled_at', { ascending: false })
                .limit(20);
            return (data ?? []) as CommissionSettlement[];
        } catch {
            return [];
        }
    }
}