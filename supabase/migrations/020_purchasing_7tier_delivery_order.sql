-- ============================================================================
-- Migration 020:
-- Upgrade SUB PEMBELIAN:
-- 1) 7 Kategori Pergerakan + UNSET:
--    SUPER_FAST, FAST, MEDIUM, SLOW_MONTHLY (Rutin Tiap Bulan),
--    SLOW_SEASONAL (Kadang / Musiman), SLOW_RARE (Jarang Sekali), DEAD_STOCK (Stagnan)
-- 2) Penjualan bersih per bulan kalender penuh dari Pengiriman Pesanan Accurate:
--    last_month_out (misal Jual Des), max_avg_or_last_out = MAX(Rata2, Bulan Terakhir)
-- 3) Pengaturan lengkap di purchasing_settings:
--    medium_monthly_min (20.000), fast_monthly_min (30.000), super_fast_monthly_min (70.000),
--    slow_rutin_min_months (4), min_stock_basis ('MAX_AVG_LAST' | 'AVG_ONLY' | 'BLENDED')
-- ============================================================================

-- 1. UPDATE purchasing_settings
ALTER TABLE public.purchasing_settings
  DROP CONSTRAINT IF EXISTS purchasing_settings_analysis_months_check;

ALTER TABLE public.purchasing_settings
  ADD CONSTRAINT purchasing_settings_analysis_months_check
  CHECK (analysis_months IN (3, 5, 6, 12));

ALTER TABLE public.purchasing_settings
  ADD COLUMN IF NOT EXISTS medium_monthly_min INTEGER NOT NULL DEFAULT 20000 CHECK (medium_monthly_min >= 0),
  ADD COLUMN IF NOT EXISTS slow_rutin_min_months INTEGER NOT NULL DEFAULT 4 CHECK (slow_rutin_min_months BETWEEN 1 AND 12),
  ADD COLUMN IF NOT EXISTS min_stock_basis TEXT NOT NULL DEFAULT 'MAX_AVG_LAST'
    CHECK (min_stock_basis IN ('MAX_AVG_LAST', 'AVG_ONLY', 'BLENDED'));

-- Selaraskan ambang default agar sesuai tabel klasifikasi terbaru (70k / 30k / 20k)
UPDATE public.purchasing_settings
SET fast_monthly_min = 30000,
    medium_monthly_min = 20000,
    slow_rutin_min_months = 4,
    min_stock_basis = COALESCE(min_stock_basis, 'MAX_AVG_LAST'),
    updated_at = now()
WHERE id = 1;

-- 2. UPDATE product_stock_profiles CHECK constraints & kolom bulan terakhir
ALTER TABLE public.product_stock_profiles
  DROP CONSTRAINT IF EXISTS product_stock_profiles_move_type_check,
  DROP CONSTRAINT IF EXISTS product_stock_profiles_recommended_move_type_check;

ALTER TABLE public.product_stock_profiles
  ADD CONSTRAINT product_stock_profiles_move_type_check
    CHECK (move_type IN (
      'SUPER_FAST', 'FAST', 'MEDIUM',
      'SLOW_MONTHLY', 'SLOW_SEASONAL', 'SLOW_RARE',
      'DEAD_STOCK', 'UNSET'
    )),
  ADD CONSTRAINT product_stock_profiles_recommended_move_type_check
    CHECK (recommended_move_type IN (
      'SUPER_FAST', 'FAST', 'MEDIUM',
      'SLOW_MONTHLY', 'SLOW_SEASONAL', 'SLOW_RARE',
      'DEAD_STOCK', 'UNSET'
    ));

ALTER TABLE public.product_stock_profiles
  ADD COLUMN IF NOT EXISTS last_month_out NUMERIC(14, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS last_month_jogja_out NUMERIC(14, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS last_month_semarang_out NUMERIC(14, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS last_month_label TEXT,
  ADD COLUMN IF NOT EXISTS max_avg_or_last_out NUMERIC(14, 2) NOT NULL DEFAULT 0;

-- 3. UPDATE get_purchasing_stock_workspace()
CREATE OR REPLACE FUNCTION public.get_purchasing_stock_workspace()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_can_view BOOLEAN;
  v_can_manage BOOLEAN;
  v_can_suppliers BOOLEAN;
  v_settings JSONB;
  v_categories JSONB;
  v_items JSONB;
BEGIN
  IF NOT public.is_active_member() THEN
    RAISE EXCEPTION 'Akun tidak aktif.';
  END IF;

  v_can_view := public.can_view_stock();
  v_can_manage := public.can_manage_stock();
  v_can_suppliers := public.can_view_supplier_prices();

  IF NOT v_can_view THEN
    RAISE EXCEPTION 'Anda tidak memiliki izin mengakses modul Sub Pembelian.';
  END IF;

  SELECT jsonb_build_object(
    'analysis_months', ps.analysis_months,
    'super_fast_monthly_min', ps.super_fast_monthly_min,
    'fast_monthly_min', ps.fast_monthly_min,
    'medium_monthly_min', ps.medium_monthly_min,
    'slow_rutin_min_months', ps.slow_rutin_min_months,
    'dead_stock_days', ps.dead_stock_days,
    'target_buffer_days', ps.target_buffer_days,
    'min_stock_basis', ps.min_stock_basis,
    'apply_mode', ps.apply_mode,
    'last_stock_sync_at', ps.last_stock_sync_at,
    'last_analytics_sync_at', ps.last_analytics_sync_at
  )
  INTO v_settings
  FROM public.purchasing_settings ps
  WHERE ps.id = 1;

  IF v_settings IS NULL THEN
    v_settings := jsonb_build_object(
      'analysis_months', 6,
      'super_fast_monthly_min', 70000,
      'fast_monthly_min', 30000,
      'medium_monthly_min', 20000,
      'slow_rutin_min_months', 4,
      'dead_stock_days', 90,
      'target_buffer_days', 15,
      'min_stock_basis', 'MAX_AVG_LAST',
      'apply_mode', 'OPTIONAL',
      'last_stock_sync_at', NULL,
      'last_analytics_sync_at', NULL
    );
  END IF;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object('id', c.id, 'name', c.name, 'sort_order', c.sort_order)
      ORDER BY c.sort_order, c.name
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
        'last_month_out', COALESCE(sp.last_month_out, 0),
        'last_month_jogja_out', COALESCE(sp.last_month_jogja_out, 0),
        'last_month_semarang_out', COALESCE(sp.last_month_semarang_out, 0),
        'last_month_label', sp.last_month_label,
        'max_avg_or_last_out', COALESCE(sp.max_avg_or_last_out, GREATEST(COALESCE(sp.avg_monthly_out, 0), COALESCE(sp.last_month_out, 0))),
        'jogja_out_monthly', COALESCE(sp.jogja_out_monthly, 0),
        'semarang_out_monthly', COALESCE(sp.semarang_out_monthly, 0),
        'active_months_count', COALESCE(sp.active_months_count, 0),
        'days_since_last_out', sp.days_since_last_out,
        'recommended_move_type', COALESCE(sp.recommended_move_type, 'UNSET'),
        'recommended_jogja_min', COALESCE(sp.recommended_jogja_min, 0),
        'recommended_semarang_min', COALESCE(sp.recommended_semarang_min, 0),
        'stock_synced_at', sp.stock_synced_at,
        'analytics_synced_at', sp.analytics_synced_at,
        'best_supplier_name', CASE WHEN v_can_suppliers THEN bs.supplier_name ELSE NULL END,
        'best_supplier_price', CASE WHEN v_can_suppliers THEN bs.unit_price ELSE NULL END,
        'best_supplier_date', CASE WHEN v_can_suppliers THEN bs.invoice_date ELSE NULL END,
        'best_supplier_invoice', CASE WHEN v_can_suppliers THEN bs.invoice_no ELSE NULL END,
        'supplier_count', CASE WHEN v_can_suppliers THEN COALESCE(sc.cnt, 0) ELSE 0 END
      )
      ORDER BY c.sort_order, p.nama_produk
    ),
    '[]'::jsonb
  )
  INTO v_items
  FROM public.products p
  JOIN public.categories c ON c.id = p.category_id
  LEFT JOIN public.product_stock_profiles sp ON sp.product_id = p.id
  LEFT JOIN LATERAL (
    SELECT s.supplier_name, s.unit_price, s.invoice_date, s.invoice_no
    FROM public.product_supplier_prices s
    WHERE v_can_suppliers AND s.product_id = p.id AND s.unit_price > 0
    ORDER BY s.unit_price ASC, s.invoice_date DESC NULLS LAST
    LIMIT 1
  ) bs ON true
  LEFT JOIN LATERAL (
    SELECT COUNT(*)::INTEGER AS cnt
    FROM public.product_supplier_prices s2
    WHERE v_can_suppliers AND s2.product_id = p.id AND s2.unit_price > 0
  ) sc ON true
  WHERE p.is_active = true;

  RETURN jsonb_build_object(
    'can_manage_stock', v_can_manage,
    'can_view_supplier_prices', v_can_suppliers,
    'settings', v_settings,
    'categories', v_categories,
    'items', v_items
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_purchasing_stock_workspace() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_purchasing_stock_workspace() TO authenticated;

-- 4. UPDATE save_product_stock_setting
CREATE OR REPLACE FUNCTION public.save_product_stock_setting(
  p_product_id UUID,
  p_move_type TEXT,
  p_jogja_min_stock INTEGER,
  p_semarang_min_stock INTEGER,
  p_locked_manual BOOLEAN DEFAULT true
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.can_manage_stock() THEN
    RAISE EXCEPTION 'Hanya Administrator dan Tim Pembelian yang dapat mengubah setting minimum stok.';
  END IF;

  IF p_move_type NOT IN (
    'SUPER_FAST', 'FAST', 'MEDIUM',
    'SLOW_MONTHLY', 'SLOW_SEASONAL', 'SLOW_RARE',
    'DEAD_STOCK', 'UNSET'
  ) THEN
    RAISE EXCEPTION 'Kategori pergerakan tidak valid.';
  END IF;

  INSERT INTO public.product_stock_profiles (
    product_id, move_type, jogja_min_stock, semarang_min_stock, locked_manual, updated_by, updated_at
  )
  VALUES (
    p_product_id,
    p_move_type,
    GREATEST(0, COALESCE(p_jogja_min_stock, 0)),
    GREATEST(0, COALESCE(p_semarang_min_stock, 0)),
    COALESCE(p_locked_manual, true),
    (SELECT auth.uid()),
    now()
  )
  ON CONFLICT (product_id) DO UPDATE SET
    move_type = EXCLUDED.move_type,
    jogja_min_stock = EXCLUDED.jogja_min_stock,
    semarang_min_stock = EXCLUDED.semarang_min_stock,
    locked_manual = EXCLUDED.locked_manual,
    updated_by = (SELECT auth.uid()),
    updated_at = now();
END;
$$;

REVOKE ALL ON FUNCTION public.save_product_stock_setting(UUID, TEXT, INTEGER, INTEGER, BOOLEAN) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.save_product_stock_setting(UUID, TEXT, INTEGER, INTEGER, BOOLEAN) TO authenticated;

-- 5. UPDATE save_purchasing_settings (drop old 6-arg overload to prevent ambiguity, create new 9-arg signature)
DROP FUNCTION IF EXISTS public.save_purchasing_settings(INTEGER, INTEGER, INTEGER, INTEGER, INTEGER, TEXT);

CREATE OR REPLACE FUNCTION public.save_purchasing_settings(
  p_analysis_months INTEGER,
  p_super_fast_monthly_min INTEGER,
  p_fast_monthly_min INTEGER,
  p_medium_monthly_min INTEGER,
  p_slow_rutin_min_months INTEGER,
  p_dead_stock_days INTEGER,
  p_target_buffer_days INTEGER,
  p_min_stock_basis TEXT,
  p_apply_mode TEXT
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.can_manage_stock() THEN
    RAISE EXCEPTION 'Hanya Administrator dan Tim Pembelian yang dapat mengubah rumus analisa stok.';
  END IF;

  IF p_analysis_months NOT IN (3, 5, 6, 12) THEN
    RAISE EXCEPTION 'Periode analisa hanya mendukung 3, 5, 6, atau 12 bulan.';
  END IF;

  IF p_apply_mode NOT IN ('OPTIONAL', 'AUTO_UNLOCKED') THEN
    RAISE EXCEPTION 'Mode penerapan harus OPTIONAL atau AUTO_UNLOCKED.';
  END IF;

  IF p_min_stock_basis NOT IN ('MAX_AVG_LAST', 'AVG_ONLY', 'BLENDED') THEN
    RAISE EXCEPTION 'Dasar hitung minimum stok harus MAX_AVG_LAST, AVG_ONLY, atau BLENDED.';
  END IF;

  INSERT INTO public.purchasing_settings (
    id, analysis_months, super_fast_monthly_min, fast_monthly_min,
    medium_monthly_min, slow_rutin_min_months,
    dead_stock_days, target_buffer_days, min_stock_basis, apply_mode, updated_by, updated_at
  )
  VALUES (
    1,
    p_analysis_months,
    GREATEST(1, p_super_fast_monthly_min),
    GREATEST(1, p_fast_monthly_min),
    GREATEST(1, p_medium_monthly_min),
    LEAST(p_analysis_months, GREATEST(1, p_slow_rutin_min_months)),
    GREATEST(1, p_dead_stock_days),
    GREATEST(1, p_target_buffer_days),
    p_min_stock_basis,
    p_apply_mode,
    (SELECT auth.uid()),
    now()
  )
  ON CONFLICT (id) DO UPDATE SET
    analysis_months = EXCLUDED.analysis_months,
    super_fast_monthly_min = EXCLUDED.super_fast_monthly_min,
    fast_monthly_min = EXCLUDED.fast_monthly_min,
    medium_monthly_min = EXCLUDED.medium_monthly_min,
    slow_rutin_min_months = EXCLUDED.slow_rutin_min_months,
    dead_stock_days = EXCLUDED.dead_stock_days,
    target_buffer_days = EXCLUDED.target_buffer_days,
    min_stock_basis = EXCLUDED.min_stock_basis,
    apply_mode = EXCLUDED.apply_mode,
    updated_by = (SELECT auth.uid()),
    updated_at = now();
END;
$$;

REVOKE ALL ON FUNCTION public.save_purchasing_settings(INTEGER, INTEGER, INTEGER, INTEGER, INTEGER, INTEGER, INTEGER, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.save_purchasing_settings(INTEGER, INTEGER, INTEGER, INTEGER, INTEGER, INTEGER, INTEGER, TEXT, TEXT) TO authenticated;

-- 6. UPDATE upsert_product_movement_analytics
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
  v_item JSONB;
  v_count INTEGER := 0;
BEGIN
  IF auth.role() <> 'service_role' AND NOT public.can_manage_stock() THEN
    RAISE EXCEPTION 'Unauthorized analytics update.';
  END IF;

  IF p_rows IS NULL OR jsonb_typeof(p_rows) <> 'array' THEN
    RETURN jsonb_build_object('upserted_count', 0);
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_rows)
  LOOP
    INSERT INTO public.product_stock_profiles (
      product_id, period_months, period_start_date, period_end_date,
      qty_in_period, qty_out_raw_period, transfer_out_period, net_out_period,
      avg_monthly_out, last_month_out, last_month_jogja_out, last_month_semarang_out,
      last_month_label, max_avg_or_last_out,
      jogja_out_monthly, semarang_out_monthly,
      active_months_count, days_since_last_out,
      recommended_move_type, recommended_jogja_min, recommended_semarang_min,
      move_type, jogja_min_stock, semarang_min_stock,
      analytics_synced_at, updated_at
    )
    VALUES (
      (v_item->>'product_id')::UUID,
      COALESCE((v_item->>'period_months')::INTEGER, 6),
      NULLIF(v_item->>'period_start_date', '')::DATE,
      NULLIF(v_item->>'period_end_date', '')::DATE,
      COALESCE((v_item->>'qty_in_period')::NUMERIC, 0),
      COALESCE((v_item->>'qty_out_raw_period')::NUMERIC, 0),
      COALESCE((v_item->>'transfer_out_period')::NUMERIC, 0),
      COALESCE((v_item->>'net_out_period')::NUMERIC, 0),
      COALESCE((v_item->>'avg_monthly_out')::NUMERIC, 0),
      COALESCE((v_item->>'last_month_out')::NUMERIC, 0),
      COALESCE((v_item->>'last_month_jogja_out')::NUMERIC, 0),
      COALESCE((v_item->>'last_month_semarang_out')::NUMERIC, 0),
      NULLIF(v_item->>'last_month_label', ''),
      COALESCE((v_item->>'max_avg_or_last_out')::NUMERIC, 0),
      COALESCE((v_item->>'jogja_out_monthly')::NUMERIC, 0),
      COALESCE((v_item->>'semarang_out_monthly')::NUMERIC, 0),
      COALESCE((v_item->>'active_months_count')::INTEGER, 0),
      (v_item->>'days_since_last_out')::INTEGER,
      COALESCE(v_item->>'recommended_move_type', 'UNSET'),
      COALESCE((v_item->>'recommended_jogja_min')::INTEGER, 0),
      COALESCE((v_item->>'recommended_semarang_min')::INTEGER, 0),
      CASE WHEN p_apply_unlocked THEN COALESCE(v_item->>'recommended_move_type', 'UNSET') ELSE 'UNSET' END,
      CASE WHEN p_apply_unlocked THEN COALESCE((v_item->>'recommended_jogja_min')::INTEGER, 0) ELSE 0 END,
      CASE WHEN p_apply_unlocked THEN COALESCE((v_item->>'recommended_semarang_min')::INTEGER, 0) ELSE 0 END,
      now(),
      now()
    )
    ON CONFLICT (product_id) DO UPDATE SET
      period_months = EXCLUDED.period_months,
      period_start_date = EXCLUDED.period_start_date,
      period_end_date = EXCLUDED.period_end_date,
      qty_in_period = EXCLUDED.qty_in_period,
      qty_out_raw_period = EXCLUDED.qty_out_raw_period,
      transfer_out_period = EXCLUDED.transfer_out_period,
      net_out_period = EXCLUDED.net_out_period,
      avg_monthly_out = EXCLUDED.avg_monthly_out,
      last_month_out = EXCLUDED.last_month_out,
      last_month_jogja_out = EXCLUDED.last_month_jogja_out,
      last_month_semarang_out = EXCLUDED.last_month_semarang_out,
      last_month_label = EXCLUDED.last_month_label,
      max_avg_or_last_out = EXCLUDED.max_avg_or_last_out,
      jogja_out_monthly = EXCLUDED.jogja_out_monthly,
      semarang_out_monthly = EXCLUDED.semarang_out_monthly,
      active_months_count = EXCLUDED.active_months_count,
      days_since_last_out = EXCLUDED.days_since_last_out,
      recommended_move_type = EXCLUDED.recommended_move_type,
      recommended_jogja_min = EXCLUDED.recommended_jogja_min,
      recommended_semarang_min = EXCLUDED.recommended_semarang_min,
      move_type = CASE
        WHEN p_apply_unlocked AND NOT public.product_stock_profiles.locked_manual
          THEN EXCLUDED.recommended_move_type
        ELSE public.product_stock_profiles.move_type
      END,
      jogja_min_stock = CASE
        WHEN p_apply_unlocked AND NOT public.product_stock_profiles.locked_manual
          THEN EXCLUDED.recommended_jogja_min
        ELSE public.product_stock_profiles.jogja_min_stock
      END,
      semarang_min_stock = CASE
        WHEN p_apply_unlocked AND NOT public.product_stock_profiles.locked_manual
          THEN EXCLUDED.recommended_semarang_min
        ELSE public.product_stock_profiles.semarang_min_stock
      END,
      analytics_synced_at = now(),
      updated_at = now();

    v_count := v_count + 1;
  END LOOP;

  INSERT INTO public.purchasing_settings (id, last_analytics_sync_at, updated_at)
  VALUES (1, now(), now())
  ON CONFLICT (id) DO UPDATE SET last_analytics_sync_at = now(), updated_at = now();

  RETURN jsonb_build_object('upserted_count', v_count);
END;
$$;

REVOKE ALL ON FUNCTION public.upsert_product_movement_analytics(JSONB, BOOLEAN) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.upsert_product_movement_analytics(JSONB, BOOLEAN) TO authenticated, service_role;

-- 7. UPDATE apply_recommended_stock_movements: hitung dinamis sesuai rumus terbaru di purchasing_settings
DROP FUNCTION IF EXISTS public.apply_recommended_stock_movements(UUID[]);

CREATE OR REPLACE FUNCTION public.apply_recommended_stock_movements(
  p_product_ids UUID[] DEFAULT NULL
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_updated INTEGER := 0;
  v_sf INTEGER;
  v_fm INTEGER;
  v_mm INTEGER;
  v_rutin INTEGER;
  v_buf INTEGER;
  v_basis TEXT;
BEGIN
  IF NOT public.can_manage_stock() THEN
    RAISE EXCEPTION 'Unauthorized.';
  END IF;

  SELECT
    COALESCE(super_fast_monthly_min, 70000),
    COALESCE(fast_monthly_min, 30000),
    COALESCE(medium_monthly_min, 20000),
    COALESCE(slow_rutin_min_months, 4),
    COALESCE(target_buffer_days, 15),
    COALESCE(min_stock_basis, 'MAX_AVG_LAST')
  INTO v_sf, v_fm, v_mm, v_rutin, v_buf, v_basis
  FROM public.purchasing_settings
  WHERE id = 1;

  WITH computed AS (
    SELECT
      sp.product_id,
      CASE
        WHEN COALESCE(sp.net_out_period, 0) <= 0 AND COALESCE(sp.avg_monthly_out, 0) <= 0 AND COALESCE(sp.last_month_out, 0) <= 0 THEN 'DEAD_STOCK'
        WHEN GREATEST(COALESCE(sp.avg_monthly_out, 0), COALESCE(sp.last_month_out, 0)) >= v_sf THEN 'SUPER_FAST'
        WHEN GREATEST(COALESCE(sp.avg_monthly_out, 0), COALESCE(sp.last_month_out, 0)) >= v_fm THEN 'FAST'
        WHEN GREATEST(COALESCE(sp.avg_monthly_out, 0), COALESCE(sp.last_month_out, 0)) >= v_mm THEN 'MEDIUM'
        WHEN COALESCE(sp.active_months_count, 0) >= v_rutin THEN 'SLOW_MONTHLY'
        WHEN COALESCE(sp.active_months_count, 0) >= 2 THEN 'SLOW_SEASONAL'
        WHEN COALESCE(sp.active_months_count, 0) >= 1 THEN 'SLOW_RARE'
        ELSE 'DEAD_STOCK'
      END AS next_move,
      CASE v_basis
        WHEN 'AVG_ONLY' THEN COALESCE(sp.jogja_out_monthly, 0)
        WHEN 'BLENDED' THEN
          CASE
            WHEN COALESCE(sp.last_month_jogja_out, 0) > COALESCE(sp.jogja_out_monthly, 0)
              THEN (COALESCE(sp.jogja_out_monthly, 0) + COALESCE(sp.last_month_jogja_out, 0)) / 2.0
            ELSE COALESCE(sp.jogja_out_monthly, 0)
          END
        ELSE GREATEST(COALESCE(sp.jogja_out_monthly, 0), COALESCE(sp.last_month_jogja_out, 0))
      END AS j_rate,
      CASE v_basis
        WHEN 'AVG_ONLY' THEN COALESCE(sp.semarang_out_monthly, 0)
        WHEN 'BLENDED' THEN
          CASE
            WHEN COALESCE(sp.last_month_semarang_out, 0) > COALESCE(sp.semarang_out_monthly, 0)
              THEN (COALESCE(sp.semarang_out_monthly, 0) + COALESCE(sp.last_month_semarang_out, 0)) / 2.0
            ELSE COALESCE(sp.semarang_out_monthly, 0)
          END
        ELSE GREATEST(COALESCE(sp.semarang_out_monthly, 0), COALESCE(sp.last_month_semarang_out, 0))
      END AS s_rate
    FROM public.product_stock_profiles sp
    WHERE sp.analytics_synced_at IS NOT NULL
      AND sp.locked_manual = false
      AND (p_product_ids IS NULL OR sp.product_id = ANY(p_product_ids))
  ),
  rounded AS (
    SELECT
      product_id,
      next_move,
      CASE
        WHEN next_move = 'DEAD_STOCK' OR j_rate <= 0 THEN 0
        WHEN (j_rate / 30.0 * v_buf) >= 2000 THEN (CEIL((j_rate / 30.0 * v_buf) / 500.0) * 500)::INTEGER
        ELSE (CEIL((j_rate / 30.0 * v_buf) / 100.0) * 100)::INTEGER
      END AS next_j_min,
      CASE
        WHEN next_move = 'DEAD_STOCK' OR s_rate <= 0 THEN 0
        WHEN (s_rate / 30.0 * v_buf) >= 2000 THEN (CEIL((s_rate / 30.0 * v_buf) / 500.0) * 500)::INTEGER
        ELSE (CEIL((s_rate / 30.0 * v_buf) / 100.0) * 100)::INTEGER
      END AS next_s_min
    FROM computed
  )
  UPDATE public.product_stock_profiles sp
  SET move_type = r.next_move,
      jogja_min_stock = r.next_j_min,
      semarang_min_stock = r.next_s_min,
      recommended_move_type = r.next_move,
      recommended_jogja_min = r.next_j_min,
      recommended_semarang_min = r.next_s_min,
      updated_by = (SELECT auth.uid()),
      updated_at = now()
  FROM rounded r
  WHERE sp.product_id = r.product_id;

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  RETURN v_updated;
END;
$$;

REVOKE ALL ON FUNCTION public.apply_recommended_stock_movements(UUID[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.apply_recommended_stock_movements(UUID[]) TO authenticated;

NOTIFY pgrst, 'reload schema';
