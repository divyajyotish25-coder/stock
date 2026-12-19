import React, { useMemo, useState } from 'react';
import { BookOpen, Calculator, Clock, ShieldAlert } from 'lucide-react';
import { calculateIndianCharges, formatInr } from '../engine/indianCharges';
import { STRATEGY_META } from '../engine/nseCatalog';
import type { ProductType, StrategyKey } from '../types/market';

export const MarketGuideView: React.FC = () => {
  const [calcProduct, setCalcProduct] = useState<ProductType>('MIS');
  const [buyPrice, setBuyPrice] = useState(1300);
  const [sellPrice, setSellPrice] = useState(1325);
  const [qty, setQty] = useState(50);

  const calc = useMemo(() => {
    const charges = calculateIndianCharges(buyPrice, sellPrice, qty, calcProduct);
    const grossPnl = (sellPrice - buyPrice) * qty;
    const netPnl = grossPnl - charges.totalCharges;
    return { charges, grossPnl, netPnl };
  }, [buyPrice, sellPrice, qty, calcProduct]);

  return (
    <div className="space-y-6">
      {/* Intro & NSE Essentials */}
      <section className="bg-[#111824] border border-[#222D40] rounded-lg p-5 space-y-4">
        <div className="flex items-center gap-2">
          <BookOpen className="w-5 h-5 text-emerald-400" aria-hidden="true" />
          <h1 className="text-lg font-semibold text-white">Indian Share Market Beginner Guide & Research</h1>
        </div>
        <p className="text-sm text-slate-300 leading-relaxed max-w-4xl">
          New to the Indian stock market (NSE / BSE)? Before risking real money, understand how NSE sessions work, why Indian brokerage & STT taxes matter on every trade, and how our bot’s 8 famous technical indicators protect capital.
        </p>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2 border-t border-[#1D2738]">
          <div className="bg-[#0B0F17] border border-[#222D40] rounded-md p-4 space-y-2">
            <div className="flex items-center gap-2 text-sm font-semibold text-white">
              <Clock className="w-4 h-4 text-emerald-400" aria-hidden="true" />
              NSE Market Timings (IST)
            </div>
            <ul className="text-xs text-slate-300 space-y-1.5 leading-relaxed">
              <li><strong className="text-white">9:00 – 9:08 AM:</strong> Pre-open order collection (opening price discovery).</li>
              <li><strong className="text-white">9:15 – 9:30 AM:</strong> Opening Range (high volatility — used for ORB levels).</li>
              <li><strong className="text-white">9:15 AM – 3:30 PM:</strong> Normal live NSE equity session.</li>
              <li><strong className="text-white">3:15 – 3:20 PM:</strong> Broker Auto Square-Off window for Intraday (MIS).</li>
            </ul>
          </div>

          <div className="bg-[#0B0F17] border border-[#222D40] rounded-md p-4 space-y-2">
            <div className="text-sm font-semibold text-white">Intraday (MIS) vs Delivery (CNC)</div>
            <ul className="text-xs text-slate-300 space-y-1.5 leading-relaxed">
              <li><strong className="text-white">MIS (Intraday):</strong> Buy & sell within the same day. Up to 5x margin, allows short-selling, flat ₹20/order max brokerage, low 0.025% sell-side STT.</li>
              <li><strong className="text-white">CNC (Delivery / Swing):</strong> Hold shares overnight in your Demat account. 1x cash only (no short-selling), ₹0 brokerage at discount brokers, 0.1% STT on both legs.</li>
            </ul>
          </div>

          <div className="bg-[#0B0F17] border border-[#222D40] rounded-md p-4 space-y-2">
            <div className="flex items-center gap-2 text-sm font-semibold text-white">
              <ShieldAlert className="w-4 h-4 text-amber-400" aria-hidden="true" />
              Golden Rules to Reduce Loss
            </div>
            <ul className="text-xs text-slate-300 space-y-1.5 leading-relaxed">
              <li><strong className="text-white">1% Risk Rule:</strong> Never lose more than 0.75%–1% of capital on a single trade.</li>
              <li><strong className="text-white">Always Use Stop-Loss:</strong> Let ATR math set your exit before entering.</li>
              <li><strong className="text-white">Avoid F&O Early:</strong> SEBI data shows 90%+ retail F&O traders lose money; master liquid NSE equity cash first.</li>
            </ul>
          </div>
        </div>
      </section>

      {/* Interactive Indian Charges & Breakeven Calculator */}
      <section className="bg-[#111824] border border-[#222D40] rounded-lg p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Calculator className="w-4 h-4 text-emerald-400" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-white">Interactive NSE Charges & Breakeven Calculator</h2>
          </div>
          <div className="flex items-center gap-1 p-1 bg-[#0B0F17] border border-[#222D40] rounded-md">
            <button
              type="button"
              onClick={() => setCalcProduct('MIS')}
              className={`px-3 py-1 text-xs font-medium rounded whitespace-nowrap ${
                calcProduct === 'MIS' ? 'bg-emerald-600 text-white' : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              Equity Intraday (MIS)
            </button>
            <button
              type="button"
              onClick={() => setCalcProduct('CNC')}
              className={`px-3 py-1 text-xs font-medium rounded whitespace-nowrap ${
                calcProduct === 'CNC' ? 'bg-emerald-600 text-white' : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              Equity Delivery (CNC)
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          <div className="lg:col-span-5 grid grid-cols-3 gap-3">
            <label className="space-y-1">
              <span className="text-xs text-slate-400">Buy Price (₹)</span>
              <input
                type="number"
                min={1}
                step={0.5}
                value={buyPrice}
                onChange={(e) => setBuyPrice(Math.max(1, Number(e.target.value) || 1))}
                className="w-full bg-[#0B0F17] border border-[#222D40] rounded px-3 py-2 text-sm font-mono tabular-nums text-white"
              />
            </label>
            <label className="space-y-1">
              <span className="text-xs text-slate-400">Sell Price (₹)</span>
              <input
                type="number"
                min={1}
                step={0.5}
                value={sellPrice}
                onChange={(e) => setSellPrice(Math.max(1, Number(e.target.value) || 1))}
                className="w-full bg-[#0B0F17] border border-[#222D40] rounded px-3 py-2 text-sm font-mono tabular-nums text-white"
              />
            </label>
            <label className="space-y-1">
              <span className="text-xs text-slate-400">Quantity</span>
              <input
                type="number"
                min={1}
                step={1}
                value={qty}
                onChange={(e) => setQty(Math.max(1, Math.round(Number(e.target.value) || 1)))}
                className="w-full bg-[#0B0F17] border border-[#222D40] rounded px-3 py-2 text-sm font-mono tabular-nums text-white"
              />
            </label>
          </div>

          <div className="lg:col-span-7 grid grid-cols-2 sm:grid-cols-4 gap-3 bg-[#0B0F17] border border-[#222D40] rounded-md p-4 font-mono tabular-nums text-xs">
            <div>
              <div className="text-slate-400 font-sans">Gross P&L</div>
              <div className={`text-sm font-semibold mt-0.5 ${calc.grossPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                {formatInr(calc.grossPnl, true)}
              </div>
            </div>
            <div>
              <div className="text-slate-400 font-sans">Total Charges</div>
              <div className="text-sm font-semibold text-amber-300 mt-0.5">{formatInr(calc.charges.totalCharges)}</div>
            </div>
            <div>
              <div className="text-slate-400 font-sans">Points to Breakeven</div>
              <div className="text-sm font-semibold text-slate-100 mt-0.5">₹{calc.charges.breakevenPoints.toFixed(2)}</div>
            </div>
            <div>
              <div className="text-slate-400 font-sans">Net Profit / Loss</div>
              <div className={`text-sm font-bold mt-0.5 ${calc.netPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                {formatInr(calc.netPnl, true)}
              </div>
            </div>
            <div className="col-span-2 sm:col-span-4 pt-2 border-t border-[#1D2738] flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-400">
              <span>Brokerage: ₹{calc.charges.brokerage.toFixed(2)}</span>
              <span>STT: ₹{calc.charges.stt.toFixed(2)}</span>
              <span>NSE Txn: ₹{calc.charges.exchangeTxn.toFixed(2)}</span>
              <span>GST (18%): ₹{calc.charges.gst.toFixed(2)}</span>
              <span>Stamp: ₹{calc.charges.stampDuty.toFixed(2)}</span>
              <span>SEBI: ₹{calc.charges.sebiCharges.toFixed(2)}</span>
            </div>
          </div>
        </div>
      </section>

      {/* Complete Glossary of All 8 Built-In Techniques */}
      <section className="bg-[#111824] border border-[#222D40] rounded-lg p-5 space-y-4">
        <h2 className="text-sm font-semibold text-white">Famous Indian Market Techniques Built Into This Bot</h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {(Object.keys(STRATEGY_META) as StrategyKey[]).map((key) => {
            const item = STRATEGY_META[key];
            return (
              <div key={key} className="bg-[#0B0F17] border border-[#222D40] rounded-md p-4 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-slate-100">{item.label}</span>
                  <span className="text-xs text-slate-500">{item.category}</span>
                </div>
                <p className="text-xs text-slate-300 leading-relaxed">{item.beginnerExplainer}</p>
                <p className="text-[11px] text-emerald-400/90">Ideal usage: {item.bestFor}</p>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
};
