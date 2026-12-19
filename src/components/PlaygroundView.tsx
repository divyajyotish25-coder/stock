import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Brain,
  Calendar,
  FastForward,
  Pause,
  Play,
  RotateCcw,
  SkipForward,
} from 'lucide-react';
import { AgentDeskStrip } from './AgentDeskStrip';
import { MarketNewsPanel } from './MarketNewsPanel';
import { TradingChart } from './TradingChart';
import { evaluateMultiAgentDesk } from '../engine/agentDesk';
import {
  createInitialBlindReplayState,
  getBlindVisibleCandles,
  stepBlindReplayBar,
  type BlindReplayState,
  type ReplayLogItem,
} from '../engine/blindReplay';
import { formatInr } from '../engine/indianCharges';
import { computeAllIndicators } from '../engine/indicators';
import { trainAdaptiveStrategyModel } from '../engine/modelTrainer';
import { evaluateNewsCatalyst } from '../engine/newsEngine';
import { formatInstrumentPrice, NSE_INSTRUMENTS, STRATEGY_META } from '../engine/nseCatalog';
import { evaluateEnsembleSignal } from '../engine/strategyEngine';
import type {
  Candle,
  ChartOverlays,
  MarketNewsItem,
  NseInstrument,
  RiskConfig,
  StrategyEnabledMap,
  StrategyWeights,
  Timeframe,
  TradeRecord,
  TrainingResult,
} from '../types/market';

interface PlaygroundViewProps {
  defaultSymbol: string;
  instruments?: NseInstrument[];
  weights: StrategyWeights;
  enabledStrategies: StrategyEnabledMap;
  risk: RiskConfig;
  overlays: ChartOverlays;
  onToggleOverlay: (key: keyof ChartOverlays) => void;
  ownerId: string;
  isCloudSynced: boolean;
  allSavedTrades: TradeRecord[];
  selfTrainCycles: number;
  onRecordPlaygroundTrades: (trades: TradeRecord[]) => void;
  onApplySelfTrainedModel: (result: TrainingResult, sourceLabel: string) => Promise<void> | void;
}

function isoDateDaysAgo(daysAgo: number): string {
  const d = new Date(Date.now() - daysAgo * 86400 * 1000);
  return d.toISOString().slice(0, 10);
}

function formatIstBarTime(unixSec: number): string {
  return new Date(unixSec * 1000).toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

const REPLAY_INTERVALS: Timeframe[] = ['5m', '15m', '1h', '1d'];

export const PlaygroundView: React.FC<PlaygroundViewProps> = ({
  defaultSymbol,
  instruments = NSE_INSTRUMENTS,
  weights,
  enabledStrategies,
  risk,
  overlays,
  onToggleOverlay,
  ownerId,
  isCloudSynced,
  allSavedTrades,
  selfTrainCycles,
  onRecordPlaygroundTrades,
  onApplySelfTrainedModel,
}) => {
  const symbolMap = useMemo(
    () => Object.fromEntries(instruments.map((i) => [i.symbol, i])),
    [instruments]
  );
  const [symbol, setSymbol] = useState<string>(defaultSymbol);
  const [timeframe, setTimeframe] = useState<Timeframe>('15m');
  const [fromDate, setFromDate] = useState<string>(() => isoDateDaysAgo(14));
  const [toDate, setToDate] = useState<string>(() => isoDateDaysAgo(0));

  const [allCandles, setAllCandles] = useState<Candle[]>([]);
  const [loadedInstrument, setLoadedInstrument] = useState<NseInstrument>(
    () => symbolMap[defaultSymbol] ?? instruments[0] ?? NSE_INSTRUMENTS[0]
  );
  const [loadedTimeframe, setLoadedTimeframe] = useState<Timeframe>('15m');
  const [loadedFromDate, setLoadedFromDate] = useState<string>(() => isoDateDaysAgo(14));
  const [loadedToDate, setLoadedToDate] = useState<string>(() => isoDateDaysAgo(0));
  const [historicalNews, setHistoricalNews] = useState<MarketNewsItem[]>([]);
  const [newsLoading, setNewsLoading] = useState<boolean>(false);
  const [dataSource, setDataSource] = useState<'live' | 'simulated'>('live');
  const [sessionNote, setSessionNote] = useState<string>('');
  const [sessionKey, setSessionKey] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const [replayState, setReplayState] = useState<BlindReplayState>(() =>
    createInitialBlindReplayState([], 100000)
  );
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [speedMs, setSpeedMs] = useState<number>(420);
  const [autoSelfTrain, setAutoSelfTrain] = useState<boolean>(true);
  const [isSelfTraining, setIsSelfTraining] = useState<boolean>(false);
  const [lastTrainSummary, setLastTrainSummary] = useState<string | null>(null);
  const [logs, setLogs] = useState<ReplayLogItem[]>([]);

  const loadSeqRef = useRef<number>(0);
  const tradesSinceLastTrainRef = useRef<number>(0);
  const latestSavedTradesRef = useRef<TradeRecord[]>(allSavedTrades);
  latestSavedTradesRef.current = allSavedTrades;

  // Always drive replay/chart/news from the instrument tied to the loaded candles
  const instrument = loadedInstrument;
  const hasPendingRangeChange =
    symbol !== loadedInstrument.symbol ||
    timeframe !== loadedTimeframe ||
    fromDate !== loadedFromDate ||
    toDate !== loadedToDate;

  const loadBlindSession = useCallback(
    async (sym = symbol, tf = timeframe, from = fromDate, to = toDate) => {
      const seq = ++loadSeqRef.current;
      const targetInst = symbolMap[sym] ?? instruments[0] ?? NSE_INSTRUMENTS[0];
      setIsPlaying(false);
      setLoading(true);
      setNewsLoading(true);
      setError(null);
      try {
        const [histRes, newsRes] = await Promise.all([
          fetch(
            `/api/market/history?symbol=${encodeURIComponent(sym)}&interval=${encodeURIComponent(tf)}&from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`
          ),
          fetch(
            `/api/market/news?symbol=${encodeURIComponent(sym)}&from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`
          ).catch(() => null),
        ]);
        if (seq !== loadSeqRef.current) return;
        const data = await histRes.json();
        if (seq !== loadSeqRef.current) return;
        if (!histRes.ok) {
          setError(data?.error || 'Could not load historical range.');
          return;
        }
        const fetched: Candle[] = Array.isArray(data.candles) ? data.candles : [];
        if (fetched.length < 30) {
          setError('Selected range has fewer than 30 NSE bars. Try a wider date range.');
          return;
        }
        const newsData = newsRes && newsRes.ok ? await newsRes.json() : null;
        if (seq !== loadSeqRef.current) return;
        const fetchedNews: MarketNewsItem[] = Array.isArray(newsData?.items) ? newsData.items : [];

        const initial = createInitialBlindReplayState(fetched, 100000);
        // Commit candles, instrument, timeframe, and replay state together atomically
        setLoadedInstrument(targetInst);
        setLoadedTimeframe(tf);
        setLoadedFromDate(from);
        setLoadedToDate(to);
        setAllCandles(fetched);
        setHistoricalNews(fetchedNews);
        setDataSource(data.source === 'live' ? 'live' : 'simulated');
        setSessionNote(data.note || '');
        setReplayState(initial);
        setSessionKey(`${sym}:${tf}:${from}:${to}:${Date.now()}`);
        tradesSinceLastTrainRef.current = 0;
        setLogs([
          {
            id: `init_${Date.now()}`,
            barTime: fetched[initial.cursor].time,
            module: 'PLAYGROUND',
            severity: 'info',
            message: `Blind session armed on ${targetInst.shortName} (${tf}) from ${from} to ${to} with ${fetchedNews.length} historical news triggers. Future ${fetched.length - initial.cursor - 1} bars and unpublished news are strictly hidden from all 9 agents.`,
          },
        ]);
      } catch {
        if (seq !== loadSeqRef.current) return;
        setError('Network error while fetching historical NSE range.');
      } finally {
        if (seq === loadSeqRef.current) {
          setLoading(false);
          setNewsLoading(false);
        }
      }
    },
    [fromDate, symbol, timeframe, toDate]
  );

  // Auto-load initial 14-day blind session on first visit
  useEffect(() => {
    if (allCandles.length === 0 && !loading) {
      loadBlindSession(symbol, timeframe, fromDate, toDate);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const triggerAutonomousSelfTrain = useCallback(
    async (visible: Candle[], newlyClosed: TradeRecord[], triggerReason: string) => {
      if (visible.length < 35) return;
      setIsSelfTraining(true);
      try {
        const combinedHistory = [...newlyClosed, ...latestSavedTradesRef.current];
        const result = trainAdaptiveStrategyModel({
          symbol: loadedInstrument.symbol,
          timeframe: loadedTimeframe,
          candles: visible,
          savedTrades: combinedHistory,
          currentWeights: weights,
          enabled: enabledStrategies,
          currentRisk: risk,
        });

        await onApplySelfTrainedModel(result, `Blind Replay (${triggerReason})`);

        const summary = `Self-trained (${triggerReason}) on ${result.candlesAnalyzed} blind bars + ${result.historyTradesAnalyzed} DB trades · Profit Factor ${result.baseline.profitFactor} → ${result.optimized.profitFactor} · Max DD ${result.optimized.maxDrawdownPct}%`;
        setLastTrainSummary(summary);
        setLogs((prev) => [
          {
            id: `tr_${Date.now()}`,
            barTime: visible[visible.length - 1].time,
            module: 'TRAINER',
            severity: 'success',
            message: summary,
          },
          ...prev.slice(0, 59),
        ]);
      } finally {
        setIsSelfTraining(false);
      }
    },
    [enabledStrategies, loadedInstrument.symbol, loadedTimeframe, onApplySelfTrainedModel, risk, weights]
  );

  // Refs for clean interval stepping without stale closures
  const runtimeRef = useRef({
    replayState,
    allCandles,
    historicalNews,
    instrument,
    weights,
    enabledStrategies,
    risk,
    ownerId,
    autoSelfTrain,
  });
  runtimeRef.current = {
    replayState,
    allCandles,
    historicalNews,
    instrument,
    weights,
    enabledStrategies,
    risk,
    ownerId,
    autoSelfTrain,
  };

  const handleStepOnce = useCallback(() => {
    const rt = runtimeRef.current;
    if (rt.allCandles.length === 0 || rt.replayState.cursor >= rt.allCandles.length - 1) {
      setIsPlaying(false);
      return;
    }

    const res = stepBlindReplayBar({
      state: rt.replayState,
      allCandles: rt.allCandles,
      instrument: rt.instrument,
      weights: rt.weights,
      enabled: rt.enabledStrategies,
      risk: rt.risk,
      ownerId: rt.ownerId,
      historicalNews: rt.historicalNews,
      forceCloseIfFinalBar: true,
    });

    setReplayState(res.nextState);
    if (res.events.length > 0) {
      setLogs((prev) => [...res.events.reverse(), ...prev].slice(0, 60));
    }

    if (res.newlyClosedTrades.length > 0) {
      onRecordPlaygroundTrades(res.newlyClosedTrades);
      tradesSinceLastTrainRef.current += res.newlyClosedTrades.length;
    }

    const finished = res.nextState.cursor >= rt.allCandles.length - 1;
    if (finished) {
      setIsPlaying(false);
      if (rt.autoSelfTrain) {
        tradesSinceLastTrainRef.current = 0;
        void triggerAutonomousSelfTrain(res.visibleCandles, res.newlyClosedTrades, 'Session Completed');
      }
    } else if (rt.autoSelfTrain && tradesSinceLastTrainRef.current >= 4) {
      tradesSinceLastTrainRef.current = 0;
      void triggerAutonomousSelfTrain(res.visibleCandles, res.newlyClosedTrades, 'Live Batch Adaptation');
    }
  }, [onRecordPlaygroundTrades, triggerAutonomousSelfTrain]);

  // Playback timer
  useEffect(() => {
    if (!isPlaying) return;
    const timer = setInterval(() => {
      handleStepOnce();
    }, speedMs);
    return () => clearInterval(timer);
  }, [isPlaying, speedMs, handleStepOnce]);

  // Instant full blind run (still evaluates strictly bar-by-bar with zero look-ahead)
  const handleRunFullBlindSession = () => {
    setIsPlaying(false);
    const rt = runtimeRef.current;
    if (rt.allCandles.length === 0) return;

    let state =
      rt.replayState.cursor >= rt.allCandles.length - 1
        ? createInitialBlindReplayState(rt.allCandles, 100000)
        : rt.replayState;
    const allNewTrades: TradeRecord[] = [];
    const collectedEvents: ReplayLogItem[] = [];

    while (state.cursor < rt.allCandles.length - 1) {
      const res = stepBlindReplayBar({
        state,
        allCandles: rt.allCandles,
        instrument: rt.instrument,
        weights: rt.weights,
        enabled: rt.enabledStrategies,
        risk: rt.risk,
        ownerId: rt.ownerId,
        historicalNews: rt.historicalNews,
        forceCloseIfFinalBar: true,
      });
      state = res.nextState;
      if (res.newlyClosedTrades.length > 0) {
        allNewTrades.push(...res.newlyClosedTrades);
      }
      if (res.events.length > 0) {
        collectedEvents.push(...res.events);
      }
    }

    setReplayState(state);
    if (collectedEvents.length > 0) {
      setLogs((prev) => [...collectedEvents.reverse(), ...prev].slice(0, 60));
    }
    if (allNewTrades.length > 0) {
      onRecordPlaygroundTrades(allNewTrades);
    }
    if (rt.autoSelfTrain) {
      void triggerAutonomousSelfTrain(rt.allCandles, allNewTrades, 'Full Blind Run');
    }
  };

  // Strictly visible slice up to current cursor — NEVER leaks future candles
  const visibleCandles = useMemo(
    () => getBlindVisibleCandles(allCandles, replayState.cursor),
    [allCandles, replayState.cursor]
  );

  const visibleIndicators = useMemo(
    () => (visibleCandles.length >= 20 ? computeAllIndicators(visibleCandles) : null),
    [visibleCandles]
  );

  const currentBarTime = visibleCandles.length > 0 ? visibleCandles[visibleCandles.length - 1].time : null;

  // Strictly zero-look-ahead news trigger: only headlines published <= currentBarTime
  const visibleNewsTrigger = useMemo(
    () => evaluateNewsCatalyst(historicalNews, currentBarTime ?? 0, 96),
    [historicalNews, currentBarTime]
  );

  const visibleDecision = useMemo(() => {
    if (!visibleIndicators || visibleCandles.length < 20) return null;
    return evaluateEnsembleSignal(
      visibleCandles,
      visibleIndicators,
      visibleCandles.length - 1,
      weights,
      enabledStrategies,
      risk,
      visibleNewsTrigger
    );
  }, [visibleCandles, visibleIndicators, weights, enabledStrategies, risk, visibleNewsTrigger]);

  const unrealizedPnl = replayState.activePosition
    ? (replayState.activePosition.side === 'BUY'
        ? replayState.activePosition.currentPrice - replayState.activePosition.entryPrice
        : replayState.activePosition.entryPrice - replayState.activePosition.currentPrice) *
      replayState.activePosition.quantity
    : 0;
  const replayEquity = replayState.cashBalance + unrealizedPnl;

  const playgroundAgents = useMemo(
    () =>
      evaluateMultiAgentDesk({
        symbolShort: instrument.shortName,
        candles: visibleCandles,
        indicators: visibleIndicators,
        decision: visibleDecision,
        risk,
        openPositions: replayState.activePosition ? [replayState.activePosition] : [],
        botRunning: isPlaying,
        dailyLossTripped: replayState.dayLimitPaused,
        cooldownActive: replayState.cooldownBarsRemaining > 0,
        savedTradesCount: allSavedTrades.length,
        selfTrainCycles,
        isTraining: isSelfTraining,
        newsTrigger: visibleNewsTrigger,
      }),
    [
      allSavedTrades.length,
      instrument.shortName,
      isPlaying,
      isSelfTraining,
      replayState.activePosition,
      replayState.cooldownBarsRemaining,
      replayState.dayLimitPaused,
      risk,
      selfTrainCycles,
      visibleCandles,
      visibleDecision,
      visibleIndicators,
      visibleNewsTrigger,
    ]
  );

  const wins = replayState.closedTrades.filter((t) => t.netPnl > 0).length;
  const winRate =
    replayState.closedTrades.length > 0
      ? Math.round((wins / replayState.closedTrades.length) * 100)
      : 0;
  const remainingBars = Math.max(0, allCandles.length - 1 - replayState.cursor);
  const progressPct =
    allCandles.length > 1 ? Math.round((replayState.cursor / (allCandles.length - 1)) * 100) : 0;

  const applyQuickRange = (days: number, tf: Timeframe) => {
    const f = isoDateDaysAgo(days);
    const t = isoDateDaysAgo(0);
    setFromDate(f);
    setToDate(t);
    setTimeframe(tf);
    void loadBlindSession(symbol, tf, f, t);
  };

  return (
    <div className="space-y-5" data-testid="playground-view">
      {/* Header & Blind Date-Range Selector */}
      <section className="bg-[#111824] border border-[#222D40] rounded-lg p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h1 className="text-lg font-bold text-white">Historical Blind Replay Playground</h1>
            <p className="text-xs text-slate-400 mt-1">
              Pick any past NSE date range. All 9 agents (including News Catalyst) trade bar-by-bar strictly blind using only candles and headlines published up to that moment, save closed trades to the database, and self-train automatically.
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0 flex-wrap sm:flex-nowrap">
            <span className="text-[11px] text-slate-500 mr-1 whitespace-nowrap">Quick Range:</span>
            <button
              type="button"
              onClick={() => applyQuickRange(5, '5m')}
              className="px-2.5 py-1 text-xs font-mono bg-[#0B0F17] hover:bg-[#192436] border border-[#222D40] rounded text-slate-300 whitespace-nowrap shrink-0"
            >
              5D (5m)
            </button>
            <button
              type="button"
              onClick={() => applyQuickRange(14, '15m')}
              className="px-2.5 py-1 text-xs font-mono bg-[#0B0F17] hover:bg-[#192436] border border-[#222D40] rounded text-slate-300 whitespace-nowrap shrink-0"
            >
              14D (15m)
            </button>
            <button
              type="button"
              onClick={() => applyQuickRange(30, '1h')}
              className="px-2.5 py-1 text-xs font-mono bg-[#0B0F17] hover:bg-[#192436] border border-[#222D40] rounded text-slate-300 whitespace-nowrap shrink-0"
            >
              1M (1h)
            </button>
            <button
              type="button"
              onClick={() => applyQuickRange(120, '1d')}
              className="px-2.5 py-1 text-xs font-mono bg-[#0B0F17] hover:bg-[#192436] border border-[#222D40] rounded text-slate-300 whitespace-nowrap shrink-0"
            >
              4M (1d)
            </button>
          </div>
        </div>

        {/* Date-Range Controls Row */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3 items-end pt-3 border-t border-[#1C2536]">
          <label className="lg:col-span-3 space-y-1">
            <span className="text-[11px] text-slate-400">NSE Instrument</span>
            <select
              value={symbol}
              onChange={(e) => {
                const nextSym = e.target.value;
                setSymbol(nextSym);
                setIsPlaying(false);
                void loadBlindSession(nextSym, timeframe, fromDate, toDate);
              }}
              className="w-full px-3 py-2 bg-[#0B0F17] border border-[#2A374E] rounded-md text-xs text-slate-100 focus:outline-none focus:border-emerald-500"
            >
              {instruments.map((inst) => (
                <option key={inst.symbol} value={inst.symbol}>
                  {inst.shortName} — {inst.name}
                </option>
              ))}
            </select>
          </label>

          <label className="lg:col-span-2 space-y-1">
            <span className="text-[11px] text-slate-400">Timeframe</span>
            <select
              value={timeframe}
              onChange={(e) => setTimeframe(e.target.value as Timeframe)}
              className="w-full px-3 py-2 bg-[#0B0F17] border border-[#2A374E] rounded-md text-xs font-mono text-slate-100 focus:outline-none focus:border-emerald-500"
            >
              {REPLAY_INTERVALS.map((tf) => (
                <option key={tf} value={tf}>
                  {tf}
                </option>
              ))}
            </select>
          </label>

          <label className="lg:col-span-2 space-y-1">
            <span className="text-[11px] text-slate-400">Start Date</span>
            <input
              type="date"
              value={fromDate}
              max={toDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="w-full px-3 py-2 bg-[#0B0F17] border border-[#2A374E] rounded-md text-xs font-mono text-slate-100 focus:outline-none focus:border-emerald-500"
            />
          </label>

          <label className="lg:col-span-2 space-y-1">
            <span className="text-[11px] text-slate-400">End Date</span>
            <input
              type="date"
              value={toDate}
              min={fromDate}
              max={isoDateDaysAgo(0)}
              onChange={(e) => setToDate(e.target.value)}
              className="w-full px-3 py-2 bg-[#0B0F17] border border-[#2A374E] rounded-md text-xs font-mono text-slate-100 focus:outline-none focus:border-emerald-500"
            />
          </label>

          <div className="lg:col-span-3">
            <button
              type="button"
              disabled={loading}
              onClick={() => loadBlindSession(symbol, timeframe, fromDate, toDate)}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold rounded-md bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white transition-colors whitespace-nowrap"
            >
              <Calendar className="w-3.5 h-3.5" aria-hidden="true" />
              {loading ? 'Loading Blind Range...' : 'Load Blind Session'}
            </button>
          </div>
        </div>

        {error && <div className="text-xs text-rose-400">{error}</div>}
        {hasPendingRangeChange && !loading && (
          <div className="text-xs text-amber-300 bg-amber-950/30 border border-amber-500/30 rounded px-3 py-2">
            Active candles are locked to <strong>{loadedInstrument.shortName} ({loadedTimeframe})</strong> from {loadedFromDate} to {loadedToDate}. Click <strong>Load Blind Session</strong> to switch to your new selection.
          </div>
        )}

        {/* Playback Transport & Autonomous Self-Training Strip */}
        <div className="pt-3 border-t border-[#1C2536] flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={loading || remainingBars === 0}
              onClick={() => setIsPlaying((p) => !p)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                isPlaying
                  ? 'bg-amber-600 hover:bg-amber-500 text-white'
                  : 'bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white'
              }`}
            >
              {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
              {isPlaying ? 'Pause Replay' : 'Play Blind Replay'}
            </button>

            <button
              type="button"
              disabled={loading || remainingBars === 0}
              onClick={handleStepOnce}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-[#182234] hover:bg-[#22314A] disabled:opacity-40 text-slate-200 border border-[#2B3B55] rounded-md whitespace-nowrap"
            >
              <SkipForward className="w-3.5 h-3.5" />
              Step +1 Bar
            </button>

            <button
              type="button"
              disabled={loading || allCandles.length < 30}
              onClick={handleRunFullBlindSession}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-[#182234] hover:bg-[#22314A] disabled:opacity-40 text-emerald-300 border border-emerald-500/40 rounded-md whitespace-nowrap"
            >
              <FastForward className="w-3.5 h-3.5" />
              Run Full Session & Train
            </button>

            <button
              type="button"
              disabled={loading || allCandles.length === 0}
              onClick={() => {
                setIsPlaying(false);
                const fresh = createInitialBlindReplayState(allCandles, 100000);
                setReplayState(fresh);
                tradesSinceLastTrainRef.current = 0;
                setSessionKey(`${loadedInstrument.symbol}:${loadedTimeframe}:reset:${Date.now()}`);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-[#0B0F17] hover:bg-[#161F2E] text-slate-300 border border-[#222D40] rounded-md whitespace-nowrap"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Reset
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-4 text-xs">
            <div className="flex items-center gap-1">
              <span className="text-slate-400">Speed:</span>
              {[
                { label: '1x', ms: 650 },
                { label: '3x', ms: 260 },
                { label: '10x', ms: 85 },
              ].map((s) => (
                <button
                  key={s.label}
                  type="button"
                  onClick={() => setSpeedMs(s.ms)}
                  className={`px-2 py-1 font-mono rounded border text-[11px] ${
                    speedMs === s.ms
                      ? 'bg-[#19283D] border-emerald-500/60 text-emerald-300'
                      : 'bg-[#0B0F17] border-[#222D40] text-slate-400'
                  }`}
                >
                  {s.label}
                </button>
              ))}
            </div>

            <label className="inline-flex items-center gap-2 cursor-pointer text-slate-200 select-none">
              <input
                type="checkbox"
                checked={autoSelfTrain}
                onChange={(e) => setAutoSelfTrain(e.target.checked)}
                className="accent-emerald-500 w-3.5 h-3.5"
              />
              <Brain className="w-3.5 h-3.5 text-amber-400" aria-hidden="true" />
              <span>Auto Self-Train & Save to DB</span>
            </label>
          </div>
        </div>

        {/* Blind Progress Bar (never reveals future price direction) */}
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
            <span>
              Current Blind Bar:{' '}
              <strong className="font-mono text-slate-200">
                {currentBarTime ? `${formatIstBarTime(currentBarTime)} IST` : 'Loading...'}
              </strong>
              {sessionNote && <span className="ml-2 text-slate-500">· {sessionNote}</span>}
            </span>
            <span className="font-mono tabular-nums text-slate-300">
              Bar {Math.min(allCandles.length, replayState.cursor + 1)} / {allCandles.length} ({remainingBars} hidden future bars)
            </span>
          </div>
          <div className="h-1.5 bg-[#0B0F17] border border-[#1E293B] rounded-full overflow-hidden">
            <div
              className="h-full bg-emerald-500 transition-all duration-200"
              style={{ width: `${progressPct}%` }}
            />
          </div>
        </div>
      </section>

      {/* Replay KPI Summary Row */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-[#111824] border border-[#222D40] rounded-lg p-4">
          <div className="text-xs text-slate-400">Replay Equity</div>
          <div className="text-xl font-bold font-mono tabular-nums text-white mt-1">
            {formatInr(replayEquity)}
          </div>
          <div className="text-[11px] text-slate-400 mt-1">
            Charges: <span className="font-mono tabular-nums text-slate-300">{formatInr(replayState.totalCharges)}</span>
          </div>
        </div>

        <div className="bg-[#111824] border border-[#222D40] rounded-lg p-4">
          <div className="text-xs text-slate-400">Net Replay P&L</div>
          <div
            className={`text-xl font-bold font-mono tabular-nums mt-1 ${
              replayState.realizedPnl + unrealizedPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'
            }`}
          >
            {formatInr(replayState.realizedPnl + unrealizedPnl, true)}
          </div>
          <div className="text-[11px] text-slate-400 mt-1">
            Realized {formatInr(replayState.realizedPnl, true)} · Open {formatInr(unrealizedPnl, true)}
          </div>
        </div>

        <div className="bg-[#111824] border border-[#222D40] rounded-lg p-4">
          <div className="text-xs text-slate-400">Blind Trades Saved</div>
          <div className="text-xl font-bold font-mono tabular-nums text-white mt-1">
            {replayState.closedTrades.length}
          </div>
          <div className="text-[11px] text-slate-400 mt-1">
            Win Rate {winRate}% · {isCloudSynced ? 'Synced to Firestore' : 'Saved to Local DB'}
          </div>
        </div>

        <div className="bg-[#111824] border border-[#222D40] rounded-lg p-4">
          <div className="text-xs text-slate-400">Self-Training Loop</div>
          <div className="text-xl font-bold font-mono tabular-nums text-amber-400 mt-1">
            {isSelfTraining ? 'Training...' : `${selfTrainCycles} ${selfTrainCycles === 1 ? 'cycle' : 'cycles'}`}
          </div>
          <div className="text-[11px] text-slate-400 mt-1 truncate">
            {lastTrainSummary ?? 'Auto-tunes every 4 trades & on finish'}
          </div>
        </div>
      </div>

      {/* Live 9-Agent Desk driven STRICTLY by visible blind candles & news */}
      <AgentDeskStrip
        agents={playgroundAgents}
        title="Blind Replay 9-Agent Desk"
        subtitle="Zero look-ahead — agents only see candles & news published up to the current replayed timestamp"
      />

      {/* Blind Candlestick Chart */}
      <TradingChart
        instrument={instrument}
        candles={visibleCandles}
        indicators={visibleIndicators}
        timeframe={loadedTimeframe}
        onChangeTimeframe={setTimeframe}
        overlays={overlays}
        onToggleOverlay={onToggleOverlay}
        activePosition={replayState.activePosition}
        dataSource={dataSource}
        loading={loading}
        sessionKey={sessionKey}
        hideTimeframeSelector
        subtitleOverride={`Blind Replay (${loadedFromDate} to ${loadedToDate}) · ${loadedTimeframe} · Zero Look-Ahead`}
      />

      {/* Zero-Look-Ahead Historical News Feed */}
      <MarketNewsPanel
        symbolShort={instrument.shortName}
        trigger={visibleNewsTrigger}
        modeLabel={`Blind News (≤ ${currentBarTime ? formatIstBarTime(currentBarTime) : 'session'} IST)`}
        loading={newsLoading}
      />

      {/* Bottom Split: Replay Trades Saved to DB + Replay Activity / Self-Training Journal */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        <section className="xl:col-span-7 bg-[#111824] border border-[#222D40] rounded-lg overflow-hidden">
          <div className="px-4 py-3 border-b border-[#222D40] flex items-center justify-between">
            <h2 className="text-sm font-semibold text-white">
              Replay Trades Recorded ({replayState.closedTrades.length})
            </h2>
            <span className="text-xs text-slate-400">
              {isCloudSynced ? 'Auto-saved to Firebase Firestore' : 'Auto-saved to Trade History DB'}
            </span>
          </div>
          {replayState.closedTrades.length === 0 ? (
            <div className="px-4 py-8 text-center text-xs text-slate-400">
              Press Play Blind Replay or Run Full Session & Train to watch the 9 agents trade this historical range with realistic stop-loss fills and historical news triggers.
            </div>
          ) : (
            <div className="overflow-x-auto max-h-72 overflow-y-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#222D40] text-[11px] text-slate-400 bg-[#0E141F]">
                    <th className="py-2 px-3 font-medium">Exit Time (IST)</th>
                    <th className="py-2 px-3 font-medium">Side</th>
                    <th className="py-2 px-3 font-medium text-right">Entry → Exit</th>
                    <th className="py-2 px-3 font-medium">Strategy</th>
                    <th className="py-2 px-3 font-medium text-right">Net P&L</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1C2536] text-xs font-mono tabular-nums">
                  {replayState.closedTrades.map((t) => (
                    <tr key={t.id} className="hover:bg-[#151E2E]">
                      <td className="py-2 px-3 text-[11px] text-slate-400">
                        {formatIstBarTime(Math.floor(t.exitTime / 1000))}
                      </td>
                      <td className="py-2 px-3">
                        <span className={t.side === 'BUY' ? 'text-emerald-400 font-semibold' : 'text-rose-400 font-semibold'}>
                          {t.side} {t.quantity}
                        </span>
                      </td>
                      <td className="py-2 px-3 text-right text-slate-200">
                        {formatInstrumentPrice(t.entryPrice, instrument)} → {formatInstrumentPrice(t.exitPrice, instrument)}
                      </td>
                      <td className="py-2 px-3 font-sans text-slate-300">
                        {STRATEGY_META[t.primaryStrategy]?.shortLabel ?? t.primaryStrategy} ·{' '}
                        <span className="text-slate-400 text-[11px]">{t.exitReason.replace('Playground: ', '')}</span>
                      </td>
                      <td
                        className={`py-2 px-3 text-right font-semibold ${
                          t.netPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'
                        }`}
                      >
                        {formatInr(t.netPnl, true)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="xl:col-span-5 bg-[#111824] border border-[#222D40] rounded-lg overflow-hidden flex flex-col">
          <div className="px-4 py-3 border-b border-[#222D40] flex items-center justify-between">
            <h2 className="text-sm font-semibold text-white">Blind Replay & Self-Trainer Log</h2>
            <span className="text-xs text-slate-400">{logs.length} events</span>
          </div>
          <div className="divide-y divide-[#1C2536] max-h-72 overflow-y-auto text-xs">
            {logs.map((ev) => (
              <div key={ev.id} className="px-4 py-2 flex items-start gap-2.5">
                <span
                  className={`font-mono text-[10px] font-semibold shrink-0 mt-0.5 w-20 ${
                    ev.severity === 'success'
                      ? 'text-emerald-400'
                      : ev.severity === 'danger'
                        ? 'text-rose-400'
                        : ev.severity === 'warning'
                          ? 'text-amber-400'
                          : 'text-sky-400'
                  }`}
                >
                  {ev.module}
                </span>
                <span className="text-slate-300 leading-snug">{ev.message}</span>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
};
