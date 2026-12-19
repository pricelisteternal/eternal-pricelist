-- ============================================================================
-- Migration 014:
-- Izinkan Role KEPALA_PENJUALAN (serta role lain dengan can_edit_hpp = true)
-- untuk mengakses dan memproses Approval Harga (hpp_change_requests & RPC).
-- Menu Import / Sync Accurate & Kelola Tim tetap khusus Administrator.
-- ============================================================================

-- 1. Helper RLS/RPC untuk otorisasi Approval Harga
CREATE OR REPLACE FUNCTION public.can_approve_hpp()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.is_admin() OR public.can_manage_products();
$$;

-- 2. Perbarui deskripsi role KEPALA_PENJUALAN agar mencerminkan hak Approval Harga
UPDATE public.app_roles
SET description = 'Melihat Pricelist & HPP, serta mengelola Setting Produk, Approval Harga, dan Setting Margin & %'
WHERE code = 'KEPALA_PENJUALAN';

-- 3. Perbarui RLS pada hpp_change_requests dan hpp_purchase_logs
DROP POLICY IF EXISTS "Admins can manage hpp_change_requests" ON public.hpp_change_requests;
DROP POLICY IF EXISTS "Admins or HPP managers can manage hpp_change_requests" ON public.hpp_change_requests;
CREATE POLICY "Admins or HPP managers can manage hpp_change_requests"
  ON public.hpp_change_requests FOR ALL TO authenticated
  USING (public.can_approve_hpp())
  WITH CHECK (public.can_approve_hpp());

DROP POLICY IF EXISTS "Admins can manage hpp_purchase_logs" ON public.hpp_purchase_logs;
DROP POLICY IF EXISTS "Admins or HPP managers can manage hpp_purchase_logs" ON public.hpp_purchase_logs;
CREATE POLICY "Admins or HPP managers can manage hpp_purchase_logs"
  ON public.hpp_purchase_logs FOR ALL TO authenticated
  USING (public.can_approve_hpp())
  WITH CHECK (public.can_approve_hpp());

-- 4. Perbarui RPC satuan (approve_hpp_change & reject_hpp_change)
CREATE OR REPLACE FUNCTION public.approve_hpp_change(p_request_id UUID, p_notes TEXT DEFAULT NULL)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_admin_id UUID := (SELECT auth.uid());
  v_req public.hpp_change_requests%ROWTYPE;
BEGIN
  IF NOT public.can_approve_hpp() THEN
    RAISE EXCEPTION 'Forbidden: hanya Administrator atau Kepala Penjualan yang dapat menyetujui perubahan HPP.';
  END IF;

  SELECT * INTO v_req
  FROM public.hpp_change_requests
  WHERE id = p_request_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pengajuan perubahan HPP tidak ditemukan.';
  END IF;

  IF v_req.status <> 'PENDING' THEN
    RAISE EXCEPTION 'Pengajuan ini sudah diproses (%).', v_req.status;
  END IF;

  UPDATE public.products
  SET hpp_beli = v_req.hpp_baru,
      hpp_source = v_req.source,
      last_hpp_sync_at = now()
  WHERE id = v_req.product_id;

  UPDATE public.hpp_change_requests
  SET status = 'APPROVED',
      notes = COALESCE(NULLIF(trim(p_notes), ''), notes),
      reviewed_by = v_admin_id,
      reviewed_at = now()
  WHERE id = p_request_id;

  INSERT INTO public.hpp_purchase_logs (
    product_id, request_id, source, invoice_no, invoice_date, supplier_name, hpp_lama, hpp_baru, updated_by
  ) VALUES (
    v_req.product_id, v_req.id, v_req.source, v_req.invoice_no, v_req.invoice_date, v_req.supplier_name, v_req.hpp_lama, v_req.hpp_baru, v_admin_id
  );

  RETURN jsonb_build_object('success', true, 'product_id', v_req.product_id, 'hpp_baru', v_req.hpp_baru);
END;
$$;

REVOKE ALL ON FUNCTION public.approve_hpp_change(UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.approve_hpp_change(UUID, TEXT) TO authenticated;

CREATE OR REPLACE FUNCTION public.reject_hpp_change(p_request_id UUID, p_notes TEXT DEFAULT NULL)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_admin_id UUID := (SELECT auth.uid());
  v_req public.hpp_change_requests%ROWTYPE;
BEGIN
  IF NOT public.can_approve_hpp() THEN
    RAISE EXCEPTION 'Forbidden: hanya Administrator atau Kepala Penjualan yang dapat menolak perubahan HPP.';
  END IF;

  SELECT * INTO v_req
  FROM public.hpp_change_requests
  WHERE id = p_request_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pengajuan perubahan HPP tidak ditemukan.';
  END IF;

  IF v_req.status <> 'PENDING' THEN
    RAISE EXCEPTION 'Pengajuan ini sudah diproses (%).', v_req.status;
  END IF;

  UPDATE public.hpp_change_requests
  SET status = 'REJECTED',
      notes = COALESCE(NULLIF(trim(p_notes), ''), notes),
      reviewed_by = v_admin_id,
      reviewed_at = now()
  WHERE id = p_request_id;

  RETURN jsonb_build_object('success', true);
END;
$$;

REVOKE ALL ON FUNCTION public.reject_hpp_change(UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.reject_hpp_change(UUID, TEXT) TO authenticated;

-- 5. Perbarui 5 RPC Batch Approval (Opsi X + Date-scoped)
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
  IF NOT public.can_approve_hpp() THEN
    RAISE EXCEPTION 'Forbidden: hanya Administrator atau Kepala Penjualan yang dapat menyetujui HPP.';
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
  IF NOT public.can_approve_hpp() THEN
    RAISE EXCEPTION 'Forbidden: hanya Administrator atau Kepala Penjualan yang dapat menyetujui HPP.';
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
  IF NOT public.can_approve_hpp() THEN
    RAISE EXCEPTION 'Forbidden: hanya Administrator atau Kepala Penjualan yang dapat menyetujui HPP.';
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
  IF NOT public.can_approve_hpp() THEN
    RAISE EXCEPTION 'Forbidden: hanya Administrator atau Kepala Penjualan yang dapat menolak HPP.';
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

CREATE OR REPLACE FUNCTION public.decide_selected_hpp_requests(
  p_request_ids UUID[],
  p_decision TEXT,
  p_notes TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_admin_id UUID := (SELECT auth.uid());
  v_winner RECORD;
  v_affected_count INTEGER := 0;
  v_clean_notes TEXT := NULLIF(trim(COALESCE(p_notes, '')), '');
BEGIN
  IF NOT public.can_approve_hpp() THEN
    RAISE EXCEPTION 'Forbidden: hanya Administrator atau Kepala Penjualan yang dapat memproses pengajuan HPP.';
  END IF;

  IF p_decision NOT IN ('APPROVE', 'REJECT') THEN
    RAISE EXCEPTION 'Keputusan tidak valid: %', p_decision;
  END IF;

  IF coalesce(array_length(p_request_ids, 1), 0) = 0 THEN
    RETURN jsonb_build_object('success', true, 'affected_count', 0);
  END IF;

  IF p_decision = 'REJECT' THEN
    WITH updated AS (
      UPDATE public.hpp_change_requests
      SET status = 'REJECTED',
          notes = COALESCE(v_clean_notes, COALESCE(notes || ' • ', '') || 'Ditolak batch terpilih'),
          reviewed_by = v_admin_id,
          reviewed_at = now()
      WHERE id = ANY(p_request_ids)
        AND status = 'PENDING'
      RETURNING id
    )
    SELECT count(*) INTO v_affected_count FROM updated;

    RETURN jsonb_build_object('success', true, 'affected_count', v_affected_count);
  END IF;

  FOR v_winner IN
    SELECT DISTINCT ON (r.product_id)
      r.*,
      COALESCE(p.hpp_beli, 0) AS current_product_hpp
    FROM public.hpp_change_requests r
    JOIN public.products p ON p.id = r.product_id
    WHERE r.id = ANY(p_request_ids)
      AND r.status = 'PENDING'
    ORDER BY
      r.product_id,
      (CASE WHEN COALESCE(r.notes, '') LIKE '%[CEK SATUAN%' THEN 1 ELSE 0 END) ASC,
      r.hpp_baru DESC,
      r.created_at DESC
  LOOP
    UPDATE public.products
    SET hpp_beli = v_winner.hpp_baru,
        hpp_source = v_winner.source,
        last_hpp_sync_at = now()
    WHERE id = v_winner.product_id;

    UPDATE public.hpp_change_requests
    SET status = 'APPROVED',
        hpp_lama = v_winner.current_product_hpp,
        notes = COALESCE(v_clean_notes, COALESCE(notes || ' • ', '') || 'Disetujui batch terpilih'),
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

    v_affected_count := v_affected_count + 1;

    UPDATE public.hpp_change_requests
    SET status = 'REJECTED',
        notes = COALESCE(notes || ' • ', '') || 'Ditutup otomatis: digantikan pilihan Rp ' || round(v_winner.hpp_baru)::TEXT,
        reviewed_by = v_admin_id,
        reviewed_at = now()
    WHERE product_id = v_winner.product_id
      AND status = 'PENDING'
      AND id <> v_winner.id
      AND (id = ANY(p_request_ids) OR hpp_baru <= v_winner.hpp_baru);
  END LOOP;

  RETURN jsonb_build_object(
    'success', true,
    'affected_count', v_affected_count
  );
END;
$$;

REVOKE ALL ON FUNCTION public.decide_selected_hpp_requests(UUID[], TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.decide_selected_hpp_requests(UUID[], TEXT, TEXT) TO authenticated;
