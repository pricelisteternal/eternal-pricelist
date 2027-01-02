import type {
  BufferMode,
  MinStockBasis,
  ProductStockProfile,
  PurchasingSettings,
  StockMoveType,
} from '../types/pricing';
import { formatNumber } from './pricing';

export const MOVE_TYPE_META: Record<
  StockMoveType,
  { label: string; shortLabel: string; badgeClass: string }
> = {
  SUPER_FAST: {
    label: 'Super Fast Moving',
    shortLabel: 'Super Fast',
    badgeClass: 'border-rose-200 bg-rose-50 text-rose-700',
  },
  FAST: {
    label: 'Fast Moving',
    shortLabel: 'Fast Moving',
    badgeClass: 'border-orange-200 bg-orange-50 text-orange-700',
  },
  MEDIUM: {
    label: 'Medium Moving',
    shortLabel: 'Medium',
    badgeClass: 'border-sky-200 bg-sky-50 text-sky-700',
  },
  SLOW_MONTHLY: {
    label: 'Slow - Rutin Tiap Bulan',
    shortLabel: 'Slow Rutin',
    badgeClass: 'border-violet-200 bg-violet-50 text-violet-700',
  },
  SLOW_SEASONAL: {
    label: 'Slow - Kadang / Musiman',
    shortLabel: 'Slow Musiman',
    badgeClass: 'border-amber-200 bg-amber-50 text-amber-800',
  },
  SLOW_RARE: {
    label: 'Slow - Jarang Sekali',
    shortLabel: 'Slow Jarang',
    badgeClass: 'border-slate-200 bg-slate-100 text-slate-700',
  },
  DEAD_STOCK: {
    label: 'Stagnan / Dead Stock',
    shortLabel: 'Stagnan / Dead',
    badgeClass: 'border-gray-200 bg-gray-100 text-gray-600',
  },
  UNSET: {
    label: 'Belum Diidentifikasi',
    shortLabel: 'Belum Diset',
    badgeClass: 'border-gray-200 bg-gray-50 text-gray-500',
  },
};

export const ORDERED_MOVE_TYPES: StockMoveType[] = [
  'SUPER_FAST',
  'FAST',
  'MEDIUM',
  'SLOW_MONTHLY',
  'SLOW_SEASONAL',
  'SLOW_RARE',
  'DEAD_STOCK',
  'UNSET',
];

export function isCustomPrintingCategory(categoryName: string | null | undefined): boolean {
  return String(categoryName ?? '')
    .trim()
    .toUpperCase()
    .includes('PRINTING');
}

export type StockActionKind = 'BUY' | 'TRANSFER' | 'SAFE' | 'UNMONITORED';

export interface StockStatusAnalysis {
  totalStock: number;
  totalMin: number;
  jogjaLow: boolean;
  smgLow: boolean;
  jogjaNegative: boolean;
  smgNegative: boolean;
  totalNegative: boolean;
  hasNegativeStock: boolean;
  negativeNote: string | null;
  jogjaSurplus: number;
  smgSurplus: number;
  action: StockActionKind;
  label: string;
  transferNote: string | null;
  transferFrom: string | null;
  transferTo: string | null;
  transferQty: number;
  remainingSurplus: number;
  suggestedBuyQty: number;
  daysOfStockLeft: number | null;
}

/**
 * Evaluates warehouse stocks vs configured thresholds for Jogja & Semarang,
 * detects negative warehouse stock, and classifies PO / Inter-Warehouse Transfer / Safe.
 */
export function analyzeStockProfile(item: ProductStockProfile): StockStatusAnalysis {
  const jogja = Number(item.jogja_stock ?? 0);
  const smg = Number(item.semarang_stock ?? 0);
  const totalStock = Number(item.total_stock ?? jogja + smg);
  const avail = Number(item.available_to_sell ?? totalStock);
  const jogjaMin = Number(item.jogja_min_stock ?? 0);
  const smgMin = Number(item.semarang_min_stock ?? 0);
  const totalMin = jogjaMin + smgMin;

  const jogjaLow = jogjaMin > 0 && jogja <= jogjaMin;
  const smgLow = smgMin > 0 && smg <= smgMin;
  const jogjaNegative = jogja < 0;
  const smgNegative = smg < 0;
  const totalNegative = totalStock < 0 || avail < 0;
  const hasNegativeStock = jogjaNegative || smgNegative || totalNegative;

  const negParts: string[] = [];
  if (jogjaNegative) negParts.push(`Jogja ${formatNumber(jogja)}`);
  if (smgNegative) negParts.push(`Semarang ${formatNumber(smg)}`);
  if (!jogjaNegative && !smgNegative && avail < 0) {
    negParts.push(`Dapat Dijual ${formatNumber(avail)}`);
  }
  const negativeNote =
    negParts.length > 0 ? `Stok Minus: ${negParts.join(' · ')} ${item.satuan || 'Pcs'}` : null;

  const jogjaSurplus = Math.max(0, jogja - jogjaMin);
  const smgSurplus = Math.max(0, smg - smgMin);

  const refMonthlyRate = Math.max(
    Number(item.avg_monthly_out ?? 0),
    Number(item.last_month_out ?? 0)
  );
  const dailyOut = refMonthlyRate / 30;
  const daysOfStockLeft = dailyOut > 0 ? Math.round((totalStock / dailyOut) * 10) / 10 : null;

  if (item.move_type === 'DEAD_STOCK') {
    return {
      totalStock,
      totalMin,
      jogjaLow,
      smgLow,
      jogjaNegative,
      smgNegative,
      totalNegative,
      hasNegativeStock,
      negativeNote,
      jogjaSurplus,
      smgSurplus,
      action: 'UNMONITORED',
      label: 'Stagnan / Dead Stock (Hold)',
      transferNote: null,
      transferFrom: null,
      transferTo: null,
      transferQty: 0,
      remainingSurplus: 0,
      suggestedBuyQty: 0,
      daysOfStockLeft,
    };
  }

  if (totalMin <= 0) {
    return {
      totalStock,
      totalMin,
      jogjaLow: false,
      smgLow: false,
      jogjaNegative,
      smgNegative,
      totalNegative,
      hasNegativeStock,
      negativeNote,
      jogjaSurplus: 0,
      smgSurplus: 0,
      action: 'UNMONITORED',
      label: 'Belum Dipantau',
      transferNote: null,
      transferFrom: null,
      transferTo: null,
      transferQty: 0,
      remainingSurplus: 0,
      suggestedBuyQty: 0,
      daysOfStockLeft,
    };
  }

  if (jogjaLow && !smgLow && smgSurplus >= 500) {
    const deficit = Math.max(0, jogjaMin - jogja);
    const canMove = Math.min(smgSurplus, Math.max(deficit, Math.round(smgSurplus * 0.6)));
    return {
      totalStock,
      totalMin,
      jogjaLow,
      smgLow,
      jogjaNegative,
      smgNegative,
      totalNegative,
      hasNegativeStock,
      negativeNote,
      jogjaSurplus,
      smgSurplus,
      action: 'TRANSFER',
      label: 'Bisa Transfer Cabang',
      transferNote: `Semarang → Jogja (${formatNumber(canMove)} ${item.satuan || 'Pcs'})`,
      transferFrom: 'Gudang Semarang',
      transferTo: 'Gudang Yogyakarta',
      transferQty: canMove,
      remainingSurplus: Math.max(0, smgSurplus - canMove),
      suggestedBuyQty: 0,
      daysOfStockLeft,
    };
  }

  if (smgLow && !jogjaLow && jogjaSurplus >= 500) {
    const deficit = Math.max(0, smgMin - smg);
    const canMove = Math.min(jogjaSurplus, Math.max(deficit, Math.round(jogjaSurplus * 0.6)));
    return {
      totalStock,
      totalMin,
      jogjaLow,
      smgLow,
      jogjaNegative,
      smgNegative,
      totalNegative,
      hasNegativeStock,
      negativeNote,
      jogjaSurplus,
      smgSurplus,
      action: 'TRANSFER',
      label: 'Bisa Transfer Cabang',
      transferNote: `Jogja → Semarang (${formatNumber(canMove)} ${item.satuan || 'Pcs'})`,
      transferFrom: 'Gudang Yogyakarta',
      transferTo: 'Gudang Semarang',
      transferQty: canMove,
      remainingSurplus: Math.max(0, jogjaSurplus - canMove),
      suggestedBuyQty: 0,
      daysOfStockLeft,
    };
  }

  if (jogjaLow || smgLow || totalStock <= totalMin) {
    const targetLevel = Math.max(totalMin * 1.5, refMonthlyRate);
    const rawOrder = Math.max(500, targetLevel - totalStock);
    const step = rawOrder >= 2000 ? 500 : 100;
    const suggestedBuyQty = Math.ceil(rawOrder / step) * step;
    const isCritical = totalStock <= 0 || (jogjaMin > 0 && jogja <= 0) || (smgMin > 0 && smg <= 0);

    return {
      totalStock,
      totalMin,
      jogjaLow,
      smgLow,
      jogjaNegative,
      smgNegative,
      totalNegative,
      hasNegativeStock,
      negativeNote,
      jogjaSurplus,
      smgSurplus,
      action: 'BUY',
      label: isCritical ? 'Kritis • Wajib Beli' : 'Menipis • Perlu Beli',
      transferNote: null,
      transferFrom: null,
      transferTo: null,
      transferQty: 0,
      remainingSurplus: 0,
      suggestedBuyQty,
      daysOfStockLeft,
    };
  }

  return {
    totalStock,
    totalMin,
    jogjaLow,
    smgLow,
    jogjaNegative,
    smgNegative,
    totalNegative,
    hasNegativeStock,
    negativeNote,
    jogjaSurplus,
    smgSurplus,
    action: 'SAFE',
    label: 'Stok Aman',
    transferNote: null,
    transferFrom: null,
    transferTo: null,
    transferQty: 0,
    remainingSurplus: 0,
    suggestedBuyQty: 0,
    daysOfStockLeft,
  };
}

export interface FormulaRecommendation {
  moveType: StockMoveType;
  maxRate: number;
  printingExcluded: boolean;
  effectiveBufferDays: number;
  jogjaMin: number;
  semarangMin: number;
  jogjaMinFromAvg: number;
  smgMinFromAvg: number;
  jogjaMinFromMax: number;
  smgMinFromMax: number;
  jogjaMinFromBlended: number;
  smgMinFromBlended: number;
}

function roundBufferStep(val: number): number {
  if (val <= 0) return 0;
  const step = val >= 2000 ? 500 : 100;
  return Math.ceil(val / step) * step;
}

function pickBasisRate(avgRate: number, lastRate: number, basis: MinStockBasis): number {
  if (basis === 'AVG_ONLY') return avgRate;
  if (basis === 'BLENDED') return lastRate > avgRate ? (avgRate + lastRate) / 2 : avgRate;
  return Math.max(avgRate, lastRate);
}

/**
 * Resolves effective safety buffer days by speed class & category:
 * Custom Printing & Dead/Seasonal/Rare return 0 so they never raise false PO alerts.
 */
export function resolveEffectiveBufferDays(
  moveType: StockMoveType,
  isPrinting: boolean,
  settings: PurchasingSettings
): number {
  if (
    isPrinting ||
    moveType === 'DEAD_STOCK' ||
    moveType === 'SLOW_SEASONAL' ||
    moveType === 'SLOW_RARE' ||
    moveType === 'UNSET'
  ) {
    return 0;
  }
  const baseBuffer = Math.max(1, Number(settings.target_buffer_days ?? 15));
  const bufferMode: BufferMode = settings.buffer_mode ?? 'TIERED';
  if (bufferMode === 'UNIFORM') {
    return baseBuffer;
  }
  if (moveType === 'SUPER_FAST') return Math.max(baseBuffer, 21);
  if (moveType === 'FAST') return baseBuffer;
  if (moveType === 'MEDIUM') return Math.max(7, Math.min(baseBuffer, 14));
  if (moveType === 'SLOW_MONTHLY') return Math.max(7, Math.round(baseBuffer * 0.67));
  return 0;
}

/**
 * Computes 7-tier movement classification via MAX(Avg N Months, Last Full Month)
 * and calculates suggested Jogja/Semarang minimum stock across all 3 basis modes.
 */
export function computeFormulaRecommendation(
  item: ProductStockProfile,
  settings: PurchasingSettings
): FormulaRecommendation {
  const avgOut = Number(item.avg_monthly_out ?? 0);
  const lastOut = Number(item.last_month_out ?? 0);
  const netOut = Number(item.net_out_period ?? 0);
  const activeMonths = Number(item.active_months_count ?? 0);
  const maxRate = Math.max(avgOut, lastOut);

  const superFastMin = Number(settings.super_fast_monthly_min ?? 70000);
  const fastMin = Number(settings.fast_monthly_min ?? 30000);
  const mediumMin = Number(settings.medium_monthly_min ?? 20000);
  const slowRutinMin = Math.max(1, Number(settings.slow_rutin_min_months ?? 4));

  let moveType: StockMoveType;
  if (netOut <= 0 && avgOut <= 0 && lastOut <= 0) {
    moveType = 'DEAD_STOCK';
  } else if (maxRate >= superFastMin) {
    moveType = 'SUPER_FAST';
  } else if (maxRate >= fastMin) {
    moveType = 'FAST';
  } else if (maxRate >= mediumMin) {
    moveType = 'MEDIUM';
  } else if (activeMonths >= slowRutinMin) {
    moveType = 'SLOW_MONTHLY';
  } else if (activeMonths >= 2) {
    moveType = 'SLOW_SEASONAL';
  } else if (activeMonths >= 1) {
    moveType = 'SLOW_RARE';
  } else {
    moveType = 'DEAD_STOCK';
  }

  const printingExcluded = isCustomPrintingCategory(item.category_name);
  const effectiveBufferDays = resolveEffectiveBufferDays(moveType, printingExcluded, settings);
  const jAvg = Number(item.jogja_out_monthly ?? 0);
  const sAvg = Number(item.semarang_out_monthly ?? 0);
  const jLast = Number(item.last_month_jogja_out ?? 0);
  const sLast = Number(item.last_month_semarang_out ?? 0);

  const calcMin = (basis: MinStockBasis, branchAvg: number, branchLast: number) => {
    if (effectiveBufferDays <= 0) return 0;
    const rate = pickBasisRate(branchAvg, branchLast, basis);
    return roundBufferStep((rate / 30) * effectiveBufferDays);
  };

  const jogjaMinFromAvg = calcMin('AVG_ONLY', jAvg, jLast);
  const smgMinFromAvg = calcMin('AVG_ONLY', sAvg, sLast);
  const jogjaMinFromMax = calcMin('MAX_AVG_LAST', jAvg, jLast);
  const smgMinFromMax = calcMin('MAX_AVG_LAST', sAvg, sLast);
  const jogjaMinFromBlended = calcMin('BLENDED', jAvg, jLast);
  const smgMinFromBlended = calcMin('BLENDED', sAvg, sLast);

  const activeBasis: MinStockBasis = settings.min_stock_basis ?? 'MAX_AVG_LAST';
  const jogjaMin =
    activeBasis === 'AVG_ONLY'
      ? jogjaMinFromAvg
      : activeBasis === 'BLENDED'
        ? jogjaMinFromBlended
        : jogjaMinFromMax;
  const semarangMin =
    activeBasis === 'AVG_ONLY'
      ? smgMinFromAvg
      : activeBasis === 'BLENDED'
        ? smgMinFromBlended
        : smgMinFromMax;

  return {
    moveType,
    maxRate,
    printingExcluded,
    effectiveBufferDays,
    jogjaMin,
    semarangMin,
    jogjaMinFromAvg,
    smgMinFromAvg,
    jogjaMinFromMax,
    smgMinFromMax,
    jogjaMinFromBlended,
    smgMinFromBlended,
  };
}
