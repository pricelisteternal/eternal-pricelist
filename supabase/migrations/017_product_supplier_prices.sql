-- ============================================================================
-- Migration 017:
-- Tabel matriks harga faktur pembelian terakhir per (Produk, Supplier)
-- Khusus diakses oleh Administrator untuk perbandingan harga beli antar supplier.
-- Tidak mengubah HPP Beli pricelist (HPP pricelist tetap lewat Approval Harga).
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.product_supplier_prices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id UUID NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  supplier_key TEXT NOT NULL,
  supplier_name TEXT NOT NULL,
  unit_price NUMERIC(12, 2) NOT NULL CHECK (unit_price >= 0),
  invoice_no TEXT,
  invoice_date DATE,
  notes TEXT,
  source TEXT NOT NULL DEFAULT 'ACCURATE_API',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (product_id, supplier_key)
);

CREATE INDEX IF NOT EXISTS idx_psp_product ON public.product_supplier_prices(product_id);
CREATE INDEX IF NOT EXISTS idx_psp_supplier_key ON public.product_supplier_prices(supplier_key);
CREATE INDEX IF NOT EXISTS idx_psp_invoice_date ON public.product_supplier_prices(invoice_date DESC);

DROP TRIGGER IF EXISTS trg_psp_updated_at ON public.product_supplier_prices;
CREATE TRIGGER trg_psp_updated_at BEFORE UPDATE ON public.product_supplier_prices
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.product_supplier_prices ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.product_supplier_prices FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.product_supplier_prices TO authenticated;

DROP POLICY IF EXISTS "Admins can manage product_supplier_prices" ON public.product_supplier_prices;
CREATE POLICY "Admins can manage product_supplier_prices"
  ON public.product_supplier_prices FOR ALL TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- RPC Upsert harga supplier terbaru (mengambil tanggal & no faktur paling baru per supplier,
-- dan mengizinkan pembaruan bila nomor faktur yang sama diedit di Accurate)
CREATE OR REPLACE FUNCTION public.upsert_product_supplier_prices(p_rows JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_upserted INTEGER := 0;
BEGIN
  IF NOT (
    public.is_admin()
    OR current_user IN ('postgres', 'supabase_admin', 'service_role')
    OR COALESCE(auth.role(), '') = 'service_role'
  ) THEN
    RAISE EXCEPTION 'Forbidden: hanya Administrator atau server sync yang dapat memperbarui harga supplier.';
  END IF;

  IF p_rows IS NULL OR jsonb_typeof(p_rows) <> 'array' OR jsonb_array_length(p_rows) = 0 THEN
    RETURN jsonb_build_object('success', true, 'upserted_count', 0);
  END IF;

  WITH incoming AS (
    SELECT DISTINCT ON (
      (r.value->>'product_id')::uuid,
      upper(trim(r.value->>'supplier_name'))
    )
      (r.value->>'product_id')::uuid AS product_id,
      upper(trim(r.value->>'supplier_name')) AS supplier_key,
      trim(r.value->>'supplier_name') AS supplier_name,
      round(COALESCE((r.value->>'unit_price')::numeric, 0), 2) AS unit_price,
      NULLIF(trim(COALESCE(r.value->>'invoice_no', '')), '') AS invoice_no,
      CASE
        WHEN NULLIF(trim(COALESCE(r.value->>'invoice_date', '')), '') IS NOT NULL
        THEN left(trim(r.value->>'invoice_date'), 10)::date
        ELSE NULL
      END AS invoice_date,
      NULLIF(trim(COALESCE(r.value->>'notes', '')), '') AS notes,
      COALESCE(NULLIF(trim(COALESCE(r.value->>'source', '')), ''), 'ACCURATE_API') AS source
    FROM jsonb_array_elements(p_rows) AS r(value)
    WHERE NULLIF(trim(COALESCE(r.value->>'product_id', '')), '') IS NOT NULL
      AND NULLIF(trim(COALESCE(r.value->>'supplier_name', '')), '') IS NOT NULL
      AND upper(trim(r.value->>'supplier_name')) NOT IN ('ACCURATE RATA-RATA', 'ACCURATE BARANG & JASA')
      AND COALESCE((r.value->>'unit_price')::numeric, 0) > 0
    ORDER BY
      (r.value->>'product_id')::uuid,
      upper(trim(r.value->>'supplier_name')),
      CASE
        WHEN NULLIF(trim(COALESCE(r.value->>'invoice_date', '')), '') IS NOT NULL
        THEN left(trim(r.value->>'invoice_date'), 10)::date
        ELSE NULL
      END DESC NULLS LAST,
      NULLIF(trim(COALESCE(r.value->>'invoice_no', '')), '') DESC NULLS LAST
  ),
  upserted AS (
    INSERT INTO public.product_supplier_prices (
      product_id, supplier_key, supplier_name, unit_price, invoice_no, invoice_date, notes, source
    )
    SELECT
      product_id, supplier_key, supplier_name, unit_price, invoice_no, invoice_date, notes, source
    FROM incoming
    ON CONFLICT (product_id, supplier_key) DO UPDATE
    SET supplier_name = EXCLUDED.supplier_name,
        unit_price = EXCLUDED.unit_price,
        invoice_no = EXCLUDED.invoice_no,
        invoice_date = EXCLUDED.invoice_date,
        notes = EXCLUDED.notes,
        source = EXCLUDED.source
    WHERE
      (
        EXCLUDED.invoice_no IS NOT NULL
        AND product_supplier_prices.invoice_no IS NOT NULL
        AND EXCLUDED.invoice_no = product_supplier_prices.invoice_no
      )
      OR product_supplier_prices.invoice_date IS NULL
      OR (
        EXCLUDED.invoice_date IS NOT NULL
        AND EXCLUDED.invoice_date > product_supplier_prices.invoice_date
      )
      OR (
        EXCLUDED.invoice_date IS NOT NULL
        AND EXCLUDED.invoice_date = product_supplier_prices.invoice_date
        AND COALESCE(EXCLUDED.invoice_no, '') >= COALESCE(product_supplier_prices.invoice_no, '')
      )
    RETURNING id
  )
  SELECT count(*) INTO v_upserted FROM upserted;

  RETURN jsonb_build_object('success', true, 'upserted_count', v_upserted);
END;
$$;

REVOKE ALL ON FUNCTION public.upsert_product_supplier_prices(JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.upsert_product_supplier_prices(JSONB) TO authenticated, service_role;

-- Seed awal dari riwayat faktur pembelian Accurate yang sudah tercatat di database
SELECT public.upsert_product_supplier_prices(
  COALESCE(
    (
      SELECT jsonb_agg(
        jsonb_build_object(
          'product_id', h.product_id,
          'supplier_name', h.supplier_name,
          'unit_price', h.hpp_baru,
          'invoice_no', h.invoice_no,
          'invoice_date', h.invoice_date,
          'notes', h.notes,
          'source', h.source
        )
      )
      FROM (
        SELECT product_id, supplier_name, hpp_baru, invoice_no, invoice_date, notes, source
        FROM public.hpp_change_requests
        WHERE source = 'ACCURATE_API'
          AND supplier_name IS NOT NULL
          AND trim(supplier_name) <> ''
          AND invoice_no IS NOT NULL
          AND hpp_baru > 0
          AND COALESCE(notes, '') NOT LIKE '%[CEK SATUAN%'
        UNION ALL
        SELECT product_id, supplier_name, hpp_baru, invoice_no, invoice_date, NULL::text AS notes, source
        FROM public.hpp_purchase_logs
        WHERE source = 'ACCURATE_API'
          AND supplier_name IS NOT NULL
          AND trim(supplier_name) <> ''
          AND invoice_no IS NOT NULL
          AND hpp_baru > 0
      ) h
    ),
    '[]'::jsonb
  )
);
