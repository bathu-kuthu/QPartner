# QPartner Security Audit & Remediation Report

**Repository:** `d:\Quickora Delivery\QPartner`  
**Branch:** `agent/improvements`  
**Scope:** Static security scan across all tracked source, config, script, and SQL files in `QPartner` (no git history rewriting; no live deployment).

---

## 1. Executive Summary

A full static and architectural security review was performed across `QPartner` covering:
- Hardcoded passwords, API keys, and raw JWTs in tracked files
- Cryptographic randomness and OTP lifecycle hygiene
- Supabase Row-Level Security (RLS) and client query column projections
- Mobile/Web runtime security boundaries (storage, permissions, DOM/WebView rendering)

All directly remediable code vulnerabilities (hardcoded test credentials, hardcoded Supabase anon JWTs, weak `Math.random()` OTP generation, missing single-use OTP consumption, broad `select('*')` driver profile queries, and missing driver ownership parameter on pickup status updates) have been fixed on `agent/improvements`. Remaining infrastructure-level items (Firebase Android API key restriction/rotation and `public.otp` / `anon` RLS architecture) are documented below with exact remediation steps.

---

## 2. Findings & Remediations

### 2.1 [HIGH] Weak PRNG (`Math.random()`) & Missing Single-Use Consumption in OTP Authentication
- **File:** `services/auth.service.ts`
- **Finding:**
  1. `AuthService.sendOTP()` previously generated 6-digit login OTPs via `Math.floor(100000 + Math.random() * 900000)`, which uses a non-cryptographic PRNG.
  2. `AuthService.verifyOTP()` queried `public.otp` with `select('*')` and did not consume/delete the OTP row after verification, allowing replay within the 2-minute TTL window.
  3. `AuthService.verifyOTP()` and `AuthService.createDriver()` used `select('*')` on `public.users`.
- **Remediation Applied:**
  - Replaced `Math.random()` with `generateSecureOTP()`, which uses `globalThis.crypto.getRandomValues` (native in React Native 0.81 Hermes and Web; zero `expo-crypto` dependency) with rejection sampling to eliminate modulo bias, plus a Node.js `crypto.randomInt` fallback for unit test environments.
  - Updated `AuthService.verifyOTP()` to delete the verified OTP row immediately upon successful verification (and clean up expired rows best-effort).
  - Replaced `select('*')` with explicit `DRIVER_PROFILE_COLUMNS` projection in `services/auth.service.ts` and `contexts/auth-context.tsx`.

### 2.2 [HIGH — Architectural / DB] Overly Permissive `public.otp` RLS & `anon` Custom-OTP Trust Boundary
- **Files:** `schema_updates.sql`, `supabase/FIX_QPARTNER_RIDES_RLS.sql`, `supabase/FIX_QPARTNER_ORDERS_AND_FOOD_RLS.sql`, `apply_storage_fix.sql`
- **Finding:**
  - `schema_updates.sql` defines `CREATE POLICY "Allow all operations for anon" ON public.otp FOR ALL USING (true) WITH CHECK (true);` and `GRANT ALL ON public.otp TO anon, authenticated, service_role;`. Because `QPartner` authenticates drivers via a custom `public.otp` lookup instead of Supabase Auth JWT sessions (`auth.uid() IS NULL`), the `anon` role can theoretically read or overwrite rows in `public.otp` directly via PostgREST if not locked behind an RPC/Edge Function.
  - Similarly, `rides`, `orders`, `driver_commission_settlements`, and the `driver-documents` storage bucket grant `anon` read/update policies scoped by client-supplied `driver_id` because `auth.uid()` is null.
- **Recommended DB/Backend Remediation (Requires Manual DBA / Edge Function Migration):**
  1. Move OTP generation and verification into a Supabase Edge Function (`driver-otp-auth`) using `service_role`, issue a signed Supabase Auth custom JWT (so `auth.uid()` is populated for drivers), and revoke all `SELECT/INSERT/UPDATE/DELETE` privileges on `public.otp` from `anon` and `authenticated`.
  2. Once `auth.uid()` is populated for drivers, tighten `rides`, `orders`, `driver_commission_settlements`, and `storage.objects` (`driver-documents`) RLS policies from `TO anon, authenticated` to `TO authenticated` checking `auth.uid() = driver_id` (or `EXISTS (SELECT 1 FROM public.users u WHERE u.id = driver_id AND u.auth_id = auth.uid())`).

### 2.3 [MEDIUM] Hardcoded Passwords & Supabase Anon JWTs in Utility/Test Scripts
- **Files:**
  - `scripts/verify-ride-dispatch.js` (hardcoded `password: 'Passwo...23!'`)
  - `test-signup.js` (hardcoded Supabase project URL, hardcoded `eyJhbGci...MPCTQ` anon JWT, and hardcoded `password: 'Secure...23!'`)
  - `test-upload.js` (hardcoded Supabase project URL and hardcoded `eyJhbGci...MPCTQ` anon JWT)
- **Remediation Applied:**
  - Added `dotenv` loading and required `process.env.EXPO_PUBLIC_SUPABASE_URL` and `process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY` across all three scripts, exiting with an explicit error if missing.
  - Replaced hardcoded test passwords with `process.env.QPARTNER_TEST_PASSWORD` and an ephemeral `crypto.randomBytes(16)` fallback.
  - Note: Git history was **not** rewritten per safety policy.

### 2.4 [MEDIUM — Key Restriction & Rotation] Firebase / Google API Key in `google-services.json`
- **File:** `google-services.json` (Android client `com.quickora.qpartner`, Firebase project `qpartner-3e88c`, project number `190824250048`)
- **Finding:**
  - Tracked `google-services.json` contains an Android Firebase API key (`AIzaSyDC...z1qs`, masked preview). While Firebase Android keys in `google-services.json` are client-embedded identifiers, unrestricted keys in public/shared repos can be abused for unauthorized quota usage on enabled Google Cloud APIs.
- **Required Rotation & Restriction Steps:**
  1. Open **Google Cloud Console → APIs & Services → Credentials** for project `qpartner-3e88c` (`190824250048`).
  2. Rotate key `AIzaSyDC...z1qs` (or apply strict restrictions immediately if rotation is scheduled alongside the next APK release):
     - **Application restriction:** Restrict to **Android apps** with package name `com.quickora.qpartner` and your release + debug **SHA-1 signing certificate fingerprints**.
     - **API restriction:** Restrict key to only **Firebase Installations API**, **Firebase Cloud Messaging API**, and **Identity Toolkit API** (disable Maps/Places/Billing APIs on this key).
  3. Re-download the updated `google-services.json` from Firebase Console after rotation and rebuild the EAS/Gradle Android binary.

### 2.5 [LOW / HARDENING] Driver Ownership Parameter & Non-Security `Math.random()` Audit
- **Files:** `app/active-food/[id].tsx`, `app/active-grocery/[id].tsx`
  - **Finding:** `FoodDriverService.updateOrderStatus(order.id, 'out_for_delivery')` and `GroceryDriverService.updateOrderStatus(order.id, 'out_for_delivery')` omitted `driver?.id`, skipping the optional `.eq('driver_id', driverId)` defense-in-depth filter.
  - **Remediation Applied:** Passed `driver?.id` on both pickup status updates.
- **Files:** `services/food-driver.service.ts` (lines 458, 499), `services/grocery-driver.service.ts` (lines 421, 462)
  - **Finding:** `Math.random().toString(36).slice(2, 9)` is used solely to generate unique Supabase Realtime channel subscription suffixes (`food_orders_pending_<id>`). Non-security-sensitive; no cryptographic impact.
- **WebView / Map Rendering (`components/RouteOverviewMapModal.tsx`):**
  - All dynamic POI names (`name`, `nameTa`) and addresses rendered inside MapLibre marker DOM nodes use `document.createElement` + `.textContent` instead of `innerHTML`, preventing stored XSS.

---

## 3. Verification Scan Checklist

| Check | Outcome | Notes |
|---|---|---|
| Hardcoded passwords in `git ls-files` | **PASS (0 remaining)** | Removed from `verify-ride-dispatch.js` and `test-signup.js` |
| Hardcoded Supabase `eyJ...` JWTs in tracked files | **PASS (0 remaining)** | Removed from `test-signup.js` and `test-upload.js` |
| Weak RNG (`Math.random`) in auth/OTP paths | **PASS (0 remaining)** | Replaced with `globalThis.crypto.getRandomValues` + Node `crypto` fallback |
| `google-services.json` key documented with masked preview | **PASS** | `AIzaSyDC...z1qs` documented for Android SHA-1 restriction & rotation |
| Unit tests (`npm test`) & TypeScript (`npx tsc --noEmit`) | **PASS** | Verified after all remediations |
