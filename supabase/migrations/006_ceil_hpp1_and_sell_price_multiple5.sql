-- ============================================================================
-- Migration 006: Opsi 1 Rounding Rules
-- 1) HPP Beli dibulatkan ke atas Rp 1 tanpa koma (CEIL(hpp))
-- 2) Harga Jual Akhir (Dasar, CRM, Sales) dibulatkan ke atas kelipatan Rp 5
-- ============================================================================

-- 1. Rapikan antrean Approval Harga yang masih PENDING agar langsung bulat ke atas Rp 1
UPDATE public.hpp_change_requests
SET hpp_baru = CEIL(ROUND(hpp_baru::numeric, 4))
WHERE status = 'PENDING'
  AND hpp_baru > 0
  AND hpp_baru <> CEIL(ROUND(hpp_baru::numeric, 4));

-- Rapikan juga HPP Beli yang sudah tersimpan di products bila masih ada pecahan koma
UPDATE public.products
SET hpp_beli = CEIL(ROUND(hpp_beli::numeric, 4))
WHERE hpp_beli > 0
  AND hpp_beli <> CEIL(ROUND(hpp_beli::numeric, 4));

-- 2. Update RPC get_my_pricelist() agar Harga Dasar, CRM, & Sales bulat ke atas kelipatan Rp 5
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
        'default_ongkir_rp', CASE WHEN v_perm.can_view_hpp THEN c.default_ongkir_rp ELSE NULL END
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
    'tiers', v_tiers,
    'categories', v_categories,
    'products', v_products
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_my_pricelist() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_my_pricelist() TO authenticated;
