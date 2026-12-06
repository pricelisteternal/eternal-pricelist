-- ============================================================================
-- ETERNAL INTERNAL PRICELIST — INITIAL SCHEMA & SECURITY (RLS)
-- ============================================================================
-- Fitur utama:
-- 1. 3 Role: ADMINISTRATOR, CRM, SALES (+ cabang opsional & dinamis)
-- 2. 9 Tier Qty dinamis: 50, 100, 250, 500, 1000, 3000, 5000, 10000, 20000
-- 3. Rumus harga:
--    HPP Efektif = HPP Beli + Ongkir (per kategori atau override per produk)
--    Harga Dasar = HPP Efektif + Margin (Rp)
--    Harga Role  = ROUND(Harga Dasar * (1 + Persen_Role / 100), 0)
-- 4. Keamanan ketat: SALES & CRM tidak pernah bisa query HPP/Ongkir/Margin/harga role lain
-- 5. Antrean Approval Perubahan HPP sebelum update diterapkan ke pricelist
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. MASTER CABANG (Opsional & Dinamis)
CREATE TABLE IF NOT EXISTS public.branches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL UNIQUE,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.branches ENABLE ROW LEVEL SECURITY;

-- 2. PROFILES (Terhubung ke auth.users, role tidak memakai raw_user_meta_data)
CREATE TABLE IF NOT EXISTS public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  nama TEXT NOT NULL,
  username TEXT NOT NULL UNIQUE,
  email TEXT UNIQUE,
  role TEXT NOT NULL CHECK (role IN ('ADMINISTRATOR', 'CRM', 'SALES')),
  branch_id UUID REFERENCES public.branches(id) ON DELETE SET NULL,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_profiles_role ON public.profiles(role);
CREATE INDEX IF NOT EXISTS idx_profiles_branch_id ON public.profiles(branch_id);
CREATE INDEX IF NOT EXISTS idx_profiles_username_lower ON public.profiles(lower(username));

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

-- Helper aman (SECURITY DEFINER + fixed search_path) untuk cek role tanpa infinite recursion di RLS
CREATE OR REPLACE FUNCTION public.get_my_role()
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT p.role
  FROM public.profiles p
  WHERE p.id = (SELECT auth.uid())
    AND p.is_active = true
  LIMIT 1;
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

CREATE OR REPLACE FUNCTION public.is_active_member()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.get_my_role() IN ('ADMINISTRATOR', 'CRM', 'SALES');
$$;

-- Helper lookup email saat login menggunakan username
CREATE OR REPLACE FUNCTION public.resolve_login_email(p_identifier TEXT)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_clean TEXT;
  v_email TEXT;
BEGIN
  v_clean := trim(COALESCE(p_identifier, ''));
  IF v_clean = '' THEN
    RETURN NULL;
  END IF;

  IF position('@' IN v_clean) > 0 THEN
    RETURN lower(v_clean);
  END IF;

  SELECT p.email
  INTO v_email
  FROM public.profiles p
  WHERE lower(p.username) = lower(v_clean)
    AND p.is_active = true
  LIMIT 1;

  RETURN v_email;
END;
$$;

REVOKE ALL ON FUNCTION public.resolve_login_email(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.resolve_login_email(TEXT) TO anon, authenticated;

-- RLS Policies: branches
CREATE POLICY "Active users can read branches"
  ON public.branches FOR SELECT TO authenticated
  USING (public.is_active_member());

CREATE POLICY "Admins can manage branches"
  ON public.branches FOR ALL TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- RLS Policies: profiles
CREATE POLICY "Users can view own profile"
  ON public.profiles FOR SELECT TO authenticated
  USING ((SELECT auth.uid()) = id);

CREATE POLICY "Admins can view all profiles"
  ON public.profiles FOR SELECT TO authenticated
  USING (public.is_admin());

CREATE POLICY "Admins can insert profiles"
  ON public.profiles FOR INSERT TO authenticated
  WITH CHECK (public.is_admin());

CREATE POLICY "Admins can update profiles"
  ON public.profiles FOR UPDATE TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

CREATE POLICY "Admins can delete profiles"
  ON public.profiles FOR DELETE TO authenticated
  USING (public.is_admin());

-- 3. KATEGORI PRODUK & ONGKIR DEFAULT
CREATE TABLE IF NOT EXISTS public.categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL UNIQUE,
  default_ongkir_rp NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (default_ongkir_rp >= 0),
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.categories ENABLE ROW LEVEL SECURITY;

-- Hanya ADMINISTRATOR yang bisa membaca langsung tabel categories (karena berisi default_ongkir_rp)
CREATE POLICY "Admins can manage categories"
  ON public.categories FOR ALL TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- 4. PRODUK & HPP
CREATE TABLE IF NOT EXISTS public.products (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  kode_barang TEXT NOT NULL UNIQUE,
  nama_produk TEXT NOT NULL,
  category_id UUID NOT NULL REFERENCES public.categories(id) ON DELETE RESTRICT,
  satuan TEXT NOT NULL DEFAULT 'Pcs',
  hpp_beli NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (hpp_beli >= 0),
  ongkir_override_rp NUMERIC(12, 2) CHECK (ongkir_override_rp IS NULL OR ongkir_override_rp >= 0),
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_products_category_id ON public.products(category_id);
CREATE INDEX IF NOT EXISTS idx_products_kode_barang ON public.products(kode_barang);
CREATE INDEX IF NOT EXISTS idx_products_active ON public.products(is_active);

ALTER TABLE public.products ENABLE ROW LEVEL SECURITY;

-- Ketat: hanya ADMINISTRATOR yang bisa akses tabel products langsung
CREATE POLICY "Admins can manage products"
  ON public.products FOR ALL TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- 5. TIER QTY DINAMIS
CREATE TABLE IF NOT EXISTS public.qty_tiers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  min_qty INTEGER NOT NULL UNIQUE CHECK (min_qty > 0),
  label TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT true
);

ALTER TABLE public.qty_tiers ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Active users can read qty_tiers"
  ON public.qty_tiers FOR SELECT TO authenticated
  USING (public.is_active_member());

CREATE POLICY "Admins can manage qty_tiers"
  ON public.qty_tiers FOR ALL TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- 6. MARGIN RUPIAH PER KATEGORI x TIER
CREATE TABLE IF NOT EXISTS public.category_tier_margins (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  category_id UUID NOT NULL REFERENCES public.categories(id) ON DELETE CASCADE,
  tier_id UUID NOT NULL REFERENCES public.qty_tiers(id) ON DELETE CASCADE,
  margin_rp NUMERIC(12, 2),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (category_id, tier_id)
);

CREATE INDEX IF NOT EXISTS idx_ctm_category ON public.category_tier_margins(category_id);
CREATE INDEX IF NOT EXISTS idx_ctm_tier ON public.category_tier_margins(tier_id);

ALTER TABLE public.category_tier_margins ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Admins can manage category_tier_margins"
  ON public.category_tier_margins FOR ALL TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- 7. OVERRIDE MARGIN PER PRODUK (Opsional jika ada item spesial)
CREATE TABLE IF NOT EXISTS public.product_tier_margin_overrides (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id UUID NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  tier_id UUID NOT NULL REFERENCES public.qty_tiers(id) ON DELETE CASCADE,
  margin_rp NUMERIC(12, 2) NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (product_id, tier_id)
);

CREATE INDEX IF NOT EXISTS idx_ptmo_product ON public.product_tier_margin_overrides(product_id);

ALTER TABLE public.product_tier_margin_overrides ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Admins can manage product_tier_margin_overrides"
  ON public.product_tier_margin_overrides FOR ALL TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- 8. PERSENTASE KENAIKAN HARGA CRM & SALES
CREATE TABLE IF NOT EXISTS public.channel_markups (
  role TEXT PRIMARY KEY CHECK (role IN ('CRM', 'SALES')),
  markup_percent NUMERIC(6, 3) NOT NULL DEFAULT 0 CHECK (markup_percent >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.channel_markups ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Admins can manage channel_markups"
  ON public.channel_markups FOR ALL TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- 9. ANTREAN APPROVAL PERUBAHAN HPP (Dari Excel / Accurate Online / Manual)
CREATE TABLE IF NOT EXISTS public.hpp_change_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id UUID NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  source TEXT NOT NULL CHECK (source IN ('MANUAL', 'EXCEL_IMPORT', 'ACCURATE_API')),
  invoice_no TEXT,
  invoice_date DATE,
  supplier_name TEXT,
  hpp_lama NUMERIC(12, 2) NOT NULL,
  hpp_baru NUMERIC(12, 2) NOT NULL CHECK (hpp_baru >= 0),
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED')),
  notes TEXT,
  requested_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  reviewed_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_hcr_status_created ON public.hpp_change_requests(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_hcr_product ON public.hpp_change_requests(product_id);

ALTER TABLE public.hpp_change_requests ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Admins can manage hpp_change_requests"
  ON public.hpp_change_requests FOR ALL TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- 10. AUDIT LOG PERUBAHAN HPP
CREATE TABLE IF NOT EXISTS public.hpp_purchase_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id UUID NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  request_id UUID REFERENCES public.hpp_change_requests(id) ON DELETE SET NULL,
  source TEXT NOT NULL CHECK (source IN ('MANUAL', 'EXCEL_IMPORT', 'ACCURATE_API', 'SEED')),
  invoice_no TEXT,
  invoice_date DATE,
  supplier_name TEXT,
  hpp_lama NUMERIC(12, 2) NOT NULL,
  hpp_baru NUMERIC(12, 2) NOT NULL,
  updated_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_hpl_product_created ON public.hpp_purchase_logs(product_id, created_at DESC);

ALTER TABLE public.hpp_purchase_logs ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Admins can manage hpp_purchase_logs"
  ON public.hpp_purchase_logs FOR ALL TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- Trigger updated_at otomatis
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_profiles_updated_at BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER trg_categories_updated_at BEFORE UPDATE ON public.categories
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER trg_products_updated_at BEFORE UPDATE ON public.products
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER trg_ctm_updated_at BEFORE UPDATE ON public.category_tier_margins
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER trg_ptmo_updated_at BEFORE UPDATE ON public.product_tier_margin_overrides
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER trg_cm_updated_at BEFORE UPDATE ON public.channel_markups
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ============================================================================
-- RPC AMAN: get_my_pricelist()
-- Mengembalikan data harga TERFILTER KETAT berdasarkan role user di public.profiles.
-- SALES: hanya harga SALES (hpp_beli, ongkir, margin, harga_crm = NULL / tidak dikirim)
-- CRM:   hanya harga CRM   (hpp_beli, ongkir, margin, harga_sales = NULL / tidak dikirim)
-- ADMIN: semua rincian (hpp_beli, ongkir, hpp_efektif, margin_rp, harga CRM & SALES)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.get_my_pricelist()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role TEXT;
  v_crm_pct NUMERIC(6, 3) := 0;
  v_sales_pct NUMERIC(6, 3) := 0;
  v_tiers JSONB;
  v_categories JSONB;
  v_products JSONB;
BEGIN
  v_role := public.get_my_role();
  IF v_role IS NULL THEN
    RAISE EXCEPTION 'Unauthorized: akun tidak aktif atau belum terdaftar.';
  END IF;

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
        'default_ongkir_rp', CASE WHEN v_role = 'ADMINISTRATOR' THEN c.default_ongkir_rp ELSE NULL END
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
        'hpp_beli', CASE WHEN v_role = 'ADMINISTRATOR' THEN p.hpp_beli ELSE NULL END,
        'ongkir_override_rp', CASE WHEN v_role = 'ADMINISTRATOR' THEN p.ongkir_override_rp ELSE NULL END,
        'ongkir_efektif_rp', CASE WHEN v_role = 'ADMINISTRATOR' THEN COALESCE(p.ongkir_override_rp, c.default_ongkir_rp) ELSE NULL END,
        'hpp_efektif', CASE WHEN v_role = 'ADMINISTRATOR' THEN (p.hpp_beli + COALESCE(p.ongkir_override_rp, c.default_ongkir_rp)) ELSE NULL END,
        'tiers', (
          SELECT COALESCE(
            jsonb_agg(
              jsonb_build_object(
                'tier_id', t.id,
                'min_qty', t.min_qty,
                'label', t.label,
                'margin_rp', CASE WHEN v_role = 'ADMINISTRATOR' THEN COALESCE(ptmo.margin_rp, ctm.margin_rp) ELSE NULL END,
                'harga_dasar', CASE
                  WHEN v_role = 'ADMINISTRATOR' AND COALESCE(ptmo.margin_rp, ctm.margin_rp) IS NOT NULL AND p.hpp_beli > 0
                  THEN ROUND((p.hpp_beli + COALESCE(p.ongkir_override_rp, c.default_ongkir_rp) + COALESCE(ptmo.margin_rp, ctm.margin_rp)), 0)
                  ELSE NULL
                END,
                'harga_crm', CASE
                  WHEN v_role IN ('ADMINISTRATOR', 'CRM') AND COALESCE(ptmo.margin_rp, ctm.margin_rp) IS NOT NULL AND p.hpp_beli > 0
                  THEN ROUND((p.hpp_beli + COALESCE(p.ongkir_override_rp, c.default_ongkir_rp) + COALESCE(ptmo.margin_rp, ctm.margin_rp)) * (1 + v_crm_pct / 100.0), 0)
                  ELSE NULL
                END,
                'harga_sales', CASE
                  WHEN v_role IN ('ADMINISTRATOR', 'SALES') AND COALESCE(ptmo.margin_rp, ctm.margin_rp) IS NOT NULL AND p.hpp_beli > 0
                  THEN ROUND((p.hpp_beli + COALESCE(p.ongkir_override_rp, c.default_ongkir_rp) + COALESCE(ptmo.margin_rp, ctm.margin_rp)) * (1 + v_sales_pct / 100.0), 0)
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
  WHERE (v_role = 'ADMINISTRATOR') OR (p.is_active = true AND p.hpp_beli > 0);

  RETURN jsonb_build_object(
    'role', v_role,
    'markups', CASE
      WHEN v_role = 'ADMINISTRATOR' THEN jsonb_build_object('CRM', v_crm_pct, 'SALES', v_sales_pct)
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

-- ============================================================================
-- RPC ADMIN: approve_hpp_change & reject_hpp_change
-- ============================================================================
CREATE OR REPLACE FUNCTION public.approve_hpp_change(p_request_id UUID, p_notes TEXT DEFAULT NULL)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_admin_id UUID := (SELECT auth.uid());
  v_req public.hpp_change_requests%ROWTYPE;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Forbidden: hanya Administrator yang dapat menyetujui perubahan HPP.';
  END IF;

  SELECT * INTO v_req
  FROM public.hpp_change_requests
  WHERE id = p_request_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pengajuan perubahan HPP tidak ditemukan.';
  END IF;

  IF v_req.status <> 'PENDING' THEN
    RAISE EXCEPTION 'Pengajuan ini sudah diproses (%).', v_req.status;
  END IF;

  UPDATE public.products
  SET hpp_beli = v_req.hpp_baru
  WHERE id = v_req.product_id;

  UPDATE public.hpp_change_requests
  SET status = 'APPROVED',
      notes = COALESCE(NULLIF(trim(p_notes), ''), notes),
      reviewed_by = v_admin_id,
      reviewed_at = now()
  WHERE id = p_request_id;

  INSERT INTO public.hpp_purchase_logs (
    product_id, request_id, source, invoice_no, invoice_date, supplier_name, hpp_lama, hpp_baru, updated_by
  ) VALUES (
    v_req.product_id, v_req.id, v_req.source, v_req.invoice_no, v_req.invoice_date, v_req.supplier_name, v_req.hpp_lama, v_req.hpp_baru, v_admin_id
  );

  RETURN jsonb_build_object('success', true, 'product_id', v_req.product_id, 'hpp_baru', v_req.hpp_baru);
END;
$$;

REVOKE ALL ON FUNCTION public.approve_hpp_change(UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.approve_hpp_change(UUID, TEXT) TO authenticated;

CREATE OR REPLACE FUNCTION public.reject_hpp_change(p_request_id UUID, p_notes TEXT DEFAULT NULL)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_admin_id UUID := (SELECT auth.uid());
  v_req public.hpp_change_requests%ROWTYPE;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Forbidden: hanya Administrator yang dapat menolak perubahan HPP.';
  END IF;

  SELECT * INTO v_req
  FROM public.hpp_change_requests
  WHERE id = p_request_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pengajuan perubahan HPP tidak ditemukan.';
  END IF;

  IF v_req.status <> 'PENDING' THEN
    RAISE EXCEPTION 'Pengajuan ini sudah diproses (%).', v_req.status;
  END IF;

  UPDATE public.hpp_change_requests
  SET status = 'REJECTED',
      notes = COALESCE(NULLIF(trim(p_notes), ''), notes),
      reviewed_by = v_admin_id,
      reviewed_at = now()
  WHERE id = p_request_id;

  RETURN jsonb_build_object('success', true);
END;
$$;

REVOKE ALL ON FUNCTION public.reject_hpp_change(UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.reject_hpp_change(UUID, TEXT) TO authenticated;

-- ============================================================================
-- DATA REFERENSI AWAL (9 Tier Qty, Channel Markups, Cabang Opsional)
-- ============================================================================
INSERT INTO public.qty_tiers (min_qty, label, sort_order) VALUES
  (50, '50 Pcs', 1),
  (100, '100 Pcs', 2),
  (250, '250 Pcs', 3),
  (500, '500 Pcs', 4),
  (1000, '1.000 Pcs', 5),
  (3000, '3.000 Pcs', 6),
  (5000, '5.000 Pcs', 7),
  (10000, '10.000 Pcs', 8),
  (20000, '20.000 Pcs', 9)
ON CONFLICT (min_qty) DO UPDATE
SET label = EXCLUDED.label, sort_order = EXCLUDED.sort_order;

INSERT INTO public.channel_markups (role, markup_percent) VALUES
  ('SALES', 2.0),
  ('CRM', 1.0)
ON CONFLICT (role) DO NOTHING;

INSERT INTO public.branches (name) VALUES
  ('PUSAT'),
  ('SEMARANG'),
  ('JOGJA')
ON CONFLICT (name) DO NOTHING;
