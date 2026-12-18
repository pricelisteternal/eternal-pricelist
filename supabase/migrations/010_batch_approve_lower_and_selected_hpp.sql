-- ============================================================================
-- Migration 010: Batch Approve Lower HPP & Selected Requests RPCs
-- - approve_all_lower_hpp(): menyetujui seluruh produk yang HPP tertingginya <= HPP aktif
-- - decide_selected_hpp_requests(): ACC / Tolak baris PENDING yang dipilih Administrator
-- ============================================================================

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

  -- Pilih kandidat valid terbaik per produk, lalu HANYA proses produk yang nilai tertingginya <= HPP aktif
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
        COALESCE(p.hpp_beli, 0) AS current_product_hpp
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
  LOOP
    UPDATE public.products
    SET hpp_beli = v_winner.hpp_baru,
        hpp_source = v_winner.source,
        last_hpp_sync_at = now()
    WHERE id = v_winner.product_id;

    UPDATE public.hpp_change_requests
    SET status = 'APPROVED',
        hpp_lama = v_winner.current_product_hpp,
        notes = COALESCE(notes || ' • ', '') || 'Disetujui batch (HPP di bawah/sama dengan HPP lama)',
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
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Forbidden: hanya Administrator yang dapat memproses pengajuan HPP.';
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

  -- p_decision = 'APPROVE': pilih nilai tertinggi di antara yang dicentang per produk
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

    -- Tutup duplikat/opsi lain yang lebih rendah atau ikut tercentang pada produk yang sama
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
