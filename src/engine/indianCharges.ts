import type { IndianChargeBreakdown, OrderSide, ProductType } from '../types/market';

/**
 * Computes realistic NSE Equity statutory & discount-brokerage charges in INR.
 * Rates reflect standard Indian discount broker structure (e.g., Zerodha / Upstox / Dhan):
 * - Equity Intraday (MIS): Brokerage min(₹20, 0.03%) per executed order; STT 0.025% on sell side;
 *   NSE Exchange Txn 0.00297%; SEBI ₹10/crore (0.0001%); Stamp Duty 0.003% on buy side; GST 18% on (Brokerage + Exchange + SEBI).
 * - Equity Delivery (CNC): Brokerage ₹0; STT 0.1% on both buy & sell;
 *   NSE Exchange Txn 0.00297%; SEBI 0.0001%; Stamp Duty 0.015% on buy side; GST 18% on (Brokerage + Exchange + SEBI).
 */
export function calculateIndianCharges(
  buyPrice: number,
  sellPrice: number,
  quantity: number,
  productType: ProductType,
  brokerageMode: 'discount_mis' | 'zero_brokerage' = 'discount_mis'
): IndianChargeBreakdown {
  const safeQty = Math.max(0, quantity);
  const buyValue = Math.max(0, buyPrice) * safeQty;
  const sellValue = Math.max(0, sellPrice) * safeQty;
  const turnover = buyValue + sellValue;

  if (safeQty === 0 || turnover === 0) {
    return {
      turnover: 0,
      brokerage: 0,
      stt: 0,
      exchangeTxn: 0,
      sebiCharges: 0,
      stampDuty: 0,
      gst: 0,
      totalCharges: 0,
      breakevenPoints: 0,
    };
  }

  let brokerage = 0;
  let stt = 0;
  let stampDuty = 0;

  if (productType === 'MIS') {
    if (brokerageMode === 'zero_brokerage') {
      brokerage = 0;
    } else {
      const buyBrok = buyValue > 0 ? Math.min(20, buyValue * 0.0003) : 0;
      const sellBrok = sellValue > 0 ? Math.min(20, sellValue * 0.0003) : 0;
      brokerage = buyBrok + sellBrok;
    }
    stt = sellValue * 0.00025;
    stampDuty = buyValue * 0.00003;
  } else {
    // Equity Delivery (CNC)
    brokerage = 0;
    stt = (buyValue + sellValue) * 0.001;
    stampDuty = buyValue * 0.00015;
  }

  const exchangeTxn = turnover * 0.0000297;
  const sebiCharges = turnover * 0.000001;
  const gst = (brokerage + exchangeTxn + sebiCharges) * 0.18;
  const totalCharges = brokerage + stt + exchangeTxn + sebiCharges + stampDuty + gst;
  const breakevenPoints = safeQty > 0 ? totalCharges / safeQty : 0;

  const r = (n: number) => Number(n.toFixed(2));
  return {
    turnover: r(turnover),
    brokerage: r(brokerage),
    stt: r(stt),
    exchangeTxn: r(exchangeTxn),
    sebiCharges: r(sebiCharges),
    stampDuty: r(stampDuty),
    gst: r(gst),
    totalCharges: r(totalCharges),
    breakevenPoints: Number(breakevenPoints.toFixed(3)),
  };
}

/**
 * Applies realistic market-order slippage in basis points against the trader.
 */
export function applySlippage(price: number, side: OrderSide, slippageBps: number, tickSize = 0.05): number {
  const factor = Math.max(0, slippageBps) / 10000;
  const raw = side === 'BUY' ? price * (1 + factor) : price * (1 - factor);
  const rounded = Math.round(raw / tickSize) * tickSize;
  return Number(Math.max(tickSize, rounded).toFixed(2));
}

export function formatInr(amount: number, showSign = false): string {
  const abs = Math.abs(amount);
  const formatted = new Intl.NumberFormat('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(abs);
  if (amount < 0) return `-₹${formatted}`;
  if (showSign && amount > 0) return `+₹${formatted}`;
  return `₹${formatted}`;
}
