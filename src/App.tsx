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
import { formatInr } from './engine/indianCharges';
import { computeAllIndicators } from './engine/indicators';
import { trainAdaptiveStrategyModel } from './engine/modelTrainer';
import { evaluateNewsCatalyst } from './engine/newsEngine';
import { formatInstrumentPrice, NSE_INSTRUMENTS, NSE_SYMBOL_MAP, STRATEGY_META } from './engine/nseCatalog';
import {
  DEFAULT_STRATEGY_ENABLED,
  DEFAULT_STRATEGY_WEIGHTS,
  evaluateEnsembleSignal,
  PRESET_CONFIGS,
} from './engine/strategyEngine';
import {
  closeServerPositions,
  fetchServerBotState,
  hydrateServerBotFromSnapshot,
  pauseServerBot,
  placeServerManualOrder,
  recordServerTrades,
  resetServerBotAccount,
  startServerBot,
  updateServerBotConfig,
} from './lib/botApi';
import {
  auth,
  completeGoogleRedirectIfPending,
  formatGoogleAuthError,
  signInWithGoogleAccount,
} from './lib/firebase';
import {
  clearCloudTrades,
  ensureCloudPortfolio,
  fetchCloudBotState,
  fetchCloudModelProfile,
  fetchCloudTrades,
  loadLocalBotBackup,
  loadLocalModelProfile,
  loadLocalPortfolio,
  loadLocalTrades,
  persistCloudTrade,
  saveCloudBotState,
  saveCloudModelProfile,
  saveLocalBotBackup,
  saveLocalModelProfile,
  saveLocalPortfolio,
  saveLocalTrades,
  updateCloudPortfolio,
  type SavedBotBackup,
} from './lib/persistence';
import type { ServerBotState } from './server/autoBotEngine';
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

  // Hydrate initial state from local backup so reopening the screen never flashes empty/reset state
  const initialLocal = useMemo(() => loadLocalPortfolio(), []);
  const initialBotBackup = useMemo(() => loadLocalBotBackup(), []);
  const initialModel = useMemo(() => loadLocalModelProfile(), []);

  const [startingCapital, setStartingCapital] = useState<number>(initialLocal.startingCapital);
  const [cashBalance, setCashBalance] = useState<number>(initialLocal.cashBalance);
  const [realizedPnl, setRealizedPnl] = useState<number>(initialLocal.realizedPnl);
  const [totalCharges, setTotalCharges] = useState<number>(initialLocal.totalCharges);
  const [openPositions, setOpenPositions] = useState<OpenPosition[]>(
    () => initialBotBackup?.openPositions ?? []
  );
  const [tradeHistory, setTradeHistory] = useState<TradeRecord[]>(() => loadLocalTrades());

  // Automation & Strategy state (backed by 24x7 server Auto-Bot engine + Firestore + localStorage)
  const [botRunning, setBotRunning] = useState<boolean>(() => initialBotBackup?.botRunning ?? false);
  const [botStartedAt, setBotStartedAt] = useState<number | null>(() => initialBotBackup?.startedAt ?? null);
  const [botLastScanAt, setBotLastScanAt] = useState<number | null>(() => initialBotBackup?.lastScanAt ?? null);
  const [botScanCount, setBotScanCount] = useState<number>(() => initialBotBackup?.scanCount ?? 0);
  const [botDayKey, setBotDayKey] = useState<string>(() => initialBotBackup?.dayKey ?? '');
  const [botDayRealizedPnl, setBotDayRealizedPnl] = useState<number>(() => initialBotBackup?.dayRealizedPnl ?? 0);
  const [botDayTradesCount, setBotDayTradesCount] = useState<number>(() => initialBotBackup?.dayTradesCount ?? 0);
  const [botUpdatedAt, setBotUpdatedAt] = useState<number>(() => initialBotBackup?.updatedAt ?? 0);
  const [botBusy, setBotBusy] = useState<boolean>(false);
  const [serverConnected, setServerConnected] = useState<boolean>(false);

  const [risk, setRisk] = useState<RiskConfig>(
    () => initialBotBackup?.risk ? { ...PRESET_CONFIGS.nse_intraday.risk, ...initialBotBackup.risk } : PRESET_CONFIGS.nse_intraday.risk
  );
  const [weights, setWeights] = useState<StrategyWeights>(
    () => initialBotBackup?.weights ?? initialModel?.weights ?? { ...DEFAULT_STRATEGY_WEIGHTS }
  );
  const [enabledStrategies, setEnabledStrategies] = useState<StrategyEnabledMap>(
    () => initialBotBackup?.enabledStrategies ?? { ...DEFAULT_STRATEGY_ENABLED }
  );
  const [appliedProfileName, setAppliedProfileName] = useState<string | null>(
    () => initialBotBackup?.appliedProfileName ?? initialModel?.name ?? null
  );
  const [consecutiveLosses, setConsecutiveLosses] = useState<number>(
    () => initialBotBackup?.consecutiveLosses ?? 0
  );
  const [cooldownUntil, setCooldownUntil] = useState<number>(() => initialBotBackup?.cooldownUntil ?? 0);

  // Model Trainer & Self-Training state
  const [isTraining, setIsTraining] = useState<boolean>(false);
  const [trainingResult, setTrainingResult] = useState<TrainingResult | null>(null);
  const [selfTrainCycles, setSelfTrainCycles] = useState<number>(() => initialBotBackup?.selfTrainCycles ?? 0);

  // Activity Log
  const [logs, setLogs] = useState<BotLogEntry[]>(
    () =>
      initialBotBackup?.logs && initialBotBackup.logs.length > 0
        ? initialBotBackup.logs
        : [
            {
              id: 'boot_1',
              time: Date.now(),
              module: 'SCOUT',
              severity: 'info',
              message:
                'Always-on server Auto-Bot connected. Start Auto-Bot once and it keeps running 24×7 even when you close the screen.',
            },
          ]
  );

  // Active watchlist symbols monitored by the background server bot (up to 16)
  const botWatchSymbols = useMemo(() => {
    const core = [
      'RELIANCE.NS',
      'TCS.NS',
      'HDFCBANK.NS',
      'ICICIBANK.NS',
      'INFY.NS',
      'SBIN.NS',
      'GC=F',
      'CL=F',
      'EURUSD=X',
      selectedSymbol,
      ...customSymbols,
    ];
    return Array.from(new Set(core)).slice(0, 16);
  }, [customSymbols, selectedSymbol]);

  const syncedCloudTradeIdsRef = useRef<Set<string>>(new Set());
  const cloudHydratedRef = useRef<boolean>(false);
  const lastCloudBotSaveRef = useRef<number>(0);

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

  // Apply authoritative state returned by the 24x7 server Auto-Bot engine
  const applyServerBotState = useCallback(
    (s: ServerBotState, syncUser: User | null = user) => {
      setServerConnected(true);
      setBotRunning(s.botRunning);
      setBotStartedAt(s.startedAt);
      setBotLastScanAt(s.lastScanAt);
      setBotScanCount(s.scanCount);
      setStartingCapital(s.startingCapital);
      setCashBalance(s.cashBalance);
      setRealizedPnl(s.realizedPnl);
      setTotalCharges(s.totalCharges);
      setOpenPositions(s.openPositions);
      setTradeHistory(s.tradeHistory);
      setRisk((prev) => ({ ...prev, ...s.risk }));
      setWeights(s.weights);
      setEnabledStrategies(s.enabledStrategies);
      setAppliedProfileName(s.appliedProfileName);
      setConsecutiveLosses(s.consecutiveLosses);
      setCooldownUntil(s.cooldownUntil);
      setBotDayKey(s.dayKey);
      setBotDayRealizedPnl(s.dayRealizedPnl);
      setBotDayTradesCount(s.dayTradesCount);
      setSelfTrainCycles(s.selfTrainCycles);
      setLogs(s.logs);
      setBotUpdatedAt(s.updatedAt);

      const portSnap = {
        startingCapital: s.startingCapital,
        cashBalance: s.cashBalance,
        realizedPnl: s.realizedPnl,
        totalCharges: s.totalCharges,
        tradingMode: s.risk.tradingMode,
      };
      saveLocalPortfolio(portSnap);
      saveLocalTrades(s.tradeHistory);
      const botBackup: SavedBotBackup = {
        botRunning: s.botRunning,
        startedAt: s.startedAt,
        lastScanAt: s.lastScanAt,
        scanCount: s.scanCount,
        selectedSymbol: s.selectedSymbol,
        timeframe: s.timeframe,
        watchSymbols: s.watchSymbols,
        openPositions: s.openPositions,
        risk: s.risk,
        weights: s.weights,
        enabledStrategies: s.enabledStrategies,
        appliedProfileName: s.appliedProfileName,
        consecutiveLosses: s.consecutiveLosses,
        cooldownUntil: s.cooldownUntil,
        dayKey: s.dayKey,
        dayRealizedPnl: s.dayRealizedPnl,
        dayTradesCount: s.dayTradesCount,
        selfTrainCycles: s.selfTrainCycles,
        logs: s.logs,
        updatedAt: s.updatedAt,
      };
      saveLocalBotBackup(botBackup);

      // Sync new background trades & portfolio changes back to Firestore when signed in with Google
      if (syncUser && syncUser.emailVerified && cloudHydratedRef.current) {
        for (const tr of s.tradeHistory.slice(0, 30)) {
          if (!syncedCloudTradeIdsRef.current.has(tr.id)) {
            syncedCloudTradeIdsRef.current.add(tr.id);
            persistCloudTrade(syncUser.uid, { ...tr, ownerId: syncUser.uid }).catch(() => {
              syncedCloudTradeIdsRef.current.delete(tr.id);
            });
          }
        }
        if (Date.now() - lastCloudBotSaveRef.current > 10_000) {
          lastCloudBotSaveRef.current = Date.now();
          updateCloudPortfolio(syncUser.uid, portSnap).catch(() => {});
          saveCloudBotState(syncUser.uid, botBackup).catch(() => {});
        }
      }
    },
    [user]
  );

  // Restore saved symbol/timeframe from local backup on first mount only
  useEffect(() => {
    if (initialBotBackup?.selectedSymbol) {
      setSelectedSymbol(initialBotBackup.selectedSymbol);
    }
    if (initialBotBackup?.timeframe) {
      setTimeframe(initialBotBackup.timeframe);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Subscribe to Firebase Google Auth & reconcile Cloud Firestore + 24x7 Server Auto-Bot state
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
          const [cloudPortfolio, cloudTrades, cloudModel, cloudBot] = await Promise.all([
            ensureCloudPortfolio(
              nextUser.uid,
              nextUser.displayName || nextUser.email || 'NSE Trader',
              loadLocalPortfolio()
            ),
            fetchCloudTrades(nextUser.uid),
            fetchCloudModelProfile(nextUser.uid),
            fetchCloudBotState(nextUser.uid),
          ]);

          for (const tr of cloudTrades) syncedCloudTradeIdsRef.current.add(tr.id);

          // Hydrate the server from Firestore if server is fresh (e.g. after Render cold restart)
          const hydrated = await hydrateServerBotFromSnapshot({
            startingCapital: cloudPortfolio.startingCapital,
            cashBalance: cloudPortfolio.cashBalance,
            realizedPnl: cloudPortfolio.realizedPnl,
            totalCharges: cloudPortfolio.totalCharges,
            botRunning: cloudBot?.botRunning,
            openPositions: cloudBot?.openPositions,
            selectedSymbol: cloudBot?.selectedSymbol,
            timeframe: cloudBot?.timeframe,
            watchSymbols: cloudBot?.watchSymbols,
            risk: cloudBot?.risk,
            weights: cloudBot?.weights ?? cloudModel?.weights,
            enabledStrategies: cloudBot?.enabledStrategies,
            appliedProfileName: cloudBot?.appliedProfileName ?? cloudModel?.name ?? null,
            selfTrainCycles: cloudBot?.selfTrainCycles,
            logs: cloudBot?.logs,
            tradeHistory: cloudTrades,
            updatedAt: cloudBot?.updatedAt ?? 0,
          });

          cloudHydratedRef.current = true;
          if (hydrated?.state) {
            applyServerBotState(hydrated.state, nextUser);
            appendLog(
              'TRAINER',
              'success',
              `Synced with Google account (${nextUser.displayName || nextUser.email})${hydrated.state.botRunning ? ' · 24×7 Auto-Bot active' : ''}.`
            );
          } else {
            setStartingCapital(cloudPortfolio.startingCapital);
            setCashBalance(cloudPortfolio.cashBalance);
            setRealizedPnl(cloudPortfolio.realizedPnl);
            setTotalCharges(cloudPortfolio.totalCharges);
            if (cloudTrades.length > 0) setTradeHistory(cloudTrades);
            if (cloudModel) {
              setWeights(cloudModel.weights);
              setAppliedProfileName(cloudModel.name);
            }
          }
        } catch (err) {
          cloudHydratedRef.current = true;
          console.error('Cloud hydration error:', err);
        }
      } else {
        // Guest preview: hydrate server from localStorage backup if server restarted
        cloudHydratedRef.current = false;
        const localPort = loadLocalPortfolio();
        const localTrades = loadLocalTrades();
        const localBot = loadLocalBotBackup();
        const hydrated = await hydrateServerBotFromSnapshot({
          startingCapital: localPort.startingCapital,
          cashBalance: localPort.cashBalance,
          realizedPnl: localPort.realizedPnl,
          totalCharges: localPort.totalCharges,
          tradeHistory: localTrades,
          ...(localBot ?? {}),
        });
        if (hydrated?.state) {
          applyServerBotState(hydrated.state, null);
        }
      }
    });
    return unsub;
  }, [allowedEmail, appendLog, applyServerBotState]);

  // Poll the 24x7 Server Auto-Bot state every 5s while the screen is open (server runs 24x7 even when closed)
  useEffect(() => {
    if (!authReady) return;
    let active = true;
    const poll = async () => {
      const res = await fetchServerBotState();
      if (!active || !res?.state) return;
      applyServerBotState(res.state, user);
    };
    const timer = setInterval(poll, 5000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [applyServerBotState, authReady, user]);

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

  // Persist portfolio & bot backup helper (used after mutations / config changes)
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

  const pushConfigToServerAndCloud = useCallback(
    async (patch: {
      selectedSymbol?: string;
      timeframe?: Timeframe;
      watchSymbols?: string[];
      risk?: RiskConfig;
      weights?: StrategyWeights;
      enabledStrategies?: StrategyEnabledMap;
      appliedProfileName?: string | null;
      selfTrainCycles?: number;
      botRunning?: boolean;
    }) => {
      const res = await updateServerBotConfig(patch);
      if (res?.state) {
        applyServerBotState(res.state, user);
        if (user && user.emailVerified) {
          lastCloudBotSaveRef.current = Date.now();
          await saveCloudBotState(user.uid, {
            botRunning: res.state.botRunning,
            startedAt: res.state.startedAt,
            lastScanAt: res.state.lastScanAt,
            scanCount: res.state.scanCount,
            selectedSymbol: res.state.selectedSymbol,
            timeframe: res.state.timeframe,
            watchSymbols: res.state.watchSymbols,
            openPositions: res.state.openPositions,
            risk: res.state.risk,
            weights: res.state.weights,
            enabledStrategies: res.state.enabledStrategies,
            appliedProfileName: res.state.appliedProfileName,
            consecutiveLosses: res.state.consecutiveLosses,
            cooldownUntil: res.state.cooldownUntil,
            dayKey: res.state.dayKey,
            dayRealizedPnl: res.state.dayRealizedPnl,
            dayTradesCount: res.state.dayTradesCount,
            selfTrainCycles: res.state.selfTrainCycles,
            logs: res.state.logs,
            updatedAt: res.state.updatedAt,
          }).catch(() => {});
        }
      }
    },
    [applyServerBotState, user]
  );

  // Close a position via the authoritative server engine
  const closePosition = useCallback(
    async (pos: OpenPosition, _exitQty: number, _rawExitPrice: number, exitReason: string) => {
      const res = await closeServerPositions({ positionId: pos.id, reason: exitReason });
      if (res?.state) {
        applyServerBotState(res.state, user);
      }
    },
    [applyServerBotState, user]
  );

  const closeAllPositions = useCallback(async () => {
    const res = await closeServerPositions({ closeAll: true, reason: 'Manual Square-Off All' });
    if (res?.state) {
      applyServerBotState(res.state, user);
    }
  }, [applyServerBotState, user]);

  // Open a new paper position directly on the server engine (so closing the screen still protects SL/Target)
  const openNewPosition = useCallback(
    async (side: OrderSide, customQty?: number) => {
      const data = await placeServerManualOrder({
        symbol: activeInstrument.symbol,
        side,
        quantity: customQty && customQty > 0 ? customQty : undefined,
        priceHint: currentPrice,
        atrHint: latestAtr,
        primaryStrategy: ensembleDecision?.primaryStrategy ?? 'supertrend',
        signals: ensembleDecision?.activeSignals ?? ['supertrend'],
        regime: ensembleDecision?.regime ?? 'trending',
        confidence: ensembleDecision?.confidence ?? 70,
      });
      if (data.state) {
        applyServerBotState(data.state, user);
      }
      if (data.error) {
        appendLog('RISK', 'warning', data.error, activeInstrument.shortName);
      }
    },
    [activeInstrument, appendLog, applyServerBotState, currentPrice, ensembleDecision, latestAtr, user]
  );

  // Keep the latest real candle close synchronized with the latest real quote from Yahoo Finance (no fake ticks!)
  useEffect(() => {
    const timer = setInterval(() => {
      fetch(`/api/market/candles?symbol=${encodeURIComponent(selectedSymbol)}&interval=${encodeURIComponent(timeframe)}`)
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (data && Array.isArray(data.candles) && data.candles.length >= 20) {
            setCandles(data.candles);
            setDataSource(data.source === 'live' ? 'live' : 'simulated');
          }
        })
        .catch(() => {
          // Retain current live candles on transient failure
        });
    }, 20_000);
    return () => clearInterval(timer);
  }, [selectedSymbol, timeframe]);

  // Keep server watchSymbols & selectedSymbol synced whenever user switches asset or adds/removes custom stocks
  useEffect(() => {
    if (!serverConnected) return;
    const t = setTimeout(() => {
      void updateServerBotConfig({
        selectedSymbol,
        timeframe,
        watchSymbols: botWatchSymbols,
      });
    }, 500);
    return () => clearTimeout(t);
  }, [botWatchSymbols, selectedSymbol, serverConnected, timeframe]);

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
      const nextRisk: RiskConfig = {
        ...risk,
        stopLossAtrMult: result.recommendedStopLossAtrMult,
        takeProfitRr: result.recommendedTakeProfitRr,
        minConfidence: result.recommendedMinConfidence,
      };
      const nextCycles = selfTrainCycles + 1;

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
      await pushConfigToServerAndCloud({
        weights: result.recommendedWeights,
        risk: nextRisk,
        appliedProfileName: profileName,
        selfTrainCycles: nextCycles,
      });
      if (user && user.emailVerified) {
        await saveCloudModelProfile(user.uid, profile);
      }
      appendLog('TRAINER', 'success', `Applied learned weights & risk guardrails (${profileName}) to 24×7 bot.`);
    },
    [appendLog, pushConfigToServerAndCloud, risk, selfTrainCycles, user]
  );

  // Save closed blind replay trades directly to Trade History, 24x7 Server & Firestore DB (deduplicated)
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
      if (acceptedForCloud.length > 0) {
        void recordServerTrades(acceptedForCloud);
      }
      if (user && user.emailVerified && acceptedForCloud.length > 0) {
        acceptedForCloud.forEach((tr) => {
          syncedCloudTradeIdsRef.current.add(tr.id);
          persistCloudTrade(user.uid, { ...tr, ownerId: user.uid }).catch((err) => console.error(err));
        });
      }
    },
    [user]
  );

  const handleResetPaperAccount = async () => {
    const oldIds = tradeHistory.map((t) => t.id);
    const res = await resetServerBotAccount();
    if (res?.state) {
      applyServerBotState(res.state, user);
    } else {
      setOpenPositions([]);
      setTradeHistory([]);
      setStartingCapital(100000);
      setCashBalance(100000);
      setRealizedPnl(0);
      setTotalCharges(0);
      setBotRunning(false);
      setConsecutiveLosses(0);
      setCooldownUntil(0);
    }
    syncedCloudTradeIdsRef.current.clear();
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

          {/* Zone 3: 1 Primary Action Button (Controls 24x7 Server Auto-Bot) */}
          <div className="shrink-0">
            <button
              type="button"
              disabled={botBusy}
              onClick={async () => {
                setBotBusy(true);
                try {
                  if (botRunning) {
                    const res = await pauseServerBot();
                    if (res?.state) {
                      applyServerBotState(res.state, user);
                    } else {
                      setBotRunning(false);
                    }
                  } else {
                    const res = await startServerBot({
                      selectedSymbol,
                      watchSymbols: botWatchSymbols,
                      timeframe,
                      risk,
                      weights,
                      enabledStrategies,
                      appliedProfileName,
                    });
                    if (res?.state) {
                      applyServerBotState(res.state, user);
                    }
                  }
                } finally {
                  setBotBusy(false);
                }
              }}
              className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 disabled:opacity-60 ${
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
            <span
              data-testid="server-bot-status"
              className={botRunning ? 'text-emerald-400 font-medium' : 'text-slate-400'}
            >
              {botRunning
                ? `24×7 Auto-Bot ON (${botScanCount} scans${botLastScanAt ? ` · ${new Date(botLastScanAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })}` : ''})`
                : 'Auto-Bot Paused (Paper Mode)'}
            </span>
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
                          void closeAllPositions();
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
                                  <div className="text-slate-300">
                                    {formatInstrumentPrice(pos.entryPrice, allInstrumentMap[pos.symbol] ?? activeInstrument)}
                                  </div>
                                  <div className="text-slate-100 font-semibold">
                                    {formatInstrumentPrice(pos.currentPrice, allInstrumentMap[pos.symbol] ?? activeInstrument)}
                                  </div>
                                </td>
                                <td className="py-2.5 px-3 text-right text-[11px]">
                                  <div className="text-rose-400">
                                    {pos.trailingActive ? 'TSL ' : 'SL '}
                                    {formatInstrumentPrice(pos.stopLoss, allInstrumentMap[pos.symbol] ?? activeInstrument)}
                                  </div>
                                  <div className="text-emerald-400">
                                    TGT {formatInstrumentPrice(pos.targetPrice, allInstrumentMap[pos.symbol] ?? activeInstrument)}
                                  </div>
                                </td>
                                <td className={`py-2.5 px-3 text-right font-semibold ${pnl >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                                  {formatInr(pnl, true)}
                                </td>
                                <td className="py-2.5 px-3 text-right font-sans">
                                  <button
                                    type="button"
                                    aria-label={`Close ${pos.shortName} position`}
                                    onClick={() => {
                                      void closePosition(pos, pos.quantity, pos.currentPrice, 'Manual Exit');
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
              onExecuteManualOrder={(side, qty) => {
                void openNewPosition(side, qty);
              }}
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
              void pushConfigToServerAndCloud({ risk: next });
            }}
            onChangeWeight={(key: StrategyKey, value: number) => {
              const nextW = { ...weights, [key]: value };
              setWeights(nextW);
              void pushConfigToServerAndCloud({ weights: nextW });
            }}
            onToggleStrategy={(key: StrategyKey) => {
              const nextE = { ...enabledStrategies, [key]: !enabledStrategies[key] };
              setEnabledStrategies(nextE);
              void pushConfigToServerAndCloud({ enabledStrategies: nextE });
            }}
            onApplyPreset={(presetKey) => {
              const p = PRESET_CONFIGS[presetKey];
              setRisk({ ...p.risk });
              setWeights({ ...p.weights });
              syncPortfolio(cashBalance, realizedPnl, totalCharges, p.risk.tradingMode);
              void pushConfigToServerAndCloud({ risk: { ...p.risk }, weights: { ...p.weights } });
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
