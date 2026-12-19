import React, { useMemo, useState } from 'react';
import { Download, RotateCcw, Search } from 'lucide-react';
import { formatInr } from '../engine/indianCharges';
import { STRATEGY_META } from '../engine/nseCatalog';
import type { TradeRecord } from '../types/market';

interface TradeHistoryViewProps {
  trades: TradeRecord[];
  isCloudSynced: boolean;
  onResetAccount: () => Promise<void>;
}

export const TradeHistoryView: React.FC<TradeHistoryViewProps> = ({
  trades,
  isCloudSynced,
  onResetAccount,
}) => {
  const [search, setSearch] = useState('');
  const [outcomeFilter, setOutcomeFilter] = useState<'all' | 'profit' | 'loss'>('all');
  const [productFilter, setProductFilter] = useState<'all' | 'MIS' | 'CNC'>('all');
  const [confirmReset, setConfirmReset] = useState(false);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return trades.filter((t) => {
      if (outcomeFilter === 'profit' && t.netPnl <= 0) return false;
      if (outcomeFilter === 'loss' && t.netPnl > 0) return false;
      if (productFilter !== 'all' && t.productType !== productFilter) return false;
      if (q && !t.symbol.toLowerCase().includes(q) && !t.name.toLowerCase().includes(q) && !t.exitReason.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [trades, search, outcomeFilter, productFilter]);

  const stats = useMemo(() => {
    const wins = filtered.filter((t) => t.netPnl > 0);
    const losses = filtered.filter((t) => t.netPnl <= 0);
    const netPnl = filtered.reduce((a, b) => a + b.netPnl, 0);
    const totalCharges = filtered.reduce((a, b) => a + b.charges, 0);
    const grossWin = wins.reduce((a, b) => a + b.netPnl, 0);
    const grossLoss = Math.abs(losses.reduce((a, b) => a + b.netPnl, 0));
    const profitFactor = grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? 3.5 : 0;
    const winRate = filtered.length > 0 ? (wins.length / filtered.length) * 100 : 0;
    return { netPnl, totalCharges, profitFactor, winRate, count: filtered.length };
  }, [filtered]);

  const handleExportCsv = () => {
    const headers = [
      'Exit Time',
      'Symbol',
      'Name',
      'Side',
      'Product',
      'Qty',
      'Entry INR',
      'Exit INR',
      'Gross PnL INR',
      'NSE Charges INR',
      'Net PnL INR',
      'Exit Reason',
      'Primary Strategy',
      'Regime',
    ];
    const rows = filtered.map((t) => [
      new Date(t.exitTime).toISOString(),
      t.symbol,
      `"${t.name.replace(/"/g, '""')}"`,
      t.side,
      t.productType,
      t.quantity,
      t.entryPrice.toFixed(2),
      t.exitPrice.toFixed(2),
      t.grossPnl.toFixed(2),
      t.charges.toFixed(2),
      t.netPnl.toFixed(2),
      `"${t.exitReason.replace(/"/g, '""')}"`,
      t.primaryStrategy,
      t.regime,
    ]);
    const csv = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `nifty-pulse-trades-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      {/* KPI Summary Strip */}
      <section className="grid grid-cols-2 lg:grid-cols-5 gap-4">
        <div className="bg-[#111824] border border-[#222D40] rounded-lg p-4">
          <div className="text-xs text-slate-400">Closed Trades</div>
          <div className="text-xl font-bold font-mono tabular-nums text-white mt-1">{stats.count}</div>
        </div>
        <div className="bg-[#111824] border border-[#222D40] rounded-lg p-4">
          <div className="text-xs text-slate-400">Win Rate</div>
          <div className="text-xl font-bold font-mono tabular-nums text-white mt-1">{stats.winRate.toFixed(1)}%</div>
        </div>
        <div className="bg-[#111824] border border-[#222D40] rounded-lg p-4">
          <div className="text-xs text-slate-400">Net Realized P&L</div>
          <div
            className={`text-xl font-bold font-mono tabular-nums mt-1 ${
              stats.netPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'
            }`}
          >
            {formatInr(stats.netPnl, true)}
          </div>
        </div>
        <div className="bg-[#111824] border border-[#222D40] rounded-lg p-4">
          <div className="text-xs text-slate-400">Indian Taxes & Brokerage</div>
          <div className="text-xl font-bold font-mono tabular-nums text-amber-300 mt-1">
            {formatInr(stats.totalCharges)}
          </div>
        </div>
        <div className="bg-[#111824] border border-[#222D40] rounded-lg p-4 col-span-2 lg:col-span-1">
          <div className="text-xs text-slate-400">Profit Factor</div>
          <div className="text-xl font-bold font-mono tabular-nums text-white mt-1">
            {stats.profitFactor.toFixed(2)}
          </div>
        </div>
      </section>

      {/* Filter Bar & Ledger Table */}
      <section className="bg-[#111824] border border-[#222D40] rounded-lg overflow-hidden">
        <div className="p-4 border-b border-[#222D40] flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h1 className="text-base font-semibold text-white">Persistent Trade Journal</h1>
            <p className="text-xs text-slate-400 mt-0.5">
              {isCloudSynced
                ? 'Synced to Firebase Cloud Firestore · Used directly by the Model Trainer to reduce recurring losses.'
                : 'Saved locally in browser · Sign in with Google in the workspace bar to sync trade history across devices.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" aria-hidden="true" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search symbol or exit..."
                aria-label="Search trade history"
                className="bg-[#0B0F17] border border-[#222D40] rounded-md pl-8 pr-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-emerald-500"
              />
            </div>

            <div className="flex items-center gap-1 p-1 bg-[#0B0F17] border border-[#222D40] rounded-md">
              {(['all', 'profit', 'loss'] as const).map((o) => (
                <button
                  key={o}
                  type="button"
                  onClick={() => setOutcomeFilter(o)}
                  className={`px-2.5 py-1 text-xs rounded capitalize whitespace-nowrap transition-colors ${
                    outcomeFilter === o ? 'bg-[#1D2B42] text-white' : 'text-slate-400 hover:text-slate-100'
                  }`}
                >
                  {o}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1 p-1 bg-[#0B0F17] border border-[#222D40] rounded-md">
              {(['all', 'MIS', 'CNC'] as const).map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setProductFilter(p)}
                  className={`px-2.5 py-1 text-xs rounded whitespace-nowrap transition-colors ${
                    productFilter === p ? 'bg-[#1D2B42] text-white' : 'text-slate-400 hover:text-slate-100'
                  }`}
                >
                  {p === 'all' ? 'All' : p}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={handleExportCsv}
              disabled={filtered.length === 0}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#182234] hover:bg-[#22304A] disabled:opacity-40 text-slate-100 border border-[#2B3B55] rounded-md whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              Export CSV
            </button>

            {!confirmReset ? (
              <button
                type="button"
                onClick={() => setConfirmReset(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-rose-300 hover:bg-rose-950/50 border border-rose-900/60 rounded-md whitespace-nowrap"
              >
                <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                Reset Paper Account
              </button>
            ) : (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={async () => {
                    await onResetAccount();
                    setConfirmReset(false);
                  }}
                  className="px-3 py-1.5 text-xs font-semibold bg-rose-600 hover:bg-rose-500 text-white rounded-md whitespace-nowrap"
                >
                  Confirm Reset
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmReset(false)}
                  className="px-2.5 py-1.5 text-xs text-slate-300 hover:text-white"
                >
                  Cancel
                </button>
              </div>
            )}
          </div>
        </div>

        {filtered.length === 0 ? (
          <div className="py-12 px-6 text-center space-y-2">
            <div className="text-sm font-medium text-slate-200">No closed trades recorded yet</div>
            <p className="text-xs text-slate-400 max-w-md mx-auto">
              Switch to the Terminal tab and place a manual paper trade or click Start Auto-Bot. Every closed position is logged here with full Indian brokerage & STT breakdown.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#222D40] text-xs text-slate-400 bg-[#0E141F]">
                  <th className="py-2.5 px-4 font-medium">Exit Time (IST)</th>
                  <th className="py-2.5 px-4 font-medium">Symbol</th>
                  <th className="py-2.5 px-4 font-medium">Side / Type</th>
                  <th className="py-2.5 px-4 font-medium text-right">Qty</th>
                  <th className="py-2.5 px-4 font-medium text-right">Entry ₹</th>
                  <th className="py-2.5 px-4 font-medium text-right">Exit ₹</th>
                  <th className="py-2.5 px-4 font-medium text-right">Charges ₹</th>
                  <th className="py-2.5 px-4 font-medium text-right">Net P&L</th>
                  <th className="py-2.5 px-4 font-medium">Strategy & Exit</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1C2536] text-xs">
                {filtered.map((t) => {
                  const stratLabel = STRATEGY_META[t.primaryStrategy]?.shortLabel ?? t.primaryStrategy;
                  return (
                    <tr key={t.id} className="hover:bg-[#151E2E]">
                      <td className="py-2.5 px-4 font-mono tabular-nums text-slate-400 whitespace-nowrap">
                        {new Date(t.exitTime).toLocaleString('en-IN', {
                          day: '2-digit',
                          month: 'short',
                          hour: '2-digit',
                          minute: '2-digit',
                          hour12: true,
                        })}
                      </td>
                      <td className="py-2.5 px-4 font-medium text-slate-100 whitespace-nowrap">
                        {t.symbol.replace('.NS', '')}
                      </td>
                      <td className="py-2.5 px-4 whitespace-nowrap">
                        <span className={t.side === 'BUY' ? 'text-emerald-400 font-semibold' : 'text-rose-400 font-semibold'}>
                          {t.side}
                        </span>
                        <span className="text-slate-500"> · {t.productType}</span>
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-200">{t.quantity}</td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-300">₹{t.entryPrice.toFixed(2)}</td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-300">₹{t.exitPrice.toFixed(2)}</td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-amber-300">₹{t.charges.toFixed(2)}</td>
                      <td
                        className={`py-2.5 px-4 text-right font-mono tabular-nums font-semibold whitespace-nowrap ${
                          t.netPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'
                        }`}
                      >
                        {formatInr(t.netPnl, true)}
                      </td>
                      <td className="py-2.5 px-4 text-slate-300 whitespace-nowrap">
                        <span>{stratLabel}</span>
                        <span className="text-slate-500"> · {t.exitReason}</span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};
