-- ============================================================================
-- Migration 022:
-- Tambahkan kolom audit updated_by pada purchasing_settings dan
-- product_stock_profiles agar save_purchasing_settings,
-- save_product_stock_setting, dan apply_recommended_stock_movements
-- berjalan mulus.
-- ============================================================================

ALTER TABLE public.purchasing_settings
  ADD COLUMN IF NOT EXISTS updated_by UUID REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE public.product_stock_profiles
  ADD COLUMN IF NOT EXISTS updated_by UUID REFERENCES auth.users(id) ON DELETE SET NULL;

NOTIFY pgrst, 'reload schema';
