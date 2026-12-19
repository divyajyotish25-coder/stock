import React, { useEffect, useMemo, useState } from 'react';
import { Plus, Search, Trash2, X } from 'lucide-react';
import { formatInstrumentPrice, inferAssetClass } from '../engine/nseCatalog';
import type { AssetClass, LiveQuote, NseInstrument, OpenPosition } from '../types/market';

interface WatchlistRailProps {
  quotes: LiveQuote[];
  selectedSymbol: string;
  onSelectSymbol: (symbol: string) => void;
  openPositions: OpenPosition[];
  loading: boolean;
  customSymbols: string[];
  onAddInstrument: (inst: NseInstrument) => void;
  onRemoveInstrument: (symbol: string) => void;
}

type CategoryTab = 'all' | AssetClass;

const CATEGORY_TABS: { key: CategoryTab; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'nse', label: 'NSE' },
  { key: 'commodity', label: 'Gold/Oil' },
  { key: 'forex', label: 'FX' },
];

interface SearchResultItem {
  symbol: string;
  shortName: string;
  name: string;
  sector: string;
  exchange: string;
  quoteType: string;
  assetClass: AssetClass;
  currency: 'INR' | 'USD' | 'JPY';
  decimals: number;
  isIndex: boolean;
  tickSize: number;
}

export const WatchlistRail: React.FC<WatchlistRailProps> = ({
  quotes,
  selectedSymbol,
  onSelectSymbol,
  openPositions,
  loading,
  customSymbols,
  onAddInstrument,
  onRemoveInstrument,
}) => {
  const [queryText, setQueryText] = useState('');
  const [activeCategory, setActiveCategory] = useState<CategoryTab>('all');
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [searchInput, setSearchInput] = useState('');
  const [searchResults, setSearchResults] = useState<SearchResultItem[]>([]);
  const [searching, setSearching] = useState(false);

  const customSet = useMemo(() => new Set(customSymbols), [customSymbols]);
  const existingSet = useMemo(() => new Set(quotes.map((q) => q.symbol)), [quotes]);

  const filtered = useMemo(() => {
    const q = queryText.trim().toLowerCase();
    return quotes.filter((item) => {
      const cat = item.assetClass ?? inferAssetClass(item.symbol);
      if (activeCategory !== 'all') {
        if (activeCategory === 'forex') {
          if (cat !== 'forex' && cat !== 'crypto') return false;
        } else if (cat !== activeCategory) {
          return false;
        }
      }
      if (!q) return true;
      return (
        item.shortName.toLowerCase().includes(q) ||
        item.name.toLowerCase().includes(q) ||
        item.symbol.toLowerCase().includes(q) ||
        item.sector.toLowerCase().includes(q)
      );
    });
  }, [quotes, queryText, activeCategory]);

  const positionSymbols = useMemo(
    () => new Set(openPositions.map((p) => p.symbol)),
    [openPositions]
  );

  // Debounced live Yahoo Finance symbol search inside Add modal
  useEffect(() => {
    if (!addModalOpen) return;
    const trimmed = searchInput.trim();
    if (trimmed.length < 2) {
      setSearchResults([]);
      setSearching(false);
      return;
    }
    let cancelled = false;
    setSearching(true);
    const timer = setTimeout(() => {
      fetch(`/api/market/search?q=${encodeURIComponent(trimmed)}`)
        .then((r) => (r.ok ? r.json() : { results: [] }))
        .then((data) => {
          if (!cancelled) {
            setSearchResults(Array.isArray(data?.results) ? data.results : []);
          }
        })
        .catch(() => {
          if (!cancelled) setSearchResults([]);
        })
        .finally(() => {
          if (!cancelled) setSearching(false);
        });
    }, 300);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [addModalOpen, searchInput]);

  const handlePickResult = (item: SearchResultItem) => {
    const inst: NseInstrument = {
      symbol: item.symbol,
      shortName: item.shortName,
      name: item.name,
      sector: item.sector,
      isIndex: item.isIndex,
      assetClass: item.assetClass,
      currency: item.currency,
      decimals: item.decimals,
      tickSize: item.tickSize || 0.05,
      basePrice: 100,
      typicalVolPct: item.assetClass === 'crypto' ? 3.2 : item.assetClass === 'forex' ? 0.65 : 1.5,
      beginnerNote: `Added via live search (${item.sector} · ${item.symbol}). Real-time quotes & candles from Yahoo Finance.`,
    };
    onAddInstrument(inst);
    setAddModalOpen(false);
    setSearchInput('');
    setSearchResults([]);
  };

  return (
    <>
      {/* Mobile Compact Horizontal Ticker Bar */}
      <div
        aria-label="Quick Market Symbol Selector"
        className="lg:hidden w-full flex items-center gap-1.5 overflow-x-auto pb-1"
      >
        <button
          type="button"
          onClick={() => setAddModalOpen(true)}
          className="px-3 py-2 rounded-md border border-emerald-500/40 bg-emerald-950/30 text-emerald-300 text-xs font-semibold shrink-0 inline-flex items-center gap-1"
        >
          <Plus className="w-3.5 h-3.5" aria-hidden="true" />
          Add
        </button>
        {filtered.map((q) => {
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
              <div className="flex items-center gap-1 text-xs font-semibold whitespace-nowrap">
                <span>{q.shortName}</span>
                {q.source === 'simulated' && (
                  <span className="text-[9px] font-mono text-amber-400">SIM</span>
                )}
              </div>
              <div className="flex items-center gap-1.5 font-mono tabular-nums text-[11px] mt-0.5">
                <span className="text-slate-100">{formatInstrumentPrice(q.price, q)}</span>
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
        aria-label="Market Watchlist"
        className="hidden lg:flex w-[264px] shrink-0 bg-[#111824] border border-[#222D40] rounded-lg flex-col overflow-hidden"
      >
        <div className="px-3.5 py-3 border-b border-[#222D40] space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-slate-100">Market Watchlist</h2>
              <span className="text-[10px] text-slate-400 font-mono tabular-nums">
                {quotes.filter((q) => q.source === 'live').length}/{quotes.length} LIVE Yahoo
              </span>
            </div>
            <button
              type="button"
              data-testid="add-symbol-btn"
              onClick={() => setAddModalOpen(true)}
              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold rounded bg-emerald-600/20 hover:bg-emerald-600/35 text-emerald-300 border border-emerald-500/40 transition-colors whitespace-nowrap"
            >
              <Plus className="w-3 h-3" aria-hidden="true" />
              Add Stock
            </button>
          </div>

          {/* Asset-Class Filter Tabs */}
          <div className="grid grid-cols-4 gap-1 bg-[#0B0F17] p-0.5 rounded-md border border-[#1E293B]">
            {CATEGORY_TABS.map((tab) => (
              <button
                key={tab.key}
                type="button"
                onClick={() => setActiveCategory(tab.key)}
                className={`py-1 text-[10px] font-semibold rounded transition-colors whitespace-nowrap ${
                  activeCategory === tab.key
                    ? 'bg-[#1D2B42] text-emerald-300'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {tab.label}
              </button>
            ))}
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
              placeholder="Filter NSE, Gold, Oil, FX..."
              aria-label="Filter market watchlist"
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
            <div className="px-4 py-8 text-center text-xs text-slate-400 space-y-2">
              <div>No matching symbols in this filter.</div>
              <button
                type="button"
                onClick={() => setAddModalOpen(true)}
                className="text-emerald-400 hover:underline font-medium"
              >
                + Search & add a new symbol
              </button>
            </div>
          ) : (
            filtered.map((q) => {
              const isSelected = q.symbol === selectedSymbol;
              const isUp = q.change >= 0;
              const hasPos = positionSymbols.has(q.symbol);
              const isCustom = customSet.has(q.symbol);

              return (
                <div
                  key={q.symbol}
                  className={`group px-3.5 py-2.5 flex items-center justify-between gap-2 transition-colors ${
                    isSelected ? 'bg-[#1A2436]' : 'hover:bg-[#151E2E]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onSelectSymbol(q.symbol)}
                    aria-pressed={isSelected}
                    className="flex-1 min-w-0 text-left flex items-center justify-between gap-2"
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
                        {q.source === 'simulated' && (
                          <span
                            title="Yahoo Finance did not return live data for this ticker"
                            className="text-[9px] font-mono text-amber-400"
                          >
                            SIM
                          </span>
                        )}
                        {hasPos && (
                          <span className="text-[9px] font-mono text-emerald-400">OPEN</span>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-400 truncate mt-0.5">{q.sector}</div>
                    </div>
                    <div className="text-right shrink-0 font-mono tabular-nums">
                      <div className="text-xs font-semibold text-slate-100">
                        {formatInstrumentPrice(q.price, q)}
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
                  {isCustom && !hasPos && (
                    <button
                      type="button"
                      title={`Remove ${q.shortName}`}
                      aria-label={`Remove ${q.shortName}`}
                      onClick={() => onRemoveInstrument(q.symbol)}
                      className="p-1 text-slate-500 hover:text-rose-400 opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  )}
                </div>
              );
            })
          )}
        </div>
      </aside>

      {/* Live Symbol Search Modal */}
      {addModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Add stock, commodity, or forex symbol"
        >
          <div className="w-full max-w-lg bg-[#111824] border border-[#2A374E] rounded-lg shadow-2xl overflow-hidden">
            <div className="px-4 py-3 border-b border-[#222D40] flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold text-white">Add Live Symbol to Watchlist</h3>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Search any NSE stock (`.NS`), BSE (`.BO`), Gold/Oil (`=F`), Forex (`=X`), or Crypto. Saved automatically.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAddModalOpen(false)}
                aria-label="Close modal"
                className="p-1.5 text-slate-400 hover:text-white rounded"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 space-y-3">
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  autoFocus
                  data-testid="symbol-search-input"
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  placeholder="Try: TMCV, ZOMATO, ADANIENT, WIPRO, COPPER, USDJPY..."
                  className="w-full bg-[#0B0F17] border border-[#2A374E] rounded-md pl-9 pr-3 py-2 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-500"
                />
              </div>

              <div className="max-h-72 overflow-y-auto divide-y divide-[#1C2536] border border-[#1E293B] rounded-md bg-[#0B0F17]">
                {searching ? (
                  <div className="px-4 py-6 text-center text-xs text-slate-400">
                    Searching Yahoo Finance live directory...
                  </div>
                ) : searchInput.trim().length < 2 ? (
                  <div className="px-4 py-6 text-center text-xs text-slate-400">
                    Type at least 2 characters (e.g., <strong className="text-slate-200">TMCV</strong>, <strong className="text-slate-200">WIPRO</strong>, <strong className="text-slate-200">USDJPY</strong>, <strong className="text-slate-200">NVDA</strong>).
                  </div>
                ) : searchResults.length === 0 ? (
                  <div className="px-4 py-6 text-center text-xs text-slate-400">
                    No matching live tickers found for “{searchInput}”.
                  </div>
                ) : (
                  searchResults.map((item) => {
                    const alreadyAdded = existingSet.has(item.symbol);
                    return (
                      <div
                        key={item.symbol}
                        className="px-3.5 py-2.5 flex items-center justify-between gap-3 hover:bg-[#151E2E]"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-mono font-semibold text-white">
                              {item.symbol}
                            </span>
                            <span className="text-[10px] text-slate-400">{item.sector}</span>
                          </div>
                          <div className="text-[11px] text-slate-400 truncate">{item.name}</div>
                        </div>
                        <button
                          type="button"
                          disabled={alreadyAdded}
                          onClick={() => handlePickResult(item)}
                          className="px-2.5 py-1 text-xs font-semibold rounded bg-emerald-600 hover:bg-emerald-500 disabled:bg-[#1E293B] disabled:text-slate-500 text-white shrink-0 whitespace-nowrap"
                        >
                          {alreadyAdded ? 'Added' : '+ Add'}
                        </button>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
