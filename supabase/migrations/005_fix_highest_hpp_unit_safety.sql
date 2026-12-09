-- ============================================================================
-- Migration 005: Unit-Safety Highest HPP Approval & Cleanup Prior Dus-Unit Sync
-- ============================================================================

-- 1. Bersihkan data hasil tarikan Accurate sebelum perbaikan konversi satuan
-- (khusus baris ACCURATE_API hari ini 2026-12-09 agar tidak menyisakan harga per Dus/Pack di pricelist)
UPDATE public.hpp_change_requests
SET status = 'REJECTED',
    notes = COALESCE(notes || ' • ', '') || 'Direset sistem: tarik ulang dengan konversi satuan per Pcs'
WHERE source = 'ACCURATE_API'
  AND status = 'PENDING'
  AND created_at >= '2026-12-09 15:00:00+00';

UPDATE public.products
SET hpp_beli = 0,
    last_hpp_sync_at = NULL
WHERE hpp_source IN ('ACCURATE_API', 'ACCURATE_AVG')
  AND (
    created_at >= '2026-12-09 15:00:00+00'
    OR last_hpp_sync_at >= '2026-12-09 15:00:00+00'
  );

-- 2. Perbarui RPC ACC Semua Tertinggi agar mengutamakan harga per Pcs yang valid
--    (melewati baris bertanda [CEK SATUAN bila produk memiliki kandidat wajar).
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
    SELECT DISTINCT ON (product_id) *
    FROM public.hpp_change_requests
    WHERE status = 'PENDING'
    ORDER BY
      product_id,
      (CASE WHEN COALESCE(notes, '') LIKE '%[CEK SATUAN%' THEN 1 ELSE 0 END) ASC,
      hpp_baru DESC,
      created_at DESC
  LOOP
    UPDATE public.products
    SET hpp_beli = v_winner.hpp_baru,
        hpp_source = v_winner.source,
        last_hpp_sync_at = now()
    WHERE id = v_winner.product_id;

    UPDATE public.hpp_change_requests
    SET status = 'APPROVED',
        notes = COALESCE(notes || ' • ', '') || 'Disetujui (HPP Tertinggi)',
        reviewed_by = v_admin_id,
        reviewed_at = now()
    WHERE id = v_winner.id;

    INSERT INTO public.hpp_purchase_logs (
      product_id, request_id, source, invoice_no, invoice_date, supplier_name, hpp_lama, hpp_baru, updated_by
    ) VALUES (
      v_winner.product_id, v_winner.id, v_winner.source, v_winner.invoice_no, v_winner.invoice_date, v_winner.supplier_name, v_winner.hpp_lama, v_winner.hpp_baru, v_admin_id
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
