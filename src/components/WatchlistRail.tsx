import React, { useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import type { LiveQuote, OpenPosition } from '../types/market';

interface WatchlistRailProps {
  quotes: LiveQuote[];
  selectedSymbol: string;
  onSelectSymbol: (symbol: string) => void;
  openPositions: OpenPosition[];
  loading: boolean;
}

export const WatchlistRail: React.FC<WatchlistRailProps> = ({
  quotes,
  selectedSymbol,
  onSelectSymbol,
  openPositions,
  loading,
}) => {
  const [queryText, setQueryText] = useState('');

  const filtered = useMemo(() => {
    const q = queryText.trim().toLowerCase();
    if (!q) return quotes;
    return quotes.filter(
      (item) =>
        item.shortName.toLowerCase().includes(q) ||
        item.name.toLowerCase().includes(q) ||
        item.sector.toLowerCase().includes(q)
    );
  }, [quotes, queryText]);

  const positionSymbols = useMemo(
    () => new Set(openPositions.map((p) => p.symbol)),
    [openPositions]
  );

  return (
    <>
      {/* Mobile Compact Horizontal Ticker Bar (keeps candlestick chart above the fold on 390px viewports) */}
      <div
        aria-label="Quick NSE Symbol Selector"
        className="lg:hidden w-full flex items-center gap-1.5 overflow-x-auto pb-1"
      >
        {quotes.map((q) => {
          const isSelected = q.symbol === selectedSymbol;
          const isUp = q.change >= 0;
          return (
            <button
              key={q.symbol}
              type="button"
              onClick={() => onSelectSymbol(q.symbol)}
              aria-pressed={isSelected}
              className={`px-3 py-2 rounded-md border text-left shrink-0 transition-colors ${
                isSelected
                  ? 'bg-[#19283D] border-emerald-500/60 text-white'
                  : 'bg-[#111824] border-[#222D40] text-slate-300'
              }`}
            >
              <div className="text-xs font-semibold whitespace-nowrap">{q.shortName}</div>
              <div className="flex items-center gap-1.5 font-mono tabular-nums text-[11px] mt-0.5">
                <span className="text-slate-100">₹{q.price.toFixed(1)}</span>
                <span className={isUp ? 'text-emerald-400' : 'text-rose-400'}>
                  {isUp ? '+' : ''}
                  {q.changePct.toFixed(1)}%
                </span>
              </div>
            </button>
          );
        })}
      </div>

      {/* Desktop Institutional Watchlist Rail */}
      <aside
        aria-label="NSE Watchlist"
        className="hidden lg:flex w-[252px] shrink-0 bg-[#111824] border border-[#222D40] rounded-lg flex-col overflow-hidden"
      >
        <div className="px-4 py-3 border-b border-[#222D40] space-y-2.5">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-100">NSE Watchlist</h2>
            <span className="text-xs text-slate-400 font-mono tabular-nums">{quotes.length} symbols</span>
          </div>
          <div className="relative">
            <Search
              className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="text"
              value={queryText}
              onChange={(e) => setQueryText(e.target.value)}
              placeholder="Filter NSE stocks..."
              aria-label="Filter NSE watchlist"
              className="w-full bg-[#0B0F17] border border-[#222D40] rounded-md pl-8 pr-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-emerald-500"
            />
          </div>
        </div>

        <div className="divide-y divide-[#1C2536] overflow-y-auto max-h-[680px]">
          {loading && quotes.length === 0 ? (
            Array.from({ length: 8 }).map((_, idx) => (
              <div key={idx} className="px-4 py-3 animate-pulse flex items-center justify-between">
                <div className="space-y-1.5">
                  <div className="h-3.5 w-20 bg-[#1C2536] rounded" />
                  <div className="h-2.5 w-28 bg-[#161F2E] rounded" />
                </div>
                <div className="space-y-1.5 text-right">
                  <div className="h-3.5 w-16 bg-[#1C2536] rounded ml-auto" />
                  <div className="h-2.5 w-12 bg-[#161F2E] rounded ml-auto" />
                </div>
              </div>
            ))
          ) : filtered.length === 0 ? (
            <div className="px-4 py-8 text-center text-xs text-slate-400">
              No matching NSE symbols found.
            </div>
          ) : (
            filtered.map((q) => {
              const isSelected = q.symbol === selectedSymbol;
              const isUp = q.change >= 0;
              const hasPos = positionSymbols.has(q.symbol);

              return (
                <button
                  key={q.symbol}
                  type="button"
                  onClick={() => onSelectSymbol(q.symbol)}
                  aria-pressed={isSelected}
                  className={`w-full px-4 py-2.5 text-left flex items-center justify-between gap-2 transition-colors ${
                    isSelected ? 'bg-[#1A2436]' : 'hover:bg-[#151E2E]'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`text-xs font-semibold truncate ${
                          isSelected ? 'text-white' : 'text-slate-200'
                        }`}
                      >
                        {q.shortName}
                      </span>
                      {hasPos && (
                        <span className="text-[10px] font-mono text-amber-400">OPEN</span>
                      )}
                    </div>
                    <div className="text-[11px] text-slate-400 truncate mt-0.5">{q.sector}</div>
                  </div>
                  <div className="text-right shrink-0 font-mono tabular-nums">
                    <div className="text-xs font-semibold text-slate-100">
                      ₹{q.price.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </div>
                    <div
                      className={`text-[11px] font-medium ${
                        isUp ? 'text-emerald-400' : 'text-rose-400'
                      }`}
                    >
                      {isUp ? '+' : ''}
                      {q.changePct.toFixed(2)}%
                    </div>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </aside>
    </>
  );
};
