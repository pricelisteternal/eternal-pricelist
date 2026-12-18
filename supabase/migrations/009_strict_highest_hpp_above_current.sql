-- ============================================================================
-- Migration 009: Strict Option A — "Tertinggi" & Batch Approval Only When HPP Baru > HPP Aktif
-- + Batch helper to reject all pending proposals at/below active HPP
-- ============================================================================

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

  -- Evaluasi kandidat terbaik per produk terlebih dahulu (utamakan non-[CEK SATUAN]),
  -- lalu HANYA setujui bila hpp_baru benar-benar lebih tinggi daripada products.hpp_beli saat ini.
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
    WHERE hpp_baru > current_product_hpp
  LOOP
    UPDATE public.products
    SET hpp_beli = v_winner.hpp_baru,
        hpp_source = v_winner.source,
        last_hpp_sync_at = now()
    WHERE id = v_winner.product_id;

    UPDATE public.hpp_change_requests
    SET status = 'APPROVED',
        hpp_lama = v_winner.current_product_hpp,
        notes = COALESCE(notes || ' • ', '') || 'Disetujui (HPP Tertinggi > HPP Lama)',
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

-- Tolak semua pengajuan PENDING yang tidak lebih tinggi dari HPP aktif (hpp_baru <= products.hpp_beli)
CREATE OR REPLACE FUNCTION public.reject_all_lower_hpp()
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
        notes = COALESCE(r.notes || ' • ', '') || 'Ditolak batch: di bawah/sama dengan HPP aktif (Rp ' || round(COALESCE(p.hpp_beli, 0))::TEXT || ')',
        reviewed_by = v_admin_id,
        reviewed_at = now()
    FROM public.products p
    WHERE r.product_id = p.id
      AND r.status = 'PENDING'
      AND r.hpp_baru <= COALESCE(p.hpp_beli, 0)
    RETURNING r.id
  )
  SELECT count(*) INTO v_rejected_count FROM updated;

  RETURN jsonb_build_object(
    'success', true,
    'rejected_count', v_rejected_count
  );
END;
$$;

REVOKE ALL ON FUNCTION public.reject_all_lower_hpp() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.reject_all_lower_hpp() TO authenticated;
