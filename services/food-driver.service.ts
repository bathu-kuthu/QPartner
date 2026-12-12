import { supabase } from '@/config/supabase';
import { FoodOrder } from '@/types';
import { haversineKm } from '@/services/driver.service';

const ORDER_COLUMNS = 'id, user_id, store_id, driver_id, store_type, items, subtotal, delivery_fee, total, delivery_address, status, payment_method, payment_status, notes, delivery_lat, delivery_lng, store_lat, store_lng, customer_name, customer_phone, distance_km, created_at, updated_at';
const BATCH_COLUMNS = 'batch_id, pickup_sequence_order, is_batch_primary';
const STORE_COLUMNS = 'id, name, store_type, address, latitude, longitude, rating, order_count, image_url, is_active, mobile_no';
const ORDER_COLUMNS_WITH_STORE = `${ORDER_COLUMNS}, store:stores(${STORE_COLUMNS})`;

function extractBatchKey(row: any): string | null {
    if (row?.batch_id) return String(row.batch_id);
    const notes = typeof row?.notes === 'string' ? row.notes : '';
    const match = notes.match(/BATCH:([A-Z0-9_-]+)/i);
    return match ? `NOTE_${match[1]}` : null;
}

function groupBatchedOrders<T extends FoodOrder>(orders: T[]): T[] {
    const grouped = new Map<string, T[]>();
    const standalone: T[] = [];

    for (const ord of orders) {
        const key = extractBatchKey(ord);
        if (!key) {
            standalone.push(ord);
            continue;
        }
        const bucket = grouped.get(key) || [];
        bucket.push(ord);
        grouped.set(key, bucket);
    }

    const merged: T[] = [...standalone];
    for (const bucket of grouped.values()) {
        bucket.sort((a, b) => (a.pickup_sequence_order ?? 1) - (b.pickup_sequence_order ?? 1));
        const primary = bucket.find((o) => o.is_batch_primary) || bucket[0];
        if (bucket.length === 1) {
            merged.push(primary);
            continue;
        }

        const totalFee = Number(bucket.reduce((acc, o) => acc + Number(o.delivery_fee || 0), 0).toFixed(2));
        const totalSubtotal = Number(bucket.reduce((acc, o) => acc + Number(o.subtotal || 0), 0).toFixed(2));
        const grandTotal = Number(bucket.reduce((acc, o) => acc + Number(o.total || 0), 0).toFixed(2));
        const combinedItems = bucket.flatMap((o) => o.items || []);
        const stops = bucket.map((o, idx) => ({
            order_id: o.id,
            seq: o.pickup_sequence_order ?? idx + 1,
            store_name: o.store?.name || `Stop ${idx + 1}`,
            store_address: o.store?.address,
            store_type: o.store_type,
            status: o.status,
            item_count: o.items?.length || 1,
        }));

        merged.push({
            ...primary,
            delivery_fee: totalFee || primary.delivery_fee,
            subtotal: totalSubtotal,
            total: grandTotal,
            items: combinedItems,
            batch_stops: stops,
        });
    }

    return merged;
}

function normalizeFoodOrder(row: any): FoodOrder {
    if (!row) return row;
    const rawStore = row.store;
    return {
        ...row,
        store: rawStore
            ? {
                  ...rawStore,
                  type: rawStore.type ?? rawStore.store_type ?? 'food',
                  phone: rawStore.phone ?? (rawStore.mobile_no != null ? String(rawStore.mobile_no) : undefined),
                  rating_count: rawStore.rating_count ?? rawStore.order_count ?? 0,
              }
            : undefined,
    } as FoodOrder;
}

export class FoodDriverService {
    /**
     * Fetch available food orders ready for delivery pickup.
     * Filters: store_type = 'food', status IN ('preparing', 'ready'), unassigned driver_id.
     * Sorts by proximity to driver if coordinates are provided.
     */
    static async getAvailableOrders(driverLat?: number, driverLng?: number): Promise<FoodOrder[]> {
        try {
            let { data, error } = await supabase
                .from('orders')
                .select(`${ORDER_COLUMNS_WITH_STORE}, ${BATCH_COLUMNS}, driver_id`)
                .eq('store_type', 'food')
                .in('status', ['preparing', 'ready'])
                .is('driver_id', null)
                .order('created_at', { ascending: false });

            // Graceful fallback if batch_id or driver_id column is not yet added in production DB
            if (error && (error.code === '42703' || error.message?.includes('driver_id') || error.message?.includes('batch_id'))) {
                const fallback = await supabase
                    .from('orders')
                    .select(ORDER_COLUMNS_WITH_STORE)
                    .eq('store_type', 'food')
                    .in('status', ['preparing', 'ready'])
                    .order('created_at', { ascending: false });
                data = fallback.data as any;
                error = fallback.error;
            }

            if (error) {
                console.warn('[FoodDriverService] getAvailableOrders error:', error.message);
                if (error.message?.includes('Failed to fetch') || error.message?.includes('network')) {
                    throw new Error('NETWORK_ERROR');
                }
                return [];
            }

            const rawOrders = groupBatchedOrders(
                (data ?? [])
                    .filter((row: any) => !row.driver_id)
                    .map(normalizeFoodOrder)
            );

            if (driverLat == null || driverLng == null) return rawOrders;

            const orders = [...rawOrders];
            orders.sort((a, b) => {
                const sLatA = a.store_lat ?? a.store?.latitude ?? 0;
                const sLngA = a.store_lng ?? a.store?.longitude ?? 0;
                const sLatB = b.store_lat ?? b.store?.latitude ?? 0;
                const sLngB = b.store_lng ?? b.store?.longitude ?? 0;

                const dA = (sLatA && sLngA) ? haversineKm(driverLat, driverLng, sLatA, sLngA) : 999;
                const dB = (sLatB && sLngB) ? haversineKm(driverLat, driverLng, sLatB, sLngB) : 999;
                return dA - dB;
            });

            return orders;
        } catch (err: any) {
            if (err.message === 'NETWORK_ERROR') throw err;
            return [];
        }
    }

    /**
     * Optimistic conditional claim attempt with driver ownership.
     * Transitions order from 'preparing' to 'out_for_delivery' atomically.
     */
    static async claimOrder(orderId: string, driverId?: string): Promise<FoodOrder> {
        try {
            // 1. If this order is part of a multi-store batch, claim the entire batch atomically
            if (driverId) {
                try {
                    const { data: batchProbe } = await supabase
                        .from('orders')
                        .select('batch_id')
                        .eq('id', orderId)
                        .maybeSingle();

                    if (batchProbe?.batch_id) {
                        const { data: batchRpc, error: batchErr } = await supabase.rpc('claim_order_batch', {
                            p_batch_id: batchProbe.batch_id,
                            p_driver_id: driverId,
                        });
                        if (!batchErr && batchRpc?.orders?.length > 0) {
                            return normalizeFoodOrder(batchRpc.orders[0]);
                        }
                        // Fallback: claim all child orders in batch directly
                        await supabase
                            .from('orders')
                            .update({
                                status: 'out_for_delivery',
                                driver_id: driverId,
                                updated_at: new Date().toISOString(),
                            })
                            .eq('batch_id', batchProbe.batch_id)
                            .in('status', ['confirmed', 'preparing', 'ready']);
                    }
                } catch {
                    // Continue to single-order claim path if batch_id column/RPC is not yet deployed
                }
            }

            // Attempt atomic RPC if driverId is provided
            if (driverId) {
                try {
                    const { data: rpcData, error: rpcError } = await supabase.rpc('claim_food_order', {
                        p_order_id: orderId,
                        p_driver_id: driverId,
                    });
                    if (!rpcError && rpcData) {
                        return rpcData as unknown as FoodOrder;
                    }
                } catch {
                    // Fall back to direct conditional update if RPC is not deployed yet
                }
            }

            const updatePayload: any = {
                status: 'out_for_delivery',
                updated_at: new Date().toISOString(),
            };
            if (driverId) {
                updatePayload.driver_id = driverId;
            }

            let { data, error } = await supabase
                .from('orders')
                .update(updatePayload)
                .eq('id', orderId)
                .in('status', ['preparing', 'ready'])
                .select(ORDER_COLUMNS_WITH_STORE)
                .single();

            // Fallback if `driver_id` column is not yet added to `public.orders` in production
            if (error && (error.code === '42703' || error.message?.includes('driver_id'))) {
                const fallbackRes = await supabase
                    .from('orders')
                    .update({
                        status: 'out_for_delivery',
                        updated_at: new Date().toISOString(),
                    })
                    .eq('id', orderId)
                    .in('status', ['preparing', 'ready'])
                    .select(ORDER_COLUMNS_WITH_STORE)
                    .single();
                data = fallbackRes.data;
                error = fallbackRes.error;
            }

            if (error || !data) {
                if (error?.message?.includes('Failed to fetch') || error?.message?.includes('network')) {
                    throw new Error('NETWORK_ERROR');
                }
                throw new Error('Order is no longer available');
            }

            return normalizeFoodOrder(data);
        } catch (err: any) {
            if (err.message === 'NETWORK_ERROR') throw err;
            throw new Error(err.message || 'Order is no longer available');
        }
    }

    /**
     * Get active food delivery currently claimed by a driver.
     */
    static async getActiveFoodOrder(driverId: string): Promise<FoodOrder | null> {
        try {
            const { data, error } = await supabase
                .from('orders')
                .select(`${ORDER_COLUMNS_WITH_STORE}, driver_id`)
                .eq('store_type', 'food')
                .eq('driver_id', driverId)
                .eq('status', 'out_for_delivery')
                .order('updated_at', { ascending: false })
                .limit(1)
                .maybeSingle();

            if (error) {
                if (error.code === '42703' || error.message?.includes('driver_id')) {
                    return null;
                }
                if (error.message?.includes('Failed to fetch') || error.message?.includes('network')) {
                    throw new Error('NETWORK_ERROR');
                }
                return null;
            }

            return data ? normalizeFoodOrder(data) : null;
        } catch (err: any) {
            if (err.message === 'NETWORK_ERROR') throw err;
            return null;
        }
    }

    /**
     * Get active food delivery by ID.
     */
    static async getOrderById(orderId: string): Promise<FoodOrder | null> {
        try {
            const { data, error } = await supabase
                .from('orders')
                .select(ORDER_COLUMNS_WITH_STORE)
                .eq('id', orderId)
                .maybeSingle();

            if (error) {
                if (error.message?.includes('Failed to fetch') || error.message?.includes('network')) {
                    throw new Error('NETWORK_ERROR');
                }
                return null;
            }

            return data ? normalizeFoodOrder(data) : null;
        } catch (err: any) {
            if (err.message === 'NETWORK_ERROR') throw err;
            return null;
        }
    }

    /**
     * Update food delivery status with optional driver ownership verification.
     */
    static async updateOrderStatus(
        orderId: string,
        nextStatus: 'out_for_delivery' | 'delivered',
        driverId?: string
    ): Promise<FoodOrder> {
        try {
            let query = supabase
                .from('orders')
                .update({
                    status: nextStatus,
                    updated_at: new Date().toISOString(),
                })
                .eq('id', orderId);

            if (driverId) {
                query = query.eq('driver_id', driverId);
            }

            let { data, error } = await query
                .select(ORDER_COLUMNS_WITH_STORE)
                .single();

            if (error && driverId && (error.code === '42703' || error.message?.includes('driver_id'))) {
                const fallbackRes = await supabase
                    .from('orders')
                    .update({
                        status: nextStatus,
                        updated_at: new Date().toISOString(),
                    })
                    .eq('id', orderId)
                    .select(ORDER_COLUMNS_WITH_STORE)
                    .single();
                data = fallbackRes.data;
                error = fallbackRes.error;
            }

            if (error || !data) {
                if (error?.message?.includes('Failed to fetch') || error?.message?.includes('network')) {
                    throw new Error('NETWORK_ERROR');
                }
                throw new Error(error?.message || 'Failed to update order status');
            }

            // Propagate final delivery status across all sibling orders in a multi-store batch
            if (nextStatus === 'delivered') {
                try {
                    const { data: batchProbe } = await supabase
                        .from('orders')
                        .select('batch_id')
                        .eq('id', orderId)
                        .maybeSingle();
                    if (batchProbe?.batch_id) {
                        const nowIso = new Date().toISOString();
                        await Promise.all([
                            supabase
                                .from('orders')
                                .update({ status: 'delivered', updated_at: nowIso })
                                .eq('batch_id', batchProbe.batch_id)
                                .neq('status', 'cancelled'),
                            supabase
                                .from('order_batches')
                                .update({ status: 'delivered', updated_at: nowIso })
                                .eq('id', batchProbe.batch_id),
                        ]);
                    }
                } catch {
                    // Non-fatal if batch schema is not yet applied
                }
            }

            return data as unknown as FoodOrder;
        } catch (err: any) {
            if (err.message === 'NETWORK_ERROR') throw err;
            throw err;
        }
    }

    /**
     * Complete food delivery and record earnings.
     */
    static async completeDelivery(
        orderId: string,
        driverId: string,
        deliveryFee: number
    ): Promise<FoodOrder> {
        // Try atomic RPC first
        try {
            const { error: rpcErr } = await supabase.rpc('complete_food_delivery', {
                p_order_id: orderId,
                p_driver_id: driverId,
                p_earnings_amount: deliveryFee,
            });
            if (!rpcErr) {
                const refreshed = await FoodDriverService.getOrderById(orderId);
                if (refreshed) return refreshed;
            }
        } catch {
            // RPC fallback
        }

        const updated = await FoodDriverService.updateOrderStatus(orderId, 'delivered', driverId);
        try {
            // Delivery fee tracked directly via orders table (status: delivered)
            // Increment total rides in users profile
            const { data: userData } = await supabase.from('users').select('total_rides').eq('id', driverId).single();
            if (userData) {
                await supabase.from('users').update({
                    total_rides: (userData.total_rides || 0) + 1,
                    updated_at: new Date().toISOString(),
                }).eq('id', driverId);
            }
        } catch (earningsErr) {
            console.warn('[FoodDriverService] Failed to record earnings row:', earningsErr);
        }
        return updated;
    }

    /**
     * Fetch completed or cancelled food order history, scoped by driver if provided.
     */
    static async getOrderHistory(driverId?: string): Promise<FoodOrder[]> {
        try {
            let query = supabase
                .from('orders')
                .select(ORDER_COLUMNS_WITH_STORE)
                .eq('store_type', 'food')
                .in('status', ['delivered', 'cancelled']);

            if (driverId) {
                query = query.eq('driver_id', driverId);
            }

            const { data, error } = await query
                .order('created_at', { ascending: false })
                .limit(50);

            if (error) return [];
            return (data ?? []).map(normalizeFoodOrder);
        } catch {
            return [];
        }
    }

    /**
     * Realtime subscription for incoming food orders in 'preparing' state.
     */
    static subscribeToPendingOrders(
        onUpdate: (orders: FoodOrder[]) => void,
        driverLatOrGetter?: number | (() => { lat?: number; lng?: number } | undefined),
        driverLng?: number
    ) {
        const instanceId = Math.random().toString(36).slice(2, 9);
        const channel = supabase
            .channel(`food_orders_pending_${instanceId}`)
            .on(
                'postgres_changes',
                {
                    event: '*',
                    schema: 'public',
                    table: 'orders',
                    filter: `store_type=eq.food`,
                },
                async () => {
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

                        const orders = await FoodDriverService.getAvailableOrders(lat, lng);
                        onUpdate(orders);
                    } catch (e) {
                        console.warn('[FoodDriverService] Realtime update error:', e);
                    }
                }
            )
            .subscribe();

        return channel;
    }

    /**
     * Realtime subscription for a single active food order.
     */
    static subscribeToOrder(orderId: string, onUpdate: (order: FoodOrder) => void) {
        const instanceId = Math.random().toString(36).slice(2, 9);
        const channel = supabase
            .channel(`food_order_${orderId}_${instanceId}`)
            .on(
                'postgres_changes',
                {
                    event: 'UPDATE',
                    schema: 'public',
                    table: 'orders',
                    filter: `id=eq.${orderId}`,
                },
                (payload) => {
                    if (payload.new) {
                        FoodDriverService.getOrderById(orderId).then((fullOrder) => {
                            if (fullOrder) onUpdate(fullOrder);
                        });
                    }
                }
            )
            .subscribe();

        return channel;
    }
}
