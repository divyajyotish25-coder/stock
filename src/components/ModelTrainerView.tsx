import React, { useState } from 'react';
import { BrainCircuit, CheckCircle2, Play, TrendingUp } from 'lucide-react';
import { formatInr } from '../engine/indianCharges';
import { NSE_INSTRUMENTS } from '../engine/nseCatalog';
import type { Timeframe, TrainingResult } from '../types/market';

interface ModelTrainerViewProps {
  selectedSymbol: string;
  selectedTimeframe: Timeframe;
  savedTradesCount: number;
  isTraining: boolean;
  trainingResult: TrainingResult | null;
  appliedProfileName: string | null;
  onRunTraining: (symbol: string, timeframe: Timeframe) => Promise<void>;
  onApplyTraining: (result: TrainingResult) => Promise<void>;
}

const TIMEFRAMES: Timeframe[] = ['5m', '15m', '1h', '1d'];

export const ModelTrainerView: React.FC<ModelTrainerViewProps> = ({
  selectedSymbol,
  selectedTimeframe,
  savedTradesCount,
  isTraining,
  trainingResult,
  appliedProfileName,
  onRunTraining,
  onApplyTraining,
}) => {
  const [trainSymbol, setTrainSymbol] = useState(selectedSymbol);
  const [trainTf, setTrainTf] = useState<Timeframe>(selectedTimeframe === '1m' ? '5m' : selectedTimeframe);
  const [appliedJustNow, setAppliedJustNow] = useState(false);

  const handleTrain = async () => {
    setAppliedJustNow(false);
    await onRunTraining(trainSymbol, trainTf);
  };

  const handleApply = async () => {
    if (!trainingResult) return;
    await onApplyTraining(trainingResult);
    setAppliedJustNow(true);
  };

  // Compute SVG polyline points for full-width equity curve comparison
  const renderEquitySvg = (curve: TrainingResult['equityCurve']) => {
    if (curve.length < 2) return null;
    const width = 1000;
    const height = 190;
    const padX = 12;
    const padY = 16;
    const allVals = curve.flatMap((p) => [p.baselineEquity, p.optimizedEquity]);
    const minVal = Math.min(...allVals) * 0.998;
    const maxVal = Math.max(...allVals) * 1.002;
    const range = Math.max(1, maxVal - minVal);

    const toX = (idx: number) => padX + (idx / (curve.length - 1)) * (width - padX * 2);
    const toY = (val: number) => height - padY - ((val - minVal) / range) * (height - padY * 2);

    const basePoints = curve.map((p, i) => `${toX(i).toFixed(1)},${toY(p.baselineEquity).toFixed(1)}`).join(' ');
    const optPoints = curve.map((p, i) => `${toX(i).toFixed(1)},${toY(p.optimizedEquity).toFixed(1)}`).join(' ');

    return (
      <div className="bg-[#0B0F17] border border-[#222D40] rounded-md p-4 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="font-medium text-slate-200">Walk-Forward Equity Curve (₹1,00,000 Base, Net of NSE Charges)</span>
          <div className="flex items-center gap-4 text-slate-400">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-0.5 bg-slate-500 inline-block" /> Baseline Rules
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-0.5 bg-emerald-400 inline-block" /> Trained Model
            </span>
          </div>
        </div>
        <svg
          viewBox={`0 0 ${width} ${height}`}
          preserveAspectRatio="none"
          className="w-full h-48 block"
          role="img"
          aria-label="Baseline vs Trained Model Equity Curve"
        >
          <line x1={padX} y1={padY} x2={width - padX} y2={padY} stroke="#162032" strokeDasharray="3 3" />
          <line x1={padX} y1={height / 2} x2={width - padX} y2={height / 2} stroke="#1E293B" strokeDasharray="3 3" />
          <line x1={padX} y1={height - padY} x2={width - padX} y2={height - padY} stroke="#162032" strokeDasharray="3 3" />
          <polyline fill="none" stroke="#64748B" strokeWidth="2" vectorEffect="non-scaling-stroke" points={basePoints} />
          <polyline fill="none" stroke="#22C55E" strokeWidth="2.5" vectorEffect="non-scaling-stroke" points={optPoints} />
        </svg>
        <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-400">
          <span>Min: {formatInr(minVal)}</span>
          <span>Max: {formatInr(maxVal)}</span>
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-6">
      {/* Control Header */}
      <section className="bg-[#111824] border border-[#222D40] rounded-lg p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <BrainCircuit className="w-5 h-5 text-emerald-400" aria-hidden="true" />
              <h1 className="text-lg font-semibold text-white">Adaptive Strategy Trainer & Backtester</h1>
            </div>
            <p className="text-sm text-slate-400">
              Trains the bot directly on real NSE historical candles plus your{' '}
              <strong className="text-slate-200">
                {savedTradesCount} saved {savedTradesCount === 1 ? 'trade' : 'trades'}
              </strong>
              —automatically reducing weights on losing signals and optimizing ATR stop-loss & confidence thresholds.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <select
              aria-label="Training stock symbol"
              value={trainSymbol}
              onChange={(e) => setTrainSymbol(e.target.value)}
              className="bg-[#0B0F17] border border-[#222D40] rounded-md px-3 py-2 text-xs text-slate-100 focus:outline-none focus:border-emerald-500"
            >
              {NSE_INSTRUMENTS.map((inst) => (
                <option key={inst.symbol} value={inst.symbol}>
                  {inst.shortName} — {inst.name}
                </option>
              ))}
            </select>

            <div className="flex items-center gap-1 p-1 bg-[#0B0F17] border border-[#222D40] rounded-md">
              {TIMEFRAMES.map((tf) => (
                <button
                  key={tf}
                  type="button"
                  onClick={() => setTrainTf(tf)}
                  className={`px-2.5 py-1 text-xs font-mono rounded transition-colors whitespace-nowrap ${
                    trainTf === tf ? 'bg-[#1D2B42] text-white' : 'text-slate-400 hover:text-slate-100'
                  }`}
                >
                  {tf}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={handleTrain}
              disabled={isTraining}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              <Play className="w-3.5 h-3.5" aria-hidden="true" />
              {isTraining ? 'Training on NSE Data...' : 'Train Model on Real Data & History'}
            </button>
          </div>
        </div>

        {appliedProfileName && (
          <div className="text-xs text-slate-400 pt-2 border-t border-[#1D2738] flex items-center gap-2">
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" aria-hidden="true" />
            <span>Active trained profile applied to live bot: <strong className="text-slate-200">{appliedProfileName}</strong></span>
          </div>
        )}
      </section>

      {/* Results Area */}
      {!trainingResult ? (
        <section className="bg-[#111824] border border-[#222D40] rounded-lg p-10 text-center space-y-3">
          <TrendingUp className="w-8 h-8 text-slate-500 mx-auto" aria-hidden="true" />
          <h2 className="text-base font-semibold text-white">Ready to Train From NSE Market Data & Your Trade Ledger</h2>
          <p className="text-sm text-slate-400 max-w-xl mx-auto leading-relaxed">
            Click <strong className="text-slate-200">Train Model on Real Data & History</strong> above to run walk-forward simulations with real Indian STT, brokerage, GST, and slippage—then compare Baseline vs Optimized metrics before applying new weights.
          </p>
        </section>
      ) : (
        <div className="space-y-6">
          {/* Before vs After KPI Comparison */}
          <section className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            {[
              {
                label: 'Net P&L (After Charges)',
                base: formatInr(trainingResult.baseline.netPnl, true),
                opt: formatInr(trainingResult.optimized.netPnl, true),
                colorClass:
                  trainingResult.optimized.netPnl > 0
                    ? 'text-emerald-400'
                    : trainingResult.optimized.netPnl < 0
                      ? 'text-rose-400'
                      : 'text-slate-100',
                deltaText:
                  trainingResult.optimized.netPnl > trainingResult.baseline.netPnl
                    ? `Improved by ${formatInr(trainingResult.optimized.netPnl - trainingResult.baseline.netPnl, true)}`
                    : null,
              },
              {
                label: 'Win Rate',
                base: `${trainingResult.baseline.winRate.toFixed(1)}%`,
                opt: `${trainingResult.optimized.winRate.toFixed(1)}%`,
                colorClass: trainingResult.optimized.winRate >= 50 ? 'text-emerald-400' : 'text-slate-100',
                deltaText: null,
              },
              {
                label: 'Profit Factor',
                base: trainingResult.baseline.profitFactor.toFixed(2),
                opt: trainingResult.optimized.profitFactor.toFixed(2),
                colorClass: trainingResult.optimized.profitFactor >= 1.2 ? 'text-emerald-400' : 'text-amber-300',
                deltaText: null,
              },
              {
                label: 'Max Drawdown (Lower = Safer)',
                base: `${trainingResult.baseline.maxDrawdownPct.toFixed(2)}%`,
                opt: `${trainingResult.optimized.maxDrawdownPct.toFixed(2)}%`,
                colorClass: trainingResult.optimized.maxDrawdownPct <= trainingResult.baseline.maxDrawdownPct ? 'text-emerald-400' : 'text-amber-300',
                deltaText: null,
              },
            ].map((kpi) => (
              <div key={kpi.label} className="bg-[#111824] border border-[#222D40] rounded-lg p-4 space-y-1.5">
                <div className="text-xs text-slate-400">{kpi.label}</div>
                <div className="flex items-baseline justify-between gap-2 font-mono tabular-nums">
                  <span className={`text-xl font-bold ${kpi.colorClass}`}>{kpi.opt}</span>
                  <span className="text-xs text-slate-500">was {kpi.base}</span>
                </div>
                {kpi.deltaText && <div className="text-[11px] font-mono text-emerald-400">{kpi.deltaText}</div>}
              </div>
            ))}
          </section>

          {/* Equity Curve & Apply Action */}
          <section className="bg-[#111824] border border-[#222D40] rounded-lg p-5 space-y-4">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div className="text-xs text-slate-400">
                Evaluated <span className="font-mono text-slate-200">{trainingResult.candlesAnalyzed}</span> candles ·{' '}
                <span className="font-mono text-slate-200">{trainingResult.historyTradesAnalyzed}</span> saved ledger trades ·{' '}
                Recommended SL <span className="font-mono text-slate-200">{trainingResult.recommendedStopLossAtrMult}x ATR</span> ·{' '}
                Target <span className="font-mono text-slate-200">1:{trainingResult.recommendedTakeProfitRr}</span> ·{' '}
                Min Confidence <span className="font-mono text-slate-200">{trainingResult.recommendedMinConfidence}%</span>
              </div>

              <button
                type="button"
                onClick={handleApply}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white rounded-md transition-colors whitespace-nowrap shrink-0"
              >
                <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                {appliedJustNow ? 'Weights Applied & Saved' : 'Apply Learned Weights to Bot'}
              </button>
            </div>

            {renderEquitySvg(trainingResult.equityCurve)}

            <div className="bg-[#0B0F17] border border-[#222D40] rounded-md p-4 space-y-1.5">
              <div className="text-xs font-semibold text-slate-200">What the Trainer Learned</div>
              <ul className="list-disc pl-4 space-y-1 text-xs text-slate-300 leading-relaxed">
                {trainingResult.summaryNotes.map((note, idx) => (
                  <li key={idx}>{note}</li>
                ))}
              </ul>
            </div>
          </section>

          {/* Strategy Attribution Table */}
          <section className="bg-[#111824] border border-[#222D40] rounded-lg overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[#222D40] flex items-center justify-between">
              <h2 className="text-sm font-semibold text-white">Per-Strategy Attribution & Weight Updates</h2>
              <span className="text-xs text-slate-400">Winning techniques boosted · Losing techniques reduced</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#222D40] text-xs text-slate-400 bg-[#0E141F]">
                    <th className="py-2.5 px-4 font-medium">Strategy Technique</th>
                    <th className="py-2.5 px-4 font-medium text-right">Samples</th>
                    <th className="py-2.5 px-4 font-medium text-right">Win Rate</th>
                    <th className="py-2.5 px-4 font-medium text-right">Attributed P&L</th>
                    <th className="py-2.5 px-4 font-medium text-right">Old Weight</th>
                    <th className="py-2.5 px-4 font-medium text-right">Trained Weight</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1C2536] text-xs">
                  {trainingResult.attributions.map((row) => (
                    <tr key={row.key} className="hover:bg-[#151E2E]">
                      <td className="py-2.5 px-4 font-medium text-slate-200">{row.label}</td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-300">{row.trades}</td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-300">{row.winRate.toFixed(1)}%</td>
                      <td
                        className={`py-2.5 px-4 text-right font-mono tabular-nums font-medium ${
                          row.netPnl > 0 ? 'text-emerald-400' : row.netPnl < 0 ? 'text-rose-400' : 'text-slate-400'
                        }`}
                      >
                        {formatInr(row.netPnl, true)}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-400">{row.oldWeight.toFixed(2)}x</td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold">
                        <span className="text-slate-100">{row.newWeight.toFixed(2)}x</span>
                        {row.delta !== 0 && (
                          <span className={`ml-1.5 text-[11px] ${row.delta > 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                            ({row.delta > 0 ? '+' : ''}
                            {row.delta.toFixed(2)})
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}
    </div>
  );
};
