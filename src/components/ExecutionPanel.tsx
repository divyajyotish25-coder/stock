import React, { useMemo, useState } from 'react';
import { Shield, TrendingDown, TrendingUp } from 'lucide-react';
import { calculateIndianCharges, formatInr } from '../engine/indianCharges';
import { formatInstrumentPrice } from '../engine/nseCatalog';
import { computePositionPlan } from '../engine/strategyEngine';
import type {
  EnsembleDecision,
  NseInstrument,
  OrderSide,
  RiskConfig,
} from '../types/market';

interface ExecutionPanelProps {
  instrument: NseInstrument;
  currentPrice: number;
  atr: number;
  equity: number;
  cashBalance: number;
  realizedPnl: number;
  unrealizedPnl: number;
  totalCharges: number;
  startingCapital: number;
  decision: EnsembleDecision | null;
  risk: RiskConfig;
  botRunning: boolean;
  dailyLossTripped: boolean;
  onExecuteManualOrder: (side: OrderSide, customQty?: number) => void;
}

export const ExecutionPanel: React.FC<ExecutionPanelProps> = ({
  instrument,
  currentPrice,
  atr,
  equity,
  cashBalance,
  realizedPnl,
  unrealizedPnl,
  totalCharges,
  startingCapital,
  decision,
  risk,
  botRunning,
  dailyLossTripped,
  onExecuteManualOrder,
}) => {
  const [orderSide, setOrderSide] = useState<OrderSide>('BUY');
  const [customQty, setCustomQty] = useState<string>('');

  const autoPlan = useMemo(
    () =>
      computePositionPlan({
        equity,
        entryPrice: currentPrice || instrument.basePrice,
        side: orderSide,
        atr: atr || currentPrice * 0.006,
        risk,
        tickSize: instrument.tickSize,
      }),
    [equity, currentPrice, instrument.basePrice, instrument.tickSize, orderSide, atr, risk]
  );

  const effectiveQty = customQty.trim() !== '' && Number(customQty) > 0 ? Math.round(Number(customQty)) : autoPlan.quantity;

  const estCharges = useMemo(() => {
    const p = currentPrice || instrument.basePrice;
    return calculateIndianCharges(p, p, effectiveQty, risk.productType, risk.brokerageMode).totalCharges;
  }, [currentPrice, instrument.basePrice, effectiveQty, risk.productType, risk.brokerageMode]);

  const totalPnl = realizedPnl + unrealizedPnl;
  const totalRoi = startingCapital > 0 ? (totalPnl / startingCapital) * 100 : 0;

  return (
    <aside
      aria-label="Paper Portfolio and Order Execution"
      className="w-full lg:w-[336px] shrink-0 space-y-4"
    >
      {/* Paper Account Equity Card */}
      <section className="bg-[#111824] border border-[#222D40] rounded-lg p-4 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-white">Paper Equity (INR)</h2>
          <span className="text-xs text-slate-400">
            {risk.productType} · {risk.tradingMode}
          </span>
        </div>

        <div className="flex items-baseline justify-between gap-2 font-mono tabular-nums">
          <div className="text-2xl font-bold text-white" data-testid="paper-equity-value">
            {formatInr(equity)}
          </div>
          <div className={`text-xs font-semibold ${totalPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
            {formatInr(totalPnl, true)} ({totalRoi >= 0 ? '+' : ''}
            {totalRoi.toFixed(2)}%)
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3 pt-2 border-t border-[#1D2738] text-xs font-mono tabular-nums">
          <div>
            <div className="text-slate-400 font-sans">Available Cash</div>
            <div className="text-slate-100 font-semibold mt-0.5">{formatInr(cashBalance)}</div>
          </div>
          <div>
            <div className="text-slate-400 font-sans">Unrealized P&L</div>
            <div className={`font-semibold mt-0.5 ${unrealizedPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
              {formatInr(unrealizedPnl, true)}
            </div>
          </div>
          <div>
            <div className="text-slate-400 font-sans">Realized P&L</div>
            <div className={`font-semibold mt-0.5 ${realizedPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
              {formatInr(realizedPnl, true)}
            </div>
          </div>
          <div>
            <div className="text-slate-400 font-sans">NSE Charges Paid</div>
            <div className="text-amber-300 font-semibold mt-0.5">{formatInr(totalCharges)}</div>
          </div>
        </div>

        {dailyLossTripped && (
          <div className="bg-rose-950/50 border border-rose-800/70 rounded p-2.5 text-xs text-rose-200 flex items-start gap-2">
            <Shield className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" aria-hidden="true" />
            <span>
              Daily Max Loss ({risk.maxDailyLossPct}%) kill-switch triggered. Auto-Bot entries paused to protect capital.
            </span>
          </div>
        )}
      </section>

      {/* Live Multi-Strategy Signal Decision */}
      <section className="bg-[#111824] border border-[#222D40] rounded-lg p-4 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-white">Live Ensemble Signal</h2>
          <span className="text-xs text-slate-400">
            {botRunning ? 'Auto-Trading Active' : 'Monitoring Only'}
          </span>
        </div>

        {decision ? (
          <>
            <div className="flex items-center justify-between bg-[#0B0F17] border border-[#222D40] rounded-md px-3 py-2.5">
              <div className="flex items-center gap-2">
                {decision.action === 'BUY' ? (
                  <TrendingUp className="w-4 h-4 text-emerald-400" aria-hidden="true" />
                ) : decision.action === 'SELL' ? (
                  <TrendingDown className="w-4 h-4 text-rose-400" aria-hidden="true" />
                ) : (
                  <Shield className="w-4 h-4 text-slate-400" aria-hidden="true" />
                )}
                <span
                  className={`text-sm font-bold font-mono ${
                    decision.action === 'BUY'
                      ? 'text-emerald-400'
                      : decision.action === 'SELL'
                        ? 'text-rose-400'
                        : 'text-slate-200'
                  }`}
                >
                  {decision.action}
                </span>
                <span className="text-xs text-slate-400">· {decision.regime}</span>
              </div>
              <div className="text-xs font-mono tabular-nums text-slate-200">
                Confidence: <strong>{decision.confidence}%</strong>
              </div>
            </div>

            <p className="text-xs text-slate-300 leading-relaxed">{decision.plainSummary}</p>

            <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 pt-2 border-t border-[#1D2738] text-[11px]">
              {decision.details.map((d) => (
                <div key={d.key} className="flex items-center justify-between gap-1" title={d.reason}>
                  <span className="text-slate-400 truncate">{d.label}</span>
                  <span
                    className={`font-mono font-semibold ${
                      d.weight === 0
                        ? 'text-slate-600'
                        : d.vote > 0
                          ? 'text-emerald-400'
                          : d.vote < 0
                            ? 'text-rose-400'
                            : 'text-slate-500'
                    }`}
                  >
                    {d.weight === 0 ? 'OFF' : d.vote > 0 ? 'BUY' : d.vote < 0 ? 'SELL' : 'NEUTRAL'}
                  </span>
                </div>
              ))}
            </div>
          </>
        ) : (
          <div className="text-xs text-slate-400 py-3">Computing NSE indicators...</div>
        )}
      </section>

      {/* Instant Paper Order Ticket (With Automatic ATR SL & Target) */}
      <section className="bg-[#111824] border border-[#222D40] rounded-lg p-4 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-white">Paper Order Ticket</h2>
          <span className="text-xs font-mono text-slate-400">{instrument.shortName}</span>
        </div>

        <div className="grid grid-cols-2 gap-1.5 p-1 bg-[#0B0F17] border border-[#222D40] rounded-md">
          <button
            type="button"
            onClick={() => setOrderSide('BUY')}
            className={`py-1.5 text-xs font-semibold rounded transition-colors ${
              orderSide === 'BUY' ? 'bg-emerald-600 text-white' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            BUY (Long)
          </button>
          <button
            type="button"
            disabled={risk.productType === 'CNC'}
            onClick={() => setOrderSide('SELL')}
            className={`py-1.5 text-xs font-semibold rounded transition-colors disabled:opacity-40 ${
              orderSide === 'SELL' ? 'bg-rose-600 text-white' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            SELL (Short MIS)
          </button>
        </div>

        <div className="space-y-2 text-xs">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="manual-qty-input" className="text-slate-400">
              Quantity (Auto-sized: {autoPlan.quantity})
            </label>
            <input
              id="manual-qty-input"
              type="number"
              min={1}
              max={10000}
              placeholder={String(autoPlan.quantity)}
              value={customQty}
              onChange={(e) => setCustomQty(e.target.value)}
              className="w-24 bg-[#0B0F17] border border-[#222D40] rounded px-2.5 py-1 text-right font-mono tabular-nums text-white focus:outline-none focus:border-emerald-500"
            />
          </div>

          <div className="grid grid-cols-2 gap-2 bg-[#0B0F17] border border-[#222D40] rounded p-2.5 font-mono tabular-nums text-[11px]">
            <div>
              <span className="text-slate-500 font-sans block">ATR Stop-Loss</span>
              <span className="text-rose-400 font-semibold">{formatInstrumentPrice(autoPlan.stopLoss, instrument)}</span>
            </div>
            <div>
              <span className="text-slate-500 font-sans block">Target (1:{risk.takeProfitRr})</span>
              <span className="text-emerald-400 font-semibold">{formatInstrumentPrice(autoPlan.targetPrice, instrument)}</span>
            </div>
            <div>
              <span className="text-slate-500 font-sans block">Max Risk ({risk.riskPerTradePct}%)</span>
              <span className="text-slate-200">{formatInr(autoPlan.riskAmount)}</span>
            </div>
            <div>
              <span className="text-slate-500 font-sans block">
                {risk.brokerageMode === 'zero_brokerage' ? 'Est. Taxes (₹0 Brok)' : 'Est. NSE Charges'}
              </span>
              <span className="text-amber-300">₹{estCharges.toFixed(2)}</span>
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={() => onExecuteManualOrder(orderSide, effectiveQty)}
          disabled={currentPrice <= 0}
          className={`w-full py-2.5 px-4 text-xs font-semibold rounded-md text-white transition-colors disabled:opacity-50 ${
            orderSide === 'BUY'
              ? 'bg-emerald-600 hover:bg-emerald-500'
              : 'bg-rose-600 hover:bg-rose-500'
          }`}
        >
          Place Paper {orderSide} · {effectiveQty} {instrument.shortName}
        </button>

        <p className="text-[11px] text-slate-400 leading-relaxed">
          {instrument.beginnerNote}
        </p>
      </section>
    </aside>
  );
};
