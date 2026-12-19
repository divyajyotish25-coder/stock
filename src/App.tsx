import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, signOut, type User } from 'firebase/auth';
import { BookOpen, Cloud, CloudOff, LogIn, LogOut, Pause, Play, Server, X } from 'lucide-react';
import { AgentDeskStrip } from './components/AgentDeskStrip';
import { AutomationView } from './components/AutomationView';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ExecutionPanel } from './components/ExecutionPanel';
import { GoogleLoginGate } from './components/GoogleLoginGate';
import { MarketGuideView } from './components/MarketGuideView';
import { MarketNewsPanel } from './components/MarketNewsPanel';
import { ModelTrainerView } from './components/ModelTrainerView';
import { PlaygroundView } from './components/PlaygroundView';
import { SecurityDeployView } from './components/SecurityDeployView';
import { TradeHistoryView } from './components/TradeHistoryView';
import { TradingChart } from './components/TradingChart';
import { WatchlistRail } from './components/WatchlistRail';
import { evaluateMultiAgentDesk } from './engine/agentDesk';
import { applySlippage, calculateIndianCharges, formatInr } from './engine/indianCharges';
import { computeAllIndicators } from './engine/indicators';
import { trainAdaptiveStrategyModel } from './engine/modelTrainer';
import { evaluateNewsCatalyst } from './engine/newsEngine';
import { NSE_INSTRUMENTS, NSE_SYMBOL_MAP, STRATEGY_META } from './engine/nseCatalog';
import {
  computePositionPlan,
  DEFAULT_STRATEGY_ENABLED,
  DEFAULT_STRATEGY_WEIGHTS,
  evaluateEnsembleSignal,
  evaluatePositionTick,
  PRESET_CONFIGS,
} from './engine/strategyEngine';
import {
  auth,
  completeGoogleRedirectIfPending,
  formatGoogleAuthError,
  signInWithGoogleAccount,
} from './lib/firebase';
import {
  clearCloudTrades,
  ensureCloudPortfolio,
  fetchCloudModelProfile,
  fetchCloudTrades,
  loadLocalModelProfile,
  loadLocalPortfolio,
  loadLocalTrades,
  persistCloudTrade,
  saveCloudModelProfile,
  saveLocalModelProfile,
  saveLocalPortfolio,
  saveLocalTrades,
  updateCloudPortfolio,
} from './lib/persistence';
import type {
  BotLogEntry,
  Candle,
  ChartOverlays,
  LiveQuote,
  MarketNewsItem,
  NseInstrument,
  OpenPosition,
  OrderSide,
  RiskConfig,
  StrategyEnabledMap,
  StrategyKey,
  StrategyWeights,
  Timeframe,
  TradeRecord,
  TrainingResult,
} from './types/market';

const CUSTOM_WATCHLIST_KEY = 'nifty_pulse_custom_instruments_v1';

function loadCustomInstruments(): NseInstrument[] {
  try {
    const raw = localStorage.getItem(CUSTOM_WATCHLIST_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (i): i is NseInstrument =>
        i && typeof i.symbol === 'string' && typeof i.shortName === 'string' && typeof i.name === 'string'
    );
  } catch {
    return [];
  }
}

type TabKey = 'terminal' | 'playground' | 'automation' | 'trainer' | 'history' | 'guide' | 'security';

interface MarketStatusInfo {
  phase: string;
  label: string;
  isOpen: boolean;
  isSquareOffWindow: boolean;
  istTime: string;
}

function AppContent() {
  const [activeTab, setActiveTab] = useState<TabKey>('terminal');
  const [selectedSymbol, setSelectedSymbol] = useState<string>('RELIANCE.NS');
  const [timeframe, setTimeframe] = useState<Timeframe>('5m');

  // Market data & dynamic watchlist state
  const [customInstruments, setCustomInstruments] = useState<NseInstrument[]>(() =>
    loadCustomInstruments()
  );
  const allInstruments = useMemo(() => {
    const map = new Map<string, NseInstrument>();
    for (const inst of NSE_INSTRUMENTS) map.set(inst.symbol, inst);
    for (const inst of customInstruments) {
      if (!map.has(inst.symbol)) map.set(inst.symbol, inst);
    }
    return Array.from(map.values());
  }, [customInstruments]);
  const allInstrumentMap = useMemo(
    () => Object.fromEntries(allInstruments.map((i) => [i.symbol, i])),
    [allInstruments]
  );
  const customSymbols = useMemo(
    () => customInstruments.map((i) => i.symbol),
    [customInstruments]
  );

  const [quotes, setQuotes] = useState<LiveQuote[]>([]);
  const [quotesLoading, setQuotesLoading] = useState<boolean>(true);
  const [candles, setCandles] = useState<Candle[]>([]);
  const [candlesLoading, setCandlesLoading] = useState<boolean>(true);
  const [liveNews, setLiveNews] = useState<MarketNewsItem[]>([]);
  const [newsLoading, setNewsLoading] = useState<boolean>(false);
  const [dataSource, setDataSource] = useState<'live' | 'simulated'>('live');
  const [marketStatus, setMarketStatus] = useState<MarketStatusInfo | null>(null);

  // Chart overlay filters
  const [overlays, setOverlays] = useState<ChartOverlays>({
    ema921: true,
    ema200: true,
    vwap: true,
    supertrend: true,
    bollinger: false,
    cpr: true,
    orb: true,
    volume: true,
    signals: true,
  });

  // Firebase Google Login Gate state
  const envRequireAuth = import.meta.env.VITE_REQUIRE_AUTH === 'true';
  const allowedEmail = (import.meta.env.VITE_ALLOWED_EMAIL || '').trim().toLowerCase();
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState<boolean>(false);
  const [signingIn, setSigningIn] = useState<boolean>(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [guestPreview, setGuestPreview] = useState<boolean>(() => {
    if (envRequireAuth) return false;
    try {
      return sessionStorage.getItem('nifty_pulse_guest_preview') === '1';
    } catch {
      return false;
    }
  });

  // Portfolio & Trade state
  const initialLocal = useMemo(() => loadLocalPortfolio(), []);
  const [startingCapital, setStartingCapital] = useState<number>(initialLocal.startingCapital);
  const [cashBalance, setCashBalance] = useState<number>(initialLocal.cashBalance);
  const [realizedPnl, setRealizedPnl] = useState<number>(initialLocal.realizedPnl);
  const [totalCharges, setTotalCharges] = useState<number>(initialLocal.totalCharges);
  const [openPositions, setOpenPositions] = useState<OpenPosition[]>([]);
  const [tradeHistory, setTradeHistory] = useState<TradeRecord[]>(() => loadLocalTrades());

  // Automation & Strategy state
  const [botRunning, setBotRunning] = useState<boolean>(false);
  const [risk, setRisk] = useState<RiskConfig>(PRESET_CONFIGS.nse_intraday.risk);
  const [weights, setWeights] = useState<StrategyWeights>(() => {
    const saved = loadLocalModelProfile();
    return saved?.weights ?? { ...DEFAULT_STRATEGY_WEIGHTS };
  });
  const [enabledStrategies, setEnabledStrategies] = useState<StrategyEnabledMap>({
    ...DEFAULT_STRATEGY_ENABLED,
  });
  const [appliedProfileName, setAppliedProfileName] = useState<string | null>(
    () => loadLocalModelProfile()?.name ?? null
  );
  const [consecutiveLosses, setConsecutiveLosses] = useState<number>(0);
  const [cooldownUntil, setCooldownUntil] = useState<number>(0);

  // Model Trainer & Self-Training state
  const [isTraining, setIsTraining] = useState<boolean>(false);
  const [trainingResult, setTrainingResult] = useState<TrainingResult | null>(null);
  const [selfTrainCycles, setSelfTrainCycles] = useState<number>(0);

  // Activity Log
  const [logs, setLogs] = useState<BotLogEntry[]>([
    {
      id: 'boot_1',
      time: Date.now(),
      module: 'SCOUT',
      severity: 'info',
      message: 'NSE market scanner connected. Select any stock or click Start Auto-Bot to begin automated paper trading.',
    },
  ]);

  const appendLog = useCallback(
    (module: BotLogEntry['module'], severity: BotLogEntry['severity'], message: string, symbol?: string) => {
      setLogs((prev) => [
        {
          id: `log_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          time: Date.now(),
          module,
          severity,
          message,
          symbol,
        },
        ...prev.slice(0, 49),
      ]);
    },
    []
  );

  // Subscribe to Firebase Google Auth & hydrate cloud portfolio/trades/model when signed in
  useEffect(() => {
    void completeGoogleRedirectIfPending();
    const unsub = onAuthStateChanged(auth, async (nextUser) => {
      if (nextUser && allowedEmail && nextUser.email?.toLowerCase() !== allowedEmail) {
        await signOut(auth);
        setUser(null);
        setAuthError('Access is restricted to the authorized owner Google account.');
        setAuthReady(true);
        return;
      }

      setUser(nextUser);
      setAuthReady(true);
      if (nextUser && nextUser.emailVerified) {
        setAuthError(null);
        try {
          const cloudPortfolio = await ensureCloudPortfolio(
            nextUser.uid,
            nextUser.displayName || nextUser.email || 'NSE Trader',
            loadLocalPortfolio()
          );
          setStartingCapital(cloudPortfolio.startingCapital);
          setCashBalance(cloudPortfolio.cashBalance);
          setRealizedPnl(cloudPortfolio.realizedPnl);
          setTotalCharges(cloudPortfolio.totalCharges);
          saveLocalPortfolio(cloudPortfolio);

          const [cloudTrades, cloudModel] = await Promise.all([
            fetchCloudTrades(nextUser.uid),
            fetchCloudModelProfile(nextUser.uid),
          ]);
          if (cloudTrades.length > 0) {
            setTradeHistory(cloudTrades);
            saveLocalTrades(cloudTrades);
          }
          if (cloudModel) {
            setWeights(cloudModel.weights);
            setRisk((prev) => ({
              ...prev,
              stopLossAtrMult: cloudModel.stopLossAtrMult,
              takeProfitRr: cloudModel.takeProfitRr,
              minConfidence: cloudModel.minConfidence,
            }));
            setAppliedProfileName(cloudModel.name);
            saveLocalModelProfile(cloudModel);
          }
          appendLog('TRAINER', 'success', `Google account synced (${nextUser.displayName || nextUser.email}).`);
        } catch (err) {
          console.error('Cloud hydration error:', err);
        }
      }
    });
    return unsub;
  }, [allowedEmail, appendLog]);

  const handleGoogleSignIn = async () => {
    setAuthError(null);
    setSigningIn(true);
    try {
      await signInWithGoogleAccount();
    } catch (err) {
      setAuthError(formatGoogleAuthError(err));
    } finally {
      setSigningIn(false);
    }
  };

  const handleSignOut = async () => {
    await signOut(auth);
    try {
      sessionStorage.removeItem('nifty_pulse_guest_preview');
    } catch {
      // ignore storage errors
    }
    setGuestPreview(false);
    appendLog('RISK', 'info', 'Signed out of Google account.');
  };

  const handleContinueAsGuest = () => {
    try {
      sessionStorage.setItem('nifty_pulse_guest_preview', '1');
    } catch {
      // ignore storage errors
    }
    setGuestPreview(true);
  };

  const handleRequireGoogleLoginNow = () => {
    try {
      sessionStorage.removeItem('nifty_pulse_guest_preview');
    } catch {
      // ignore storage errors
    }
    setGuestPreview(false);
  };

  const handleAddInstrument = useCallback(
    (inst: NseInstrument) => {
      setCustomInstruments((prev) => {
        if (prev.some((i) => i.symbol === inst.symbol) || NSE_SYMBOL_MAP[inst.symbol]) {
          return prev;
        }
        const next = [...prev, inst];
        try {
          localStorage.setItem(CUSTOM_WATCHLIST_KEY, JSON.stringify(next));
        } catch {
          // ignore storage quota errors
        }
        return next;
      });
      setSelectedSymbol(inst.symbol);
      appendLog('SCOUT', 'success', `Added ${inst.symbol} (${inst.sector}) to your Watchlist.`, inst.symbol);
    },
    [appendLog]
  );

  const handleRemoveInstrument = useCallback(
    (symbol: string) => {
      setCustomInstruments((prev) => {
        const next = prev.filter((i) => i.symbol !== symbol);
        try {
          localStorage.setItem(CUSTOM_WATCHLIST_KEY, JSON.stringify(next));
        } catch {
          // ignore storage errors
        }
        return next;
      });
      if (selectedSymbol === symbol) {
        setSelectedSymbol('RELIANCE.NS');
      }
      appendLog('SCOUT', 'info', `Removed ${symbol} from custom Watchlist.`, symbol);
    },
    [appendLog, selectedSymbol]
  );

  // Fetch live quotes for default + custom symbols every 15s
  const allSymbolsParam = useMemo(
    () => allInstruments.map((i) => i.symbol).join(','),
    [allInstruments]
  );
  const fetchQuotes = useCallback(async () => {
    try {
      const res = await fetch(`/api/market/quotes?symbols=${encodeURIComponent(allSymbolsParam)}`);
      if (!res.ok) return;
      const data = await res.json();
      if (Array.isArray(data.quotes)) {
        setQuotes(data.quotes);
        setDataSource(data.source === 'live' ? 'live' : 'simulated');
      }
      if (data.marketStatus) {
        setMarketStatus(data.marketStatus);
      }
    } catch {
      // Keep existing quotes cleanly
    } finally {
      setQuotesLoading(false);
    }
  }, [allSymbolsParam]);

  useEffect(() => {
    fetchQuotes();
    const timer = setInterval(fetchQuotes, 15000);
    return () => clearInterval(timer);
  }, [fetchQuotes]);

  // Fetch Candles for active symbol + timeframe
  useEffect(() => {
    let cancelled = false;
    setCandlesLoading(true);
    fetch(`/api/market/candles?symbol=${encodeURIComponent(selectedSymbol)}&interval=${encodeURIComponent(timeframe)}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (cancelled || !data || !Array.isArray(data.candles)) return;
        setCandles(data.candles);
        setDataSource(data.source === 'live' ? 'live' : 'simulated');
      })
      .catch(() => {
        // retain prior candles
      })
      .finally(() => {
        if (!cancelled) setCandlesLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedSymbol, timeframe]);

  // Fetch Live Market News Triggers for active NSE symbol
  useEffect(() => {
    let cancelled = false;
    setNewsLoading(true);
    fetch(`/api/market/news?symbol=${encodeURIComponent(selectedSymbol)}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (cancelled || !data || !Array.isArray(data.items)) return;
        setLiveNews(data.items);
      })
      .catch(() => {
        if (!cancelled) setLiveNews([]);
      })
      .finally(() => {
        if (!cancelled) setNewsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedSymbol]);

  const activeInstrument = allInstrumentMap[selectedSymbol] ?? NSE_INSTRUMENTS[0];
  const activeQuote = quotes.find((q) => q.symbol === selectedSymbol);
  const latestCandlePrice = candles.length > 0 ? candles[candles.length - 1].close : activeInstrument.basePrice;
  const currentPrice = latestCandlePrice || activeQuote?.price || activeInstrument.basePrice;

  // Compute all NSE technical indicators, live news catalyst & ensemble decision
  const indicators = useMemo(
    () => (candles.length >= 20 ? computeAllIndicators(candles) : null),
    [candles]
  );

  const liveNewsTrigger = useMemo(
    () => evaluateNewsCatalyst(liveNews, Math.floor(Date.now() / 1000), 96),
    [liveNews]
  );

  const ensembleDecision = useMemo(() => {
    if (!indicators || candles.length < 20) return null;
    return evaluateEnsembleSignal(
      candles,
      indicators,
      candles.length - 1,
      weights,
      enabledStrategies,
      risk,
      liveNewsTrigger
    );
  }, [candles, indicators, weights, enabledStrategies, risk, liveNewsTrigger]);

  const latestAtr = useMemo(() => {
    if (!indicators || candles.length === 0) return currentPrice * 0.006;
    return indicators.atr14[candles.length - 1] ?? currentPrice * 0.006;
  }, [indicators, candles.length, currentPrice]);

  // Unrealized P&L & Total Equity
  const unrealizedPnl = useMemo(() => {
    return openPositions.reduce((sum, pos) => {
      const diff = pos.side === 'BUY' ? pos.currentPrice - pos.entryPrice : pos.entryPrice - pos.currentPrice;
      return sum + diff * pos.quantity;
    }, 0);
  }, [openPositions]);

  const equity = cashBalance + unrealizedPnl;
  const dailyLossPct = startingCapital > 0 ? Math.max(0, (-(realizedPnl + unrealizedPnl) / startingCapital) * 100) : 0;
  const dailyLossTripped = dailyLossPct >= risk.maxDailyLossPct;

  // Persist portfolio changes cleanly
  const syncPortfolio = useCallback(
    (nextCash: number, nextRealized: number, nextCharges: number, nextMode = risk.tradingMode, isReset = false) => {
      const snap = {
        startingCapital: isReset ? 100000 : startingCapital,
        cashBalance: Number(nextCash.toFixed(2)),
        realizedPnl: Number(nextRealized.toFixed(2)),
        totalCharges: Number(nextCharges.toFixed(2)),
        tradingMode: nextMode,
      };
      saveLocalPortfolio(snap);
      if (user && user.emailVerified) {
        updateCloudPortfolio(user.uid, snap, isReset).catch((err) => console.error(err));
      }
    },
    [risk.tradingMode, startingCapital, user]
  );

  // Close a position (full or partial) and persist TradeRecord
  const closePosition = useCallback(
    (pos: OpenPosition, exitQty: number, rawExitPrice: number, exitReason: string) => {
      const closeSide: OrderSide = pos.side === 'BUY' ? 'SELL' : 'BUY';
      const inst = allInstrumentMap[pos.symbol] ?? activeInstrument;
      const execExit = applySlippage(rawExitPrice, closeSide, risk.slippageBps, inst.tickSize);

      const buyP = pos.side === 'BUY' ? pos.entryPrice : execExit;
      const sellP = pos.side === 'BUY' ? execExit : pos.entryPrice;
      const chargeBreak = calculateIndianCharges(buyP, sellP, exitQty, pos.productType, risk.brokerageMode);
      const grossPnl = (sellP - buyP) * exitQty;
      const netPnl = grossPnl - chargeBreak.totalCharges;

      const record: TradeRecord = {
        id: `tr_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        ownerId: user?.uid ?? 'local_paper',
        symbol: pos.symbol,
        name: pos.name,
        side: pos.side,
        productType: pos.productType,
        quantity: exitQty,
        entryPrice: pos.entryPrice,
        exitPrice: execExit,
        grossPnl: Number(grossPnl.toFixed(2)),
        charges: chargeBreak.totalCharges,
        netPnl: Number(netPnl.toFixed(2)),
        exitReason,
        primaryStrategy: pos.primaryStrategy,
        signals: pos.signals,
        regime: pos.regime,
        confidence: pos.confidence,
        entryTime: pos.entryTime,
        exitTime: Date.now(),
        status: 'closed',
      };

      setCashBalance((prevCash) => {
        const nextCash = Number((prevCash + netPnl).toFixed(2));
        setRealizedPnl((prevReal) => {
          const nextReal = Number((prevReal + netPnl).toFixed(2));
          setTotalCharges((prevCh) => {
            const nextCh = Number((prevCh + chargeBreak.totalCharges).toFixed(2));
            syncPortfolio(nextCash, nextReal, nextCh);
            return nextCh;
          });
          return nextReal;
        });
        return nextCash;
      });

      setTradeHistory((prev) => {
        const next = [record, ...prev];
        saveLocalTrades(next);
        return next;
      });

      if (user && user.emailVerified) {
        persistCloudTrade(user.uid, record).catch((err) => console.error(err));
      }

      if (netPnl < 0) {
        setConsecutiveLosses((c) => {
          const next = c + 1;
          if (next >= risk.consecutiveLossLimit) {
            setCooldownUntil(Date.now() + 25_000);
            appendLog(
              'RISK',
              'warning',
              `${next} consecutive losses detected. Engaging risk cooldown before next auto-entry.`
            );
            return 0;
          }
          return next;
        });
      } else {
        setConsecutiveLosses(0);
      }

      appendLog(
        'EXECUTION',
        netPnl >= 0 ? 'success' : 'danger',
        `${exitReason}: Closed ${exitQty} ${pos.shortName} @ ₹${execExit.toFixed(2)} | Net ${formatInr(netPnl, true)} (Charges ₹${chargeBreak.totalCharges.toFixed(2)})`,
        pos.shortName
      );
    },
    [activeInstrument, appendLog, risk.consecutiveLossLimit, risk.slippageBps, syncPortfolio, user]
  );

  // Open a new paper position
  const openNewPosition = useCallback(
    (side: OrderSide, customQty?: number, isAuto = false) => {
      if (side === 'SELL' && risk.productType === 'CNC') {
        appendLog('RISK', 'warning', 'Short selling is disabled in CNC Delivery mode (NSE rule).');
        return;
      }
      if (openPositions.length >= risk.maxOpenPositions) {
        appendLog('RISK', 'warning', `Max open positions (${risk.maxOpenPositions}) reached.`);
        return;
      }
      if (openPositions.some((p) => p.symbol === activeInstrument.symbol)) {
        if (!isAuto) {
          appendLog('RISK', 'warning', `Position already open on ${activeInstrument.shortName}.`);
        }
        return;
      }

      const execPrice = applySlippage(currentPrice, side, risk.slippageBps, activeInstrument.tickSize);
      const plan = computePositionPlan({
        equity,
        entryPrice: execPrice,
        side,
        atr: latestAtr,
        risk,
        tickSize: activeInstrument.tickSize,
      });
      const qty = customQty && customQty > 0 ? customQty : plan.quantity;

      const pos: OpenPosition = {
        id: `pos_${Date.now()}`,
        symbol: activeInstrument.symbol,
        shortName: activeInstrument.shortName,
        name: activeInstrument.name,
        side,
        productType: risk.productType,
        quantity: qty,
        initialQuantity: qty,
        entryPrice: execPrice,
        currentPrice: execPrice,
        stopLoss: plan.stopLoss,
        targetPrice: plan.targetPrice,
        partialTargetPrice: plan.partialTargetPrice,
        partialBooked: false,
        trailingActive: false,
        highWaterMark: execPrice,
        entryTime: Date.now(),
        primaryStrategy: ensembleDecision?.primaryStrategy ?? 'supertrend',
        signals: ensembleDecision?.activeSignals ?? ['supertrend'],
        regime: ensembleDecision?.regime ?? 'trending',
        confidence: ensembleDecision?.confidence ?? 70,
        entryCharges: 0,
      };

      setOpenPositions((prev) => [pos, ...prev]);
      appendLog(
        'EXECUTION',
        'info',
        `${isAuto ? 'Auto-Bot' : 'Manual'} ${side} ${qty} ${activeInstrument.shortName} (${risk.productType}) @ ₹${execPrice.toFixed(2)} | SL ₹${plan.stopLoss.toFixed(2)} · Target ₹${plan.targetPrice.toFixed(2)}`,
        activeInstrument.shortName
      );
    },
    [
      activeInstrument,
      appendLog,
      currentPrice,
      ensembleDecision,
      equity,
      latestAtr,
      openPositions,
      risk,
    ]
  );

  // Real-time live tick & automated bot loop (ticks chart smoothly every 2.2s and evaluates SL/TSL/Target/Auto-Entries)
  const botRefs = useRef({
    botRunning,
    dailyLossTripped,
    cooldownUntil,
    ensembleDecision,
    openPositions,
    latestAtr,
    risk,
    marketStatus,
  });
  botRefs.current = {
    botRunning,
    dailyLossTripped,
    cooldownUntil,
    ensembleDecision,
    openPositions,
    latestAtr,
    risk,
    marketStatus,
  };

  useEffect(() => {
    const interval = setInterval(() => {
      setCandles((prev) => {
        if (prev.length < 20) return prev;
        const last = prev[prev.length - 1];
        const inst = NSE_SYMBOL_MAP[selectedSymbol] ?? NSE_INSTRUMENTS[0];
        const tickVol = Math.max(inst.tickSize, last.close * (inst.typicalVolPct / 100) * 0.045);
        // Subtle realistic micro-tick around live price so chart & P&L update smoothly in real time
        const drift = (Math.random() - 0.492) * tickVol * 1.4;
        const nextClose = Number(
          Math.max(inst.tickSize * 10, Math.round((last.close + drift) / inst.tickSize) * inst.tickSize).toFixed(2)
        );
        const updatedLast: Candle = {
          ...last,
          close: nextClose,
          high: Math.max(last.high, nextClose),
          low: Math.min(last.low, nextClose),
          volume: last.volume + Math.round(Math.random() * 1400 + 250),
        };
        const nextArr = [...prev.slice(0, -1), updatedLast];

        // Update quotes list for active symbol
        setQuotes((qs) =>
          qs.map((q) => {
            if (q.symbol !== selectedSymbol) return q;
            const chg = Number((nextClose - q.previousClose).toFixed(2));
            const pct = q.previousClose > 0 ? Number(((chg / q.previousClose) * 100).toFixed(2)) : 0;
            return { ...q, price: nextClose, change: chg, changePct: pct };
          })
        );

        // Evaluate open positions for SL / Partial Booking / Trailing SL / Target / 3:15 PM MIS Square-Off
        const cur = botRefs.current;
        if (cur.openPositions.length > 0) {
          setOpenPositions((positions) => {
            const surviving: OpenPosition[] = [];
            for (const pos of positions) {
              const livePrice =
                pos.symbol === selectedSymbol
                  ? nextClose
                  : Number(
                      Math.max(
                        0.5,
                        pos.currentPrice + (Math.random() - 0.495) * pos.currentPrice * 0.0012
                      ).toFixed(2)
                    );

              // Check 3:15 PM IST MIS Auto Square-Off
              if (cur.risk.autoSquareOffMis && pos.productType === 'MIS' && cur.marketStatus?.isSquareOffWindow) {
                closePosition(pos, pos.quantity, livePrice, '3:15 PM MIS Auto Square-Off');
                continue;
              }

              const tickEval = evaluatePositionTick(pos, livePrice, cur.latestAtr, cur.risk);
              if (tickEval.event === 'PARTIAL_BOOK') {
                closePosition(pos, tickEval.exitQty, tickEval.exitPrice, 'Partial Target (50% Booked)');
                surviving.push(tickEval.updatedPosition);
              } else if (
                tickEval.event === 'TARGET_HIT' ||
                tickEval.event === 'STOP_LOSS' ||
                tickEval.event === 'TRAILING_SL'
              ) {
                const reasonLabel =
                  tickEval.event === 'TARGET_HIT'
                    ? 'Target Hit'
                    : tickEval.event === 'TRAILING_SL'
                      ? 'Trailing Stop-Loss'
                      : 'Hard Stop-Loss';
                closePosition(pos, tickEval.exitQty, tickEval.exitPrice, reasonLabel);
              } else {
                surviving.push(tickEval.updatedPosition);
              }
            }
            return surviving;
          });
        }

        return nextArr;
      });
    }, 2200);

    return () => clearInterval(interval);
  }, [closePosition, selectedSymbol]);

  // Auto-Bot automated entry scanner (runs every 5s when Start Auto-Bot is active)
  useEffect(() => {
    if (!botRunning) return;
    const scanTimer = setInterval(() => {
      const cur = botRefs.current;
      if (cur.dailyLossTripped) return;
      if (Date.now() < cur.cooldownUntil) return;
      if (!cur.ensembleDecision || cur.ensembleDecision.action === 'HOLD') return;
      if (cur.openPositions.length >= cur.risk.maxOpenPositions) return;
      if (cur.openPositions.some((p) => p.symbol === selectedSymbol)) return;

      openNewPosition(cur.ensembleDecision.action, undefined, true);
    }, 5000);
    return () => clearInterval(scanTimer);
  }, [botRunning, openNewPosition, selectedSymbol]);

  // Run adaptive training on real historical candles + saved trade history
  const handleRunTraining = async (trainSymbol: string, trainTf: Timeframe) => {
    setIsTraining(true);
    try {
      const range = trainTf === '1d' ? '6mo' : trainTf === '1h' ? '1mo' : '5d';
      const res = await fetch(
        `/api/market/candles?symbol=${encodeURIComponent(trainSymbol)}&interval=${encodeURIComponent(trainTf)}&range=${range}`
      );
      const data = res.ok ? await res.json() : null;
      const trainingCandles: Candle[] = Array.isArray(data?.candles) && data.candles.length >= 40 ? data.candles : candles;

      const result = trainAdaptiveStrategyModel({
        symbol: trainSymbol,
        timeframe: trainTf,
        candles: trainingCandles,
        savedTrades: tradeHistory,
        currentWeights: weights,
        enabled: enabledStrategies,
        currentRisk: risk,
      });

      setTrainingResult(result);
      appendLog(
        'TRAINER',
        'success',
        `Trained on ${result.candlesAnalyzed} ${trainSymbol.replace('.NS', '')} (${trainTf}) candles + ${result.historyTradesAnalyzed} ledger trades. Profit Factor: ${result.optimized.profitFactor}, Drawdown: ${result.optimized.maxDrawdownPct}%.`
      );
    } finally {
      setIsTraining(false);
    }
  };

  const handleApplyTraining = useCallback(
    async (result: TrainingResult, sourceLabel = 'Manual Trainer') => {
      const profileName = `${result.symbol.replace('.NS', '')} ${result.timeframe} ${sourceLabel} (${new Date().toLocaleDateString('en-IN')})`;
      setWeights(result.recommendedWeights);
      setRisk((prev) => ({
        ...prev,
        stopLossAtrMult: result.recommendedStopLossAtrMult,
        takeProfitRr: result.recommendedTakeProfitRr,
        minConfidence: result.recommendedMinConfidence,
      }));
      setAppliedProfileName(profileName);
      setTrainingResult(result);
      setSelfTrainCycles((c) => c + 1);

      const profile = {
        id: 'active_profile',
        name: profileName,
        weights: result.recommendedWeights,
        stopLossAtrMult: result.recommendedStopLossAtrMult,
        takeProfitRr: result.recommendedTakeProfitRr,
        minConfidence: result.recommendedMinConfidence,
        winRate: result.optimized.winRate,
        profitFactor: result.optimized.profitFactor,
        maxDrawdownPct: result.optimized.maxDrawdownPct,
        tradesAnalyzed: result.historyTradesAnalyzed,
        candlesAnalyzed: result.candlesAnalyzed,
      };
      saveLocalModelProfile(profile);
      if (user && user.emailVerified) {
        await saveCloudModelProfile(user.uid, profile);
      }
      appendLog('TRAINER', 'success', `Applied learned weights & risk guardrails (${profileName}) to live bot.`);
    },
    [appendLog, user]
  );

  // Save closed blind replay trades directly to Trade History & Firestore DB (deduplicated)
  const handleRecordPlaygroundTrades = useCallback(
    (newTrades: TradeRecord[]) => {
      if (newTrades.length === 0) return;
      const sigOf = (t: TradeRecord) =>
        `${t.symbol}|${t.entryTime}|${t.exitTime}|${t.side}|${t.quantity}|${t.exitReason}`;

      let acceptedForCloud: TradeRecord[] = [];
      setTradeHistory((prev) => {
        const existingIds = new Set(prev.map((t) => t.id));
        const existingSigs = new Set(prev.map(sigOf));
        const uniqueNew: TradeRecord[] = [];
        for (const tr of newTrades) {
          const sig = sigOf(tr);
          if (existingIds.has(tr.id) || existingSigs.has(sig)) continue;
          existingIds.add(tr.id);
          existingSigs.add(sig);
          uniqueNew.push(tr);
        }
        acceptedForCloud = uniqueNew;
        if (uniqueNew.length === 0) return prev;
        const next = [...uniqueNew, ...prev];
        saveLocalTrades(next);
        return next;
      });
      if (user && user.emailVerified && acceptedForCloud.length > 0) {
        acceptedForCloud.forEach((tr) => {
          persistCloudTrade(user.uid, { ...tr, ownerId: user.uid }).catch((err) => console.error(err));
        });
      }
    },
    [user]
  );

  const handleResetPaperAccount = async () => {
    const oldIds = tradeHistory.map((t) => t.id);
    setOpenPositions([]);
    setTradeHistory([]);
    setStartingCapital(100000);
    setCashBalance(100000);
    setRealizedPnl(0);
    setTotalCharges(0);
    setConsecutiveLosses(0);
    setCooldownUntil(0);
    saveLocalTrades([]);
    syncPortfolio(100000, 0, 0, risk.tradingMode, true);
    if (user && user.emailVerified && oldIds.length > 0) {
      await clearCloudTrades(user.uid, oldIds);
    }
    appendLog('RISK', 'info', 'Paper trading account reset to ₹1,00,000.00 starting capital.');
  };

  const activePositionOnSymbol = openPositions.find((p) => p.symbol === selectedSymbol) ?? null;

  // Live 9-Agent Bot Desk state for the main Terminal (includes News Catalyst)
  const liveAgents = useMemo(
    () =>
      evaluateMultiAgentDesk({
        symbolShort: activeInstrument.shortName,
        candles,
        indicators,
        decision: ensembleDecision,
        risk,
        openPositions,
        botRunning,
        dailyLossTripped,
        cooldownActive: Date.now() < cooldownUntil,
        savedTradesCount: tradeHistory.length,
        selfTrainCycles,
        isTraining,
        newsTrigger: liveNewsTrigger,
      }),
    [
      activeInstrument.shortName,
      botRunning,
      candles,
      cooldownUntil,
      dailyLossTripped,
      ensembleDecision,
      indicators,
      isTraining,
      liveNewsTrigger,
      openPositions,
      risk,
      selfTrainCycles,
      tradeHistory.length,
    ]
  );

  // Strict 3-Zone Top Bar with 5 primary links (Market Guide & Render/Security live cleanly in workspace bar)
  const navItems: { key: TabKey; label: string }[] = [
    { key: 'terminal', label: 'Terminal' },
    { key: 'playground', label: 'Playground' },
    { key: 'automation', label: 'Automation' },
    { key: 'trainer', label: 'Model Trainer' },
    { key: 'history', label: 'Trade History' },
  ];

  // Google Login Gate: shown by default on launch until signed in with Google (or Guest Preview in dev)
  const isSignedInWithGoogle = Boolean(user && user.emailVerified);
  if (!authReady) {
    return (
      <div className="min-h-screen bg-[#0B0F17] text-slate-300 flex items-center justify-center text-xs">
        Checking Google Sign-In session...
      </div>
    );
  }

  if (!isSignedInWithGoogle && (envRequireAuth || !guestPreview)) {
    return (
      <GoogleLoginGate
        signingIn={signingIn}
        authError={authError}
        strictAuthRequired={envRequireAuth}
        allowedEmailHint={allowedEmail || undefined}
        onGoogleSignIn={handleGoogleSignIn}
        onContinueAsGuest={!envRequireAuth ? handleContinueAsGuest : undefined}
      />
    );
  }

  return (
    <div className="min-h-screen bg-[#0B0F17] text-slate-100 flex flex-col">
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="sticky top-0 z-30 bg-[#0B0F17]/95 backdrop-blur border-b border-[#222D40]">
        <div className="max-w-[1600px] mx-auto px-4 lg:px-6 h-14 flex items-center justify-between gap-8">
          {/* Zone 1: Single-line Brand Wordmark */}
          <button
            type="button"
            onClick={() => setActiveTab('terminal')}
            className="text-base font-bold tracking-tight text-white whitespace-nowrap shrink-0"
          >
            NiftyPulse Desk
          </button>

          {/* Zone 2: 5 Concise Single-Line Navigation Links */}
          <nav aria-label="Primary" className="hidden md:flex items-center gap-6">
            {navItems.map((item) => {
              const isActive = activeTab === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => setActiveTab(item.key)}
                  className={`py-4 text-sm font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                    isActive
                      ? 'border-emerald-500 text-white'
                      : 'border-transparent text-slate-400 hover:text-slate-100'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: 1 Primary Action Button */}
          <div className="shrink-0">
            <button
              type="button"
              onClick={() => {
                const next = !botRunning;
                setBotRunning(next);
                appendLog(
                  'RISK',
                  next ? 'success' : 'info',
                  next
                    ? `Auto-Bot started in ${risk.productType} (${risk.tradingMode}) mode with ${risk.riskPerTradePct}% risk/trade.`
                    : 'Auto-Bot paused. Existing open positions remain protected by Stop-Loss & Target.'
                );
              }}
              className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
                botRunning
                  ? 'bg-amber-600 hover:bg-amber-500 text-white'
                  : 'bg-emerald-600 hover:bg-emerald-500 text-white'
              }`}
            >
              {botRunning ? (
                <>
                  <Pause className="w-3.5 h-3.5" aria-hidden="true" />
                  Pause Auto-Bot
                </>
              ) : (
                <>
                  <Play className="w-3.5 h-3.5" aria-hidden="true" />
                  Start Auto-Bot
                </>
              )}
            </button>
          </div>
        </div>

        {/* Mobile Secondary Nav Bar */}
        <nav aria-label="Mobile Navigation" className="md:hidden border-t border-[#1C2536] px-3 flex items-center gap-1 overflow-x-auto">
          {navItems.map((item) => (
            <button
              key={item.key}
              type="button"
              onClick={() => setActiveTab(item.key)}
              className={`px-3 py-2.5 text-xs font-medium border-b-2 whitespace-nowrap shrink-0 ${
                activeTab === item.key
                  ? 'border-emerald-500 text-white'
                  : 'border-transparent text-slate-400'
              }`}
            >
              {item.label}
            </button>
          ))}
        </nav>
      </header>

      {/* Workspace Session & Cloud Sync Strip (inside workspace, below header) */}
      <div className="border-b border-[#1A2333] bg-[#0E141F]">
        <div className="max-w-[1600px] mx-auto px-4 lg:px-6 py-2 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-400">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="text-slate-200 font-medium">
              {marketStatus ? marketStatus.label : 'NSE India Equity Market (IST)'}
            </span>
            {marketStatus && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums text-slate-300">{marketStatus.istTime} IST</span>
              </>
            )}
            <span aria-hidden="true">·</span>
            <span>Paper Account (Zero Real Capital Risk)</span>
            <span aria-hidden="true">·</span>
            <span>
              Daily Risk Used:{' '}
              <strong className={`font-mono tabular-nums ${dailyLossTripped ? 'text-rose-400' : 'text-slate-200'}`}>
                {dailyLossPct.toFixed(2)}% / {risk.maxDailyLossPct}%
              </strong>
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => setActiveTab('guide')}
              className={`inline-flex items-center gap-1 transition-colors whitespace-nowrap ${
                activeTab === 'guide' ? 'text-emerald-400 font-medium' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <BookOpen className="w-3.5 h-3.5" aria-hidden="true" />
              Market Guide
            </button>
            <span aria-hidden="true" className="text-slate-600">·</span>
            <button
              type="button"
              onClick={() => setActiveTab('security')}
              className={`inline-flex items-center gap-1 transition-colors whitespace-nowrap ${
                activeTab === 'security' ? 'text-emerald-400 font-medium' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Server className="w-3.5 h-3.5" aria-hidden="true" />
              Render & Security
            </button>
            <span aria-hidden="true" className="text-slate-600">·</span>
            {authReady && user ? (
              <div className="flex items-center gap-2.5">
                <span className="inline-flex items-center gap-1.5 text-emerald-400">
                  {user.photoURL ? (
                    <img
                      src={user.photoURL}
                      alt=""
                      referrerPolicy="no-referrer"
                      className="w-4 h-4 rounded-full border border-emerald-500/50"
                    />
                  ) : (
                    <Cloud className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                  <span className="truncate max-w-[140px]">{user.displayName || user.email}</span>
                </span>
                <button
                  type="button"
                  onClick={handleSignOut}
                  className="inline-flex items-center gap-1 text-slate-400 hover:text-white transition-colors whitespace-nowrap"
                >
                  <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
                  Sign Out
                </button>
              </div>
            ) : (
              <button
                type="button"
                disabled={signingIn}
                onClick={handleGoogleSignIn}
                className="inline-flex items-center gap-1.5 text-slate-100 hover:text-emerald-400 transition-colors whitespace-nowrap font-medium"
              >
                <CloudOff className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
                <LogIn className="w-3.5 h-3.5" aria-hidden="true" />
                {signingIn ? 'Signing in...' : 'Sign in with Google'}
              </button>
            )}
          </div>
        </div>
        {authError && (
          <div className="max-w-[1600px] mx-auto px-4 lg:px-6 pb-2 text-xs text-rose-400">
            {authError}
          </div>
        )}
      </div>

      {/* Main Content Viewport */}
      <main className="flex-1 max-w-[1600px] w-full mx-auto px-4 lg:px-6 py-5">
        {activeTab === 'terminal' && (
          <div className="flex flex-col lg:flex-row gap-4 items-start">
            <WatchlistRail
              quotes={quotes}
              selectedSymbol={selectedSymbol}
              onSelectSymbol={setSelectedSymbol}
              openPositions={openPositions}
              loading={quotesLoading}
              customSymbols={customSymbols}
              onAddInstrument={handleAddInstrument}
              onRemoveInstrument={handleRemoveInstrument}
            />

            {/* Center Column: Live 8-Agent Desk + Chart + Open Positions + Decision Log */}
            <div className="flex-1 min-w-0 w-full space-y-4">
              <AgentDeskStrip agents={liveAgents} compactColumns />

              <TradingChart
                instrument={activeInstrument}
                candles={candles}
                indicators={indicators}
                timeframe={timeframe}
                onChangeTimeframe={setTimeframe}
                overlays={overlays}
                onToggleOverlay={(key) => setOverlays((prev) => ({ ...prev, [key]: !prev[key] }))}
                activePosition={activePositionOnSymbol}
                dataSource={dataSource}
                loading={candlesLoading}
              />

              {/* Open Positions & Automation Activity Split */}
              <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
                <section className="xl:col-span-7 bg-[#111824] border border-[#222D40] rounded-lg overflow-hidden">
                  <div className="px-4 py-3 border-b border-[#222D40] flex items-center justify-between">
                    <h2 className="text-sm font-semibold text-white">Open Paper Positions ({openPositions.length})</h2>
                    {openPositions.length > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          openPositions.forEach((p) => closePosition(p, p.quantity, p.currentPrice, 'Manual Square-Off All'));
                          setOpenPositions([]);
                        }}
                        className="text-xs text-rose-400 hover:text-rose-300 font-medium whitespace-nowrap"
                      >
                        Square Off All
                      </button>
                    )}
                  </div>

                  {openPositions.length === 0 ? (
                    <div className="px-4 py-8 text-center text-xs text-slate-400">
                      No open positions. Place a paper trade on the right or click Start Auto-Bot to trade automatically when NSE setups align.
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="border-b border-[#222D40] text-[11px] text-slate-400 bg-[#0E141F]">
                            <th className="py-2 px-3 font-medium">Stock</th>
                            <th className="py-2 px-3 font-medium">Side</th>
                            <th className="py-2 px-3 font-medium text-right">Qty</th>
                            <th className="py-2 px-3 font-medium text-right">Entry / LTP</th>
                            <th className="py-2 px-3 font-medium text-right">SL / Target</th>
                            <th className="py-2 px-3 font-medium text-right">Live P&L</th>
                            <th className="py-2 px-3 font-medium text-right">Action</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#1C2536] text-xs font-mono tabular-nums">
                          {openPositions.map((pos) => {
                            const pnl =
                              (pos.side === 'BUY' ? pos.currentPrice - pos.entryPrice : pos.entryPrice - pos.currentPrice) *
                              pos.quantity;
                            return (
                              <tr key={pos.id} className="hover:bg-[#151E2E]">
                                <td className="py-2.5 px-3 font-sans">
                                  <div className="font-semibold text-slate-100">{pos.shortName}</div>
                                  <div className="text-[11px] text-slate-400">
                                    {pos.productType} · {STRATEGY_META[pos.primaryStrategy]?.shortLabel}
                                  </div>
                                </td>
                                <td className="py-2.5 px-3">
                                  <span className={pos.side === 'BUY' ? 'text-emerald-400 font-semibold' : 'text-rose-400 font-semibold'}>
                                    {pos.side}
                                  </span>
                                </td>
                                <td className="py-2.5 px-3 text-right text-slate-200">{pos.quantity}</td>
                                <td className="py-2.5 px-3 text-right">
                                  <div className="text-slate-300">₹{pos.entryPrice.toFixed(2)}</div>
                                  <div className="text-slate-100 font-semibold">₹{pos.currentPrice.toFixed(2)}</div>
                                </td>
                                <td className="py-2.5 px-3 text-right text-[11px]">
                                  <div className="text-rose-400">
                                    {pos.trailingActive ? 'TSL ' : 'SL '}₹{pos.stopLoss.toFixed(2)}
                                  </div>
                                  <div className="text-emerald-400">TGT ₹{pos.targetPrice.toFixed(2)}</div>
                                </td>
                                <td className={`py-2.5 px-3 text-right font-semibold ${pnl >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                                  {formatInr(pnl, true)}
                                </td>
                                <td className="py-2.5 px-3 text-right font-sans">
                                  <button
                                    type="button"
                                    aria-label={`Close ${pos.shortName} position`}
                                    onClick={() => {
                                      closePosition(pos, pos.quantity, pos.currentPrice, 'Manual Exit');
                                      setOpenPositions((prev) => prev.filter((item) => item.id !== pos.id));
                                    }}
                                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium bg-[#182234] hover:bg-rose-900/60 text-slate-200 border border-[#2B3B55] rounded transition-colors whitespace-nowrap"
                                  >
                                    <X className="w-3 h-3" aria-hidden="true" />
                                    Exit
                                  </button>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </section>

                {/* Live Automation Decision Log */}
                <section className="xl:col-span-5 bg-[#111824] border border-[#222D40] rounded-lg overflow-hidden flex flex-col">
                  <div className="px-4 py-3 border-b border-[#222D40] flex items-center justify-between">
                    <h2 className="text-sm font-semibold text-white">Bot Decision Log</h2>
                    <span className="text-xs text-slate-400">
                      {logs.length} {logs.length === 1 ? 'event' : 'events'}
                    </span>
                  </div>
                  <div className="divide-y divide-[#1C2536] max-h-56 overflow-y-auto text-xs">
                    {logs.map((entry) => (
                      <div key={entry.id} className="px-4 py-2 flex items-start gap-2.5">
                        <span className="font-mono tabular-nums text-[11px] text-slate-500 shrink-0 mt-0.5">
                          {new Date(entry.time).toLocaleTimeString('en-IN', {
                            hour: '2-digit',
                            minute: '2-digit',
                            second: '2-digit',
                            hour12: false,
                          })}
                        </span>
                        <span
                          className={`font-mono text-[10px] font-semibold shrink-0 mt-0.5 w-16 ${
                            entry.severity === 'success'
                              ? 'text-emerald-400'
                              : entry.severity === 'danger'
                                ? 'text-rose-400'
                                : entry.severity === 'warning'
                                  ? 'text-amber-400'
                                  : 'text-sky-400'
                          }`}
                        >
                          {entry.module}
                        </span>
                        <span className="text-slate-300 leading-snug">{entry.message}</span>
                      </div>
                    ))}
                  </div>
                </section>
              </div>

              <MarketNewsPanel
                symbolShort={activeInstrument.shortName}
                trigger={liveNewsTrigger}
                modeLabel={
                  (activeInstrument.assetClass ?? 'nse') === 'nse'
                    ? 'Live Indian Market News'
                    : `Live ${activeInstrument.sector} News`
                }
                loading={newsLoading}
              />
            </div>

            <ExecutionPanel
              instrument={activeInstrument}
              currentPrice={currentPrice}
              atr={latestAtr}
              equity={equity}
              cashBalance={cashBalance}
              realizedPnl={realizedPnl}
              unrealizedPnl={unrealizedPnl}
              totalCharges={totalCharges}
              startingCapital={startingCapital}
              decision={ensembleDecision}
              risk={risk}
              botRunning={botRunning}
              dailyLossTripped={dailyLossTripped}
              onExecuteManualOrder={(side, qty) => openNewPosition(side, qty, false)}
            />
          </div>
        )}

        {activeTab === 'playground' && (
          <PlaygroundView
            defaultSymbol={selectedSymbol}
            instruments={allInstruments}
            weights={weights}
            enabledStrategies={enabledStrategies}
            risk={risk}
            overlays={overlays}
            onToggleOverlay={(key) => setOverlays((prev) => ({ ...prev, [key]: !prev[key] }))}
            ownerId={user?.uid ?? 'local_paper'}
            isCloudSynced={Boolean(user && user.emailVerified)}
            allSavedTrades={tradeHistory}
            selfTrainCycles={selfTrainCycles}
            onRecordPlaygroundTrades={handleRecordPlaygroundTrades}
            onApplySelfTrainedModel={handleApplyTraining}
          />
        )}

        {activeTab === 'automation' && (
          <AutomationView
            risk={risk}
            weights={weights}
            enabled={enabledStrategies}
            onChangeRisk={(next) => {
              setRisk(next);
              syncPortfolio(cashBalance, realizedPnl, totalCharges, next.tradingMode);
            }}
            onChangeWeight={(key: StrategyKey, value: number) =>
              setWeights((prev) => ({ ...prev, [key]: value }))
            }
            onToggleStrategy={(key: StrategyKey) =>
              setEnabledStrategies((prev) => ({ ...prev, [key]: !prev[key] }))
            }
            onApplyPreset={(presetKey) => {
              const p = PRESET_CONFIGS[presetKey];
              setRisk({ ...p.risk });
              setWeights({ ...p.weights });
              syncPortfolio(cashBalance, realizedPnl, totalCharges, p.risk.tradingMode);
              appendLog('RISK', 'info', `Applied preset: ${p.label}.`);
            }}
          />
        )}

        {activeTab === 'trainer' && (
          <ModelTrainerView
            selectedSymbol={selectedSymbol}
            selectedTimeframe={timeframe}
            savedTradesCount={tradeHistory.length}
            isTraining={isTraining}
            trainingResult={trainingResult}
            appliedProfileName={appliedProfileName}
            onRunTraining={handleRunTraining}
            onApplyTraining={handleApplyTraining}
          />
        )}

        {activeTab === 'history' && (
          <TradeHistoryView
            trades={tradeHistory}
            isCloudSynced={Boolean(user && user.emailVerified)}
            onResetAccount={handleResetPaperAccount}
          />
        )}

        {activeTab === 'guide' && <MarketGuideView />}

        {activeTab === 'security' && (
          <SecurityDeployView
            isAuthenticated={isSignedInWithGoogle}
            userName={user?.displayName ?? null}
            userEmail={user?.email ?? null}
            userPhotoUrl={user?.photoURL ?? null}
            envRequireAuth={envRequireAuth}
            allowedEmail={allowedEmail}
            signingIn={signingIn}
            onSignIn={handleGoogleSignIn}
            onSignOut={handleSignOut}
            onShowLoginGate={handleRequireGoogleLoginNow}
          />
        )}
      </main>
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AppContent />
    </ErrorBoundary>
  );
}
