import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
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

  it('renders consistent login placeholders and Google Sign-In option', async () => {
    render(<App />);

    const usernameInput = await screen.findByLabelText(/Username atau Email/i);
    const passwordInput = screen.getByLabelText(/^Password$/i);

    expect(usernameInput).toHaveAttribute('placeholder', 'Masukkan username atau email');
    expect(passwordInput).toHaveAttribute('placeholder', 'Masukkan password');
    expect(screen.getByRole('button', { name: /Masuk dengan Google/i })).toBeInTheDocument();
  });

  it('restricts SALES user from viewing HPP, Ongkir, CRM prices, or Admin menus', async () => {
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
    expect(screen.queryByText(/Setting Margin/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/CRM:/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Contoh Standing Pouch/i)).not.toBeInTheDocument();
    expect(screen.getByText('Rp 551')).toBeInTheDocument();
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
    expect(screen.queryByText('Rp 551')).not.toBeInTheDocument();
    expect(screen.getByText('Rp 545')).toBeInTheDocument();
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
    await waitFor(() => {
      expect(screen.getByText(/FP-2026-1201/i)).toBeInTheDocument();
    });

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
    await waitFor(() => {
      expect(
        screen.getByRole('heading', { level: 2, name: /Kelola Tim & Cabang/i })
      ).toBeInTheDocument();
    });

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
  }, 15000);
});
