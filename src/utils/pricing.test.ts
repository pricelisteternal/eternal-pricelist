import { describe, expect, it } from 'vitest';
import {
  calculateOrderSimulation,
  calculateTierPrices,
  ceilRupiah,
  ceilToMultiple5,
  classifyHppChange,
  formatRupiah,
  formatUnitCost,
  formatWhatsAppQuote,
  parseAccuratePurchaseRows,
  pickTierForQty,
  roundRupiah,
  summarizeHppRequests,
} from './pricing';
import type { PricelistProduct } from '../types/pricing';

describe('pricing utilities', () => {
  it('rounds HPP up to Rp 1 (ceilRupiah) and sell prices up to multiple of 5 (ceilToMultiple5)', () => {
    expect(roundRupiah(550.8)).toBe(551);
    expect(roundRupiah(545.4)).toBe(545);
    expect(ceilRupiah(421.75)).toBe(422);
    expect(ceilRupiah(349.21)).toBe(350);
    expect(ceilRupiah(420)).toBe(420);
    expect(ceilToMultiple5(668.4)).toBe(670);
    expect(ceilToMultiple5(661.2)).toBe(665);
    expect(ceilToMultiple5(540)).toBe(540);
    expect(ceilToMultiple5(500 * 1.02)).toBe(510);
    expect(formatRupiah(550.8)).toBe('Rp 551');
    expect(formatRupiah(null)).toBe('—');
    expect(formatUnitCost(349.21)).toBe('Rp 349,21');
    expect(formatUnitCost(350)).toBe('Rp 350');
  });

  it('computes HPP Efektif, Harga Dasar, CRM (+1%), and Sales (+2%) rounded up to multiple of 5', () => {
    // Contoh nyata 10 oz Oval 8 gr BSM: HPP Beli 290 + Ongkir 40 = 330; Margin 1.000 Pcs = 210 -> 540
    const res = calculateTierPrices({
      hppBeli: 290,
      ongkirEfektif: 40,
      marginRp: 210,
      markups: { CRM: 1, SALES: 2 },
    });

    expect(res.hppEfektif).toBe(330);
    expect(res.hargaDasar).toBe(540);
    expect(res.hargaCrm).toBe(550); // 540 * 1.01 = 545.4 -> CEIL ke kelipatan 5 = 550
    expect(res.hargaSales).toBe(555); // 540 * 1.02 = 550.8 -> CEIL ke kelipatan 5 = 555
  });

  it('applies penyesuaianPasarRp on top of HPP Beli + Ongkir without modifying HPP Beli', () => {
    const res = calculateTierPrices({
      hppBeli: 290,
      penyesuaianPasarRp: 25,
      ongkirEfektif: 40,
      marginRp: 210,
      markups: { CRM: 1, SALES: 2 },
    });

    expect(res.hppEfektif).toBe(355);
    expect(res.hargaDasar).toBe(565);
    expect(res.hargaCrm).toBe(575); // 565 * 1.01 = 570.65 -> 575
    expect(res.hargaSales).toBe(580); // 565 * 1.02 = 576.3 -> 580
  });

  it('returns null sell prices when margin is null or hppBeli is 0', () => {
    const noMargin = calculateTierPrices({
      hppBeli: 290,
      ongkirEfektif: 40,
      marginRp: null,
      markups: { CRM: 1, SALES: 2 },
    });
    expect(noMargin.hargaDasar).toBeNull();
    expect(noMargin.hargaCrm).toBeNull();
    expect(noMargin.hargaSales).toBeNull();

    const noHpp = calculateTierPrices({
      hppBeli: 0,
      ongkirEfektif: 40,
      marginRp: 210,
      markups: { CRM: 1, SALES: 2 },
    });
    expect(noHpp.hargaSales).toBeNull();
  });

  it('selects matching tier for simulated order quantity across 9 tiers', () => {
    const tiers = [50, 100, 250, 500, 1000, 3000, 5000, 10000, 20000].map((q, idx) => ({
      tier_id: `t-${q}`,
      min_qty: q,
      label: `${q.toLocaleString('id-ID')} Pcs`,
      margin_rp: 300 - idx * 20,
      harga_dasar: 600 - idx * 20,
      harga_crm: 606 - idx * 20,
      harga_sales: 612 - idx * 20,
    }));

    const pick50 = pickTierForQty(tiers, 50, 'SALES');
    expect(pick50?.tier.min_qty).toBe(50);

    const pick1500 = pickTierForQty(tiers, 1500, 'SALES');
    expect(pick1500?.tier.min_qty).toBe(1000);

    const pick12000 = pickTierForQty(tiers, 12000, 'CRM');
    expect(pick12000?.tier.min_qty).toBe(10000);
  });

  it('formats clean WhatsApp quote strictly for the requested channel', () => {
    const product: PricelistProduct = {
      id: 'p-1',
      kode_barang: '100272',
      nama_produk: '10 oz Oval 8 gr BSM',
      category_id: 'c-1',
      category_name: 'CUP',
      satuan: 'Pcs',
      is_active: true,
      hpp_beli: 290,
      ongkir_override_rp: null,
      ongkir_efektif_rp: 40,
      hpp_efektif: 330,
      polos_harga_crm: 435,
      polos_harga_sales: 440,
      tiers: [
        {
          tier_id: 't-1000',
          min_qty: 1000,
          label: '1.000 Pcs',
          margin_rp: 210,
          harga_dasar: 540,
          harga_crm: 545,
          harga_sales: 551,
        },
      ],
    };

    const salesQuote = formatWhatsAppQuote(product, 'SALES');
    expect(salesQuote).toContain('Barang Polos: Rp 440 / Pcs');
    expect(salesQuote).toContain('Rp 551');
    expect(salesQuote).not.toContain('435');
    expect(salesQuote).not.toContain('545');
    expect(salesQuote).not.toContain('290');

    const simQuote = formatWhatsAppQuote(product, 'SALES', 5000);
    expect(simQuote).toContain('Qty Order: 5.000 Pcs');
    expect(simQuote).toContain('Harga Satuan: Rp 551');
    expect(simQuote).toContain('Barang Polos: Rp 440 / Pcs (Total Rp 2.200.000)');
    expect(simQuote).not.toContain('(Tier');
    expect(simQuote).toContain('Estimasi Total: Rp 2.755.000');
    expect(simQuote).not.toContain('Min. 1.000 Pcs:');
  });

  it('adds flat Jasa Screen for order qty < 1.000 Pcs on CETAK quotes and keeps POLOS quotes separate without Jasa Screen', () => {
    const product: PricelistProduct = {
      id: 'p-screen',
      kode_barang: '100272',
      nama_produk: '10 oz Oval 8 gr BSM',
      category_id: 'c-1',
      category_name: 'CUP',
      satuan: 'Pcs',
      is_active: true,
      hpp_beli: 290,
      ongkir_override_rp: null,
      ongkir_efektif_rp: 40,
      hpp_efektif: 330,
      polos_harga_crm: 435,
      polos_harga_sales: 440,
      tiers: [
        {
          tier_id: 't-50',
          min_qty: 50,
          label: '50 Pcs',
          margin_rp: 170,
          harga_dasar: 500,
          harga_crm: 500,
          harga_sales: 500,
        },
        {
          tier_id: 't-1000',
          min_qty: 1000,
          label: '1.000 Pcs',
          margin_rp: 210,
          harga_dasar: 540,
          harga_crm: 545,
          harga_sales: 550,
        },
      ],
    };

    const sim50 = calculateOrderSimulation({ unitPrice: 500, qty: 50, jasaScreenRp: 60000 });
    expect(sim50.subtotal).toBe(25000);
    expect(sim50.jasaScreenFee).toBe(60000);
    expect(sim50.total).toBe(85000);

    const sim1000 = calculateOrderSimulation({ unitPrice: 550, qty: 1000, jasaScreenRp: 60000 });
    expect(sim1000.jasaScreenFee).toBe(0);
    expect(sim1000.total).toBe(550000);

    const cetakUnder1000 = formatWhatsAppQuote(product, 'SALES', 50, {
      jasaScreenRp: 60000,
      mode: 'CETAK',
    });
    expect(cetakUnder1000).toContain('Subtotal Produk: Rp 25.000');
    expect(cetakUnder1000).toContain('Jasa Screen (< 1.000 Pcs): Rp 60.000');
    expect(cetakUnder1000).toContain('Estimasi Total: Rp 85.000');
    expect(cetakUnder1000).not.toContain('Barang Polos');

    const polosOnly50 = formatWhatsAppQuote(product, 'SALES', 50, {
      jasaScreenRp: 60000,
      mode: 'POLOS',
    });
    expect(polosOnly50).toContain('Harga Barang Polos: Rp 440 / Pcs');
    expect(polosOnly50).toContain('Estimasi Total: Rp 22.000');
    expect(polosOnly50).not.toContain('Jasa Screen');
    expect(polosOnly50).not.toContain('Min.');
  });

  it('parses Accurate Excel/CSV rows and matches by kode_barang or nama_produk', () => {
    const products: PricelistProduct[] = [
      {
        id: 'p-1',
        kode_barang: '100272',
        nama_produk: '10 oz Oval 8 gr BSM',
        category_id: 'c-1',
        category_name: 'CUP',
        satuan: 'Pcs',
        is_active: true,
        hpp_beli: 290,
        ongkir_override_rp: null,
        ongkir_efektif_rp: 40,
        hpp_efektif: 330,
        tiers: [],
      },
    ];

    const parsed = parseAccuratePurchaseRows(
      [
        {
          KODE_BARANG: '100272',
          NAMA_PRODUK: '10 oz Oval 8 gr BSM',
          HARGA_BELI: '310',
          NO_FAKTUR: 'FP-001',
          SUPPLIER: 'PT Sumber',
        },
      ],
      products
    );

    expect(parsed).toHaveLength(1);
    expect(parsed[0].matchedProduct?.id).toBe('p-1');
    expect(parsed[0].hpp_baru).toBe(310);
    expect(parsed[0].invoice_no).toBe('FP-001');
  });

  it('parses master product export rows with category, unit, and optional zero HPP', () => {
    const parsed = parseAccuratePurchaseRows(
      [
        {
          KODE_BARANG: '100555',
          NAMA_PRODUK: '16 oz Cup Accurate Baru',
          KATEGORI: 'CUP',
          SATUAN: 'Pcs',
          HARGA_BELI: 0,
        },
      ],
      [],
      { allowZeroHpp: true }
    );

    expect(parsed).toHaveLength(1);
    expect(parsed[0].kode_barang).toBe('100555');
    expect(parsed[0].category_name).toBe('CUP');
    expect(parsed[0].satuan).toBe('Pcs');
    expect(parsed[0].hpp_baru).toBe(0);
  });

  it('classifies and summarizes HPP changes for difference recap reports', () => {
    expect(classifyHppChange(0, 661)).toBe('NEW');
    expect(classifyHppChange(287, 295)).toBe('UP');
    expect(classifyHppChange(287, 262)).toBe('DOWN');
    expect(classifyHppChange(300, 300)).toBe('SAME');

    const summary = summarizeHppRequests([
      { product_id: 'p-1', hpp_lama: 287, hpp_baru: 295 },
      { product_id: 'p-1', hpp_lama: 287, hpp_baru: 262 },
      { product_id: 'p-2', hpp_lama: 0, hpp_baru: 661 },
      { product_id: 'p-3', hpp_lama: 480, hpp_baru: 488 },
    ]);

    expect(summary.totalRows).toBe(4);
    expect(summary.uniqueProducts).toBe(3);
    expect(summary.naikCount).toBe(2);
    expect(summary.turunCount).toBe(1);
    expect(summary.baruCount).toBe(1);
    expect(summary.maxNaikRp).toBe(8);
    expect(summary.maxTurunRp).toBe(25);
  });
});
