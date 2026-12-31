-- ============================================================================
-- Migration 019:
-- Modul SUB PEMBELIAN:
-- 1) Tambah izin modular di app_roles (can_view_stock, can_manage_stock, can_view_supplier_prices)
--    serta daftarkan role sistem baru: PEMBELIAN ('Tim Pembelian').
--    KEPALA_PENJUALAN mendapat can_view_stock = true (read-only).
-- 2) Izinkan role berizin can_view_supplier_prices membaca product_supplier_prices.
-- 3) Buat tabel purchasing_settings (rumus analisa 3/6/12 bulan) & product_stock_profiles
--    (stok Gudang Yogyakarta, Gudang Semarang, Transit, Total Gabungan, Min Stok, & Klasifikasi Gerak).
-- 4) RPC SECURITY DEFINER untuk sinkron stok/mutasi Accurate, baca workspace stok secara aman,
--    simpan setting min stok per produk, simpan rumus analisa, dan terapkan saran Accurate.
-- ============================================================================

-- 1. PERMISSION BARU & ROLE PEMBELIAN
ALTER TABLE public.app_roles
  ADD COLUMN IF NOT EXISTS can_view_stock BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS can_manage_stock BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS can_view_supplier_prices BOOLEAN NOT NULL DEFAULT false;

UPDATE public.app_roles
SET can_view_stock = true,
    can_manage_stock = true,
    can_view_supplier_prices = true
WHERE code = 'ADMINISTRATOR';

UPDATE public.app_roles
SET can_view_stock = true,
    can_manage_stock = false,
    can_view_supplier_prices = false
WHERE code = 'KEPALA_PENJUALAN';

INSERT INTO public.app_roles (
  code, label, description, is_system,
  can_view_hpp, can_edit_hpp, can_view_crm_price, can_view_sales_price,
  can_manage_margins, can_manage_team,
  can_view_stock, can_manage_stock, can_view_supplier_prices
)
VALUES (
  'PEMBELIAN',
  'Tim Pembelian',
  'Pantau stok gudang Jogja & Semarang, batas minimum stok, peluang transfer, analisa pergerakan Accurate & harga supplier',
  true,
  false, false, false, false, false, false,
  true, true, true
)
ON CONFLICT (code) DO UPDATE SET
  label = EXCLUDED.label,
  description = EXCLUDED.description,
  is_system = EXCLUDED.is_system,
  can_view_stock = true,
  can_manage_stock = true,
  can_view_supplier_prices = true;

CREATE OR REPLACE FUNCTION public.get_my_permissions()
RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(
    (
      SELECT jsonb_build_object(
        'code', r.code,
        'label', r.label,
        'can_view_hpp', r.can_view_hpp,
        'can_edit_hpp', r.can_edit_hpp,
        'can_view_crm_price', r.can_view_crm_price,
        'can_view_sales_price', r.can_view_sales_price,
        'can_manage_margins', r.can_manage_margins,
        'can_manage_team', r.can_manage_team,
        'can_view_stock', r.can_view_stock,
        'can_manage_stock', r.can_manage_stock,
        'can_view_supplier_prices', r.can_view_supplier_prices
      )
      FROM public.profiles p
      JOIN public.app_roles r ON r.code = p.role
      WHERE p.id = (SELECT auth.uid())
        AND p.is_active = true
      LIMIT 1
    ),
    'null'::jsonb
  );
$$;

REVOKE ALL ON FUNCTION public.get_my_permissions() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_my_permissions() TO authenticated;

CREATE OR REPLACE FUNCTION public.can_view_stock()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(
    (
      SELECT (r.can_view_stock OR r.code = 'ADMINISTRATOR')
      FROM public.profiles p
      JOIN public.app_roles r ON r.code = p.role
      WHERE p.id = (SELECT auth.uid()) AND p.is_active = true
      LIMIT 1
    ),
    false
  );
$$;

CREATE OR REPLACE FUNCTION public.can_manage_stock()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(
    (
      SELECT (r.can_manage_stock OR r.code = 'ADMINISTRATOR')
      FROM public.profiles p
      JOIN public.app_roles r ON r.code = p.role
      WHERE p.id = (SELECT auth.uid()) AND p.is_active = true
      LIMIT 1
    ),
    false
  );
$$;

CREATE OR REPLACE FUNCTION public.can_view_supplier_prices()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(
    (
      SELECT (r.can_view_supplier_prices OR r.code = 'ADMINISTRATOR')
      FROM public.profiles p
      JOIN public.app_roles r ON r.code = p.role
      WHERE p.id = (SELECT auth.uid()) AND p.is_active = true
      LIMIT 1
    ),
    false
  );
$$;

REVOKE ALL ON FUNCTION public.can_view_stock() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.can_view_stock() TO authenticated;

REVOKE ALL ON FUNCTION public.can_manage_stock() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.can_manage_stock() TO authenticated;

REVOKE ALL ON FUNCTION public.can_view_supplier_prices() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.can_view_supplier_prices() TO authenticated;

-- 2. IZINKAN ROLE PEMBELIAN MEMBACA product_supplier_prices & categories (categories sudah is_active_member)
DROP POLICY IF EXISTS "Purchasers can read product_supplier_prices" ON public.product_supplier_prices;
CREATE POLICY "Purchasers can read product_supplier_prices"
  ON public.product_supplier_prices FOR SELECT TO authenticated
  USING (public.can_view_supplier_prices());

-- 3. TABEL SETTING RUMUS ANALISA PEMBELIAN
CREATE TABLE IF NOT EXISTS public.purchasing_settings (
  id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  analysis_months INTEGER NOT NULL DEFAULT 6 CHECK (analysis_months IN (3, 6, 12)),
  super_fast_monthly_min INTEGER NOT NULL DEFAULT 70000 CHECK (super_fast_monthly_min >= 0),
  fast_monthly_min INTEGER NOT NULL DEFAULT 20000 CHECK (fast_monthly_min >= 0),
  dead_stock_days INTEGER NOT NULL DEFAULT 90 CHECK (dead_stock_days >= 1),
  target_buffer_days INTEGER NOT NULL DEFAULT 15 CHECK (target_buffer_days >= 1),
  apply_mode TEXT NOT NULL DEFAULT 'OPTIONAL' CHECK (apply_mode IN ('OPTIONAL', 'AUTO_UNLOCKED')),
  last_stock_sync_at TIMESTAMPTZ,
  last_analytics_sync_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO public.purchasing_settings (id)
VALUES (1)
ON CONFLICT (id) DO NOTHING;

DROP TRIGGER IF EXISTS trg_purchasing_settings_updated_at ON public.purchasing_settings;
CREATE TRIGGER trg_purchasing_settings_updated_at BEFORE UPDATE ON public.purchasing_settings
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.purchasing_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.purchasing_settings FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.purchasing_settings TO authenticated;

DROP POLICY IF EXISTS "Stock viewers can read purchasing_settings" ON public.purchasing_settings;
CREATE POLICY "Stock viewers can read purchasing_settings"
  ON public.purchasing_settings FOR SELECT TO authenticated
  USING (public.can_view_stock());

DROP POLICY IF EXISTS "Stock managers can manage purchasing_settings" ON public.purchasing_settings;
CREATE POLICY "Stock managers can manage purchasing_settings"
  ON public.purchasing_settings FOR ALL TO authenticated
  USING (public.can_manage_stock())
  WITH CHECK (public.can_manage_stock());

-- 4. TABEL PROFIL STOK PER GUDANG, MIN STOK & ANALISA MUTASI PER PRODUK
CREATE TABLE IF NOT EXISTS public.product_stock_profiles (
  product_id UUID PRIMARY KEY REFERENCES public.products(id) ON DELETE CASCADE,
  jogja_stock NUMERIC(14, 2) NOT NULL DEFAULT 0,
  semarang_stock NUMERIC(14, 2) NOT NULL DEFAULT 0,
  transit_stock NUMERIC(14, 2) NOT NULL DEFAULT 0,
  total_stock NUMERIC(14, 2) NOT NULL DEFAULT 0,
  available_to_sell NUMERIC(14, 2) NOT NULL DEFAULT 0,
  jogja_min_stock NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (jogja_min_stock >= 0),
  semarang_min_stock NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (semarang_min_stock >= 0),
  move_type TEXT NOT NULL DEFAULT 'UNSET'
    CHECK (move_type IN ('SUPER_FAST', 'FAST', 'SLOW_MONTHLY', 'DEAD_STOCK', 'UNSET')),
  locked_manual BOOLEAN NOT NULL DEFAULT false,
  period_months INTEGER NOT NULL DEFAULT 6,
  period_start_date DATE,
  period_end_date DATE,
  qty_in_period NUMERIC(14, 2) NOT NULL DEFAULT 0,
  qty_out_raw_period NUMERIC(14, 2) NOT NULL DEFAULT 0,
  transfer_out_period NUMERIC(14, 2) NOT NULL DEFAULT 0,
  net_out_period NUMERIC(14, 2) NOT NULL DEFAULT 0,
  avg_monthly_out NUMERIC(14, 2) NOT NULL DEFAULT 0,
  jogja_out_monthly NUMERIC(14, 2) NOT NULL DEFAULT 0,
  semarang_out_monthly NUMERIC(14, 2) NOT NULL DEFAULT 0,
  active_months_count INTEGER NOT NULL DEFAULT 0,
  days_since_last_out INTEGER,
  recommended_move_type TEXT NOT NULL DEFAULT 'UNSET'
    CHECK (recommended_move_type IN ('SUPER_FAST', 'FAST', 'SLOW_MONTHLY', 'DEAD_STOCK', 'UNSET')),
  recommended_jogja_min NUMERIC(14, 2) NOT NULL DEFAULT 0,
  recommended_semarang_min NUMERIC(14, 2) NOT NULL DEFAULT 0,
  stock_synced_at TIMESTAMPTZ,
  analytics_synced_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_psp_stock_move_type ON public.product_stock_profiles(move_type);
CREATE INDEX IF NOT EXISTS idx_psp_stock_rec_move_type ON public.product_stock_profiles(recommended_move_type);

DROP TRIGGER IF EXISTS trg_product_stock_profiles_updated_at ON public.product_stock_profiles;
CREATE TRIGGER trg_product_stock_profiles_updated_at BEFORE UPDATE ON public.product_stock_profiles
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.product_stock_profiles ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.product_stock_profiles FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.product_stock_profiles TO authenticated;

DROP POLICY IF EXISTS "Stock viewers can read product_stock_profiles" ON public.product_stock_profiles;
CREATE POLICY "Stock viewers can read product_stock_profiles"
  ON public.product_stock_profiles FOR SELECT TO authenticated
  USING (public.can_view_stock());

DROP POLICY IF EXISTS "Stock managers can manage product_stock_profiles" ON public.product_stock_profiles;
CREATE POLICY "Stock managers can manage product_stock_profiles"
  ON public.product_stock_profiles FOR ALL TO authenticated
  USING (public.can_manage_stock())
  WITH CHECK (public.can_manage_stock());

-- 5. RPC UPSERT STOK GUDANG ACCURATE
CREATE OR REPLACE FUNCTION public.upsert_product_warehouse_stocks(p_rows JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_upserted INTEGER := 0;
BEGIN
  IF NOT (
    public.can_manage_stock()
    OR current_user IN ('postgres', 'supabase_admin', 'service_role')
    OR COALESCE(auth.role(), '') = 'service_role'
  ) THEN
    RAISE EXCEPTION 'Forbidden: hanya Administrator/Pembelian atau sync server yang dapat memperbarui stok gudang.';
  END IF;

  IF p_rows IS NULL OR jsonb_typeof(p_rows) <> 'array' OR jsonb_array_length(p_rows) = 0 THEN
    RETURN jsonb_build_object('success', true, 'upserted_count', 0);
  END IF;

  WITH incoming AS (
    SELECT DISTINCT ON ((r.value->>'product_id')::uuid)
      (r.value->>'product_id')::uuid AS product_id,
      COALESCE((r.value->>'jogja_stock')::numeric, 0) AS jogja_stock,
      COALESCE((r.value->>'semarang_stock')::numeric, 0) AS semarang_stock,
      COALESCE((r.value->>'transit_stock')::numeric, 0) AS transit_stock,
      COALESCE(
        (r.value->>'total_stock')::numeric,
        COALESCE((r.value->>'jogja_stock')::numeric, 0) + COALESCE((r.value->>'semarang_stock')::numeric, 0)
      ) AS total_stock,
      COALESCE((r.value->>'available_to_sell')::numeric, 0) AS available_to_sell
    FROM jsonb_array_elements(p_rows) AS r(value)
    WHERE NULLIF(trim(COALESCE(r.value->>'product_id', '')), '') IS NOT NULL
  ),
  upserted AS (
    INSERT INTO public.product_stock_profiles (
      product_id, jogja_stock, semarang_stock, transit_stock, total_stock, available_to_sell, stock_synced_at
    )
    SELECT
      product_id, jogja_stock, semarang_stock, transit_stock, total_stock, available_to_sell, now()
    FROM incoming
    ON CONFLICT (product_id) DO UPDATE
    SET jogja_stock = EXCLUDED.jogja_stock,
        semarang_stock = EXCLUDED.semarang_stock,
        transit_stock = EXCLUDED.transit_stock,
        total_stock = EXCLUDED.total_stock,
        available_to_sell = EXCLUDED.available_to_sell,
        stock_synced_at = now()
    RETURNING product_id
  )
  SELECT count(*) INTO v_upserted FROM upserted;

  UPDATE public.purchasing_settings
  SET last_stock_sync_at = now()
  WHERE id = 1;

  RETURN jsonb_build_object('success', true, 'upserted_count', v_upserted);
END;
$$;

REVOKE ALL ON FUNCTION public.upsert_product_warehouse_stocks(JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.upsert_product_warehouse_stocks(JSONB) TO authenticated, service_role;

-- 6. RPC UPSERT ANALISA PERGERAKAN STOK ACCURATE (Hormati barang locked_manual)
CREATE OR REPLACE FUNCTION public.upsert_product_movement_analytics(
  p_rows JSONB,
  p_apply_unlocked BOOLEAN DEFAULT false
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_upserted INTEGER := 0;
BEGIN
  IF NOT (
    public.can_manage_stock()
    OR current_user IN ('postgres', 'supabase_admin', 'service_role')
    OR COALESCE(auth.role(), '') = 'service_role'
  ) THEN
    RAISE EXCEPTION 'Forbidden: hanya Administrator/Pembelian atau sync server yang dapat menyimpan analisa mutasi.';
  END IF;

  IF p_rows IS NULL OR jsonb_typeof(p_rows) <> 'array' OR jsonb_array_length(p_rows) = 0 THEN
    RETURN jsonb_build_object('success', true, 'upserted_count', 0);
  END IF;

  WITH incoming AS (
    SELECT DISTINCT ON ((r.value->>'product_id')::uuid)
      (r.value->>'product_id')::uuid AS product_id,
      COALESCE((r.value->>'period_months')::int, 6) AS period_months,
      NULLIF(trim(COALESCE(r.value->>'period_start_date', '')), '')::date AS period_start_date,
      NULLIF(trim(COALESCE(r.value->>'period_end_date', '')), '')::date AS period_end_date,
      COALESCE((r.value->>'qty_in_period')::numeric, 0) AS qty_in_period,
      COALESCE((r.value->>'qty_out_raw_period')::numeric, 0) AS qty_out_raw_period,
      COALESCE((r.value->>'transfer_out_period')::numeric, 0) AS transfer_out_period,
      GREATEST(0, COALESCE((r.value->>'net_out_period')::numeric, 0)) AS net_out_period,
      GREATEST(0, COALESCE((r.value->>'avg_monthly_out')::numeric, 0)) AS avg_monthly_out,
      GREATEST(0, COALESCE((r.value->>'jogja_out_monthly')::numeric, 0)) AS jogja_out_monthly,
      GREATEST(0, COALESCE((r.value->>'semarang_out_monthly')::numeric, 0)) AS semarang_out_monthly,
      COALESCE((r.value->>'active_months_count')::int, 0) AS active_months_count,
      CASE
        WHEN NULLIF(trim(COALESCE(r.value->>'days_since_last_out', '')), '') IS NOT NULL
        THEN (r.value->>'days_since_last_out')::int
        ELSE NULL
      END AS days_since_last_out,
      CASE
        WHEN r.value->>'recommended_move_type' IN ('SUPER_FAST', 'FAST', 'SLOW_MONTHLY', 'DEAD_STOCK', 'UNSET')
        THEN r.value->>'recommended_move_type'
        ELSE 'UNSET'
      END AS recommended_move_type,
      GREATEST(0, COALESCE((r.value->>'recommended_jogja_min')::numeric, 0)) AS recommended_jogja_min,
      GREATEST(0, COALESCE((r.value->>'recommended_semarang_min')::numeric, 0)) AS recommended_semarang_min
    FROM jsonb_array_elements(p_rows) AS r(value)
    WHERE NULLIF(trim(COALESCE(r.value->>'product_id', '')), '') IS NOT NULL
  ),
  upserted AS (
    INSERT INTO public.product_stock_profiles (
      product_id, period_months, period_start_date, period_end_date,
      qty_in_period, qty_out_raw_period, transfer_out_period, net_out_period,
      avg_monthly_out, jogja_out_monthly, semarang_out_monthly, active_months_count,
      days_since_last_out, recommended_move_type, recommended_jogja_min, recommended_semarang_min,
      move_type, jogja_min_stock, semarang_min_stock,
      analytics_synced_at
    )
    SELECT
      product_id, period_months, period_start_date, period_end_date,
      qty_in_period, qty_out_raw_period, transfer_out_period, net_out_period,
      avg_monthly_out, jogja_out_monthly, semarang_out_monthly, active_months_count,
      days_since_last_out, recommended_move_type, recommended_jogja_min, recommended_semarang_min,
      CASE WHEN p_apply_unlocked THEN recommended_move_type ELSE 'UNSET' END,
      CASE WHEN p_apply_unlocked THEN recommended_jogja_min ELSE 0 END,
      CASE WHEN p_apply_unlocked THEN recommended_semarang_min ELSE 0 END,
      now()
    FROM incoming
    ON CONFLICT (product_id) DO UPDATE
    SET period_months = EXCLUDED.period_months,
        period_start_date = EXCLUDED.period_start_date,
        period_end_date = EXCLUDED.period_end_date,
        qty_in_period = EXCLUDED.qty_in_period,
        qty_out_raw_period = EXCLUDED.qty_out_raw_period,
        transfer_out_period = EXCLUDED.transfer_out_period,
        net_out_period = EXCLUDED.net_out_period,
        avg_monthly_out = EXCLUDED.avg_monthly_out,
        jogja_out_monthly = EXCLUDED.jogja_out_monthly,
        semarang_out_monthly = EXCLUDED.semarang_out_monthly,
        active_months_count = EXCLUDED.active_months_count,
        days_since_last_out = EXCLUDED.days_since_last_out,
        recommended_move_type = EXCLUDED.recommended_move_type,
        recommended_jogja_min = EXCLUDED.recommended_jogja_min,
        recommended_semarang_min = EXCLUDED.recommended_semarang_min,
        move_type = CASE
          WHEN p_apply_unlocked AND NOT product_stock_profiles.locked_manual
          THEN EXCLUDED.recommended_move_type
          ELSE product_stock_profiles.move_type
        END,
        jogja_min_stock = CASE
          WHEN p_apply_unlocked AND NOT product_stock_profiles.locked_manual
          THEN EXCLUDED.recommended_jogja_min
          ELSE product_stock_profiles.jogja_min_stock
        END,
        semarang_min_stock = CASE
          WHEN p_apply_unlocked AND NOT product_stock_profiles.locked_manual
          THEN EXCLUDED.recommended_semarang_min
          ELSE product_stock_profiles.semarang_min_stock
        END,
        analytics_synced_at = now()
    RETURNING product_id
  )
  SELECT count(*) INTO v_upserted FROM upserted;

  UPDATE public.purchasing_settings
  SET last_analytics_sync_at = now()
  WHERE id = 1;

  RETURN jsonb_build_object('success', true, 'upserted_count', v_upserted);
END;
$$;

REVOKE ALL ON FUNCTION public.upsert_product_movement_analytics(JSONB, BOOLEAN) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.upsert_product_movement_analytics(JSONB, BOOLEAN) TO authenticated, service_role;

-- 7. RPC BACA WORKSPACE STOK & PEMBELIAN (Aman: tidak membocorkan HPP/harga jual ke role PEMBELIAN)
CREATE OR REPLACE FUNCTION public.get_purchasing_stock_workspace()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_perm public.app_roles%ROWTYPE;
  v_can_view BOOLEAN := false;
  v_can_manage BOOLEAN := false;
  v_can_supplier BOOLEAN := false;
  v_settings JSONB;
  v_categories JSONB;
  v_items JSONB;
BEGIN
  SELECT r.*
  INTO v_perm
  FROM public.profiles p
  JOIN public.app_roles r ON r.code = p.role
  WHERE p.id = (SELECT auth.uid())
    AND p.is_active = true
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Unauthorized: akun tidak aktif atau belum terdaftar.';
  END IF;

  v_can_view := v_perm.can_view_stock OR v_perm.code = 'ADMINISTRATOR';
  v_can_manage := v_perm.can_manage_stock OR v_perm.code = 'ADMINISTRATOR';
  v_can_supplier := v_perm.can_view_supplier_prices OR v_perm.code = 'ADMINISTRATOR';

  IF NOT v_can_view THEN
    RAISE EXCEPTION 'Forbidden: role Anda tidak memiliki akses ke data stok pembelian.';
  END IF;

  SELECT to_jsonb(ps.*)
  INTO v_settings
  FROM public.purchasing_settings ps
  WHERE ps.id = 1;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', c.id,
        'name', c.name,
        'sort_order', c.sort_order
      )
      ORDER BY c.sort_order
    ),
    '[]'::jsonb
  )
  INTO v_categories
  FROM public.categories c;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'product_id', p.id,
        'kode_barang', p.kode_barang,
        'nama_produk', p.nama_produk,
        'category_id', p.category_id,
        'category_name', c.name,
        'satuan', p.satuan,
        'jogja_stock', COALESCE(sp.jogja_stock, 0),
        'semarang_stock', COALESCE(sp.semarang_stock, 0),
        'transit_stock', COALESCE(sp.transit_stock, 0),
        'total_stock', COALESCE(sp.total_stock, 0),
        'available_to_sell', COALESCE(sp.available_to_sell, 0),
        'jogja_min_stock', COALESCE(sp.jogja_min_stock, 0),
        'semarang_min_stock', COALESCE(sp.semarang_min_stock, 0),
        'move_type', COALESCE(sp.move_type, 'UNSET'),
        'locked_manual', COALESCE(sp.locked_manual, false),
        'period_months', COALESCE(sp.period_months, 6),
        'period_start_date', sp.period_start_date,
        'period_end_date', sp.period_end_date,
        'qty_in_period', COALESCE(sp.qty_in_period, 0),
        'qty_out_raw_period', COALESCE(sp.qty_out_raw_period, 0),
        'transfer_out_period', COALESCE(sp.transfer_out_period, 0),
        'net_out_period', COALESCE(sp.net_out_period, 0),
        'avg_monthly_out', COALESCE(sp.avg_monthly_out, 0),
        'jogja_out_monthly', COALESCE(sp.jogja_out_monthly, 0),
        'semarang_out_monthly', COALESCE(sp.semarang_out_monthly, 0),
        'active_months_count', COALESCE(sp.active_months_count, 0),
        'days_since_last_out', sp.days_since_last_out,
        'recommended_move_type', COALESCE(sp.recommended_move_type, 'UNSET'),
        'recommended_jogja_min', COALESCE(sp.recommended_jogja_min, 0),
        'recommended_semarang_min', COALESCE(sp.recommended_semarang_min, 0),
        'stock_synced_at', sp.stock_synced_at,
        'analytics_synced_at', sp.analytics_synced_at,
        'best_supplier_name', CASE WHEN v_can_supplier THEN sup.supplier_name ELSE NULL END,
        'best_supplier_price', CASE WHEN v_can_supplier THEN sup.unit_price ELSE NULL END,
        'best_supplier_date', CASE WHEN v_can_supplier THEN sup.invoice_date ELSE NULL END,
        'best_supplier_invoice', CASE WHEN v_can_supplier THEN sup.invoice_no ELSE NULL END,
        'supplier_count', CASE WHEN v_can_supplier THEN COALESCE(sup.sup_count, 0) ELSE 0 END
      )
      ORDER BY p.nama_produk
    ),
    '[]'::jsonb
  )
  INTO v_items
  FROM public.products p
  JOIN public.categories c ON c.id = p.category_id
  LEFT JOIN public.product_stock_profiles sp ON sp.product_id = p.id
  LEFT JOIN LATERAL (
    SELECT
      s.supplier_name,
      s.unit_price,
      s.invoice_date,
      s.invoice_no,
      (SELECT count(*) FROM public.product_supplier_prices s2 WHERE s2.product_id = p.id)::int AS sup_count
    FROM public.product_supplier_prices s
    WHERE s.product_id = p.id AND v_can_supplier
    ORDER BY s.unit_price ASC, s.invoice_date DESC NULLS LAST
    LIMIT 1
  ) sup ON true
  WHERE p.is_active = true;

  RETURN jsonb_build_object(
    'can_manage_stock', v_can_manage,
    'can_view_supplier_prices', v_can_supplier,
    'settings', v_settings,
    'categories', v_categories,
    'items', v_items
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_purchasing_stock_workspace() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_purchasing_stock_workspace() TO authenticated;

-- 8. RPC SIMPAN SETTING MIN STOK & KLASIFIKASI PER PRODUK
CREATE OR REPLACE FUNCTION public.save_product_stock_setting(
  p_product_id UUID,
  p_move_type TEXT,
  p_jogja_min NUMERIC,
  p_semarang_min NUMERIC,
  p_locked_manual BOOLEAN DEFAULT true
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_clean_move TEXT;
BEGIN
  IF NOT public.can_manage_stock() THEN
    RAISE EXCEPTION 'Forbidden: hanya Administrator atau Tim Pembelian yang dapat mengubah setting stok.';
  END IF;

  v_clean_move := CASE
    WHEN p_move_type IN ('SUPER_FAST', 'FAST', 'SLOW_MONTHLY', 'DEAD_STOCK', 'UNSET')
    THEN p_move_type
    ELSE 'UNSET'
  END;

  INSERT INTO public.product_stock_profiles (
    product_id, move_type, jogja_min_stock, semarang_min_stock, locked_manual
  )
  VALUES (
    p_product_id,
    v_clean_move,
    GREATEST(0, COALESCE(p_jogja_min, 0)),
    GREATEST(0, COALESCE(p_semarang_min, 0)),
    COALESCE(p_locked_manual, true)
  )
  ON CONFLICT (product_id) DO UPDATE
  SET move_type = EXCLUDED.move_type,
      jogja_min_stock = EXCLUDED.jogja_min_stock,
      semarang_min_stock = EXCLUDED.semarang_min_stock,
      locked_manual = EXCLUDED.locked_manual;

  RETURN jsonb_build_object('success', true);
END;
$$;

REVOKE ALL ON FUNCTION public.save_product_stock_setting(UUID, TEXT, NUMERIC, NUMERIC, BOOLEAN) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.save_product_stock_setting(UUID, TEXT, NUMERIC, NUMERIC, BOOLEAN) TO authenticated;

-- 9. RPC SIMPAN PARAMETER RUMUS ANALISA PEMBELIAN
CREATE OR REPLACE FUNCTION public.save_purchasing_settings(
  p_analysis_months INTEGER,
  p_super_fast_monthly_min INTEGER,
  p_fast_monthly_min INTEGER,
  p_dead_stock_days INTEGER,
  p_target_buffer_days INTEGER,
  p_apply_mode TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.can_manage_stock() THEN
    RAISE EXCEPTION 'Forbidden: hanya Administrator atau Tim Pembelian yang dapat mengubah parameter analisa.';
  END IF;

  INSERT INTO public.purchasing_settings (
    id, analysis_months, super_fast_monthly_min, fast_monthly_min,
    dead_stock_days, target_buffer_days, apply_mode
  )
  VALUES (
    1,
    CASE WHEN p_analysis_months IN (3, 6, 12) THEN p_analysis_months ELSE 6 END,
    GREATEST(0, COALESCE(p_super_fast_monthly_min, 70000)),
    GREATEST(0, COALESCE(p_fast_monthly_min, 20000)),
    GREATEST(1, COALESCE(p_dead_stock_days, 90)),
    GREATEST(1, COALESCE(p_target_buffer_days, 15)),
    CASE WHEN p_apply_mode IN ('OPTIONAL', 'AUTO_UNLOCKED') THEN p_apply_mode ELSE 'OPTIONAL' END
  )
  ON CONFLICT (id) DO UPDATE
  SET analysis_months = EXCLUDED.analysis_months,
      super_fast_monthly_min = EXCLUDED.super_fast_monthly_min,
      fast_monthly_min = EXCLUDED.fast_monthly_min,
      dead_stock_days = EXCLUDED.dead_stock_days,
      target_buffer_days = EXCLUDED.target_buffer_days,
      apply_mode = EXCLUDED.apply_mode;

  RETURN jsonb_build_object('success', true);
END;
$$;

REVOKE ALL ON FUNCTION public.save_purchasing_settings(INTEGER, INTEGER, INTEGER, INTEGER, INTEGER, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.save_purchasing_settings(INTEGER, INTEGER, INTEGER, INTEGER, INTEGER, TEXT) TO authenticated;

-- 10. RPC TERAPKAN HITUNGAN SARAN ACCURATE (Satu-satu atau Massal untuk yang tidak Dikunci Manual)
CREATE OR REPLACE FUNCTION public.apply_recommended_stock_movements(
  p_product_ids UUID[] DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_updated INTEGER := 0;
BEGIN
  IF NOT public.can_manage_stock() THEN
    RAISE EXCEPTION 'Forbidden: hanya Administrator atau Tim Pembelian yang dapat menerapkan rekomendasi stok.';
  END IF;

  UPDATE public.product_stock_profiles
  SET move_type = recommended_move_type,
      jogja_min_stock = recommended_jogja_min,
      semarang_min_stock = recommended_semarang_min,
      locked_manual = false
  WHERE analytics_synced_at IS NOT NULL
    AND (
      (p_product_ids IS NOT NULL AND product_id = ANY(p_product_ids))
      OR (p_product_ids IS NULL AND NOT locked_manual)
    );

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  RETURN jsonb_build_object('success', true, 'updated_count', v_updated);
END;
$$;

REVOKE ALL ON FUNCTION public.apply_recommended_stock_movements(UUID[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.apply_recommended_stock_movements(UUID[]) TO authenticated;
