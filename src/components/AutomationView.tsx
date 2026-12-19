import React from 'react';
import { ShieldCheck, Sliders, AlertTriangle, ExternalLink } from 'lucide-react';
import { calculateIndianCharges } from '../engine/indianCharges';
import { STRATEGY_META } from '../engine/nseCatalog';
import { PRESET_CONFIGS } from '../engine/strategyEngine';
import type {
  RiskConfig,
  StrategyEnabledMap,
  StrategyKey,
  StrategyWeights,
} from '../types/market';

interface AutomationViewProps {
  risk: RiskConfig;
  weights: StrategyWeights;
  enabled: StrategyEnabledMap;
  onChangeRisk: (next: RiskConfig) => void;
  onChangeWeight: (key: StrategyKey, value: number) => void;
  onToggleStrategy: (key: StrategyKey) => void;
  onApplyPreset: (presetKey: keyof typeof PRESET_CONFIGS) => void;
}

const STRATEGY_KEYS: StrategyKey[] = [
  'orb',
  'vwap',
  'supertrend',
  'emaCross',
  'rsi',
  'macd',
  'bollinger',
  'cpr',
];

export const AutomationView: React.FC<AutomationViewProps> = ({
  risk,
  weights,
  enabled,
  onChangeRisk,
  onChangeWeight,
  onToggleStrategy,
  onApplyPreset,
}) => {
  const updateField = <K extends keyof RiskConfig>(field: K, value: RiskConfig[K]) => {
    onChangeRisk({ ...risk, [field]: value });
  };

  return (
    <div className="space-y-6">
      {/* Header & Presets */}
      <div className="bg-[#111824] border border-[#222D40] rounded-lg p-5 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
          <div>
            <h1 className="text-lg font-semibold text-white">Automation & Risk Engine</h1>
            <p className="text-sm text-slate-400 mt-0.5">
              Configure NSE intraday (MIS) or swing delivery (CNC) rules, indicator weights, and automatic loss-protection guardrails.
            </p>
          </div>
          <div className="flex items-center gap-2 text-xs text-slate-400">
            <span>Product:</span>
            <div className="flex items-center gap-1 p-1 bg-[#0B0F17] border border-[#222D40] rounded-md">
              <button
                type="button"
                onClick={() => onChangeRisk({ ...risk, productType: 'MIS', tradingMode: 'intraday', autoSquareOffMis: true })}
                className={`px-3 py-1 text-xs font-medium rounded whitespace-nowrap shrink-0 transition-colors ${
                  risk.productType === 'MIS'
                    ? 'bg-emerald-600 text-white'
                    : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                Intraday (MIS)
              </button>
              <button
                type="button"
                onClick={() => onChangeRisk({ ...risk, productType: 'CNC', tradingMode: 'swing', autoSquareOffMis: false })}
                className={`px-3 py-1 text-xs font-medium rounded whitespace-nowrap shrink-0 transition-colors ${
                  risk.productType === 'CNC'
                    ? 'bg-emerald-600 text-white'
                    : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                Delivery / Swing (CNC)
              </button>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4 pt-2 border-t border-[#1D2738]">
          {(Object.keys(PRESET_CONFIGS) as Array<keyof typeof PRESET_CONFIGS>).map((key) => {
            const p = PRESET_CONFIGS[key];
            return (
              <div
                key={key}
                className="bg-[#0B0F17] border border-[#222D40] rounded-md p-4 flex flex-col justify-between gap-3"
              >
                <div className="space-y-1">
                  <div className="text-sm font-semibold text-slate-100">{p.label}</div>
                  <p className="text-xs text-slate-400 leading-relaxed">{p.description}</p>
                </div>
                <button
                  type="button"
                  onClick={() => onApplyPreset(key)}
                  className="self-start px-3 py-1.5 text-xs font-medium bg-[#182234] hover:bg-[#22304A] text-slate-100 border border-[#2B3B55] rounded transition-colors whitespace-nowrap"
                >
                  Apply Preset
                </button>
              </div>
            );
          })}
        </div>

        {/* Brokerage Plan Comparison & Fee-Saver Toggle */}
        <div className="pt-3 border-t border-[#1D2738] flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="space-y-0.5">
            <div className="text-xs font-semibold text-slate-100">Brokerage Plan (On ₹90,000 Typical Order)</div>
            <div className="text-[11px] text-slate-400">
              Standard ₹20/order MIS costs{' '}
              <strong className="font-mono text-amber-300">
                ₹{calculateIndianCharges(1250, 1250, 72, 'MIS', 'discount_mis').totalCharges.toFixed(2)}
              </strong>{' '}
              round-trip vs{' '}
              <strong className="font-mono text-emerald-400">
                ₹{calculateIndianCharges(1250, 1250, 72, 'MIS', 'zero_brokerage').totalCharges.toFixed(2)}
              </strong>{' '}
              with a ₹0-brokerage Indian broker (STT/GST/SEBI still apply honestly).
            </div>
          </div>
          <div className="flex items-center gap-1 p-1 bg-[#0B0F17] border border-[#222D40] rounded-md shrink-0">
            <button
              type="button"
              onClick={() => updateField('brokerageMode', 'discount_mis')}
              className={`px-3 py-1.5 text-xs font-medium rounded whitespace-nowrap transition-colors ${
                (risk.brokerageMode ?? 'discount_mis') === 'discount_mis'
                  ? 'bg-[#1D2B42] text-white border border-[#344A6E]'
                  : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              Discount (₹20/order)
            </button>
            <button
              type="button"
              onClick={() => updateField('brokerageMode', 'zero_brokerage')}
              className={`px-3 py-1.5 text-xs font-medium rounded whitespace-nowrap transition-colors ${
                risk.brokerageMode === 'zero_brokerage'
                  ? 'bg-emerald-600 text-white'
                  : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              Zero-Brokerage (₹0 + Taxes)
            </button>
          </div>
        </div>
      </div>

      {/* Main Split: 8 NSE Techniques + Risk Guardrails */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* 8 Famous Indian Stock Market Techniques */}
        <section className="xl:col-span-7 bg-[#111824] border border-[#222D40] rounded-lg overflow-hidden">
          <div className="px-5 py-4 border-b border-[#222D40] flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Sliders className="w-4 h-4 text-emerald-400" aria-hidden="true" />
              <h2 className="text-sm font-semibold text-white">8 NSE Strategy Signals & Weights</h2>
            </div>
            <span className="text-xs text-slate-400">Auto-tuned when Model Trainer runs</span>
          </div>

          <div className="divide-y divide-[#1C2536]">
            {STRATEGY_KEYS.map((key) => {
              const meta = STRATEGY_META[key];
              const isOn = enabled[key];
              const w = weights[key];
              return (
                <div key={key} className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="space-y-1 max-w-xl">
                    <div className="flex items-center gap-2.5">
                      <label className="inline-flex items-center gap-2.5 text-sm font-medium text-slate-100">
                        <input
                          type="checkbox"
                          checked={isOn}
                          onChange={() => onToggleStrategy(key)}
                          className="w-4 h-4 rounded border-[#334460] bg-[#0B0F17] accent-emerald-500"
                        />
                        <span>{meta.label}</span>
                      </label>
                      <span className="text-xs text-slate-500">· {meta.category}</span>
                    </div>
                    <p className="text-xs text-slate-400 leading-relaxed pl-6">{meta.beginnerExplainer}</p>
                    <p className="text-[11px] text-slate-500 pl-6">Best for: {meta.bestFor}</p>
                  </div>

                  <div className="sm:w-44 shrink-0 pl-6 sm:pl-0 space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-slate-400">Weight</span>
                      <span className="font-mono tabular-nums font-semibold text-slate-100">
                        {isOn ? `${w.toFixed(2)}x` : 'OFF'}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0.2}
                      max={2.2}
                      step={0.05}
                      disabled={!isOn}
                      value={w}
                      aria-label={`${meta.label} weight`}
                      onChange={(e) => onChangeWeight(key, Number(e.target.value))}
                      className="w-full accent-emerald-500 disabled:opacity-40"
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* Risk Guardrails & Broker Readiness */}
        <div className="xl:col-span-5 space-y-6">
          <section className="bg-[#111824] border border-[#222D40] rounded-lg p-5 space-y-4">
            <div className="flex items-center gap-2 pb-3 border-b border-[#1D2738]">
              <ShieldCheck className="w-4 h-4 text-emerald-400" aria-hidden="true" />
              <h2 className="text-sm font-semibold text-white">Loss-Reduction & Profit Guardrails</h2>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <label className="block space-y-1">
                <span className="text-xs text-slate-300">Risk Per Trade (% Capital)</span>
                <input
                  type="number"
                  min={0.25}
                  max={3}
                  step={0.25}
                  value={risk.riskPerTradePct}
                  onChange={(e) => updateField('riskPerTradePct', Math.max(0.25, Math.min(3, Number(e.target.value) || 0.5)))}
                  className="w-full bg-[#0B0F17] border border-[#222D40] rounded px-3 py-2 text-sm font-mono tabular-nums text-white focus:outline-none focus:border-emerald-500"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-xs text-slate-300">Daily Max Loss Kill-Switch (%)</span>
                <input
                  type="number"
                  min={0.5}
                  max={10}
                  step={0.5}
                  value={risk.maxDailyLossPct}
                  onChange={(e) => updateField('maxDailyLossPct', Math.max(0.5, Math.min(10, Number(e.target.value) || 2)))}
                  className="w-full bg-[#0B0F17] border border-[#222D40] rounded px-3 py-2 text-sm font-mono tabular-nums text-white focus:outline-none focus:border-emerald-500"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-xs text-slate-300">Stop-Loss Distance (ATR Mult)</span>
                <input
                  type="number"
                  min={0.8}
                  max={4}
                  step={0.1}
                  value={risk.stopLossAtrMult}
                  onChange={(e) => updateField('stopLossAtrMult', Math.max(0.8, Math.min(4, Number(e.target.value) || 1.5)))}
                  className="w-full bg-[#0B0F17] border border-[#222D40] rounded px-3 py-2 text-sm font-mono tabular-nums text-white focus:outline-none focus:border-emerald-500"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-xs text-slate-300">Target Risk:Reward Ratio (1:X)</span>
                <input
                  type="number"
                  min={1.2}
                  max={5}
                  step={0.1}
                  value={risk.takeProfitRr}
                  onChange={(e) => updateField('takeProfitRr', Math.max(1.2, Math.min(5, Number(e.target.value) || 2)))}
                  className="w-full bg-[#0B0F17] border border-[#222D40] rounded px-3 py-2 text-sm font-mono tabular-nums text-white focus:outline-none focus:border-emerald-500"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-xs text-slate-300">Min Signal Confidence (%)</span>
                <input
                  type="number"
                  min={40}
                  max={90}
                  step={2}
                  value={risk.minConfidence}
                  onChange={(e) => updateField('minConfidence', Math.max(40, Math.min(90, Number(e.target.value) || 60)))}
                  className="w-full bg-[#0B0F17] border border-[#222D40] rounded px-3 py-2 text-sm font-mono tabular-nums text-white focus:outline-none focus:border-emerald-500"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-xs text-slate-300">Max Concurrent Positions</span>
                <input
                  type="number"
                  min={1}
                  max={6}
                  step={1}
                  value={risk.maxOpenPositions}
                  onChange={(e) => updateField('maxOpenPositions', Math.max(1, Math.min(6, Number(e.target.value) || 2)))}
                  className="w-full bg-[#0B0F17] border border-[#222D40] rounded px-3 py-2 text-sm font-mono tabular-nums text-white focus:outline-none focus:border-emerald-500"
                />
              </label>
            </div>

            <div className="space-y-2.5 pt-2 border-t border-[#1D2738]">
              <label className="flex items-start gap-2.5 text-xs text-slate-200">
                <input
                  type="checkbox"
                  checked={risk.enablePartialBooking}
                  onChange={(e) => updateField('enablePartialBooking', e.target.checked)}
                  className="mt-0.5 w-4 h-4 accent-emerald-500"
                />
                <span>
                  <strong className="font-medium text-white">Partial Profit Booking (50% at 1:1.2 R:R)</strong> — Locks early profit and automatically shifts Stop-Loss to breakeven.
                </span>
              </label>

              <label className="flex items-start gap-2.5 text-xs text-slate-200">
                <input
                  type="checkbox"
                  checked={risk.enableTrailingSl}
                  onChange={(e) => updateField('enableTrailingSl', e.target.checked)}
                  className="mt-0.5 w-4 h-4 accent-emerald-500"
                />
                <span>
                  <strong className="font-medium text-white">ATR Trailing Stop-Loss</strong> — Moves your stop-loss up automatically as the NSE stock rallies.
                </span>
              </label>

              <label className="flex items-start gap-2.5 text-xs text-slate-200">
                <input
                  type="checkbox"
                  checked={risk.requireTrendAlignment}
                  onChange={(e) => updateField('requireTrendAlignment', e.target.checked)}
                  className="mt-0.5 w-4 h-4 accent-emerald-500"
                />
                <span>
                  <strong className="font-medium text-white">200 EMA Trend Veto</strong> — Blocks counter-trend entries against the primary institutional trend.
                </span>
              </label>

              <label className="flex items-start gap-2.5 text-xs text-slate-200">
                <input
                  type="checkbox"
                  checked={risk.requireVolumeConfirmation}
                  onChange={(e) => updateField('requireVolumeConfirmation', e.target.checked)}
                  className="mt-0.5 w-4 h-4 accent-emerald-500"
                />
                <span>
                  <strong className="font-medium text-white">Volume Confirmation (RVOL)</strong> — Rejects weak low-volume breakouts that frequently fail.
                </span>
              </label>

              <label className="flex items-start gap-2.5 text-xs text-slate-200">
                <input
                  type="checkbox"
                  checked={risk.autoSquareOffMis}
                  onChange={(e) => updateField('autoSquareOffMis', e.target.checked)}
                  className="mt-0.5 w-4 h-4 accent-emerald-500"
                />
                <span>
                  <strong className="font-medium text-white">3:15 PM IST MIS Auto Square-Off</strong> — Closes intraday positions before broker auto-square-off penalty fees.
                </span>
              </label>
            </div>
          </section>

          {/* Real Indian Broker Deployment Readiness */}
          <section className="bg-[#111824] border border-[#222D40] rounded-lg p-5 space-y-3">
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-400" aria-hidden="true" />
              <h2 className="text-sm font-semibold text-white">Paper vs Real NSE Broker Connection</h2>
            </div>
            <p className="text-xs text-slate-300 leading-relaxed">
              This terminal executes <strong className="text-white">zero-risk Paper Trades</strong> with realistic NSE brokerage, STT, GST, stamp duty, and slippage so you can train and verify your rules safely first.
            </p>
            <div className="text-xs text-slate-400 space-y-1.5 pt-1">
              <p className="font-medium text-slate-200">Requirements before switching to a Real Indian Broker API:</p>
              <ul className="list-disc pl-4 space-y-1">
                <li>SEBI-registered broker API account (Zerodha Kite Connect, Upstox API, DhanHQ, or Angel One SmartAPI)</li>
                <li>Daily OAuth / TOTP login token refresh (mandated by SEBI before 9:15 AM IST)</li>
                <li>Static IP whitelisting & server-side encrypted API secret storage (never in browser code)</li>
                <li>At least 30+ paper trades validated via the Model Trainer with Profit Factor &gt; 1.4</li>
              </ul>
            </div>
            <div className="pt-2 flex flex-wrap gap-3 text-xs text-emerald-400">
              <span className="inline-flex items-center gap-1">
                <ExternalLink className="w-3 h-3" aria-hidden="true" /> Zerodha Kite Connect
              </span>
              <span>·</span>
              <span>DhanHQ API</span>
              <span>·</span>
              <span>Upstox Developer API</span>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
};
