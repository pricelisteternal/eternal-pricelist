-- ============================================================================
-- Migration 011:
-- 1) Kolom Margin Barang Polos per kategori (`categories.polos_margin_rp`)
--    yang dihitung dari HPP Efektif + Barang Polos + % CRM/Sales (kelipatan 5)
--    dan tampil di Master Pricelist untuk Admin, Kepala Penjualan, CRM & Sales
-- 2) Kolom Nilai Satuan Accurate (`products.nilai_satuan_accurate`)
--    khusus dilihat Admin & Kepala Penjualan di Pricelist & Approval Harga
-- 3) Pola 2B Pilihan 1 di batch approval RPCs:
--    - approve_all_highest_hpp(): HPP Baru > HPP Lama DAN > Nilai Satuan
--    - approve_all_lower_hpp(): Nilai Satuan < HPP Baru <= HPP Lama
--    - Baris HPP Baru <= Nilai Satuan (bila Nilai Satuan > 0) ditahan dari ACC massal
-- ============================================================================

-- 1. Tambah kolom skema
ALTER TABLE public.categories
  ADD COLUMN IF NOT EXISTS polos_margin_rp NUMERIC(12, 2);

ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS nilai_satuan_accurate NUMERIC(12, 2) NOT NULL DEFAULT 0;

-- 2. Perbarui RPC get_my_pricelist() agar menyertakan Nilai Satuan (khusus can_view_hpp)
--    serta harga Barang Polos untuk Admin, Kepala Penjualan, CRM & Sales sesuai izin role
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
    'tiers', v_tiers,
    'categories', v_categories,
    'products', v_products
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_my_pricelist() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_my_pricelist() TO authenticated;

-- 3. Pola 2B (Pilihan 1) pada ACC Semua Tertinggi:
--    Wajib HPP Baru > HPP Lama DAN HPP Baru > Nilai Satuan Accurate
CREATE OR REPLACE FUNCTION public.approve_all_highest_hpp()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_admin_id UUID := (SELECT auth.uid());
  v_winner RECORD;
  v_approved_count INTEGER := 0;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Forbidden: hanya Administrator yang dapat menyetujui HPP.';
  END IF;

  FOR v_winner IN
    WITH product_normal AS (
      SELECT DISTINCT product_id
      FROM public.hpp_change_requests
      WHERE status = 'PENDING'
        AND COALESCE(notes, '') NOT LIKE '%[CEK SATUAN%'
    ),
    winners AS (
      SELECT DISTINCT ON (r.product_id)
        r.*,
        COALESCE(p.hpp_beli, 0) AS current_product_hpp,
        COALESCE(p.nilai_satuan_accurate, 0) AS nilai_satuan
      FROM public.hpp_change_requests r
      JOIN public.products p ON p.id = r.product_id
      LEFT JOIN product_normal pn ON pn.product_id = r.product_id
      WHERE r.status = 'PENDING'
        AND (pn.product_id IS NULL OR COALESCE(r.notes, '') NOT LIKE '%[CEK SATUAN%')
      ORDER BY
        r.product_id,
        (CASE WHEN COALESCE(r.notes, '') LIKE '%[CEK SATUAN%' THEN 1 ELSE 0 END) ASC,
        r.hpp_baru DESC,
        r.created_at DESC
    )
    SELECT *
    FROM winners
    WHERE hpp_baru > current_product_hpp
      AND hpp_baru > nilai_satuan
  LOOP
    UPDATE public.products
    SET hpp_beli = v_winner.hpp_baru,
        hpp_source = v_winner.source,
        last_hpp_sync_at = now()
    WHERE id = v_winner.product_id;

    UPDATE public.hpp_change_requests
    SET status = 'APPROVED',
        hpp_lama = v_winner.current_product_hpp,
        notes = COALESCE(notes || ' • ', '') || 'Disetujui (HPP Tertinggi > HPP Lama & > Nilai Satuan)',
        reviewed_by = v_admin_id,
        reviewed_at = now()
    WHERE id = v_winner.id;

    INSERT INTO public.hpp_purchase_logs (
      product_id, request_id, source, invoice_no, invoice_date, supplier_name, hpp_lama, hpp_baru, updated_by
    ) VALUES (
      v_winner.product_id,
      v_winner.id,
      v_winner.source,
      v_winner.invoice_no,
      v_winner.invoice_date,
      v_winner.supplier_name,
      v_winner.current_product_hpp,
      v_winner.hpp_baru,
      v_admin_id
    );

    v_approved_count := v_approved_count + 1;

    UPDATE public.hpp_change_requests
    SET status = 'REJECTED',
        notes = COALESCE(notes || ' • ', '') || 'Ditutup otomatis: kalah tinggi dari Rp ' || round(v_winner.hpp_baru)::TEXT,
        reviewed_by = v_admin_id,
        reviewed_at = now()
    WHERE product_id = v_winner.product_id
      AND status = 'PENDING'
      AND id <> v_winner.id;
  END LOOP;

  RETURN jsonb_build_object(
    'success', true,
    'approved_products', v_approved_count
  );
END;
$$;

REVOKE ALL ON FUNCTION public.approve_all_highest_hpp() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.approve_all_highest_hpp() TO authenticated;

-- 4. Pola 2B (Pilihan 1) pada ACC di Bawah HPP Lama:
--    Hanya menyetujui produk dengan Nilai Satuan < HPP Baru <= HPP Lama
--    (Baris yang <= Nilai Satuan tetap ditahan dari ACC massal)
CREATE OR REPLACE FUNCTION public.approve_all_lower_hpp()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_admin_id UUID := (SELECT auth.uid());
  v_winner RECORD;
  v_approved_count INTEGER := 0;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Forbidden: hanya Administrator yang dapat menyetujui HPP.';
  END IF;

  FOR v_winner IN
    WITH product_normal AS (
      SELECT DISTINCT product_id
      FROM public.hpp_change_requests
      WHERE status = 'PENDING'
        AND COALESCE(notes, '') NOT LIKE '%[CEK SATUAN%'
    ),
    winners AS (
      SELECT DISTINCT ON (r.product_id)
        r.*,
        COALESCE(p.hpp_beli, 0) AS current_product_hpp,
        COALESCE(p.nilai_satuan_accurate, 0) AS nilai_satuan
      FROM public.hpp_change_requests r
      JOIN public.products p ON p.id = r.product_id
      LEFT JOIN product_normal pn ON pn.product_id = r.product_id
      WHERE r.status = 'PENDING'
        AND (pn.product_id IS NULL OR COALESCE(r.notes, '') NOT LIKE '%[CEK SATUAN%')
      ORDER BY
        r.product_id,
        (CASE WHEN COALESCE(r.notes, '') LIKE '%[CEK SATUAN%' THEN 1 ELSE 0 END) ASC,
        r.hpp_baru DESC,
        r.created_at DESC
    )
    SELECT *
    FROM winners
    WHERE hpp_baru <= current_product_hpp
      AND hpp_baru > nilai_satuan
  LOOP
    UPDATE public.products
    SET hpp_beli = v_winner.hpp_baru,
        hpp_source = v_winner.source,
        last_hpp_sync_at = now()
    WHERE id = v_winner.product_id;

    UPDATE public.hpp_change_requests
    SET status = 'APPROVED',
        hpp_lama = v_winner.current_product_hpp,
        notes = COALESCE(notes || ' • ', '') || 'Disetujui batch (Di bawah HPP Lama, aman > Nilai Satuan)',
        reviewed_by = v_admin_id,
        reviewed_at = now()
    WHERE id = v_winner.id;

    INSERT INTO public.hpp_purchase_logs (
      product_id, request_id, source, invoice_no, invoice_date, supplier_name, hpp_lama, hpp_baru, updated_by
    ) VALUES (
      v_winner.product_id,
      v_winner.id,
      v_winner.source,
      v_winner.invoice_no,
      v_winner.invoice_date,
      v_winner.supplier_name,
      v_winner.current_product_hpp,
      v_winner.hpp_baru,
      v_admin_id
    );

    v_approved_count := v_approved_count + 1;

    UPDATE public.hpp_change_requests
    SET status = 'REJECTED',
        notes = COALESCE(notes || ' • ', '') || 'Ditutup otomatis: digantikan faktur terpilih Rp ' || round(v_winner.hpp_baru)::TEXT,
        reviewed_by = v_admin_id,
        reviewed_at = now()
    WHERE product_id = v_winner.product_id
      AND status = 'PENDING'
      AND id <> v_winner.id;
  END LOOP;

  RETURN jsonb_build_object(
    'success', true,
    'approved_products', v_approved_count
  );
END;
$$;

REVOKE ALL ON FUNCTION public.approve_all_lower_hpp() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.approve_all_lower_hpp() TO authenticated;
