# Eternal Internal Pricelist & HPP System

Website internal manajemen pricelist Eternal berbasis **React + Vite + TypeScript + Tailwind CSS** (hosting gratis di **GitHub Pages**) dan **Supabase** (PostgreSQL + Auth + Row Level Security + Edge Functions).

## Fitur Utama
- **3 Role Akses Ketat:**
  - `ADMINISTRATOR`: Melihat HPP Beli, Ongkir, HPP Efektif, Margin (Rp), perbandingan harga CRM vs Sales, mengelola Setting Margin (8 Kategori × 9 Tier Qty), Approval Perubahan HPP, Import Excel Faktur Pembelian Accurate, serta Kelola Tim & Cabang Dinamis.
  - `CRM`: Hanya menerima dan melihat Harga CRM (HPP & Harga Sales disembunyikan di tingkat database).
  - `SALES`: Hanya menerima dan melihat Harga Sales (HPP & Harga CRM disembunyikan di tingkat database).
- **9 Tier Qty Dinamis:** `50`, `100`, `250`, `500`, `1.000`, `3.000`, `5.000`, `10.000`, `20.000` Pcs.
- **Pembulatan Tanpa Koma:** `ROUND(nilai, 0)`.
- **Persetujuan Perubahan HPP:** Setiap upload faktur pembelian (Excel/Accurate) maupun edit manual HPP masuk ke antrean **Approval Administrator** terlebih dahulu.

---

## Panduan Setup (Supabase + GitHub Pages, Tanpa Vercel)

### 1. Setup Database Supabase
1. Buat project baru di [Supabase](https://supabase.com).
2. Buka **SQL Editor**, lalu jalankan isi file:
   - `supabase/migrations/001_initial_schema.sql`
   - `supabase/seed_from_sheets.sql` *(berisi 366 produk & margin awal hasil migrasi dari spreadsheet Anda)*
3. Buat akun **Administrator pertama** lewat menu **Authentication > Users > Add User** di dashboard Supabase, lalu jalankan SQL berikut di SQL Editor (ganti `<USER_UUID>` dengan UUID user tersebut):
   ```sql
   INSERT INTO public.profiles (id, nama, username, email, role, is_active)
   VALUES ('<USER_UUID>', 'Administrator Utama', 'admin', 'admin@eternal.internal', 'ADMINISTRATOR', true);
   ```
4. Deploy Edge Function `manage-users` agar Administrator bisa menambah user langsung dari dalam website:
   ```bash
   npx supabase login
   npx supabase link --project-ref <PROJECT_REF>
   npx supabase functions deploy manage-users
   ```

### 2. Menjalankan Secara Lokal
```bash
cp .env.example .env.local
# Isi VITE_SUPABASE_URL dan VITE_SUPABASE_ANON_KEY di .env.local
npm install
npm run dev
```
> Jika `.env.local` belum diisi, aplikasi otomatis berjalan dalam **Mode Preview Lokal** menggunakan data contoh non-rahasia (login dengan username `admin`, `crm`, atau `sales`).

### 3. Deploy Gratis ke GitHub Pages
1. Push repository ini ke GitHub (branch `main`).
2. Di GitHub repository Anda, buka **Settings > Secrets and variables > Actions**, lalu tambahkan:
   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_ANON_KEY`
3. Buka **Settings > Pages**, pilih **Source: GitHub Actions**.
4. Setiap kali ada push ke `main`, workflow `.github/workflows/deploy.yml` otomatis menjalankan `npm test`, `npm run build`, dan men-deploy website ke GitHub Pages.
