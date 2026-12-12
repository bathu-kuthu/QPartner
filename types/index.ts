export interface Driver {
    id: string;
    phone: string;
    name: string;
    email?: string;
    auth_id?: string;
    avatar?: string;
    is_driver: boolean;
    rider_status: 'unsubmitted' | 'pending' | 'verified' | 'rejected';
    vehicle_type?: string;
    vehicle_number?: string;
    vehicle_category?: 'taxi' | 'logistics' | 'bike';
    pan_url?: string;
    pan_number?: string;
    aadhaar_url?: string;
    aadhaar_number?: string;
    license_url?: string;
    license_number?: string;
    is_online: boolean;
    current_lat?: number;
    current_lng?: number;
    rating: number;
    driver_rating: number;
    passenger_rating: number;
    total_rides: number;
    total_spent: number;
    pending_commission?: number;
    total_commission_paid?: number;
    last_commission_settled_at?: string | null;
    google_id?: string;
    created_at: string;
    updated_at: string;
}

export type ServiceType =
    | 'bike'
    | 'taxi_bike'
    | 'auto'
    | 'taxi_auto'
    | 'taxi'
    | 'car'
    | 'cab'
    | 'taxi_car'
    | 'log_bike'
    | 'log_cab'
    | 'log_car'
    | 'log_mini_auto'
    | 'log_mini_truck'
    | 'mini_truck'
    | 'log_truck'
    | 'truck'
    | 'parcel'
    | 'bike_taxi'
    | 'custom';

export interface Location {
    address: string;
    latitude: number;
    longitude: number;
    place_id?: string;
    formatted_address?: string | null;
    city?: string | null;
    state?: string | null;
}

export interface Ride {
    id: string;
    user_id: string;
    service_type: ServiceType;
    pickup_location: Location;
    drop_location: Location;
    pickup_address: string;
    drop_address: string;
    distance_km: number;
    fare: number;
    base_fare?: number;
    distance_fare?: number;
    waiting_charge?: number;
    status: 'pending' | 'accepted' | 'picked_up' | 'on_ride' | 'completed' | 'cancelled';
    driver_id?: string;
    details?: string;
    is_reviewed?: boolean;
    cancel_reason?: string;
    otp_code?: string;
    // Parcel / logistics fields
    sender_phone?: string;
    receiver_phone?: string;
    // Multi-stop
    is_multi_stop?: boolean;
    stop_count?: number;
    created_at: string;
    updated_at: string;
    user?: {
        phone: string;
        name: string;
    };
}

export interface DriverEarning {
    id: string;
    driver_id: string;
    ride_id?: string;
    order_id?: string;
    amount: number;
    gross_amount?: number;
    commission_amount?: number;
    driver_net_amount?: number;
    created_at: string;
    ride?: Ride;
}

export interface CommissionSettlement {
    id: string;
    driver_id: string;
    amount_settled: number;
    previous_balance: number;
    remaining_balance: number;
    payment_method: 'gpay' | 'cash' | 'upi' | 'other';
    payment_reference?: string | null;
    collected_by?: string | null;
    notes?: string | null;
    settled_at: string;
    created_at: string;
}

export type VehicleCategory = 'taxi' | 'logistics' | 'bike';
export type TaxiVehicleType = 'bike' | 'auto' | 'cab';
export type LogisticsVehicleType = 'bike' | 'mini_van' | 'truck';

export interface Message {
    id: string;
    ride_id: string;
    sender_id: string;
    sender_role: 'driver' | 'customer';
    message: string;
    is_read: boolean;
    created_at: string;
}

export interface Notification {
    id: string;
    user_id: string;
    title: string;
    description: string;
    type?: string;
    is_read: boolean;
    created_at: string;
}

export interface Review {
    id: string;
    ride_id: string;
    user_id: string;
    driver_id?: string;
    rating: number;
    comment?: string;
    review_target: 'driver' | 'passenger';
    created_at: string;
}

export interface RideStop {
    id: string;
    ride_id: string;
    seq: number;
    stop_type: 'pickup' | 'drop';
    address: string;
    latitude: number;
    longitude: number;
    contact_phone?: string;
    note?: string;
    status: 'pending' | 'arrived' | 'completed' | 'skipped';
    arrived_at?: string;
    completed_at?: string;
    free_wait_seconds: number;
    waiting_seconds: number;
    waiting_charge: number;
    leg_distance_km: number;
    created_at: string;
    updated_at: string;
}

export interface SosAlert {
    id: string;
    ride_id?: string;
    triggered_by: string;
    lat?: number;
    lng?: number;
    message?: string;
    status: 'active' | 'resolved';
    triggered_at: string;
    resolved_at?: string;
    resolved_by?: string;
}

export interface DriverPlatformFee {
    id: string;
    user_id: string;
    amount: number;
    payment_date: string;
    collected_by?: string;
    payment_note?: string;
    status: string;
}

// ─── Food & Grocery Domain Models ──────────────────────────────────────────

export type DeliveryStatus =
    | 'pending'
    | 'confirmed'
    | 'preparing'
    | 'ready'
    | 'out_for_delivery'
    | 'delivered'
    | 'cancelled';

export interface Store {
    id: string;
    name: string;
    type: 'restaurant' | 'grocery' | 'retail' | string;
    address: string;
    latitude: number;
    longitude: number;
    rating?: number;
    rating_count?: number;
    image_url?: string;
    is_active: boolean;
    phone?: string;
}

export interface OrderItem {
    id: string;
    name: string;
    price: number;
    quantity: number;
    image_url?: string;
    is_veg?: boolean;
    description?: string;
    options?: Record<string, any>;
}

export interface BatchPickupStop {
    order_id: string;
    seq: number;
    store_name: string;
    store_address?: string;
    store_type?: string;
    status: string;
    item_count: number;
}

export interface FoodOrder {
    id: string;
    batch_id?: string | null;
    pickup_sequence_order?: number;
    is_batch_primary?: boolean;
    batch_stops?: BatchPickupStop[];
    user_id: string;
    driver_id?: string | null;
    delivery_otp?: string | null;
    store_id: string;
    store_type: 'food';
    items: OrderItem[];
    subtotal: number;
    delivery_fee: number;
    total: number;
    delivery_address: string;
    status: DeliveryStatus;
    payment_method: 'cod' | 'upi';
    payment_status: 'pending' | 'paid' | 'failed' | 'refunded';
    notes?: string | null;
    delivery_lat?: number | null;
    delivery_lng?: number | null;
    store_lat?: number | null;
    store_lng?: number | null;
    customer_name?: string | null;
    customer_phone?: string | null;
    distance_km?: number | null;
    created_at: string;
    updated_at: string;
    store?: Store;
    user?: {
        phone: string;
        name: string;
    };
}

export interface GroceryOrder {
    id: string;
    batch_id?: string | null;
    pickup_sequence_order?: number;
    is_batch_primary?: boolean;
    batch_stops?: BatchPickupStop[];
    user_id: string;
    driver_id?: string | null;
    delivery_otp?: string | null;
    store_id: string;
    store_type: 'grocery';
    items: OrderItem[];
    subtotal: number;
    delivery_fee: number;
    total: number;
    delivery_address: string;
    status: DeliveryStatus;
    payment_method: 'cod' | 'upi';
    payment_status: 'pending' | 'paid' | 'failed' | 'refunded';
    notes?: string | null;
    delivery_lat?: number | null;
    delivery_lng?: number | null;
    store_lat?: number | null;
    store_lng?: number | null;
    customer_name?: string | null;
    customer_phone?: string | null;
    distance_km?: number | null;
    created_at: string;
    updated_at: string;
    store?: Store;
    user?: {
        phone: string;
        name: string;
    };
}

export type UnifiedWorkItem =
    | { domain: 'transport'; id: string; ride: Ride }
    | { domain: 'food'; id: string; order: FoodOrder }
    | { domain: 'grocery'; id: string; order: GroceryOrder };

