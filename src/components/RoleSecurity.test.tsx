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
    resetDemoStore();
  });

  it('restricts SALES user from viewing HPP, Ongkir, CRM prices, or Admin menus', async () => {
    const user = userEvent.setup();
    render(<App />);

    const usernameInput = await screen.findByLabelText(/Username atau Email/i);
    await user.type(usernameInput, 'sales');
    await user.type(screen.getByLabelText(/^Password$/i), '123456');
    await user.click(screen.getByRole('button', { name: /Masuk ke Pricelist/i }));

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /Pricelist Resmi Sales/i })).toBeInTheDocument();
    });

    // Tidak boleh ada kolom HPP atau navigasi Admin
    expect(screen.queryByText(/HPP Beli/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Approval Harga/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Setting Margin/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/CRM:/i)).not.toBeInTheDocument();

    // Produk tanpa HPP (Standing Pouch, hpp_beli=0) disembunyikan dari Sales
    expect(screen.queryByText(/Contoh Standing Pouch/i)).not.toBeInTheDocument();

    // Harga Sales tampil (290 + 40 + 210 = 540 * 1.02 = 551)
    expect(screen.getByText('Rp 551')).toBeInTheDocument();
  });

  it('restricts CRM user to CRM prices only and hides HPP', async () => {
    const user = userEvent.setup();
    render(<App />);

    const usernameInput = await screen.findByLabelText(/Username atau Email/i);
    await user.type(usernameInput, 'crm');
    await user.type(screen.getByLabelText(/^Password$/i), '123456');
    await user.click(screen.getByRole('button', { name: /Masuk ke Pricelist/i }));

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /Pricelist Resmi CRM/i })).toBeInTheDocument();
    });

    expect(screen.queryByText(/HPP Beli/i)).not.toBeInTheDocument();
    expect(screen.queryByText('Rp 551')).not.toBeInTheDocument();
    // Harga CRM tampil (540 * 1.01 = 545)
    expect(screen.getByText('Rp 545')).toBeInTheDocument();
  });

  it('allows ADMINISTRATOR to inspect HPP and approve HPP change requests', async () => {
    const user = userEvent.setup();
    render(<App />);

    const usernameInput = await screen.findByLabelText(/Username atau Email/i);
    await user.type(usernameInput, 'admin');
    await user.type(screen.getByLabelText(/^Password$/i), '123456');
    await user.click(screen.getByRole('button', { name: /Masuk ke Pricelist/i }));

    await waitFor(() => {
      expect(
        screen.getByRole('heading', { name: /Master Pricelist \(HPP, Ongkir, CRM & Sales\)/i })
      ).toBeInTheDocument();
    });

    // Admin melihat kolom HPP Beli & produk yang HPP-nya masih 0
    expect(screen.getByText(/HPP Beli/i)).toBeInTheDocument();
    expect(screen.getByText('HPP Belum Diisi')).toBeInTheDocument();

    // Buka tab Approval Harga dan setujui pengajuan (290 -> 305)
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

    // Kembali ke Master Pricelist untuk memastikan HPP Beli baru (305) langsung berlaku
    await user.click(screen.getByRole('button', { name: /Master Pricelist/i }));
    await waitFor(() => {
      expect(screen.getByText('305')).toBeInTheDocument();
    });
  });
});
