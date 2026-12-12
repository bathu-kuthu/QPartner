-- ============================================================================
-- QUICKORA PRODUCTION SCHEMA & RLS REMEDIATION FOR QPARTNER FOOD & GROCERY ORDERS
-- Target Database: zoatdppograoxpgifhbl (Run in Supabase Dashboard -> SQL Editor)
-- Fixes:
--   1. Adds missing `driver_id` column to `public.orders` (fixes HTTP 400 on
--      FoodDriverService / GroceryDriverService / OfflineQueue queries).
--   2. Grants QPartner (anon custom-OTP & authenticated partners) read access
--      to dispatchable food & grocery orders ('preparing', 'ready', etc.).
--   3. Creates atomic SECURITY DEFINER RPCs:
--      - claim_food_order(p_order_id, p_driver_id)
--      - claim_grocery_order(p_order_id, p_driver_id)
--      - complete_food_delivery(p_order_id, p_driver_id, p_earnings_amount)
--      - complete_grocery_delivery(p_order_id, p_driver_id, p_earnings_amount)
-- ============================================================================

BEGIN;

-- ── 1. Add driver_id column to public.orders if missing ──────────────────────
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS driver_id UUID REFERENCES public.users(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_orders_dispatch_lookup
  ON public.orders (store_type, status, driver_id, created_at DESC);

-- ── 2. Ensure QPartner can read Food & Grocery orders via RLS ────────────────
ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Partners read food and grocery orders" ON public.orders;
CREATE POLICY "Partners read food and grocery orders"
ON public.orders
FOR SELECT
TO anon, authenticated
USING (
  store_type IN ('food', 'grocery')
  AND status IN ('preparing', 'ready', 'out_for_delivery', 'delivered', 'cancelled')
);

DROP POLICY IF EXISTS "Partners update claimed food and grocery orders" ON public.orders;
CREATE POLICY "Partners update claimed food and grocery orders"
ON public.orders
FOR UPDATE
TO anon, authenticated
USING (
  store_type IN ('food', 'grocery')
  AND status IN ('preparing', 'ready', 'out_for_delivery')
)
WITH CHECK (
  store_type IN ('food', 'grocery')
  AND status IN ('preparing', 'ready', 'out_for_delivery', 'delivered')
);

-- ── 3. Atomic Food Order Claim RPC ───────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.claim_food_order(p_order_id UUID, p_driver_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_is_eligible BOOLEAN;
  v_has_active BOOLEAN;
  v_order RECORD;
  v_store RECORD;
BEGIN
  SELECT EXISTS (
    SELECT 1 FROM public.users u
    WHERE u.id = p_driver_id
      AND u.is_driver = true
      AND COALESCE(LOWER(BTRIM(u.rider_status)), '') = 'verified'
  ) INTO v_is_eligible;

  IF NOT v_is_eligible THEN
    RAISE EXCEPTION 'Only verified delivery partners can claim food orders';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.orders o
    WHERE o.driver_id = p_driver_id
      AND o.store_type IN ('food', 'grocery')
      AND o.status = 'out_for_delivery'
  ) INTO v_has_active;

  IF v_has_active THEN
    RAISE EXCEPTION 'Complete your current active delivery before claiming another';
  END IF;

  SELECT * INTO v_order
  FROM public.orders
  WHERE id = p_order_id
    AND store_type = 'food'
    AND status IN ('preparing', 'ready')
    AND driver_id IS NULL
  FOR UPDATE SKIP LOCKED;

  IF v_order.id IS NULL THEN
    RAISE EXCEPTION 'Food order is no longer available';
  END IF;

  UPDATE public.orders
  SET driver_id = p_driver_id,
      status = 'out_for_delivery',
      updated_at = NOW()
  WHERE id = p_order_id
  RETURNING * INTO v_order;

  SELECT id, name, store_type, address, latitude, longitude, rating, order_count, image_url, is_active, mobile_no
  INTO v_store
  FROM public.stores
  WHERE id = v_order.store_id;

  RETURN to_jsonb(v_order) || jsonb_build_object(
    'store',
    CASE
      WHEN v_store.id IS NOT NULL THEN
        to_jsonb(v_store) || jsonb_build_object(
          'type', v_store.store_type,
          'phone', v_store.mobile_no::text,
          'rating_count', v_store.order_count
        )
      ELSE NULL
    END
  );
END;
$$;

-- ── 4. Atomic Grocery Order Claim RPC ────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.claim_grocery_order(p_order_id UUID, p_driver_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_is_eligible BOOLEAN;
  v_has_active BOOLEAN;
  v_order RECORD;
  v_store RECORD;
BEGIN
  SELECT EXISTS (
    SELECT 1 FROM public.users u
    WHERE u.id = p_driver_id
      AND u.is_driver = true
      AND COALESCE(LOWER(BTRIM(u.rider_status)), '') = 'verified'
  ) INTO v_is_eligible;

  IF NOT v_is_eligible THEN
    RAISE EXCEPTION 'Only verified delivery partners can claim grocery orders';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.orders o
    WHERE o.driver_id = p_driver_id
      AND o.store_type IN ('food', 'grocery')
      AND o.status = 'out_for_delivery'
  ) INTO v_has_active;

  IF v_has_active THEN
    RAISE EXCEPTION 'Complete your current active delivery before claiming another';
  END IF;

  SELECT * INTO v_order
  FROM public.orders
  WHERE id = p_order_id
    AND store_type = 'grocery'
    AND status IN ('preparing', 'ready')
    AND driver_id IS NULL
  FOR UPDATE SKIP LOCKED;

  IF v_order.id IS NULL THEN
    RAISE EXCEPTION 'Grocery order is no longer available';
  END IF;

  UPDATE public.orders
  SET driver_id = p_driver_id,
      status = 'out_for_delivery',
      updated_at = NOW()
  WHERE id = p_order_id
  RETURNING * INTO v_order;

  SELECT id, name, store_type, address, latitude, longitude, rating, order_count, image_url, is_active, mobile_no
  INTO v_store
  FROM public.stores
  WHERE id = v_order.store_id;

  RETURN to_jsonb(v_order) || jsonb_build_object(
    'store',
    CASE
      WHEN v_store.id IS NOT NULL THEN
        to_jsonb(v_store) || jsonb_build_object(
          'type', v_store.store_type,
          'phone', v_store.mobile_no::text,
          'rating_count', v_store.order_count
        )
      ELSE NULL
    END
  );
END;
$$;

-- ── 5. Atomic Complete Food / Grocery Delivery RPCs ──────────────────────────
CREATE OR REPLACE FUNCTION public.complete_food_delivery(
  p_order_id UUID,
  p_driver_id UUID,
  p_earnings_amount NUMERIC DEFAULT 0
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order RECORD;
BEGIN
  SELECT * INTO v_order
  FROM public.orders
  WHERE id = p_order_id
    AND store_type = 'food'
    AND (driver_id IS NULL OR driver_id = p_driver_id)
  FOR UPDATE;

  IF v_order.id IS NULL THEN
    RAISE EXCEPTION 'Food order not found or assigned to another partner';
  END IF;

  IF v_order.status = 'delivered' THEN
    RETURN to_jsonb(v_order);
  END IF;

  UPDATE public.orders
  SET status = 'delivered',
      driver_id = COALESCE(driver_id, p_driver_id),
      updated_at = NOW()
  WHERE id = p_order_id
  RETURNING * INTO v_order;

  UPDATE public.users
  SET total_rides = COALESCE(total_rides, 0) + 1,
      updated_at = NOW()
  WHERE id = p_driver_id;

  RETURN to_jsonb(v_order);
END;
$$;

CREATE OR REPLACE FUNCTION public.complete_grocery_delivery(
  p_order_id UUID,
  p_driver_id UUID,
  p_earnings_amount NUMERIC DEFAULT 0
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order RECORD;
BEGIN
  SELECT * INTO v_order
  FROM public.orders
  WHERE id = p_order_id
    AND store_type = 'grocery'
    AND (driver_id IS NULL OR driver_id = p_driver_id)
  FOR UPDATE;

  IF v_order.id IS NULL THEN
    RAISE EXCEPTION 'Grocery order not found or assigned to another partner';
  END IF;

  IF v_order.status = 'delivered' THEN
    RETURN to_jsonb(v_order);
  END IF;

  UPDATE public.orders
  SET status = 'delivered',
      driver_id = COALESCE(driver_id, p_driver_id),
      updated_at = NOW()
  WHERE id = p_order_id
  RETURNING * INTO v_order;

  UPDATE public.users
  SET total_rides = COALESCE(total_rides, 0) + 1,
      updated_at = NOW()
  WHERE id = p_driver_id;

  RETURN to_jsonb(v_order);
END;
$$;

GRANT EXECUTE ON FUNCTION public.claim_food_order(UUID, UUID) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_grocery_order(UUID, UUID) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.complete_food_delivery(UUID, UUID, NUMERIC) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.complete_grocery_delivery(UUID, UUID, NUMERIC) TO anon, authenticated;

COMMIT;

