import { supabase } from '@/config/supabase';
import { Driver } from '@/types';

export const DRIVER_PROFILE_COLUMNS =
    'id, phone, name, email, auth_id, avatar, is_driver, rider_status, vehicle_type, vehicle_number, vehicle_category, pan_url, pan_number, aadhaar_url, aadhaar_number, license_url, license_number, is_online, current_lat, current_lng, rating, driver_rating, passenger_rating, total_rides, total_spent, pending_commission, total_commission_paid, last_commission_settled_at, google_id, created_at, updated_at';

/**
 * Generates a cryptographically secure 6-digit OTP (100000–999999) without modulo bias.
 * Uses native globalThis.crypto.getRandomValues (RN 0.81 Hermes & Web),
 * with a Node crypto.randomInt fallback for unit test environments.
 */
export function generateSecureOTP(): string {
    const min = 100000;
    const range = 900000; // 100000..999999 inclusive

    if (typeof globalThis !== 'undefined' && globalThis.crypto?.getRandomValues) {
        const limit = Math.floor(0x100000000 / range) * range;
        const buf = new Uint32Array(1);
        let value = 0;
        do {
            globalThis.crypto.getRandomValues(buf);
            value = buf[0];
        } while (value >= limit);
        return String(min + (value % range));
    }

    // Node.js fallback for non-Hermes test environments
    try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const nodeCrypto = require('crypto');
        if (typeof nodeCrypto?.randomInt === 'function') {
            return String(nodeCrypto.randomInt(min, min + range));
        }
        if (typeof nodeCrypto?.randomBytes === 'function') {
            const limit = Math.floor(0x100000000 / range) * range;
            let value = 0;
            do {
                value = nodeCrypto.randomBytes(4).readUInt32BE(0);
            } while (value >= limit);
            return String(min + (value % range));
        }
    } catch {
        // Fall through
    }

    throw new Error('Cryptographically secure random number generator is unavailable.');
}

export class AuthService {
    static async sendOTP(phone: string): Promise<string> {
        const otpCode = generateSecureOTP();
        const expiresAt = new Date();
        expiresAt.setMinutes(expiresAt.getMinutes() + 2); // 2 minutes validation

        // Retrieve driver_id if driver exists
        let driverId: string | null = null;
        try {
            const { data: user } = await supabase
                .from('users')
                .select('id')
                .eq('phone', phone)
                .eq('is_driver', true)
                .maybeSingle();
            if (user) {
                driverId = user.id;
            }
        } catch {
            // Safe fallback
        }

        const { error } = await supabase
            .from('otp')
            .upsert({ 
                phone, 
                otp: otpCode, 
                driver_id: driverId, 
                expires_at: expiresAt.toISOString() 
            }, { onConflict: 'phone' });

        if (error) {
            console.error('Supabase OTP Error:', error);
            throw new Error('Failed to generate and send OTP: ' + error.message);
        }

        return otpCode;
    }

    static async verifyOTP(phone: string, otp: string): Promise<Driver | null> {
        try {
            // 1. Verify custom OTP from public.otp table (explicit column projection)
            const { data: otpData, error: otpError } = await supabase
                .from('otp')
                .select('phone, otp, expires_at')
                .eq('phone', phone)
                .eq('otp', otp)
                .single();

            if (otpError || !otpData) {
                throw new Error('Invalid or expired OTP');
            }

            if (new Date(otpData.expires_at) < new Date()) {
                // Clean up expired OTP best-effort
                supabase.from('otp').delete().eq('phone', phone).then(() => {}, () => {});
                throw new Error('OTP has expired');
            }

            // Single-use OTP consumption: remove verified OTP so it cannot be replayed
            await supabase
                .from('otp')
                .delete()
                .eq('phone', phone)
                .eq('otp', otp);
        } catch (err: any) {
            if (err.message === 'OTP has expired') {
                throw err;
            }
            throw new Error('Invalid or expired OTP');
        }

        try {
            // 2. Find the driver in the users table using explicit projection
            const { data: userData, error: userError } = await supabase
                .from('users')
                .select(DRIVER_PROFILE_COLUMNS)
                .eq('phone', phone)
                .eq('is_driver', true)
                .single();

            if (userError && userError.code !== 'PGRST116') {
                return null;
            }

            return userData as Driver | null;
        } catch {
            return null;
        }
    }

    static async createDriver(phone: string, name: string): Promise<Driver> {
        const { data, error } = await supabase
            .from('users')
            .insert([{
                phone,
                name: name.trim(),
                is_driver: true,
                rider_status: 'unsubmitted',
                is_online: false,
                rating: 5.0,
                total_rides: 0,
                total_spent: 0,
            }])
            .select(DRIVER_PROFILE_COLUMNS)
            .single();

        if (error) throw new Error('account_create_failed');
        return data as Driver;
    }

    static async uploadDocument(
        driverId: string,
        file: { uri: string; type: string; name: string },
        bucket: string
    ): Promise<string> {
        const fileExt = file.name.split('.').pop();
        const fileName = `${driverId}/${bucket}_${Date.now()}.${fileExt}`;

        const formData = new FormData();
        formData.append('file', {
            uri: file.uri,
            type: file.type,
            name: file.name,
        } as any);

        const { data, error } = await supabase.storage
            .from('driver-documents')
            .upload(fileName, formData, { upsert: true });

        if (error) throw new Error('Upload failed: ' + error.message);

        const { data: urlData } = supabase.storage
            .from('driver-documents')
            .getPublicUrl(fileName);

        return urlData.publicUrl;
    }

    static async submitDocuments(
        driverId: string,
        docs: {
            name?: string;
            avatar?: string;
            vehicle_category?: 'taxi' | 'logistics';
            vehicle_type?: string;
            vehicle_number?: string;
            pan_url?: string;
            pan_number?: string;
            aadhaar_url?: string;
            aadhaar_number?: string;
            license_url?: string;
            license_number?: string;
        },
        updateStatusToPending: boolean = true
    ): Promise<void> {
        const updatePayload: any = {
            ...docs,
            is_driver: true,
        };

        if (updateStatusToPending) {
            updatePayload.rider_status = 'pending';
        }

        const { error } = await supabase
            .from('users')
            .update(updatePayload)
            .eq('id', driverId);

        if (error) throw new Error('Failed to submit documents');
    }
}
