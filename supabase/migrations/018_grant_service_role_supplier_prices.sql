-- ============================================================================
-- Migration 018:
-- Beri izin EXECUTE pada upsert_product_supplier_prices untuk service_role
-- agar Edge Function (sync-accurate & accurate-webhook) dapat memperbarui
-- tabel product_supplier_prices tanpa error permission denied.
-- ============================================================================

GRANT EXECUTE ON FUNCTION public.upsert_product_supplier_prices(JSONB) TO service_role;
