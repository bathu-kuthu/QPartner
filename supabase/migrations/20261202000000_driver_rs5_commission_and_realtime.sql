-- ==============================================================================
-- Migration: QPartner Orders Realtime + Flat Rs 5 Ride Commission & Settlement
-- Target DB: zoatdppograoxpgifhbl
-- Guarantees:
--   1. Adds public.orders, public.order_batches, and public.driver_commission_settlements
--      to supabase_realtime so QPartner receives live Food/Grocery/Commission events.
--   2. Tracks Rs 5.00 flat platform commission per completed ride in users.pending_commission
--      and driver_earnings (idempotent, atomic, race-free).
--   3. Provides service_role-only settle_driver_commission() RPC for GPay / Cash zeroing.
-- ==============================================================================

-- ── 1. Commission columns on public.users & public.driver_earnings ─────────────
ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS pending_commission NUMERIC(10, 2) NOT NULL DEFAULT 0 CHECK (pending_commission >= 0),
  ADD COLUMN IF NOT EXISTS total_commission_paid NUMERIC(10, 2) NOT NULL DEFAULT 0 CHECK (total_commission_paid >= 0),
  ADD COLUMN IF NOT EXISTS last_commission_settled_at TIMESTAMPTZ NULL;

ALTER TABLE public.driver_earnings
  ADD COLUMN IF NOT EXISTS order_id UUID NULL REFERENCES public.orders(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS gross_amount NUMERIC(10, 2) NULL,
  ADD COLUMN IF NOT EXISTS commission_amount NUMERIC(10, 2) NOT NULL DEFAULT 5.00,
  ADD COLUMN IF NOT EXISTS driver_net_amount NUMERIC(10, 2) NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_driver_earnings_ride_id
  ON public.driver_earnings(ride_id)
  WHERE ride_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_driver_earnings_order_id
  ON public.driver_earnings(order_id)
  WHERE order_id IS NOT NULL;

-- ── 2. Commission Settlement Audit Ledger (GPay / Cash) ───────────────────────
CREATE TABLE IF NOT EXISTS public.driver_commission_settlements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  driver_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  amount_settled NUMERIC(10, 2) NOT NULL CHECK (amount_settled >= 0),
  previous_balance NUMERIC(10, 2) NOT NULL DEFAULT 0 CHECK (previous_balance >= 0),
  remaining_balance NUMERIC(10, 2) NOT NULL DEFAULT 0 CHECK (remaining_balance >= 0),
  payment_method TEXT NOT NULL CHECK (payment_method IN ('gpay', 'cash', 'upi', 'other')),
  payment_reference TEXT NULL,
  collected_by TEXT NULL,
  notes TEXT NULL,
  settled_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now())
);

CREATE INDEX IF NOT EXISTS idx_driver_commission_settlements_driver
  ON public.driver_commission_settlements(driver_id, settled_at DESC);

ALTER TABLE public.driver_commission_settlements ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Drivers can view commission settlements" ON public.driver_commission_settlements;
CREATE POLICY "Drivers can view commission settlements"
  ON public.driver_commission_settlements
  FOR SELECT
  TO anon, authenticated
  USING (true);

REVOKE INSERT, UPDATE, DELETE ON TABLE public.driver_commission_settlements FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.driver_commission_settlements TO service_role;

-- ── 3. Enable Realtime on orders, order_batches, and settlements ──────────────
DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.orders;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.order_batches;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.driver_commission_settlements;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- ── 4. Atomic Idempotent complete_driver_ride RPC (Rs 5 flat commission) ──────
CREATE OR REPLACE FUNCTION public.complete_driver_ride(
  p_ride_id UUID,
  p_driver_id UUID,
  p_earnings_amount NUMERIC DEFAULT NULL
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_ride RECORD;
  v_commission CONSTANT NUMERIC(10, 2) := 5.00;
  v_gross NUMERIC(10, 2);
  v_net NUMERIC(10, 2);
  v_inserted_id UUID;
BEGIN
  SELECT id, driver_id, fare, status
  INTO v_ride
  FROM public.rides
  WHERE id = p_ride_id
  FOR UPDATE;

  IF v_ride.id IS NULL THEN
    RAISE EXCEPTION 'Ride % not found', p_ride_id;
  END IF;

  IF v_ride.driver_id IS NOT NULL AND v_ride.driver_id <> p_driver_id THEN
    RAISE EXCEPTION 'Ride % belongs to another driver', p_ride_id;
  END IF;

  IF v_ride.status <> 'completed' THEN
    UPDATE public.rides
    SET status = 'completed',
        driver_id = COALESCE(driver_id, p_driver_id),
        updated_at = timezone('utc', now())
    WHERE id = p_ride_id;
  END IF;

  v_gross := ROUND(COALESCE(v_ride.fare, p_earnings_amount, 0)::numeric, 2);
  v_net := GREATEST(0, ROUND((v_gross - v_commission)::numeric, 2));

  INSERT INTO public.driver_earnings (
    driver_id,
    ride_id,
    amount,
    gross_amount,
    commission_amount,
    driver_net_amount,
    created_at
  )
  VALUES (
    p_driver_id,
    p_ride_id,
    v_net,
    v_gross,
    v_commission,
    v_net,
    timezone('utc', now())
  )
  ON CONFLICT (ride_id) WHERE ride_id IS NOT NULL DO NOTHING
  RETURNING id INTO v_inserted_id;

  IF v_inserted_id IS NOT NULL THEN
    UPDATE public.users
    SET total_rides = COALESCE(total_rides, 0) + 1,
        pending_commission = COALESCE(pending_commission, 0) + v_commission,
        updated_at = timezone('utc', now())
    WHERE id = p_driver_id;
  END IF;
END;
$$;

GRANT EXECUTE ON FUNCTION public.complete_driver_ride(UUID, UUID, NUMERIC) TO anon, authenticated, service_role;

-- Safety backstop trigger if a ride transitions to 'completed' directly without RPC
CREATE OR REPLACE FUNCTION public.fn_charge_ride_commission_on_complete()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_commission CONSTANT NUMERIC(10, 2) := 5.00;
  v_gross NUMERIC(10, 2);
  v_net NUMERIC(10, 2);
  v_inserted_id UUID;
BEGIN
  IF NEW.status = 'completed'
     AND (OLD.status IS NULL OR OLD.status::text <> 'completed')
     AND NEW.driver_id IS NOT NULL THEN
    v_gross := ROUND(COALESCE(NEW.fare, 0)::numeric, 2);
    v_net := GREATEST(0, ROUND((v_gross - v_commission)::numeric, 2));

    INSERT INTO public.driver_earnings (
      driver_id, ride_id, amount, gross_amount, commission_amount, driver_net_amount, created_at
    )
    VALUES (
      NEW.driver_id, NEW.id, v_net, v_gross, v_commission, v_net, timezone('utc', now())
    )
    ON CONFLICT (ride_id) WHERE ride_id IS NOT NULL DO NOTHING
    RETURNING id INTO v_inserted_id;

    IF v_inserted_id IS NOT NULL THEN
      UPDATE public.users
      SET total_rides = COALESCE(total_rides, 0) + 1,
          pending_commission = COALESCE(pending_commission, 0) + v_commission,
          updated_at = timezone('utc', now())
      WHERE id = NEW.driver_id;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_charge_ride_commission ON public.rides;
CREATE TRIGGER trg_charge_ride_commission
  AFTER UPDATE OF status ON public.rides
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_charge_ride_commission_on_complete();

-- ── 5. Admin / Service-Role Commission Settlement RPC (GPay / Cash -> Rs 0) ───
CREATE OR REPLACE FUNCTION public.settle_driver_commission(
  p_driver_id UUID,
  p_payment_method TEXT DEFAULT 'gpay',
  p_amount NUMERIC DEFAULT NULL,
  p_payment_reference TEXT DEFAULT NULL,
  p_collected_by TEXT DEFAULT 'Admin',
  p_notes TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_driver RECORD;
  v_prev NUMERIC(10, 2);
  v_settle NUMERIC(10, 2);
  v_remaining NUMERIC(10, 2);
  v_method TEXT;
  v_settlement_id UUID;
BEGIN
  v_method := LOWER(COALESCE(NULLIF(BTRIM(p_payment_method), ''), 'gpay'));
  IF v_method NOT IN ('gpay', 'cash', 'upi', 'other') THEN
    RAISE EXCEPTION 'Invalid payment_method "%". Must be gpay, cash, upi, or other.', p_payment_method;
  END IF;

  SELECT id, name, pending_commission, total_commission_paid
  INTO v_driver
  FROM public.users
  WHERE id = p_driver_id AND is_driver = true
  FOR UPDATE;

  IF v_driver.id IS NULL THEN
    RAISE EXCEPTION 'Driver % not found', p_driver_id;
  END IF;

  v_prev := ROUND(COALESCE(v_driver.pending_commission, 0)::numeric, 2);
  IF p_amount IS NULL THEN
    v_settle := v_prev;
  ELSE
    v_settle := LEAST(v_prev, GREATEST(0, ROUND(p_amount::numeric, 2)));
  END IF;
  v_remaining := GREATEST(0, ROUND((v_prev - v_settle)::numeric, 2));

  UPDATE public.users
  SET pending_commission = v_remaining,
      total_commission_paid = ROUND((COALESCE(total_commission_paid, 0) + v_settle)::numeric, 2),
      last_commission_settled_at = timezone('utc', now()),
      updated_at = timezone('utc', now())
  WHERE id = p_driver_id;

  INSERT INTO public.driver_commission_settlements (
    driver_id,
    amount_settled,
    previous_balance,
    remaining_balance,
    payment_method,
    payment_reference,
    collected_by,
    notes,
    settled_at
  )
  VALUES (
    p_driver_id,
    v_settle,
    v_prev,
    v_remaining,
    v_method,
    NULLIF(BTRIM(COALESCE(p_payment_reference, '')), ''),
    COALESCE(NULLIF(BTRIM(COALESCE(p_collected_by, '')), ''), 'Admin'),
    NULLIF(BTRIM(COALESCE(p_notes, '')), ''),
    timezone('utc', now())
  )
  RETURNING id INTO v_settlement_id;

  RETURN jsonb_build_object(
    'success', true,
    'settlement_id', v_settlement_id,
    'driver_id', p_driver_id,
    'driver_name', v_driver.name,
    'payment_method', v_method,
    'previous_balance', v_prev,
    'amount_settled', v_settle,
    'remaining_balance', v_remaining
  );
END;
$$;

REVOKE ALL ON FUNCTION public.settle_driver_commission(UUID, TEXT, NUMERIC, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.settle_driver_commission(UUID, TEXT, NUMERIC, TEXT, TEXT, TEXT) TO service_role;

