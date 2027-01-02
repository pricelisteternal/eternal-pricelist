import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('../lib/supabase', () => ({
  isSupabaseConfigured: false,
  supabase: null,
}));

import App from '../App';
import { AdminApprovalQueue } from './AdminApprovalQueue';
import { resetDemoStore } from '../services/pricelistService';
import type { HppChangeRequest } from '../types/pricing';

describe('Role-based access control & approval workflow', () => {
  beforeEach(() => {
    localStorage.clear();
    resetDemoStore();
  });

  afterEach(() => {
    cleanup();
  });

  it('renders consistent login placeholders and Google Sign-In option', async () => {
    render(<App />);

    const usernameInput = await screen.findByLabelText(/Username atau Email/i);
    const passwordInput = screen.getByLabelText(/^Password$/i);

    expect(usernameInput).toHaveAttribute('placeholder', 'Masukkan username atau email');
    expect(passwordInput).toHaveAttribute('placeholder', 'Masukkan password');
    expect(screen.getByAltText(/Logo Eternal/i)).toBeInTheDocument();
    expect(screen.getByText(/Eternal Pricelist/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Masuk dengan Google/i })).toBeInTheDocument();
  });

  it('restricts SALES user from viewing HPP, Pengaman Harga, CRM prices, or Admin menus', async () => {
    const user = userEvent.setup();
    render(<App />);

    const usernameInput = await screen.findByLabelText(/Username atau Email/i);
    await user.type(usernameInput, 'sales');
    await user.type(screen.getByLabelText(/^Password$/i), '123456');
    await user.click(screen.getByRole('button', { name: /^Masuk$/i }));

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /Pricelist Resmi Sales/i })).toBeInTheDocument();
    });

    expect(screen.queryByText(/HPP Beli/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Nilai Satuan/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Approval Harga/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Master Produk/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Setting Produk/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Setting Margin/i })).not.toBeInTheDocument();
    expect(screen.queryByText(/CRM:/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Contoh Standing Pouch/i)).not.toBeInTheDocument();
    expect(
      screen.getAllByText('Rp 555').some((el) => el.getAttribute('data-label') === '1.000 Pcs')
    ).toBe(true);
    expect(
      screen
        .getAllByText('Rp 440')
        .some((el) => el.closest('td')?.getAttribute('data-label') === 'Barang Polos')
    ).toBe(true);
  });

  it('restricts CRM user to CRM prices only and hides HPP', async () => {
    const user = userEvent.setup();
    render(<App />);

    const usernameInput = await screen.findByLabelText(/Username atau Email/i);
    await user.type(usernameInput, 'crm');
    await user.type(screen.getByLabelText(/^Password$/i), '123456');
    await user.click(screen.getByRole('button', { name: /^Masuk$/i }));

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /Pricelist Resmi CRM/i })).toBeInTheDocument();
    });

    expect(screen.queryByText(/HPP Beli/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Nilai Satuan/i)).not.toBeInTheDocument();
    const cupRow = screen.getByText(/Contoh Cup 10 oz Oval/i).closest('tr');
    const cupPolosCell = Array.from(cupRow?.querySelectorAll('td') ?? []).find(
      (td) => td.getAttribute('data-label') === 'Barang Polos'
    );
    expect(cupPolosCell?.textContent?.trim()).toBe('Rp 435');
    const cup1000Cell = Array.from(cupRow?.querySelectorAll('td') ?? []).find(
      (td) => td.getAttribute('data-label') === '1.000 Pcs'
    );
    expect(cup1000Cell?.textContent?.trim()).toBe('Rp 550');
  });

  it('allows ADMINISTRATOR to inspect HPP and approve HPP change requests', async () => {
    const user = userEvent.setup();
    render(<App />);

    const usernameInput = await screen.findByLabelText(/Username atau Email/i);
    await user.type(usernameInput, 'admin');
    await user.type(screen.getByLabelText(/^Password$/i), '123456');
    await user.click(screen.getByRole('button', { name: /^Masuk$/i }));

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /^Master Pricelist$/i })).toBeInTheDocument();
    });

    expect(screen.getByRole('columnheader', { name: /HPP Beli/i })).toBeInTheDocument();
    expect(screen.getAllByText('HPP Belum Diisi').length).toBeGreaterThanOrEqual(2);

    await user.click(screen.getByRole('button', { name: /Approval Harga/i }));
    await waitFor(
      () => {
        expect(screen.getByText(/FP-2026-1201/i)).toBeInTheDocument();
      },
      { timeout: 5000 }
    );
    expect(screen.getByText(/^Tertinggi$/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /ACC Semua Tertinggi/i })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Setujui' }));
    await user.click(screen.getByRole('button', { name: /Ya, Setujui & Terapkan/i }));

    await waitFor(() => {
      expect(
        screen.getByText(/Perubahan HPP Contoh Cup 10 oz Oval disetujui\./i)
      ).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: /Master Pricelist/i }));
    await waitFor(() => {
      expect(screen.getByText('305')).toBeInTheDocument();
    });
  }, 15000);

  it('supports slideable desktop sidebar and modal-based team management', async () => {
    const user = userEvent.setup();
    render(<App />);

    const usernameInput = await screen.findByLabelText(/Username atau Email/i);
    await user.type(usernameInput, 'admin');
    await user.type(screen.getByLabelText(/^Password$/i), '123456');
    await user.click(screen.getByRole('button', { name: /^Masuk$/i }));

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /^Master Pricelist$/i })).toBeInTheDocument();
    });

    const toggleSidebarBtn = screen.getByRole('button', { name: /Tutup sidebar/i });
    expect(toggleSidebarBtn).toHaveAttribute('aria-expanded', 'true');
    await user.click(toggleSidebarBtn);

    const reopenSidebarBtn = screen.getByRole('button', { name: /Buka sidebar/i });
    expect(reopenSidebarBtn).toHaveAttribute('aria-expanded', 'false');
    await user.click(reopenSidebarBtn);

    await user.click(screen.getByRole('button', { name: /Kelola Tim & Cabang/i }));
    await waitFor(
      () => {
        expect(
          screen.getByRole('heading', { level: 2, name: /Kelola Tim & Cabang/i })
        ).toBeInTheDocument();
      },
      { timeout: 5000 }
    );

    // Creation form is hidden inside closed modal until clicked
    expect(screen.queryByRole('heading', { name: /Tambah Anggota Baru/i })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Tambah Anggota/i }));
    expect(screen.getByRole('heading', { name: /Tambah Anggota Baru/i })).toBeInTheDocument();

    // Switch between Google login mode and Username/Password mode
    expect(screen.getByLabelText(/Email Google \(Whitelist\)/i)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Username & Password/i }));
    expect(screen.getByLabelText(/Password Awal/i)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^Batal$/i }));
    expect(screen.queryByRole('heading', { name: /Tambah Anggota Baru/i })).not.toBeInTheDocument();

    // Edit existing member by clicking their row (name & Google email whitelist)
    await user.click(screen.getByRole('button', { name: /Kepala Penjualan \(Preview\)/i }));
    expect(screen.getByRole('heading', { name: /Edit Data Anggota/i })).toBeInTheDocument();
    const editNamaInput = screen.getByLabelText(/Nama Lengkap/i);
    await user.clear(editNamaInput);
    await user.type(editNamaInput, 'Admin Eternal');
    await user.type(screen.getByLabelText(/Email Google \/ Whitelist/i), 'boss@gmail.com');
    await user.click(screen.getByRole('button', { name: /Simpan Perubahan/i }));

    await waitFor(() => {
      expect(screen.getByText(/Data Admin Eternal berhasil diperbarui\./i)).toBeInTheDocument();
    });
    expect(screen.getByText(/Google: boss@gmail\.com/i)).toBeInTheDocument();
  }, 40000);

  it('allows KEPALA_PENJUALAN to view HPP, CRM, Sales and open Setting Produk, Approval Harga + Setting Margin without Sync/Team', async () => {
    const user = userEvent.setup();
    render(<App />);

    const usernameInput = await screen.findByLabelText(/Username atau Email/i);
    await user.type(usernameInput, 'kepala');
    await user.type(screen.getByLabelText(/^Password$/i), '123456');
    await user.click(screen.getByRole('button', { name: /^Masuk$/i }));

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /Kepala Penjualan — Pricelist & HPP/i })).toBeInTheDocument();
    });

    expect(screen.getByRole('columnheader', { name: /HPP Beli/i })).toBeInTheDocument();
    expect(screen.getByText(/HPP Efektif/i)).toBeInTheDocument();
    expect(screen.getAllByText(/CRM:/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/SLS:/i).length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: /Setting Produk/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Approval Harga/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Setting Margin & %/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Import \/ Sync Accurate/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Rekap HPP Beli/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Kelola Tim & Cabang/i })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Setting Margin & %/i }));
    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 2, name: /Setting Margin, Pengaman Harga & Persentase/i })).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: /Setting Produk/i }));
    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 2, name: /Master Produk & HPP Manual/i })).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: /Approval Harga/i }));
    await waitFor(() => {
      expect(screen.getByText(/FP-2026-1201/i)).toBeInTheDocument();
    });
  }, 15000);

  it('lets ADMINISTRATOR directly edit HPP manual & Penyesuaian Pasar in Master Produk and add custom Role', async () => {
    const user = userEvent.setup();
    render(<App />);

    const usernameInput = await screen.findByLabelText(/Username atau Email/i);
    await user.type(usernameInput, 'admin');
    await user.type(screen.getByLabelText(/^Password$/i), '123456');
    await user.click(screen.getByRole('button', { name: /^Masuk$/i }));

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /^Master Pricelist$/i })).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: /Master Produk/i }));
    await waitFor(
      () => {
        expect(screen.getByRole('heading', { level: 2, name: /Master Produk & HPP Manual/i })).toBeInTheDocument();
      },
      { timeout: 5000 }
    );

    await user.click(screen.getByRole('button', { name: /Contoh Cup 10 oz Oval/i }));
    expect(screen.getByRole('heading', { name: /Edit Produk & HPP Manual/i })).toBeInTheDocument();

    const pasarInput = screen.getByRole('spinbutton', { name: /Penyesuaian Pasar/i });
    await user.clear(pasarInput);
    await user.type(pasarInput, '25');
    await user.click(screen.getByRole('button', { name: /Simpan Perubahan/i }));

    await waitFor(() => {
      expect(screen.getByText(/langsung disimpan & aktif di Master/i)).toBeInTheDocument();
    });
    expect(screen.getByText('355')).toBeInTheDocument();

    // Custom dynamic role creation
    await user.click(screen.getByRole('button', { name: /Kelola Tim & Cabang/i }));
    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 2, name: /Kelola Tim & Cabang/i })).toBeInTheDocument();
    });
    await user.click(screen.getByRole('button', { name: /Role \(4\)/i }));
    expect(screen.getByRole('heading', { name: /Role Akses & Izin/i })).toBeInTheDocument();
    await user.type(screen.getByPlaceholderText(/Contoh: Supervisor Sales/i), 'Purchasing');
    await user.click(screen.getByRole('button', { name: /\+ Tambah Role Baru/i }));

    await waitFor(() => {
      expect(screen.getByText(/Role "Purchasing" berhasil ditambahkan\./i)).toBeInTheDocument();
    });
  }, 40000);

  it('formats Simulasi Qty with dot separators and shows dual CRM + SLS simulation & HPP source on desktop', async () => {
    const user = userEvent.setup();
    render(<App />);

    const usernameInput = await screen.findByLabelText(/Username atau Email/i);
    await user.type(usernameInput, 'kepala');
    await user.type(screen.getByLabelText(/^Password$/i), '123456');
    await user.click(screen.getByRole('button', { name: /^Masuk$/i }));

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /Kepala Penjualan — Pricelist & HPP/i })).toBeInTheDocument();
    });

    expect(screen.getAllByText('Input Manual').length).toBeGreaterThan(0);

    const qtyInput = screen.getByLabelText(/Simulasi Qty/i) as HTMLInputElement;
    await user.clear(qtyInput);
    await user.type(qtyInput, '5000');

    expect(qtyInput.value).toBe('5.000');
    expect(screen.getByText(/Estimasi \(5\.000 pcs\)/i)).toBeInTheDocument();
    expect(screen.getAllByText(/CRM: Rp 2\.375\.000 \(@475\)/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/SLS: Rp 2\.400\.000 \(@480\)/i).length).toBeGreaterThan(0);
  }, 15000);

  it('uses Mode 2 category dropdown, compact cards, and synced 9-tier popup on mobile (< 640px)', async () => {
    const origMatchMedia = window.matchMedia;
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: query === '(max-width: 639px)' || query === '(max-width: 1023px)',
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));

    try {
      const user = userEvent.setup();
      render(<App />);

      const usernameInput = await screen.findByLabelText(/Username atau Email/i);
      await user.type(usernameInput, 'kepala');
      await user.type(screen.getByLabelText(/^Password$/i), '123456');
      await user.click(screen.getByRole('button', { name: /^Masuk$/i }));

      await waitFor(() => {
        expect(screen.getByRole('heading', { name: /Kepala Penjualan — Pricelist & HPP/i })).toBeInTheDocument();
      });

      // Persistent mobile/tablet install notification stays visible until Batal or Instal is clicked
      const installNotice = screen.getByRole('complementary', { name: /Notifikasi instalasi aplikasi/i });
      expect(installNotice).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /^Instal$/i })).toBeInTheDocument();

      // Mode 2: Category dropdown instead of pill buttons & no table rendered initially
      expect(screen.getByLabelText(/Filter kategori produk/i)).toBeInTheDocument();
      expect(screen.queryByRole('group', { name: /Filter kategori produk/i })).not.toBeInTheDocument();
      expect(screen.queryByRole('table')).not.toBeInTheDocument();

      const topQty = screen.getByLabelText(/Simulasi Qty/i) as HTMLInputElement;
      await user.clear(topQty);
      await user.type(topQty, '5000');
      expect(topQty.value).toBe('5.000');

      // Click compact card to open 9-tier popup
      await user.click(screen.getByRole('button', { name: /Contoh Cup 10 oz Oval/i }));

      const popupQty = await screen.findByLabelText(/Simulasi Qty \(Pcs\)/i) as HTMLInputElement;
      expect(popupQty.value).toBe('5.000');
      expect(screen.getByText(/Sumber: Input Manual/i)).toBeInTheDocument();
      expect(screen.getByText(/Pengaman Harga/i)).toBeInTheDocument();
      expect(screen.getByText(/Harga CRM/i)).toBeInTheDocument();
      expect(screen.getByText(/Harga Sales/i)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /Salin SLS/i })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /Salin CRM/i })).toBeInTheDocument();

      // Tap another tier tile inside popup -> syncs dot-formatted qty back to top input
      await user.click(screen.getByRole('button', { name: /10\.000 Pcs/i }));
      expect(popupQty.value).toBe('10.000');
      expect(topQty.value).toBe('10.000');

      // Close popup, dismiss persistent banner via Batal, then open sidebar menu Instal Aplikasi
      await user.click(screen.getByRole('button', { name: /Tutup rincian produk/i }));
      await user.click(screen.getByRole('button', { name: /^Batal$/i }));
      expect(screen.queryByRole('complementary', { name: /Notifikasi instalasi aplikasi/i })).not.toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: /Buka menu/i }));
      const installBtns = screen.getAllByRole('button', { name: /Instal Aplikasi/i });
      await user.click(installBtns[installBtns.length - 1]);
      expect(screen.getByRole('heading', { name: /Pasang Eternal Pricelist di HP & Tablet/i })).toBeInTheDocument();
    } finally {
      window.matchMedia = origMatchMedia;
    }
  }, 15000);

  it('Pola 2B: enforces Nilai Satuan guard, ACC di Bawah HPP Lama, checkbox selection, and Per-Hari / 7-Day date scoping', async () => {
    const jakartaDate = (offsetDays: number) => {
      const todayIso = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' });
      const [y, m, d] = todayIso.split('-').map(Number);
      return new Date(Date.UTC(y, m - 1, d + offsetDays)).toISOString().slice(0, 10);
    };
    const todayIso = jakartaDate(0);
    const yesterdayIso = jakartaDate(-1);
    const twoDaysAgoIso = jakartaDate(-2);
    const oldMonthIso = jakartaDate(-21);

    const sampleRequests: HppChangeRequest[] = [
      {
        id: 'req-old-nov',
        product_id: 'prod-4',
        kode_barang: '100999',
        nama_produk: '16 oz Lama Bulan Lalu',
        category_name: 'CUP',
        source: 'ACCURATE_API',
        invoice_no: 'PI.2026.11.00100',
        invoice_date: oldMonthIso,
        supplier_name: 'PT. Cipta Nur Abadi',
        hpp_lama: 411,
        hpp_baru: 423,
        nilai_satuan_accurate: 412,
        status: 'PENDING',
        notes: 'Faktur 7000 PCS @ Rp 423/PCS',
        created_at: `${oldMonthIso}T05:00:00Z`,
        reviewed_at: null,
      },
      {
        id: 'req-new-from-zero',
        product_id: 'prod-5',
        kode_barang: '100518',
        nama_produk: '18 oz Oval Starglas',
        category_name: 'CUP',
        source: 'ACCURATE_API',
        invoice_no: 'PI.2026.12.00083',
        invoice_date: todayIso,
        supplier_name: 'Toko Terang plastik',
        hpp_lama: 0,
        hpp_baru: 335,
        nilai_satuan_accurate: 0,
        status: 'PENDING',
        notes: 'Faktur 2000 PCS @ Rp 335/PCS',
        created_at: `${todayIso}T05:00:00Z`,
        reviewed_at: null,
      },
      {
        id: 'req-missing-nilai-satuan',
        product_id: 'prod-6',
        kode_barang: '100205',
        nama_produk: 'LID Bening Papper Bowl 800 ML',
        category_name: 'LID',
        source: 'ACCURATE_API',
        invoice_no: 'PI.2026.12.00084',
        invoice_date: yesterdayIso,
        supplier_name: 'PT. Cipta Nur Abadi',
        hpp_lama: 839,
        hpp_baru: 367,
        nilai_satuan_accurate: 0,
        status: 'PENDING',
        notes: 'Faktur 1200 PCS @ Rp 367/PCS',
        created_at: `${yesterdayIso}T05:00:00Z`,
        reviewed_at: null,
      },
      {
        id: 'req-below-nilai-satuan',
        product_id: 'prod-1',
        kode_barang: '100497',
        nama_produk: '12 oz Datar 6 gr SA',
        category_name: 'CUP',
        source: 'ACCURATE_API',
        invoice_no: 'PI.2026.12.00080',
        invoice_date: yesterdayIso,
        supplier_name: 'PT. Cipta Nur Abadi',
        hpp_lama: 400,
        hpp_baru: 375,
        nilai_satuan_accurate: 379,
        status: 'PENDING',
        notes: 'Faktur 2000 PCS @ Rp 375/PCS',
        created_at: `${yesterdayIso}T05:00:00Z`,
        reviewed_at: null,
      },
      {
        id: 'req-lower-safe',
        product_id: 'prod-3',
        kode_barang: '100032',
        nama_produk: '12 oz Datar 7 gr Starindo',
        category_name: 'CUP',
        source: 'ACCURATE_API',
        invoice_no: 'PI.2026.12.00860',
        invoice_date: todayIso,
        supplier_name: 'Horeca Sukses Mandiri',
        hpp_lama: 400,
        hpp_baru: 385,
        nilai_satuan_accurate: 378.12,
        status: 'PENDING',
        notes: 'Faktur 5000 PCS @ Rp 385/PCS',
        created_at: `${todayIso}T05:00:00Z`,
        reviewed_at: null,
      },
      {
        id: 'req-rising-low',
        product_id: 'prod-2',
        kode_barang: '100049',
        nama_produk: '12 oz Oval 8 gr SA',
        category_name: 'CUP',
        source: 'ACCURATE_API',
        invoice_no: 'PI.2026.12.00079',
        invoice_date: twoDaysAgoIso,
        supplier_name: 'PT. Cipta Nur Abadi',
        hpp_lama: 407,
        hpp_baru: 409,
        nilai_satuan_accurate: 390,
        status: 'PENDING',
        notes: 'Faktur 1000 PCS @ Rp 409/PCS',
        created_at: `${twoDaysAgoIso}T05:00:00Z`,
        reviewed_at: null,
      },
      {
        id: 'req-rising-max',
        product_id: 'prod-2',
        kode_barang: '100049',
        nama_produk: '12 oz Oval 8 gr SA',
        category_name: 'CUP',
        source: 'ACCURATE_API',
        invoice_no: 'PI.2026.12.00080',
        invoice_date: yesterdayIso,
        supplier_name: 'PT. Cipta Nur Abadi',
        hpp_lama: 407,
        hpp_baru: 411,
        nilai_satuan_accurate: 390,
        status: 'PENDING',
        notes: 'Faktur 3000 PCS @ Rp 410,88 → bulat Rp 411/PCS',
        created_at: `${yesterdayIso}T05:00:00Z`,
        reviewed_at: null,
      },
    ];

    const user = userEvent.setup();
    render(
      <AdminApprovalQueue
        requests={sampleRequests}
        loading={false}
        onRefresh={async () => {}}
        onDecided={async () => {}}
      />
    );

    // Default = 7 Hari Terakhir (6 baris, TIDAK menyertakan faktur 21 hari lalu)
    // Opsi X: ACC Semua Tertinggi (1 Produk = 12 oz Oval), ACC Produk Baru (1 Produk = 18 oz Starglas),
    // ACC di Bawah HPP Lama (1 Produk = 12 oz Datar 7 gr), sementara 367 (Nilai Satuan Kosong) & 375 (<= Nilai Satuan) ditahan!
    expect(screen.queryByText(/16 oz Lama Bulan Lalu/i)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /7 Hari Terakhir \(6\)/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /ACC Semua Tertinggi \(1 Produk\)/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /ACC Produk Baru \(1 Produk\)/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /ACC di Bawah HPP Lama \(1 Produk\)/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Tolak di Bawah HPP Lama \(3\)/i })).toBeInTheDocument();

    // Nilai Satuan 378.12 dibulatkan ke atas menjadi Rp 379
    expect(screen.getAllByText(/^Rp 379$/i)).toHaveLength(2);
    expect(screen.getAllByText(/^Tertinggi$/i)).toHaveLength(1);
    expect(screen.getAllByText(/^Produk Baru$/i)).toHaveLength(1);
    expect(screen.getAllByText(/^⚠ Nilai Satuan Kosong$/i)).toHaveLength(1);
    expect(screen.getAllByText(/^⚠ ≤ Nilai Satuan$/i)).toHaveLength(1);
    expect(screen.getAllByText(/^Di bawah HPP Lama$/i)).toHaveLength(1);
    expect(screen.getAllByText(/^Di bawah kandidat tertinggi$/i)).toHaveLength(1);

    // Centang 1 baris -> muncul ACC Terpilih (1) dan Tolak Terpilih (1)
    const rowCheckbox = screen.getByLabelText(/Pilih 12 oz Datar 6 gr SA PI\.2026\.12\.00080/i);
    await user.click(rowCheckbox);
    expect(screen.getByRole('button', { name: /ACC Terpilih \(1\)/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Tolak Terpilih \(1\)/i })).toBeInTheDocument();

    // Klik Pilih Semua yang Tampil (6) -> terpilih 6 baris
    await user.click(screen.getByLabelText(/Pilih Semua yang Tampil \(6\)/i));
    expect(screen.getByRole('button', { name: /ACC Terpilih \(6\)/i })).toBeInTheDocument();

    // Filter Per-Hari: klik Hari Ini -> tampil 2 baris hari ini (Produk Baru 335 + Lower Safe 385), ACC Semua Tertinggi tidak muncul
    await user.click(screen.getByRole('button', { name: /Hari Ini/i }));
    expect(screen.getByText(/12 oz Datar 7 gr Starindo/i)).toBeInTheDocument();
    expect(screen.getByText(/18 oz Oval Starglas/i)).toBeInTheDocument();
    expect(screen.queryByText(/12 oz Oval 8 gr SA/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /ACC Semua Tertinggi/i })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /ACC Produk Baru \(1 Produk\)/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /ACC di Bawah HPP Lama \(1 Produk\)/i })).toBeInTheDocument();

    // Klik Semua Tanggal -> faktur lama ikut tampil dan ACC Semua Tertinggi menjadi 2 Produk
    await user.click(screen.getByRole('button', { name: /Semua Tanggal \(7\)/i }));
    expect(screen.getByText(/16 oz Lama Bulan Lalu/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /ACC Semua Tertinggi \(2 Produk\)/i })).toBeInTheDocument();

    // Klik ACC Semua Tertinggi -> modal konfirmasi menampilkan daftar produk beserta HPP Lama & HPP Baru sebelum klik Ya
    await user.click(screen.getByRole('button', { name: /ACC Semua Tertinggi \(2 Produk\)/i }));
    await waitFor(() => {
      expect(screen.getByText(/Daftar yang akan disetujui \(2\)/i)).toBeInTheDocument();
    });
    const dialogEl = screen.getByRole('dialog');
    expect(within(dialogEl).getByText(/#PI\.2026\.12\.00080/i)).toBeInTheDocument();
    expect(within(dialogEl).getByText(/\(100049\)/i)).toBeInTheDocument();
    expect(within(dialogEl).getByText(/16 oz Lama Bulan Lalu/i)).toBeInTheDocument();
    await user.click(within(dialogEl).getByRole('button', { name: /^Batal$/i }));
  });

  it('allows ADMINISTRATOR to click product name in Approval Harga to open Edit Produk modal and save HPP directly', async () => {
    const user = userEvent.setup();
    render(<App />);

    const usernameInput = await screen.findByLabelText(/Username atau Email/i);
    await user.type(usernameInput, 'admin');
    await user.type(screen.getByLabelText(/^Password$/i), '123456');
    await user.click(screen.getByRole('button', { name: /^Masuk$/i }));

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /^Master Pricelist$/i })).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: /Approval Harga/i }));
    await waitFor(() => {
      expect(screen.getByText(/FP-2026-1201/i)).toBeInTheDocument();
    });

    // Klik nama produk di tabel Approval Harga -> membuka modal Edit Produk & HPP Manual
    await user.click(screen.getByRole('button', { name: /Contoh Cup 10 oz Oval/i }));
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /Edit Produk & HPP Manual/i })).toBeInTheDocument();
    });
    expect(screen.getByText(/Referensi Antrean Faktur/i)).toBeInTheDocument();

    const hppInput = screen.getByLabelText(/HPP Beli Manual \/ Modal/i);
    await user.clear(hppInput);
    await user.type(hppInput, '325');

    await user.click(screen.getByRole('button', { name: /Simpan Perubahan/i }));

    // Klik Nama Produk di Approval Harga -> popup Edit Produk & HPP Manual
    await waitFor(() => {
      expect(
        screen.getByText(/Produk "Contoh Cup 10 oz Oval" langsung disimpan & aktif di Master\./i)
      ).toBeInTheDocument();
    });
    // Tetap berada di tab Approval Harga & HPP Lama ikut terbarui menjadi Rp 325
    expect(screen.getByRole('heading', { name: /^Approval Harga$/i })).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getAllByText(/^Rp 325$/i).length).toBeGreaterThanOrEqual(1);
    });
  }, 15000);

  it('displays persistent update notification banner when a new deploy update event fires', async () => {
    render(<App />);
    await screen.findByLabelText(/Username atau Email/i);

    act(() => {
      window.dispatchEvent(new CustomEvent('eternal-app-update'));
    });

    await waitFor(() => {
      expect(screen.getByText(/Update Baru Tersedia/i)).toBeInTheDocument();
    });
    expect(screen.getByRole('button', { name: /Muat Ulang/i })).toBeInTheDocument();
  });

  it('allows ADMINISTRATOR to fill empty HPP from Nilai Satuan with preview popup and sets ACCURATE_AVG label', async () => {
    const user = userEvent.setup();
    render(<App />);

    const usernameInput = await screen.findByLabelText(/Username atau Email/i);
    await user.type(usernameInput, 'admin');
    await user.type(screen.getByLabelText(/^Password$/i), '123456');
    await user.click(screen.getByRole('button', { name: /^Masuk$/i }));

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /^Master Pricelist$/i })).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: /Master Produk/i }));
    await waitFor(() => {
      expect(
        screen.getByRole('heading', { level: 2, name: /Master Produk & HPP Manual/i })
      ).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: /Isi HPP dari Nilai Satuan \(1\)/i }));
    const dialogEl = await screen.findByRole('dialog');
    expect(within(dialogEl).getByText(/Contoh Standing Pouch 14 x 23/i)).toBeInTheDocument();
    expect(within(dialogEl).getByText(/Rp 245/i)).toBeInTheDocument();

    await user.click(within(dialogEl).getByRole('button', { name: /Ya, Isi HPP \(1 Produk\)/i }));

    await waitFor(() => {
      expect(
        screen.getByText(/1 produk ber-HPP kosong berhasil diisi dari Nilai Satuan Accurate\./i)
      ).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: /Master Pricelist/i }));
    await waitFor(() => {
      expect(screen.getByText(/^Nilai Satuan Accurate$/)).toBeInTheDocument();
    });
  }, 15000);

  it('allows ADMINISTRATOR to open Rekap HPP Beli showing Kode, Nama, pure HPP Beli (no HPP Efektif) and Excel export', async () => {
    const user = userEvent.setup();
    render(<App />);

    const usernameInput = await screen.findByLabelText(/Username atau Email/i);
    await user.type(usernameInput, 'admin');
    await user.type(screen.getByLabelText(/^Password$/i), '123456');
    await user.click(screen.getByRole('button', { name: /^Masuk$/i }));

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /^Master Pricelist$/i })).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: /Rekap HPP Beli/i }));
    await waitFor(() => {
      expect(
        screen.getByRole('heading', { level: 2, name: /Rekap HPP Beli Pricelist/i })
      ).toBeInTheDocument();
    });

    // Pastikan kolom tabel fokus ke Kode Barang, Nama Barang, HPP Beli (bukan kolom HPP Efektif)
    expect(screen.queryByRole('columnheader', { name: /HPP Efektif/i })).not.toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: /Kode Barang/i })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: /Nama Barang/i })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: /HPP Beli/i })).toBeInTheDocument();

    // Contoh Cup 10 oz Oval punya HPP Beli = Rp 290 (bukan HPP Efektif Rp 330)
    expect(screen.getByText(/Contoh Cup 10 oz Oval/i)).toBeInTheDocument();
    expect(screen.getByText(/^Rp 290$/i)).toBeInTheDocument();
    expect(screen.queryByText(/Rp 330/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Contoh Standing Pouch 14 x 23/i)).not.toBeInTheDocument();

    // Toggle Semua Aktif memunculkan barang ber-HPP 0 juga
    await user.click(screen.getByRole('button', { name: /Semua Aktif/i }));
    expect(screen.getByText(/Contoh Standing Pouch 14 x 23/i)).toBeInTheDocument();

    // Tombol Unduh Excel siap dipakai
    expect(screen.getByRole('button', { name: /Unduh Excel \(5 Produk\)/i })).toBeEnabled();
  }, 15000);

  it('adds Jasa Screen (< 1.000 Pcs) in Simulasi Qty, Setting Margin, and separated Cetak vs Polos Salin WA modal', async () => {
    const user = userEvent.setup();
    const writeTextMock = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: writeTextMock },
      configurable: true,
    });

    render(<App />);

    const usernameInput = await screen.findByLabelText(/Username atau Email/i);
    await user.type(usernameInput, 'admin');
    await user.type(screen.getByLabelText(/^Password$/i), '123456');
    await user.click(screen.getByRole('button', { name: /^Masuk$/i }));

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /^Master Pricelist$/i })).toBeInTheDocument();
    });

    // Ubah Jasa Screen di Setting Margin & % (sejajar % Sales & % CRM) — terformat penanda titik
    await user.click(screen.getByRole('button', { name: /Setting Margin & %/i }));
    const screenInput = (await screen.findByLabelText(/Jasa Screen < 1\.000 Pcs/i)) as HTMLInputElement;
    expect(screenInput.value).toBe('60.000');
    const margin50Input = screen.getByLabelText(/Margin CUP 50 Pcs/i) as HTMLInputElement;
    await user.clear(margin50Input);
    await user.type(margin50Input, '1500');
    expect(margin50Input.value).toBe('1.500');

    // Kembali ke Master Pricelist & simulasi 50 Pcs (< 1.000)
    await user.click(screen.getByRole('button', { name: /Master Pricelist/i }));
    const simInput = (await screen.findByLabelText(/Simulasi Qty/i)) as HTMLInputElement;
    await user.clear(simInput);
    await user.type(simInput, '50');

    expect(screen.getAllByText(/\+Screen 60\.000|\+Screen Rp 60\.000/i).length).toBeGreaterThan(0);

    // Klik SLS pada Contoh Cup 10 oz Oval (punya harga Polos & Cetak) -> muncul popup pilihan Cetak vs Polos
    const row = screen.getByText(/Contoh Cup 10 oz Oval/i).closest('tr');
    expect(row).not.toBeNull();
    await user.click(within(row!).getByRole('button', { name: /^SLS$/i }));

    const dialogEl = await screen.findByRole('dialog');
    expect(within(dialogEl).getByText(/Pilih Format Salin WhatsApp/i)).toBeInTheDocument();
    expect(within(dialogEl).getByText(/Salin Harga Cetak \/ Sablon/i)).toBeInTheDocument();
    expect(within(dialogEl).getByText(/Salin Harga Barang Polos/i)).toBeInTheDocument();

    // Klik Salin Harga Barang Polos -> salin hanya polos tanpa Jasa Screen
    await user.click(within(dialogEl).getByRole('button', { name: /Salin Harga Barang Polos/i }));
    await waitFor(() => {
      expect(writeTextMock).toHaveBeenCalledTimes(1);
    });
    const copiedText = String(writeTextMock.mock.calls[0]?.[0] ?? '');
    expect(copiedText).toContain('Harga Barang Polos: Rp 440 / Pcs');
    expect(copiedText).toContain('Estimasi Total: Rp 22.000');
    expect(copiedText).not.toContain('Jasa Screen');
  }, 15000);

  it('shows Harga Supplier matrix strictly to ADMINISTRATOR with product/supplier filtering and sync', async () => {
    const user = userEvent.setup();
    render(<App />);

    const usernameInput = await screen.findByLabelText(/Username atau Email/i);
    await user.type(usernameInput, 'admin');
    await user.type(screen.getByLabelText(/^Password$/i), '123456');
    await user.click(screen.getByRole('button', { name: /^Masuk$/i }));

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /^Master Pricelist$/i })).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: /Harga Supplier/i }));

    await waitFor(() => {
      expect(
        screen.getByRole('heading', { name: /Harga Supplier \(Faktur Terakhir Accurate\)/i })
      ).toBeInTheDocument();
    });

    // Mode default: Perbandingan Rapi (menampilkan Termurah, Termahal, Selisih, dan kenaikan +Rp per supplier)
    expect(screen.getAllByText('Termurah').length).toBeGreaterThan(0);
    expect(screen.getAllByText(/PT NUR CIPTA ABADI/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/TOKO 60/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/CV BERKAH SINAR ABADI/i).length).toBeGreaterThan(0);
    expect(screen.getByText(/Selisih Rp 90/i)).toBeInTheDocument();
    expect(screen.getByText(/\+Rp 90/i)).toBeInTheDocument();
    expect(screen.getByText(/Incl\. Pengiriman \+Rp 15,50/i)).toBeInTheDocument();
    expect(screen.getByText(/\(Nota Rp 484\)/i)).toBeInTheDocument();

    // Filter by specific supplier -> narrows to matching products
    await user.selectOptions(screen.getByLabelText(/Supplier:/i), 'TOKO 60');
    expect(screen.getAllByText(/Contoh Cup 10 oz Oval/i).length).toBeGreaterThan(0);
    expect(screen.queryByText(/Selisih Rp 10/i)).not.toBeInTheDocument();

    // Reset supplier, switch to Tabel Matriks toggle -> shows matrix columns including Termurah & Selisih
    await user.selectOptions(screen.getByLabelText(/Supplier:/i), 'ALL');
    await user.click(screen.getByRole('button', { name: /Tabel Matriks/i }));
    const matrixTable = screen.getByRole('table');
    expect(within(matrixTable).getByRole('columnheader', { name: /Kode Barang/i })).toBeInTheDocument();
    expect(within(matrixTable).getByRole('columnheader', { name: /Nama Barang/i })).toBeInTheDocument();
    expect(within(matrixTable).getByRole('columnheader', { name: /Termurah/i })).toBeInTheDocument();
    expect(within(matrixTable).getByRole('columnheader', { name: /Selisih/i })).toBeInTheDocument();
    expect(within(matrixTable).getByRole('columnheader', { name: /PT NUR CIPTA ABADI/i })).toBeInTheDocument();
    expect(within(matrixTable).getByRole('columnheader', { name: /TOKO 60/i })).toBeInTheDocument();

    const searchInput = screen.getByLabelText(/Cari produk atau supplier/i);
    await user.type(searchInput, '10 oz');
    expect(within(matrixTable).getByText(/Contoh Cup 10 oz Oval/i)).toBeInTheDocument();

    // Typing "12" must NOT match "10 oz Oval" via PI.2026.12.0011 invoice date/number, and opens live search dropdown
    await user.clear(searchInput);
    await user.type(searchInput, '12 oz');
    const liveList = await screen.findByRole('listbox', { name: /Saran live search produk/i });
    expect(within(liveList).getByText(/Contoh Cup 12 oz/i)).toBeInTheDocument();
    expect(within(matrixTable).queryByText(/Contoh Cup 10 oz Oval/i)).not.toBeInTheDocument();
    await user.clear(searchInput);

    await user.click(screen.getByRole('button', { name: /Sync Supplier dari Accurate/i }));
    await waitFor(() => {
      expect(
        screen.getAllByText(/Sync Supplier Accurate \(Demo Preview DB\) selesai/i).length
      ).toBeGreaterThan(0);
    });
  }, 15000);

  it('hides Harga Supplier and Sub Pembelian from SALES and CRM, and exposes read-only stock tabs to KEPALA_PENJUALAN', async () => {
    const user = userEvent.setup();
    render(<App />);

    await user.type(await screen.findByLabelText(/Username atau Email/i), 'kepala');
    await user.type(screen.getByLabelText(/^Password$/i), '123456');
    await user.click(screen.getByRole('button', { name: /^Masuk$/i }));

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /Kepala Penjualan — Pricelist & HPP/i })).toBeInTheDocument();
    });
    expect(screen.queryByRole('button', { name: /Harga Supplier/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Setting Min Stok & Gerak/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Analisa 6 Bln & Rumus/i })).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Notifikasi stok menipis Sub Pembelian/i)).not.toBeInTheDocument();

    // Kepala Penjualan CAN inspect Sub Pembelian stock views in strictly read-only mode
    await user.click(screen.getByRole('button', { name: /Monitoring Stok & Belanja/i }));
    await waitFor(() => {
      expect(screen.getByText(/Mode Lihat Saja · Kepala Penjualan/i)).toBeInTheDocument();
    });
    expect(screen.queryByRole('button', { name: /Atur Min/i })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Keluar/i }));

    await user.type(await screen.findByLabelText(/Username atau Email/i), 'sales');
    await user.type(screen.getByLabelText(/^Password$/i), '123456');
    await user.click(screen.getByRole('button', { name: /^Masuk$/i }));

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /Pricelist SALES/i })).toBeInTheDocument();
    });
    expect(screen.queryByRole('button', { name: /Harga Supplier/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Monitoring Stok & Belanja/i })).not.toBeInTheDocument();
  }, 15000);

  it('isolates PEMBELIAN role to SUB PEMBELIAN workspace with dot-formatted min-stock editing & zero HPP access', async () => {
    const user = userEvent.setup();
    render(<App />);

    await user.type(await screen.findByLabelText(/Username atau Email/i), 'pembelian');
    await user.type(screen.getByLabelText(/^Password$/i), '123456');
    await user.click(screen.getByRole('button', { name: /^Masuk$/i }));

    await waitFor(() => {
      expect(
        screen.getByRole('heading', { name: /Monitoring Stok & Saran Belanja/i })
      ).toBeInTheDocument();
    });

    // Zero pricelist / margin / approval / team exposure
    expect(screen.queryByRole('button', { name: /Master Pricelist/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Setting Margin/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Approval Harga/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Kelola Tim/i })).not.toBeInTheDocument();

    // Sees Sub Pembelian banner + menus including Harga Supplier
    expect(screen.getByLabelText(/Notifikasi stok menipis Sub Pembelian/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Peluang Transfer Gudang/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Setting Min Stok & Gerak/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Analisa 6 Bln & Rumus/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Laporan Stok & Rekap/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Harga Supplier/i })).toBeInTheDocument();

    // Filter Pergerakan works on Monitoring Stok & Belanja
    const moveGroup = screen.getByRole('group', { name: /Filter Pergerakan Barang/i });
    await user.click(within(moveGroup).getByRole('button', { name: /Super Fast \(/i }));
    expect(screen.getByText(/12 oz Datar 8 gr/i)).toBeInTheDocument();
    expect(screen.queryByText(/LID 12\/16 oz/i)).not.toBeInTheDocument();
    await user.click(within(moveGroup).getByRole('button', { name: /Semua Pergerakan/i }));
    expect(screen.getByText(/LID 12\/16 oz/i)).toBeInTheDocument();

    // Open Min Stock edit dialog and verify thousand dot separator formatting
    const aturBtns = screen.getAllByRole('button', { name: /Atur Min/i });
    await user.click(aturBtns[0]);
    const jogjaInput = await screen.findByLabelText(/Minimum Stok Jogja \(Pcs\)/i);
    await user.clear(jogjaInput);
    await user.type(jogjaInput, '15000');
    expect(jogjaInput).toHaveValue('15.000');

    await user.click(screen.getByRole('button', { name: /Simpan Pengaturan/i }));
    await waitFor(() => {
      expect(screen.getByText(/Pengaturan stok .* disimpan\./i)).toBeInTheDocument();
    });

    // Verify Analisa 6 Bln & Rumus shows Medium Moving threshold + 3 min-stock basis options
    await user.click(screen.getByRole('button', { name: /Analisa 6 Bln & Rumus/i }));
    await waitFor(() => {
      expect(screen.getByLabelText(/Medium Moving/i)).toHaveValue('20.000');
    });
    const basisSelect = screen.getByLabelText(/Dasar Hitung Min Stok/i) as HTMLSelectElement;
    expect(Array.from(basisSelect.options).map((o) => o.value)).toEqual([
      'MAX_AVG_LAST',
      'AVG_ONLY',
      'BLENDED',
    ]);
    await user.selectOptions(basisSelect, 'BLENDED');
    await user.click(screen.getByRole('button', { name: /Simpan Rumus/i }));
    await waitFor(() => {
      expect(
        screen.getByText(/Rumus & ambang klasifikasi 7 tier pergerakan berhasil disimpan\./i)
      ).toBeInTheDocument();
    });

    // Check Harga Supplier works for PEMBELIAN even without payload/pricelist
    await user.click(screen.getByRole('button', { name: /Harga Supplier/i }));
    await waitFor(() => {
      expect(
        screen.getByRole('heading', { name: /Harga Supplier \(Faktur Terakhir Accurate\)/i })
      ).toBeInTheDocument();
    });
  }, 15000);
});
