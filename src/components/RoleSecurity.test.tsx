import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('../lib/supabase', () => ({
  isSupabaseConfigured: false,
  supabase: null,
}));

import App from '../App';
import { resetDemoStore } from '../services/pricelistService';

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
    expect(screen.queryByText(/Approval Harga/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Master Produk/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Setting Produk/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Setting Margin/i })).not.toBeInTheDocument();
    expect(screen.queryByText(/CRM:/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Contoh Standing Pouch/i)).not.toBeInTheDocument();
    expect(
      screen.getAllByText('Rp 555').some((el) => el.getAttribute('data-label') === '1.000 Pcs')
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
    const cupRow = screen.getByText(/Contoh Cup 10 oz Oval/i).closest('tr');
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

    expect(screen.getByText(/HPP Beli/i)).toBeInTheDocument();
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

  it('allows KEPALA_PENJUALAN to view HPP, CRM, Sales and open Setting Produk + Setting Margin without Approval/Sync/Team', async () => {
    const user = userEvent.setup();
    render(<App />);

    const usernameInput = await screen.findByLabelText(/Username atau Email/i);
    await user.type(usernameInput, 'kepala');
    await user.type(screen.getByLabelText(/^Password$/i), '123456');
    await user.click(screen.getByRole('button', { name: /^Masuk$/i }));

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /Kepala Penjualan — Pricelist & HPP/i })).toBeInTheDocument();
    });

    expect(screen.getByText(/HPP Beli/i)).toBeInTheDocument();
    expect(screen.getByText(/HPP Efektif/i)).toBeInTheDocument();
    expect(screen.getAllByText(/CRM:/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/SLS:/i).length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: /Setting Produk/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Setting Margin & %/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Approval Harga/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Import \/ Sync Accurate/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Kelola Tim & Cabang/i })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Setting Margin & %/i }));
    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 2, name: /Setting Margin, Pengaman Harga & Persentase/i })).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: /Setting Produk/i }));
    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 2, name: /Master Produk & HPP Manual/i })).toBeInTheDocument();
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
});
