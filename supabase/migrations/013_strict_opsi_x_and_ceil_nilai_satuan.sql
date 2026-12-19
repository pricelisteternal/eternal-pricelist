-- ============================================================================
-- Migration 013:
-- 1) Pembulatan ke atas Nilai Satuan Accurate (`CEIL` Rp 1 tanpa koma)
-- 2) Opsi X Ketat pada Batch Approval:
--    - approve_all_highest_hpp(): WAJIB HPP Lama > 0, Nilai Satuan > 0,
--      HPP Baru > HPP Lama, DAN HPP Baru > Nilai Satuan
--    - approve_all_lower_hpp(): WAJIB HPP Lama > 0, Nilai Satuan > 0,
--      HPP Baru <= HPP Lama, DAN HPP Baru > Nilai Satuan
--    - approve_all_new_products_hpp(): khusus produk baru (HPP Lama = 0)
--      terpisah dari tombol ACC Semua Tertinggi
-- ============================================================================

-- 1. Bulatkan ke atas Nilai Satuan yang sudah tersimpan pada products
UPDATE public.products
SET nilai_satuan_accurate = CEIL(ROUND(nilai_satuan_accurate::numeric, 4))
WHERE nilai_satuan_accurate > 0
  AND nilai_satuan_accurate <> CEIL(ROUND(nilai_satuan_accurate::numeric, 4));

-- 2. Opsi X: ACC Semua Tertinggi hanya untuk HPP Lama > 0 & Nilai Satuan > 0
CREATE OR REPLACE FUNCTION public.approve_all_highest_hpp(
  p_date_from DATE DEFAULT NULL,
  p_date_to DATE DEFAULT NULL
)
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
    WITH scoped AS (
      SELECT
        r.*,
        COALESCE(r.invoice_date, (r.created_at AT TIME ZONE 'Asia/Jakarta')::date) AS eff_date
      FROM public.hpp_change_requests r
      WHERE r.status = 'PENDING'
        AND (
          p_date_from IS NULL
          OR COALESCE(r.invoice_date, (r.created_at AT TIME ZONE 'Asia/Jakarta')::date) >= p_date_from
        )
        AND (
          p_date_to IS NULL
          OR COALESCE(r.invoice_date, (r.created_at AT TIME ZONE 'Asia/Jakarta')::date) <= p_date_to
        )
    ),
    product_normal AS (
      SELECT DISTINCT product_id
      FROM scoped
      WHERE COALESCE(notes, '') NOT LIKE '%[CEK SATUAN%'
    ),
    winners AS (
      SELECT DISTINCT ON (s.product_id)
        s.*,
        COALESCE(p.hpp_beli, 0) AS current_product_hpp,
        CEIL(ROUND(COALESCE(p.nilai_satuan_accurate, 0)::numeric, 4)) AS nilai_satuan
      FROM scoped s
      JOIN public.products p ON p.id = s.product_id
      LEFT JOIN product_normal pn ON pn.product_id = s.product_id
      WHERE (pn.product_id IS NULL OR COALESCE(s.notes, '') NOT LIKE '%[CEK SATUAN%')
      ORDER BY
        s.product_id,
        (CASE WHEN COALESCE(s.notes, '') LIKE '%[CEK SATUAN%' THEN 1 ELSE 0 END) ASC,
        s.hpp_baru DESC,
        s.eff_date DESC,
        s.created_at DESC
    )
    SELECT *
    FROM winners
    WHERE current_product_hpp > 0
      AND nilai_satuan > 0
      AND hpp_baru > current_product_hpp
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
      AND id <> v_winner.id
      AND (
        p_date_from IS NULL
        OR COALESCE(invoice_date, (created_at AT TIME ZONE 'Asia/Jakarta')::date) >= p_date_from
      )
      AND (
        p_date_to IS NULL
        OR COALESCE(invoice_date, (created_at AT TIME ZONE 'Asia/Jakarta')::date) <= p_date_to
      );
  END LOOP;

  RETURN jsonb_build_object(
    'success', true,
    'approved_products', v_approved_count
  );
END;
$$;

REVOKE ALL ON FUNCTION public.approve_all_highest_hpp(DATE, DATE) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.approve_all_highest_hpp(DATE, DATE) TO authenticated;

-- 3. ACC di Bawah HPP Lama: WAJIB HPP Lama > 0, Nilai Satuan > 0, HPP Baru <= HPP Lama, & HPP Baru > Nilai Satuan
CREATE OR REPLACE FUNCTION public.approve_all_lower_hpp(
  p_date_from DATE DEFAULT NULL,
  p_date_to DATE DEFAULT NULL
)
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
    WITH scoped AS (
      SELECT
        r.*,
        COALESCE(r.invoice_date, (r.created_at AT TIME ZONE 'Asia/Jakarta')::date) AS eff_date
      FROM public.hpp_change_requests r
      WHERE r.status = 'PENDING'
        AND (
          p_date_from IS NULL
          OR COALESCE(r.invoice_date, (r.created_at AT TIME ZONE 'Asia/Jakarta')::date) >= p_date_from
        )
        AND (
          p_date_to IS NULL
          OR COALESCE(r.invoice_date, (r.created_at AT TIME ZONE 'Asia/Jakarta')::date) <= p_date_to
        )
    ),
    product_normal AS (
      SELECT DISTINCT product_id
      FROM scoped
      WHERE COALESCE(notes, '') NOT LIKE '%[CEK SATUAN%'
    ),
    winners AS (
      SELECT DISTINCT ON (s.product_id)
        s.*,
        COALESCE(p.hpp_beli, 0) AS current_product_hpp,
        CEIL(ROUND(COALESCE(p.nilai_satuan_accurate, 0)::numeric, 4)) AS nilai_satuan
      FROM scoped s
      JOIN public.products p ON p.id = s.product_id
      LEFT JOIN product_normal pn ON pn.product_id = s.product_id
      WHERE (pn.product_id IS NULL OR COALESCE(s.notes, '') NOT LIKE '%[CEK SATUAN%')
      ORDER BY
        s.product_id,
        (CASE WHEN COALESCE(s.notes, '') LIKE '%[CEK SATUAN%' THEN 1 ELSE 0 END) ASC,
        s.hpp_baru DESC,
        s.eff_date DESC,
        s.created_at DESC
    )
    SELECT *
    FROM winners
    WHERE current_product_hpp > 0
      AND nilai_satuan > 0
      AND hpp_baru <= current_product_hpp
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
      AND id <> v_winner.id
      AND (
        p_date_from IS NULL
        OR COALESCE(invoice_date, (created_at AT TIME ZONE 'Asia/Jakarta')::date) >= p_date_from
      )
      AND (
        p_date_to IS NULL
        OR COALESCE(invoice_date, (created_at AT TIME ZONE 'Asia/Jakarta')::date) <= p_date_to
      );
  END LOOP;

  RETURN jsonb_build_object(
    'success', true,
    'approved_products', v_approved_count
  );
END;
$$;

REVOKE ALL ON FUNCTION public.approve_all_lower_hpp(DATE, DATE) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.approve_all_lower_hpp(DATE, DATE) TO authenticated;

-- 4. ACC Produk Baru: khusus produk dengan HPP Lama = 0 (terpisah dari ACC Semua Tertinggi)
CREATE OR REPLACE FUNCTION public.approve_all_new_products_hpp(
  p_date_from DATE DEFAULT NULL,
  p_date_to DATE DEFAULT NULL
)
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
    WITH scoped AS (
      SELECT
        r.*,
        COALESCE(r.invoice_date, (r.created_at AT TIME ZONE 'Asia/Jakarta')::date) AS eff_date
      FROM public.hpp_change_requests r
      WHERE r.status = 'PENDING'
        AND (
          p_date_from IS NULL
          OR COALESCE(r.invoice_date, (r.created_at AT TIME ZONE 'Asia/Jakarta')::date) >= p_date_from
        )
        AND (
          p_date_to IS NULL
          OR COALESCE(r.invoice_date, (r.created_at AT TIME ZONE 'Asia/Jakarta')::date) <= p_date_to
        )
    ),
    product_normal AS (
      SELECT DISTINCT product_id
      FROM scoped
      WHERE COALESCE(notes, '') NOT LIKE '%[CEK SATUAN%'
    ),
    winners AS (
      SELECT DISTINCT ON (s.product_id)
        s.*,
        COALESCE(p.hpp_beli, 0) AS current_product_hpp,
        CEIL(ROUND(COALESCE(p.nilai_satuan_accurate, 0)::numeric, 4)) AS nilai_satuan
      FROM scoped s
      JOIN public.products p ON p.id = s.product_id
      LEFT JOIN product_normal pn ON pn.product_id = s.product_id
      WHERE (pn.product_id IS NULL OR COALESCE(s.notes, '') NOT LIKE '%[CEK SATUAN%')
      ORDER BY
        s.product_id,
        (CASE WHEN COALESCE(s.notes, '') LIKE '%[CEK SATUAN%' THEN 1 ELSE 0 END) ASC,
        s.hpp_baru DESC,
        s.eff_date DESC,
        s.created_at DESC
    )
    SELECT *
    FROM winners
    WHERE current_product_hpp <= 0
      AND hpp_baru > 0
      AND (nilai_satuan <= 0 OR hpp_baru > nilai_satuan)
  LOOP
    UPDATE public.products
    SET hpp_beli = v_winner.hpp_baru,
        hpp_source = v_winner.source,
        last_hpp_sync_at = now()
    WHERE id = v_winner.product_id;

    UPDATE public.hpp_change_requests
    SET status = 'APPROVED',
        hpp_lama = 0,
        notes = COALESCE(notes || ' • ', '') || 'Disetujui batch (Produk Baru dari HPP Rp 0)',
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
      0,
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
      AND id <> v_winner.id
      AND (
        p_date_from IS NULL
        OR COALESCE(invoice_date, (created_at AT TIME ZONE 'Asia/Jakarta')::date) >= p_date_from
      )
      AND (
        p_date_to IS NULL
        OR COALESCE(invoice_date, (created_at AT TIME ZONE 'Asia/Jakarta')::date) <= p_date_to
      );
  END LOOP;

  RETURN jsonb_build_object(
    'success', true,
    'approved_products', v_approved_count
  );
END;
$$;

REVOKE ALL ON FUNCTION public.approve_all_new_products_hpp(DATE, DATE) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.approve_all_new_products_hpp(DATE, DATE) TO authenticated;
