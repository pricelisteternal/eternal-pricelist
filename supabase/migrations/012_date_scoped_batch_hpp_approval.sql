-- ============================================================================
-- Migration 012: Filter Tanggal (Per Hari & 7 Hari Terakhir) untuk Batch Approval HPP
-- Menambahkan parameter opsional p_date_from & p_date_to (DEFAULT NULL) ke:
--   - approve_all_highest_hpp(DATE, DATE)
--   - approve_all_lower_hpp(DATE, DATE)
--   - reject_all_lower_hpp(DATE, DATE)
-- Agar tombol ACC Semua Tertinggi, ACC di Bawah HPP Lama, & Tolak di Bawah HPP Lama
-- hanya memproses tanggal faktur yang sedang dipilih Administrator.
-- ============================================================================

DROP FUNCTION IF EXISTS public.approve_all_highest_hpp();
DROP FUNCTION IF EXISTS public.approve_all_lower_hpp();
DROP FUNCTION IF EXISTS public.reject_all_lower_hpp();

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
        COALESCE(p.nilai_satuan_accurate, 0) AS nilai_satuan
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
        COALESCE(p.nilai_satuan_accurate, 0) AS nilai_satuan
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

CREATE OR REPLACE FUNCTION public.reject_all_lower_hpp(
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
  v_rejected_count INTEGER := 0;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Forbidden: hanya Administrator yang dapat menolak HPP.';
  END IF;

  WITH updated AS (
    UPDATE public.hpp_change_requests r
    SET status = 'REJECTED',
        notes = COALESCE(r.notes || ' • ', '') || 'Ditolak batch: di bawah/sama dengan HPP Lama (Rp ' || round(COALESCE(p.hpp_beli, 0))::TEXT || ')',
        reviewed_by = v_admin_id,
        reviewed_at = now()
    FROM public.products p
    WHERE r.product_id = p.id
      AND r.status = 'PENDING'
      AND r.hpp_baru <= COALESCE(p.hpp_beli, 0)
      AND (
        p_date_from IS NULL
        OR COALESCE(r.invoice_date, (r.created_at AT TIME ZONE 'Asia/Jakarta')::date) >= p_date_from
      )
      AND (
        p_date_to IS NULL
        OR COALESCE(r.invoice_date, (r.created_at AT TIME ZONE 'Asia/Jakarta')::date) <= p_date_to
      )
    RETURNING r.id
  )
  SELECT count(*) INTO v_rejected_count FROM updated;

  RETURN jsonb_build_object(
    'success', true,
    'rejected_count', v_rejected_count
  );
END;
$$;

REVOKE ALL ON FUNCTION public.reject_all_lower_hpp(DATE, DATE) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.reject_all_lower_hpp(DATE, DATE) TO authenticated;
