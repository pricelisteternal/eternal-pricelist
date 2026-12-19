-- ============================================================================
-- Migration 015:
-- 1) RPC fill_empty_hpp_from_nilai_satuan(p_product_ids UUID[] DEFAULT NULL):
--    Mengisi HPP Beli dari Nilai Satuan Accurate (CEIL Rp 1) KHUSUS untuk
--    produk aktif yang HPP Belinya masih kosong (<= 0) dan Nilai Satuannya > 0.
--    Produk yang sudah punya HPP Beli > 0 tidak pernah ditimpa.
-- 2) Backfill awal sekali jalan sesuai permintaan Administrator (Opsi 2).
-- ============================================================================

CREATE OR REPLACE FUNCTION public.fill_empty_hpp_from_nilai_satuan(
  p_product_ids UUID[] DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID := (SELECT auth.uid());
  v_updated_count INTEGER := 0;
BEGIN
  IF NOT (public.can_approve_hpp() OR current_user IN ('postgres', 'supabase_admin')) THEN
    RAISE EXCEPTION 'Forbidden: hanya Administrator atau Kepala Penjualan yang dapat mengisi HPP.';
  END IF;

  WITH target AS (
    SELECT
      p.id,
      CEIL(ROUND(COALESCE(p.nilai_satuan_accurate, 0)::numeric, 4)) AS new_hpp
    FROM public.products p
    WHERE p.is_active = true
      AND COALESCE(p.hpp_beli, 0) <= 0
      AND CEIL(ROUND(COALESCE(p.nilai_satuan_accurate, 0)::numeric, 4)) > 0
      AND (p_product_ids IS NULL OR p.id = ANY(p_product_ids))
  ),
  upd AS (
    UPDATE public.products p
    SET hpp_beli = t.new_hpp,
        hpp_source = 'ACCURATE_AVG',
        last_hpp_sync_at = now()
    FROM target t
    WHERE p.id = t.id
    RETURNING p.id, t.new_hpp
  ),
  logged AS (
    INSERT INTO public.hpp_purchase_logs (
      product_id, request_id, source, invoice_no, invoice_date, supplier_name, hpp_lama, hpp_baru, updated_by
    )
    SELECT
      u.id,
      NULL,
      'SEED',
      'NILAI_SATUAN_ACCURATE',
      (now() AT TIME ZONE 'Asia/Jakarta')::date,
      'Nilai Satuan Accurate',
      0,
      u.new_hpp,
      v_user_id
    FROM upd u
    RETURNING product_id
  )
  SELECT count(*) INTO v_updated_count FROM logged;

  RETURN jsonb_build_object(
    'success', true,
    'updated_count', v_updated_count
  );
END;
$$;

REVOKE ALL ON FUNCTION public.fill_empty_hpp_from_nilai_satuan(UUID[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.fill_empty_hpp_from_nilai_satuan(UUID[]) TO authenticated;

-- Backfill awal sekali jalan untuk produk aktif yang HPP Belinya masih 0
SELECT public.fill_empty_hpp_from_nilai_satuan(NULL);
