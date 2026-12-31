import type {
  ProductStockProfile,
  PurchasingSettings,
  StockMoveType,
} from '../types/pricing';
import { formatNumber } from './pricing';

export const MOVE_TYPE_META: Record<
  StockMoveType,
  { label: string; badgeClass: string }
> = {
  SUPER_FAST: {
    label: 'Super Fast Moving',
    badgeClass: 'border-rose-200 bg-rose-50 text-rose-700',
  },
  FAST: {
    label: 'Fast Moving',
    badgeClass: 'border-sky-200 bg-sky-50 text-sky-700',
  },
  SLOW_MONTHLY: {
    label: 'Slow Moving Rutin Bulanan',
    badgeClass: 'border-violet-200 bg-violet-50 text-violet-700',
  },
  DEAD_STOCK: {
    label: 'Slow Moving Dead Stock',
    badgeClass: 'border-gray-200 bg-gray-100 text-gray-600',
  },
  UNSET: {
    label: 'Belum Diidentifikasi',
    badgeClass: 'border-gray-200 bg-gray-50 text-gray-500',
  },
};

export type StockActionKind = 'BUY' | 'TRANSFER' | 'SAFE' | 'UNMONITORED';

export interface StockStatusAnalysis {
  totalStock: number;
  totalMin: number;
  jogjaLow: boolean;
  smgLow: boolean;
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
 * Evaluates warehouse stocks vs configured thresholds for Jogja & Semarang
 * and classifies whether an item needs PO, Inter-Warehouse Transfer, or is Safe.
 */
export function analyzeStockProfile(item: ProductStockProfile): StockStatusAnalysis {
  const jogja = Number(item.jogja_stock ?? 0);
  const smg = Number(item.semarang_stock ?? 0);
  const totalStock = Number(item.total_stock ?? jogja + smg);
  const jogjaMin = Number(item.jogja_min_stock ?? 0);
  const smgMin = Number(item.semarang_min_stock ?? 0);
  const totalMin = jogjaMin + smgMin;

  const jogjaLow = jogjaMin > 0 && jogja <= jogjaMin;
  const smgLow = smgMin > 0 && smg <= smgMin;
  const jogjaSurplus = Math.max(0, jogja - jogjaMin);
  const smgSurplus = Math.max(0, smg - smgMin);

  const dailyOut = Number(item.avg_monthly_out ?? 0) / 30;
  const daysOfStockLeft = dailyOut > 0 ? Math.round((totalStock / dailyOut) * 10) / 10 : null;

  if (item.move_type === 'DEAD_STOCK') {
    return {
      totalStock,
      totalMin,
      jogjaLow,
      smgLow,
      jogjaSurplus,
      smgSurplus,
      action: 'UNMONITORED',
      label: 'Dead Stock (Hold)',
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
    const monthlyTarget = Number(item.avg_monthly_out ?? 0);
    const targetLevel = Math.max(totalMin * 1.5, monthlyTarget);
    const rawOrder = Math.max(500, targetLevel - totalStock);
    const step = rawOrder >= 2000 ? 500 : 100;
    const suggestedBuyQty = Math.ceil(rawOrder / step) * step;
    const isCritical = totalStock <= 0 || (jogjaMin > 0 && jogja <= 0) || (smgMin > 0 && smg <= 0);

    return {
      totalStock,
      totalMin,
      jogjaLow,
      smgLow,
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

/**
 * Dynamically calculates recommended movement classification & warehouse minimums
 * from cached Accurate movement rates using the user's current formula settings.
 */
export function computeFormulaRecommendation(
  item: ProductStockProfile,
  settings: PurchasingSettings
): {
  moveType: StockMoveType;
  jogjaMin: number;
  semarangMin: number;
} {
  const avgOut = Number(item.avg_monthly_out ?? 0);
  const activeMonths = Number(item.active_months_count ?? 0);
  const periodMonths = Number(item.period_months || settings.analysis_months || 6);
  const daysSince = item.days_since_last_out ?? periodMonths * 30;

  let moveType: StockMoveType = 'SLOW_MONTHLY';
  if (avgOut <= 0 || daysSince > settings.dead_stock_days) {
    moveType = 'DEAD_STOCK';
  } else if (
    avgOut >= settings.super_fast_monthly_min &&
    activeMonths >= Math.min(4, periodMonths)
  ) {
    moveType = 'SUPER_FAST';
  } else if (
    avgOut >= settings.fast_monthly_min &&
    activeMonths >= Math.min(3, periodMonths)
  ) {
    moveType = 'FAST';
  } else {
    moveType = 'SLOW_MONTHLY';
  }

  const roundStep = (val: number) => {
    if (val <= 0) return 0;
    const step = val >= 2000 ? 500 : 100;
    return Math.ceil(val / step) * step;
  };

  const jogjaMin =
    moveType === 'DEAD_STOCK'
      ? 0
      : roundStep((Number(item.jogja_out_monthly ?? 0) / 30) * settings.target_buffer_days);
  const semarangMin =
    moveType === 'DEAD_STOCK'
      ? 0
      : roundStep((Number(item.semarang_out_monthly ?? 0) / 30) * settings.target_buffer_days);

  return { moveType, jogjaMin, semarangMin };
}
