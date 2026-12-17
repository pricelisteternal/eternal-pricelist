-- ============================================================================
-- Migration 007: Izinkan Role KEPALA_PENJUALAN mengakses Setting Margin & %
-- serta Setting Produk (khusus Kepala Penjualan + Administrator; bukan CRM/Sales)
-- ============================================================================

-- 1. Aktifkan izin can_edit_hpp & can_manage_margins khusus KEPALA_PENJUALAN
--    (tetap menjaga can_manage_team = false agar Approval, Sync Accurate & Kelola Tim khusus Admin)
UPDATE public.app_roles
SET can_view_hpp = true,
    can_edit_hpp = true,
    can_view_crm_price = true,
    can_view_sales_price = true,
    can_manage_margins = true,
    can_manage_team = false,
    description = 'Melihat Pricelist & HPP, serta mengelola Setting Produk dan Setting Margin & %'
WHERE code = 'KEPALA_PENJUALAN';

-- 2. Helper RLS berbasis permission role aktif
CREATE OR REPLACE FUNCTION public.can_manage_margins()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(
    (
      SELECT r.can_manage_margins
      FROM public.profiles p
      JOIN public.app_roles r ON r.code = p.role
      WHERE p.id = (SELECT auth.uid())
        AND p.is_active = true
      LIMIT 1
    ),
    false
  );
$$;

CREATE OR REPLACE FUNCTION public.can_manage_products()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(
    (
      SELECT r.can_edit_hpp
      FROM public.profiles p
      JOIN public.app_roles r ON r.code = p.role
      WHERE p.id = (SELECT auth.uid())
        AND p.is_active = true
      LIMIT 1
    ),
    false
  );
$$;

-- 3. Perbarui RLS agar Setting Margin & % serta Setting Produk dapat disimpan oleh Kepala Penjualan
DROP POLICY IF EXISTS "Admins can manage categories" ON public.categories;
CREATE POLICY "Admins or allowed managers can manage categories"
  ON public.categories FOR ALL TO authenticated
  USING (public.is_admin() OR public.can_manage_margins() OR public.can_manage_products())
  WITH CHECK (public.is_admin() OR public.can_manage_margins() OR public.can_manage_products());

DROP POLICY IF EXISTS "Admins can manage qty_tiers" ON public.qty_tiers;
CREATE POLICY "Admins or margin managers can manage qty_tiers"
  ON public.qty_tiers FOR ALL TO authenticated
  USING (public.is_admin() OR public.can_manage_margins())
  WITH CHECK (public.is_admin() OR public.can_manage_margins());

DROP POLICY IF EXISTS "Admins can manage category_tier_margins" ON public.category_tier_margins;
CREATE POLICY "Admins or margin managers can manage category_tier_margins"
  ON public.category_tier_margins FOR ALL TO authenticated
  USING (public.is_admin() OR public.can_manage_margins())
  WITH CHECK (public.is_admin() OR public.can_manage_margins());

DROP POLICY IF EXISTS "Admins can manage product_tier_margin_overrides" ON public.product_tier_margin_overrides;
CREATE POLICY "Admins or margin managers can manage product_tier_margin_overrides"
  ON public.product_tier_margin_overrides FOR ALL TO authenticated
  USING (public.is_admin() OR public.can_manage_margins())
  WITH CHECK (public.is_admin() OR public.can_manage_margins());

DROP POLICY IF EXISTS "Admins can manage channel_markups" ON public.channel_markups;
CREATE POLICY "Admins or margin managers can manage channel_markups"
  ON public.channel_markups FOR ALL TO authenticated
  USING (public.is_admin() OR public.can_manage_margins())
  WITH CHECK (public.is_admin() OR public.can_manage_margins());

DROP POLICY IF EXISTS "Admins can manage products" ON public.products;
CREATE POLICY "Admins or product managers can manage products"
  ON public.products FOR ALL TO authenticated
  USING (public.is_admin() OR public.can_manage_products())
  WITH CHECK (public.is_admin() OR public.can_manage_products());

DROP POLICY IF EXISTS "Admins can manage accurate_category_mappings" ON public.accurate_category_mappings;
CREATE POLICY "Admins or product managers can manage accurate_category_mappings"
  ON public.accurate_category_mappings FOR ALL TO authenticated
  USING (public.is_admin() OR public.can_manage_products())
  WITH CHECK (public.is_admin() OR public.can_manage_products());
