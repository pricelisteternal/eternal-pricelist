-- ============================================================================
-- Migration 003: Dynamic Roles (incl. KEPALA_PENJUALAN), Products Market
-- Adjustment, Accurate Online Category Mapping & Permission-Driven Pricelist
-- ============================================================================

-- 1. TABEL ROLE DINAMIS & HAK AKSES MODULAR
CREATE TABLE IF NOT EXISTS public.app_roles (
  code TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  description TEXT,
  is_system BOOLEAN NOT NULL DEFAULT false,
  can_view_hpp BOOLEAN NOT NULL DEFAULT false,
  can_edit_hpp BOOLEAN NOT NULL DEFAULT false,
  can_view_crm_price BOOLEAN NOT NULL DEFAULT false,
  can_view_sales_price BOOLEAN NOT NULL DEFAULT false,
  can_manage_margins BOOLEAN NOT NULL DEFAULT false,
  can_manage_team BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.app_roles ENABLE ROW LEVEL SECURITY;

INSERT INTO public.app_roles (
  code, label, description, is_system,
  can_view_hpp, can_edit_hpp, can_view_crm_price, can_view_sales_price,
  can_manage_margins, can_manage_team
)
VALUES
  ('ADMINISTRATOR', 'Administrator', 'Akses penuh HPP, Produk, Sync Accurate, Approval, Margin & Tim', true, true, true, true, true, true, true),
  ('KEPALA_PENJUALAN', 'Kepala Penjualan', 'Melihat HPP murni, Harga CRM & Harga Sales (read-only, tanpa ubah HPP)', true, true, false, true, true, false, false),
  ('CRM', 'Tim CRM', 'Hanya melihat daftar harga CRM', true, false, false, true, false, false, false),
  ('SALES', 'Tim Sales', 'Hanya melihat daftar harga Sales', true, false, false, false, true, false, false)
ON CONFLICT (code) DO UPDATE SET
  label = EXCLUDED.label,
  description = EXCLUDED.description,
  is_system = EXCLUDED.is_system;

-- 2. UBAH CONSTRAINT profiles.role AGAR MENDUKUNG ROLE DINAMIS
DO $$
DECLARE
  v_constraint TEXT;
BEGIN
  SELECT conname INTO v_constraint
  FROM pg_constraint
  WHERE conrelid = 'public.profiles'::regclass
    AND contype = 'c'
    AND pg_get_constraintdef(oid) ILIKE '%role%';

  IF v_constraint IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.profiles DROP CONSTRAINT %I', v_constraint);
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.profiles'::regclass
      AND conname = 'profiles_role_fkey'
  ) THEN
    ALTER TABLE public.profiles
      ADD CONSTRAINT profiles_role_fkey
      FOREIGN KEY (role) REFERENCES public.app_roles(code)
      ON UPDATE CASCADE ON DELETE RESTRICT;
  END IF;
END $$;

-- Perbarui helper role & permissions (SECURITY DEFINER + fixed search_path)
CREATE OR REPLACE FUNCTION public.is_active_member()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.get_my_role() IS NOT NULL;
$$;

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(public.get_my_role() = 'ADMINISTRATOR', false);
$$;

CREATE OR REPLACE FUNCTION public.get_my_permissions()
RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(
    (
      SELECT jsonb_build_object(
        'code', r.code,
        'label', r.label,
        'can_view_hpp', r.can_view_hpp,
        'can_edit_hpp', r.can_edit_hpp,
        'can_view_crm_price', r.can_view_crm_price,
        'can_view_sales_price', r.can_view_sales_price,
        'can_manage_margins', r.can_manage_margins,
        'can_manage_team', r.can_manage_team
      )
      FROM public.profiles p
      JOIN public.app_roles r ON r.code = p.role
      WHERE p.id = (SELECT auth.uid())
        AND p.is_active = true
      LIMIT 1
    ),
    'null'::jsonb
  );
$$;

REVOKE ALL ON FUNCTION public.get_my_permissions() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_my_permissions() TO authenticated;

-- RLS app_roles
DROP POLICY IF EXISTS "Active users can read app_roles" ON public.app_roles;
CREATE POLICY "Active users can read app_roles"
  ON public.app_roles FOR SELECT TO authenticated
  USING (public.is_active_member());

DROP POLICY IF EXISTS "Admins can manage app_roles" ON public.app_roles;
CREATE POLICY "Admins can manage app_roles"
  ON public.app_roles FOR ALL TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

GRANT SELECT, INSERT, UPDATE, DELETE ON public.app_roles TO authenticated;

-- 3. UPGRADE TABEL products (Penyesuaian Pasar, Konversi Satuan, & Field Accurate)
ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS penyesuaian_pasar_rp NUMERIC(12, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS konversi_satuan NUMERIC(10, 4) NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS accurate_item_id BIGINT,
  ADD COLUMN IF NOT EXISTS accurate_category_name TEXT,
  ADD COLUMN IF NOT EXISTS hpp_source TEXT NOT NULL DEFAULT 'MANUAL',
  ADD COLUMN IF NOT EXISTS last_hpp_sync_at TIMESTAMPTZ;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.products'::regclass
      AND conname = 'products_konversi_satuan_positive'
  ) THEN
    ALTER TABLE public.products
      ADD CONSTRAINT products_konversi_satuan_positive CHECK (konversi_satuan > 0);
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS idx_products_accurate_item_id
  ON public.products(accurate_item_id)
  WHERE accurate_item_id IS NOT NULL;

-- 4. TABEL PEMETAAN KATEGORI ACCURATE -> KATEGORI WEB
CREATE TABLE IF NOT EXISTS public.accurate_category_mappings (
  accurate_category_name TEXT PRIMARY KEY,
  accurate_category_id BIGINT,
  target_category_id UUID REFERENCES public.categories(id) ON DELETE SET NULL,
  action TEXT NOT NULL DEFAULT 'MAP' CHECK (action IN ('MAP', 'SKIP')),
  item_count INTEGER NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.accurate_category_mappings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Admins can manage accurate_category_mappings" ON public.accurate_category_mappings;
CREATE POLICY "Admins can manage accurate_category_mappings"
  ON public.accurate_category_mappings FOR ALL TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

GRANT SELECT, INSERT, UPDATE, DELETE ON public.accurate_category_mappings TO authenticated;

DROP TRIGGER IF EXISTS trg_acm_updated_at ON public.accurate_category_mappings;
CREATE TRIGGER trg_acm_updated_at BEFORE UPDATE ON public.accurate_category_mappings
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 5. UPDATE RPC get_my_pricelist() AGAR BERBASIS PERMISSION ROLE & PENYESUAIAN PASAR
CREATE OR REPLACE FUNCTION public.get_my_pricelist()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role TEXT;
  v_perm public.app_roles%ROWTYPE;
  v_crm_pct NUMERIC(6, 3) := 0;
  v_sales_pct NUMERIC(6, 3) := 0;
  v_tiers JSONB;
  v_categories JSONB;
  v_products JSONB;
BEGIN
  SELECT r.*
  INTO v_perm
  FROM public.profiles p
  JOIN public.app_roles r ON r.code = p.role
  WHERE p.id = (SELECT auth.uid())
    AND p.is_active = true
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Unauthorized: akun tidak aktif atau belum terdaftar.';
  END IF;

  v_role := v_perm.code;

  SELECT COALESCE(MAX(CASE WHEN role = 'CRM' THEN markup_percent END), 0),
         COALESCE(MAX(CASE WHEN role = 'SALES' THEN markup_percent END), 0)
  INTO v_crm_pct, v_sales_pct
  FROM public.channel_markups;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', t.id,
        'min_qty', t.min_qty,
        'label', t.label,
        'sort_order', t.sort_order
      )
      ORDER BY t.sort_order, t.min_qty
    ),
    '[]'::jsonb
  )
  INTO v_tiers
  FROM public.qty_tiers t
  WHERE t.is_active = true;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', c.id,
        'name', c.name,
        'sort_order', c.sort_order,
        'default_ongkir_rp', CASE WHEN v_perm.can_view_hpp THEN c.default_ongkir_rp ELSE NULL END
      )
      ORDER BY c.sort_order, c.name
    ),
    '[]'::jsonb
  )
  INTO v_categories
  FROM public.categories c;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', p.id,
        'kode_barang', p.kode_barang,
        'nama_produk', p.nama_produk,
        'category_id', p.category_id,
        'category_name', c.name,
        'satuan', p.satuan,
        'is_active', p.is_active,
        'hpp_beli', CASE WHEN v_perm.can_view_hpp THEN p.hpp_beli ELSE NULL END,
        'penyesuaian_pasar_rp', CASE WHEN v_perm.can_view_hpp THEN p.penyesuaian_pasar_rp ELSE NULL END,
        'konversi_satuan', CASE WHEN v_perm.can_view_hpp THEN p.konversi_satuan ELSE NULL END,
        'accurate_item_id', CASE WHEN v_perm.can_view_hpp THEN p.accurate_item_id ELSE NULL END,
        'accurate_category_name', CASE WHEN v_perm.can_view_hpp THEN p.accurate_category_name ELSE NULL END,
        'hpp_source', CASE WHEN v_perm.can_view_hpp THEN p.hpp_source ELSE NULL END,
        'last_hpp_sync_at', CASE WHEN v_perm.can_view_hpp THEN p.last_hpp_sync_at ELSE NULL END,
        'ongkir_override_rp', CASE WHEN v_perm.can_view_hpp THEN p.ongkir_override_rp ELSE NULL END,
        'ongkir_efektif_rp', CASE WHEN v_perm.can_view_hpp THEN COALESCE(p.ongkir_override_rp, c.default_ongkir_rp) ELSE NULL END,
        'hpp_efektif', CASE
          WHEN v_perm.can_view_hpp THEN GREATEST(0, p.hpp_beli + p.penyesuaian_pasar_rp + COALESCE(p.ongkir_override_rp, c.default_ongkir_rp))
          ELSE NULL
        END,
        'tiers', (
          SELECT COALESCE(
            jsonb_agg(
              jsonb_build_object(
                'tier_id', t.id,
                'min_qty', t.min_qty,
                'label', t.label,
                'margin_rp', CASE WHEN v_perm.can_view_hpp THEN COALESCE(ptmo.margin_rp, ctm.margin_rp) ELSE NULL END,
                'harga_dasar', CASE
                  WHEN v_perm.can_view_hpp AND COALESCE(ptmo.margin_rp, ctm.margin_rp) IS NOT NULL AND (p.hpp_beli + p.penyesuaian_pasar_rp) > 0
                  THEN ROUND(GREATEST(0, p.hpp_beli + p.penyesuaian_pasar_rp + COALESCE(p.ongkir_override_rp, c.default_ongkir_rp) + COALESCE(ptmo.margin_rp, ctm.margin_rp)), 0)
                  ELSE NULL
                END,
                'harga_crm', CASE
                  WHEN v_perm.can_view_crm_price AND COALESCE(ptmo.margin_rp, ctm.margin_rp) IS NOT NULL AND (p.hpp_beli + p.penyesuaian_pasar_rp) > 0
                  THEN ROUND(GREATEST(0, p.hpp_beli + p.penyesuaian_pasar_rp + COALESCE(p.ongkir_override_rp, c.default_ongkir_rp) + COALESCE(ptmo.margin_rp, ctm.margin_rp)) * (1 + v_crm_pct / 100.0), 0)
                  ELSE NULL
                END,
                'harga_sales', CASE
                  WHEN v_perm.can_view_sales_price AND COALESCE(ptmo.margin_rp, ctm.margin_rp) IS NOT NULL AND (p.hpp_beli + p.penyesuaian_pasar_rp) > 0
                  THEN ROUND(GREATEST(0, p.hpp_beli + p.penyesuaian_pasar_rp + COALESCE(p.ongkir_override_rp, c.default_ongkir_rp) + COALESCE(ptmo.margin_rp, ctm.margin_rp)) * (1 + v_sales_pct / 100.0), 0)
                  ELSE NULL
                END
              )
              ORDER BY t.sort_order, t.min_qty
            ),
            '[]'::jsonb
          )
          FROM public.qty_tiers t
          LEFT JOIN public.category_tier_margins ctm
            ON ctm.category_id = c.id AND ctm.tier_id = t.id
          LEFT JOIN public.product_tier_margin_overrides ptmo
            ON ptmo.product_id = p.id AND ptmo.tier_id = t.id
          WHERE t.is_active = true
        )
      )
      ORDER BY c.sort_order, p.nama_produk
    ),
    '[]'::jsonb
  )
  INTO v_products
  FROM public.products p
  JOIN public.categories c ON c.id = p.category_id
  WHERE (v_perm.can_edit_hpp) OR (p.is_active = true AND (p.hpp_beli + p.penyesuaian_pasar_rp > 0 OR v_perm.can_view_hpp));

  RETURN jsonb_build_object(
    'role', v_role,
    'permissions', jsonb_build_object(
      'code', v_perm.code,
      'label', v_perm.label,
      'can_view_hpp', v_perm.can_view_hpp,
      'can_edit_hpp', v_perm.can_edit_hpp,
      'can_view_crm_price', v_perm.can_view_crm_price,
      'can_view_sales_price', v_perm.can_view_sales_price,
      'can_manage_margins', v_perm.can_manage_margins,
      'can_manage_team', v_perm.can_manage_team
    ),
    'markups', CASE
      WHEN v_perm.can_manage_margins THEN jsonb_build_object('CRM', v_crm_pct, 'SALES', v_sales_pct)
      ELSE NULL
    END,
    'tiers', v_tiers,
    'categories', v_categories,
    'products', v_products
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_my_pricelist() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_my_pricelist() TO authenticated;
