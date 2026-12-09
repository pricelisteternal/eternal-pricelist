-- ============================================================================
-- Migration 004: Rename PAPPER RICE -> PAPPER RICE / WRAP, Exact Accurate
-- Category Mapping, service_role Grants & Atomic Highest-HPP Batch Approval
-- ============================================================================

-- 1. Pastikan service_role memiliki hak penuh pada semua tabel & sequence public
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO service_role;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO service_role;

-- 2. Sesuaikan nama kategori web agar selaras dengan Accurate ("PAPPER RICE / WRAP")
UPDATE public.categories
SET name = 'PAPPER RICE / WRAP'
WHERE upper(trim(name)) = 'PAPPER RICE';

-- Pastikan mapping kategori Accurate sesuai pilihan final:
-- 8 kategori aktif di-MAP, sisanya di-SKIP.
UPDATE public.accurate_category_mappings acm
SET action = 'MAP',
    target_category_id = c.id
FROM public.categories c
WHERE upper(trim(acm.accurate_category_name)) = upper(trim(c.name))
  AND upper(trim(c.name)) IN (
    'CUP',
    'CUP PRINTING',
    'LID',
    'LID PRINTING',
    'PLASTIK',
    'PAPPER RICE / WRAP',
    'PACKAGING PAPPER',
    'PACKAGING'
  );

UPDATE public.accurate_category_mappings
SET action = 'SKIP',
    target_category_id = NULL
WHERE upper(trim(accurate_category_name)) NOT IN (
  'CUP',
  'CUP PRINTING',
  'LID',
  'LID PRINTING',
  'PLASTIK',
  'PAPPER RICE / WRAP',
  'PACKAGING PAPPER',
  'PACKAGING'
);

-- 3. RPC ADMIN: ACC semua HPP TERTINGGI per produk secara atomik
-- Untuk setiap produk yang punya pengajuan PENDING, pilih 1 baris dengan hpp_baru TERTINGGI
-- (jika seri, ambil yang terbaru), terapkan ke products.hpp_beli, catat ke hpp_purchase_logs,
-- lalu tutup pengajuan lain yang lebih rendah pada produk yang sama sebagai REJECTED.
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
  v_closed_lower_count INTEGER := 0;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Forbidden: hanya Administrator yang dapat menyetujui HPP.';
  END IF;

  FOR v_winner IN
    SELECT DISTINCT ON (product_id) *
    FROM public.hpp_change_requests
    WHERE status = 'PENDING'
    ORDER BY product_id, hpp_baru DESC, created_at DESC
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

    GET DIAGNOSTICS v_closed_lower_count = ROW_COUNT;
  END LOOP;

  RETURN jsonb_build_object(
    'success', true,
    'approved_products', v_approved_count
  );
END;
$$;

REVOKE ALL ON FUNCTION public.approve_all_highest_hpp() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.approve_all_highest_hpp() TO authenticated;
