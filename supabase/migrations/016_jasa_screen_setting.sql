-- ============================================================================
-- Migration 016:
-- 1) Tabel public.app_settings untuk menyimpan biaya global Jasa Screen (< 1.000 Pcs)
--    dengan nilai default Rp 60.000, dapat diubah oleh Administrator & Kepala Penjualan.
-- 2) Perbarui RPC get_my_pricelist() agar menyertakan 'jasa_screen_rp' untuk semua role.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.app_settings (
  key TEXT PRIMARY KEY,
  numeric_value NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (numeric_value >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.app_settings ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.app_settings FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.app_settings TO authenticated;

DROP POLICY IF EXISTS "Authenticated can view app_settings" ON public.app_settings;
CREATE POLICY "Authenticated can view app_settings"
  ON public.app_settings FOR SELECT TO authenticated
  USING (true);

DROP POLICY IF EXISTS "Admins or margin managers can manage app_settings" ON public.app_settings;
CREATE POLICY "Admins or margin managers can manage app_settings"
  ON public.app_settings FOR ALL TO authenticated
  USING (public.is_admin() OR public.can_manage_margins())
  WITH CHECK (public.is_admin() OR public.can_manage_margins());

DROP TRIGGER IF EXISTS trg_app_settings_updated_at ON public.app_settings;
CREATE TRIGGER trg_app_settings_updated_at BEFORE UPDATE ON public.app_settings
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

INSERT INTO public.app_settings (key, numeric_value)
VALUES ('jasa_screen_rp', 60000)
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.get_my_pricelist()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role TEXT;
  v_perm public.app_roles%ROWTYPE;
  v_crm_pct NUMERIC(6, 3) := 0;
  v_sales_pct NUMERIC(6, 3) := 0;
  v_jasa_screen_rp NUMERIC(12, 2) := 60000;
  v_tiers JSONB;
  v_categories JSONB;
  v_products JSONB;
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

  v_role := v_perm.code;

  SELECT COALESCE(MAX(CASE WHEN role = 'CRM' THEN markup_percent END), 0),
         COALESCE(MAX(CASE WHEN role = 'SALES' THEN markup_percent END), 0)
  INTO v_crm_pct, v_sales_pct
  FROM public.channel_markups;

  SELECT COALESCE(
    (SELECT numeric_value FROM public.app_settings WHERE key = 'jasa_screen_rp' LIMIT 1),
    60000
  )
  INTO v_jasa_screen_rp;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', t.id,
        'min_qty', t.min_qty,
        'label', t.label,
        'sort_order', t.sort_order
      )
      ORDER BY t.sort_order, t.min_qty
    ),
    '[]'::jsonb
  )
  INTO v_tiers
  FROM public.qty_tiers t
  WHERE t.is_active = true;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', c.id,
        'name', c.name,
        'sort_order', c.sort_order,
        'default_ongkir_rp', CASE WHEN v_perm.can_view_hpp THEN c.default_ongkir_rp ELSE NULL END,
        'polos_margin_rp', CASE WHEN v_perm.can_view_hpp THEN c.polos_margin_rp ELSE NULL END
      )
      ORDER BY c.sort_order, c.name
    ),
    '[]'::jsonb
  )
  INTO v_categories
  FROM public.categories c;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', p.id,
        'kode_barang', p.kode_barang,
        'nama_produk', p.nama_produk,
        'category_id', p.category_id,
        'category_name', c.name,
        'satuan', p.satuan,
        'is_active', p.is_active,
        'hpp_beli', CASE WHEN v_perm.can_view_hpp THEN p.hpp_beli ELSE NULL END,
        'nilai_satuan_accurate', CASE WHEN v_perm.can_view_hpp THEN p.nilai_satuan_accurate ELSE NULL END,
        'penyesuaian_pasar_rp', CASE WHEN v_perm.can_view_hpp THEN p.penyesuaian_pasar_rp ELSE NULL END,
        'konversi_satuan', CASE WHEN v_perm.can_view_hpp THEN p.konversi_satuan ELSE NULL END,
        'accurate_item_id', CASE WHEN v_perm.can_view_hpp THEN p.accurate_item_id ELSE NULL END,
        'accurate_category_name', CASE WHEN v_perm.can_view_hpp THEN p.accurate_category_name ELSE NULL END,
        'hpp_source', CASE WHEN v_perm.can_view_hpp THEN p.hpp_source ELSE NULL END,
        'last_hpp_sync_at', CASE WHEN v_perm.can_view_hpp THEN p.last_hpp_sync_at ELSE NULL END,
        'ongkir_override_rp', CASE WHEN v_perm.can_view_hpp THEN p.ongkir_override_rp ELSE NULL END,
        'ongkir_efektif_rp', CASE WHEN v_perm.can_view_hpp THEN COALESCE(p.ongkir_override_rp, c.default_ongkir_rp) ELSE NULL END,
        'hpp_efektif', CASE
          WHEN v_perm.can_view_hpp THEN GREATEST(0, p.hpp_beli + p.penyesuaian_pasar_rp + COALESCE(p.ongkir_override_rp, c.default_ongkir_rp))
          ELSE NULL
        END,
        'polos_margin_rp', CASE WHEN v_perm.can_view_hpp THEN c.polos_margin_rp ELSE NULL END,
        'polos_harga_dasar', CASE
          WHEN v_perm.can_view_hpp AND c.polos_margin_rp IS NOT NULL AND (p.hpp_beli + p.penyesuaian_pasar_rp) > 0
          THEN (CEIL(ROUND(GREATEST(0, p.hpp_beli + p.penyesuaian_pasar_rp + COALESCE(p.ongkir_override_rp, c.default_ongkir_rp) + c.polos_margin_rp)::numeric, 4) / 5.0) * 5)::numeric
          ELSE NULL
        END,
        'polos_harga_crm', CASE
          WHEN v_perm.can_view_crm_price AND c.polos_margin_rp IS NOT NULL AND (p.hpp_beli + p.penyesuaian_pasar_rp) > 0
          THEN (CEIL(ROUND((GREATEST(0, p.hpp_beli + p.penyesuaian_pasar_rp + COALESCE(p.ongkir_override_rp, c.default_ongkir_rp) + c.polos_margin_rp) * (1 + v_crm_pct / 100.0))::numeric, 4) / 5.0) * 5)::numeric
          ELSE NULL
        END,
        'polos_harga_sales', CASE
          WHEN v_perm.can_view_sales_price AND c.polos_margin_rp IS NOT NULL AND (p.hpp_beli + p.penyesuaian_pasar_rp) > 0
          THEN (CEIL(ROUND((GREATEST(0, p.hpp_beli + p.penyesuaian_pasar_rp + COALESCE(p.ongkir_override_rp, c.default_ongkir_rp) + c.polos_margin_rp) * (1 + v_sales_pct / 100.0))::numeric, 4) / 5.0) * 5)::numeric
          ELSE NULL
        END,
        'tiers', (
          SELECT COALESCE(
            jsonb_agg(
              jsonb_build_object(
                'tier_id', t.id,
                'min_qty', t.min_qty,
                'label', t.label,
                'margin_rp', CASE WHEN v_perm.can_view_hpp THEN COALESCE(ptmo.margin_rp, ctm.margin_rp) ELSE NULL END,
                'harga_dasar', CASE
                  WHEN v_perm.can_view_hpp AND COALESCE(ptmo.margin_rp, ctm.margin_rp) IS NOT NULL AND (p.hpp_beli + p.penyesuaian_pasar_rp) > 0
                  THEN (CEIL(ROUND(GREATEST(0, p.hpp_beli + p.penyesuaian_pasar_rp + COALESCE(p.ongkir_override_rp, c.default_ongkir_rp) + COALESCE(ptmo.margin_rp, ctm.margin_rp))::numeric, 4) / 5.0) * 5)::numeric
                  ELSE NULL
                END,
                'harga_crm', CASE
                  WHEN v_perm.can_view_crm_price AND COALESCE(ptmo.margin_rp, ctm.margin_rp) IS NOT NULL AND (p.hpp_beli + p.penyesuaian_pasar_rp) > 0
                  THEN (CEIL(ROUND((GREATEST(0, p.hpp_beli + p.penyesuaian_pasar_rp + COALESCE(p.ongkir_override_rp, c.default_ongkir_rp) + COALESCE(ptmo.margin_rp, ctm.margin_rp)) * (1 + v_crm_pct / 100.0))::numeric, 4) / 5.0) * 5)::numeric
                  ELSE NULL
                END,
                'harga_sales', CASE
                  WHEN v_perm.can_view_sales_price AND COALESCE(ptmo.margin_rp, ctm.margin_rp) IS NOT NULL AND (p.hpp_beli + p.penyesuaian_pasar_rp) > 0
                  THEN (CEIL(ROUND((GREATEST(0, p.hpp_beli + p.penyesuaian_pasar_rp + COALESCE(p.ongkir_override_rp, c.default_ongkir_rp) + COALESCE(ptmo.margin_rp, ctm.margin_rp)) * (1 + v_sales_pct / 100.0))::numeric, 4) / 5.0) * 5)::numeric
                  ELSE NULL
                END
              )
              ORDER BY t.sort_order, t.min_qty
            ),
            '[]'::jsonb
          )
          FROM public.qty_tiers t
          LEFT JOIN public.category_tier_margins ctm
            ON ctm.category_id = c.id AND ctm.tier_id = t.id
          LEFT JOIN public.product_tier_margin_overrides ptmo
            ON ptmo.product_id = p.id AND ptmo.tier_id = t.id
          WHERE t.is_active = true
        )
      )
      ORDER BY c.sort_order, p.nama_produk
    ),
    '[]'::jsonb
  )
  INTO v_products
  FROM public.products p
  JOIN public.categories c ON c.id = p.category_id
  WHERE (v_perm.can_edit_hpp) OR (p.is_active = true AND (p.hpp_beli + p.penyesuaian_pasar_rp > 0 OR v_perm.can_view_hpp));

  RETURN jsonb_build_object(
    'role', v_role,
    'permissions', jsonb_build_object(
      'code', v_perm.code,
      'label', v_perm.label,
      'can_view_hpp', v_perm.can_view_hpp,
      'can_edit_hpp', v_perm.can_edit_hpp,
      'can_view_crm_price', v_perm.can_view_crm_price,
      'can_view_sales_price', v_perm.can_view_sales_price,
      'can_manage_margins', v_perm.can_manage_margins,
      'can_manage_team', v_perm.can_manage_team
    ),
    'markups', CASE
      WHEN v_perm.can_manage_margins THEN jsonb_build_object('CRM', v_crm_pct, 'SALES', v_sales_pct)
      ELSE NULL
    END,
    'jasa_screen_rp', v_jasa_screen_rp,
    'tiers', v_tiers,
    'categories', v_categories,
    'products', v_products
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_my_pricelist() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_my_pricelist() TO authenticated;
