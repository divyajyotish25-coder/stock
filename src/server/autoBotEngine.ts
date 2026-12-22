import fs from 'node:fs';
import path from 'node:path';
import { applySlippage, calculateIndianCharges, formatInr } from '../engine/indianCharges.ts';
import { computeAllIndicators } from '../engine/indicators.ts';
import { evaluateNewsCatalyst } from '../engine/newsEngine.ts';
import { formatInstrumentPrice, inferAssetClass, NSE_SYMBOL_MAP } from '../engine/nseCatalog.ts';
import {
  computePositionPlan,
  DEFAULT_STRATEGY_ENABLED,
  DEFAULT_STRATEGY_WEIGHTS,
  evaluateEnsembleSignal,
  evaluatePositionTick,
  PRESET_CONFIGS,
} from '../engine/strategyEngine.ts';
import type {
  BotLogEntry,
  Candle,
  MarketNewsItem,
  NseInstrument,
  OpenPosition,
  OrderSide,
  RiskConfig,
  StrategyEnabledMap,
  StrategyWeights,
  Timeframe,
  TradeRecord,
} from '../types/market.ts';

export interface ServerBotState {
  ownerId: string;
  botRunning: boolean;
  startedAt: number | null;
  lastScanAt: number | null;
  scanCount: number;
  selectedSymbol: string;
  watchSymbols: string[];
  timeframe: Timeframe;
  startingCapital: number;
  cashBalance: number;
  realizedPnl: number;
  totalCharges: number;
  openPositions: OpenPosition[];
  tradeHistory: TradeRecord[];
  logs: BotLogEntry[];
  risk: RiskConfig;
  weights: StrategyWeights;
  enabledStrategies: StrategyEnabledMap;
  appliedProfileName: string | null;
  consecutiveLosses: number;
  cooldownUntil: number;
  dayKey: string;
  dayRealizedPnl: number;
  dayTradesCount: number;
  selfTrainCycles: number;
  updatedAt: number;
}

export interface BotMarketFeed {
  getCandles: (symbol: string, timeframe: Timeframe) => Promise<{ candles: Candle[]; source: 'live' | 'simulated' }>;
  getNews: (symbol: string) => Promise<MarketNewsItem[]>;
  getInstrument: (symbol: string) => NseInstrument;
  isNseOpenForEntries: (nowMs: number) => boolean;
  isNseSquareOffWindow: (nowMs: number) => boolean;
}

const DEFAULT_WATCH_SYMBOLS = [
  'RELIANCE.NS',
  'TCS.NS',
  'HDFCBANK.NS',
  'ICICIBANK.NS',
  'INFY.NS',
  'SBIN.NS',
  'GC=F',
  'CL=F',
  'EURUSD=X',
];

const MAX_WATCH_SYMBOLS = 16;
const MAX_TRADE_HISTORY = 200;
const MAX_LOGS = 80;

export function getIstDayKey(nowMs: number): string {
  return new Date(nowMs + 19_800_000).toISOString().slice(0, 10);
}

export function getIstMinutes(nowMs: number): { day: number; minutes: number } {
  const d = new Date(nowMs + 19_800_000);
  return {
    day: d.getUTCDay(),
    minutes: d.getUTCHours() * 60 + d.getUTCMinutes(),
  };
}

export function defaultIsNseOpenForEntries(nowMs: number): boolean {
  const { day, minutes } = getIstMinutes(nowMs);
  if (day === 0 || day === 6) return false;
  // 09:30–14:45 IST (avoids opening 15-min whipsaw and pre-close squeeze)
  return minutes >= 570 && minutes <= 885;
}

export function defaultIsNseSquareOffWindow(nowMs: number): boolean {
  const { day, minutes } = getIstMinutes(nowMs);
  if (day === 0 || day === 6) return false;
  // 15:15–15:35 IST
  return minutes >= 915 && minutes <= 935;
}

function makeLog(
  module: BotLogEntry['module'],
  severity: BotLogEntry['severity'],
  message: string,
  nowMs: number,
  symbol?: string
): BotLogEntry {
  return {
    id: `log_${nowMs}_${Math.random().toString(36).slice(2, 7)}`,
    time: nowMs,
    module,
    severity,
    message: message.slice(0, 260),
    symbol,
  };
}

export function createInitialBotState(ownerId: string, nowMs = Date.now()): ServerBotState {
  return {
    ownerId,
    botRunning: false,
    startedAt: null,
    lastScanAt: null,
    scanCount: 0,
    selectedSymbol: 'RELIANCE.NS',
    watchSymbols: [...DEFAULT_WATCH_SYMBOLS],
    timeframe: '5m',
    startingCapital: 100000,
    cashBalance: 100000,
    realizedPnl: 0,
    totalCharges: 0,
    openPositions: [],
    tradeHistory: [],
    logs: [
      makeLog(
        'SCOUT',
        'info',
        'Always-on server Auto-Bot ready. Once started, it continues scanning & managing trades even when you close the screen.',
        nowMs
      ),
    ],
    risk: { ...PRESET_CONFIGS.nse_intraday.risk },
    weights: { ...DEFAULT_STRATEGY_WEIGHTS },
    enabledStrategies: { ...DEFAULT_STRATEGY_ENABLED },
    appliedProfileName: null,
    consecutiveLosses: 0,
    cooldownUntil: 0,
    dayKey: getIstDayKey(nowMs),
    dayRealizedPnl: 0,
    dayTradesCount: 0,
    selfTrainCycles: 0,
    updatedAt: nowMs,
  };
}

function tradeSignature(t: TradeRecord): string {
  return `${t.symbol}|${t.entryTime}|${t.exitTime}|${t.side}|${t.quantity}|${t.exitReason}`;
}

export function mergeUniqueTrades(existing: TradeRecord[], incoming: TradeRecord[]): {
  merged: TradeRecord[];
  addedCount: number;
} {
  const seenIds = new Set<string>();
  const seenSigs = new Set<string>();
  const combined: TradeRecord[] = [];
  for (const t of existing) {
    seenIds.add(t.id);
    seenSigs.add(tradeSignature(t));
    combined.push(t);
  }
  let addedCount = 0;
  for (const t of incoming) {
    if (!t || typeof t.id !== 'string' || typeof t.symbol !== 'string') continue;
    const sig = tradeSignature(t);
    if (seenIds.has(t.id) || seenSigs.has(sig)) continue;
    seenIds.add(t.id);
    seenSigs.add(sig);
    combined.push(t);
    addedCount += 1;
  }
  combined.sort((a, b) => b.exitTime - a.exitTime);
  return {
    merged: combined.slice(0, MAX_TRADE_HISTORY),
    addedCount,
  };
}

export function closeSinglePositionOnState(
  state: ServerBotState,
  pos: OpenPosition,
  exitQty: number,
  rawExitPrice: number,
  exitReason: string,
  inst: NseInstrument,
  nowMs: number
): { trade: TradeRecord; netPnl: number } {
  const closeSide: OrderSide = pos.side === 'BUY' ? 'SELL' : 'BUY';
  const execExit = applySlippage(rawExitPrice, closeSide, state.risk.slippageBps, inst.tickSize);
  const buyP = pos.side === 'BUY' ? pos.entryPrice : execExit;
  const sellP = pos.side === 'BUY' ? execExit : pos.entryPrice;
  const chargeBreak = calculateIndianCharges(buyP, sellP, exitQty, pos.productType, state.risk.brokerageMode);
  const grossPnl = (sellP - buyP) * exitQty;
  const netPnl = Number((grossPnl - chargeBreak.totalCharges).toFixed(2));

  const trade: TradeRecord = {
    id: `tr_${nowMs}_${Math.random().toString(36).slice(2, 7)}`,
    ownerId: state.ownerId,
    symbol: pos.symbol,
    name: pos.name,
    side: pos.side,
    productType: pos.productType,
    quantity: exitQty,
    entryPrice: pos.entryPrice,
    exitPrice: execExit,
    grossPnl: Number(grossPnl.toFixed(2)),
    charges: chargeBreak.totalCharges,
    netPnl,
    exitReason: exitReason.slice(0, 64),
    primaryStrategy: pos.primaryStrategy,
    signals: pos.signals.slice(0, 8),
    regime: pos.regime,
    confidence: Math.max(0, Math.min(100, Math.round(pos.confidence))),
    entryTime: Math.round(pos.entryTime),
    exitTime: Math.max(Math.round(pos.entryTime), Math.round(nowMs)),
    status: 'closed',
  };

  state.cashBalance = Number((state.cashBalance + netPnl).toFixed(2));
  state.realizedPnl = Number((state.realizedPnl + netPnl).toFixed(2));
  state.totalCharges = Number((state.totalCharges + chargeBreak.totalCharges).toFixed(2));
  state.dayRealizedPnl = Number((state.dayRealizedPnl + netPnl).toFixed(2));
  state.tradeHistory = [trade, ...state.tradeHistory].slice(0, MAX_TRADE_HISTORY);

  if (netPnl < 0) {
    state.consecutiveLosses += 1;
    if (state.consecutiveLosses >= state.risk.consecutiveLossLimit) {
      state.cooldownUntil = nowMs + 10 * 60_000; // 10 min cooldown
      state.consecutiveLosses = 0;
      state.logs = [
        makeLog(
          'RISK',
          'warning',
          `${state.risk.consecutiveLossLimit} consecutive losses hit. Auto-Bot entering 10-minute safety cooldown.`,
          nowMs
        ),
        ...state.logs,
      ].slice(0, MAX_LOGS);
    }
  } else {
    state.consecutiveLosses = 0;
  }

  state.logs = [
    makeLog(
      'EXECUTION',
      netPnl >= 0 ? 'success' : 'danger',
      `${exitReason}: Closed ${exitQty} ${pos.shortName} @ ${formatInstrumentPrice(execExit, inst)} | Net ${formatInr(netPnl, true)} (Charges ₹${chargeBreak.totalCharges.toFixed(2)})`,
      nowMs,
      pos.shortName
    ),
    ...state.logs,
  ].slice(0, MAX_LOGS);

  return { trade, netPnl };
}

/**
 * Pure-logic single server scan step for one user's bot state.
 * Always manages open positions (even if paused) and opens new entries only when botRunning is true.
 */
export async function stepServerBotState(
  inputState: ServerBotState,
  feed: BotMarketFeed,
  nowMs = Date.now()
): Promise<{ state: ServerBotState; changed: boolean; newlyClosed: TradeRecord[] }> {
  const state: ServerBotState = structuredClone(inputState);
  let changed = false;
  const newlyClosed: TradeRecord[] = [];

  // Rollover daily counters at IST midnight
  const todayKey = getIstDayKey(nowMs);
  if (state.dayKey !== todayKey) {
    state.dayKey = todayKey;
    state.dayRealizedPnl = 0;
    state.dayTradesCount = 0;
    state.consecutiveLosses = 0;
    state.cooldownUntil = 0;
    changed = true;
  }

  const hasPositions = state.openPositions.length > 0;
  if (!state.botRunning && !hasPositions) {
    return { state, changed, newlyClosed };
  }

  // Build deduplicated scan list prioritizing selected symbol & open positions
  const scanSymbolsSet = new Set<string>();
  for (const pos of state.openPositions) scanSymbolsSet.add(pos.symbol);
  if (state.botRunning) {
    scanSymbolsSet.add(state.selectedSymbol);
    for (const sym of state.watchSymbols) {
      if (scanSymbolsSet.size >= MAX_WATCH_SYMBOLS) break;
      scanSymbolsSet.add(sym);
    }
  }
  const scanSymbols = Array.from(scanSymbolsSet);

  const candleMap = new Map<string, Candle[]>();
  const indicatorMap = new Map<string, ReturnType<typeof computeAllIndicators>>();
  const atrMap = new Map<string, number>();

  for (const sym of scanSymbols) {
    try {
      const res = await feed.getCandles(sym, state.timeframe);
      if (res.candles.length >= 20) {
        candleMap.set(sym, res.candles);
        const ind = computeAllIndicators(res.candles);
        indicatorMap.set(sym, ind);
        const last = res.candles[res.candles.length - 1];
        atrMap.set(sym, ind.atr14[res.candles.length - 1] ?? last.close * 0.006);
      }
    } catch {
      // Skip transient symbol failure safely
    }
  }

  // 1) Manage ALL open positions against latest real market prices
  if (state.openPositions.length > 0) {
    const surviving: OpenPosition[] = [];
    const squareOffNow = feed.isNseSquareOffWindow(nowMs);

    for (const pos of state.openPositions) {
      const inst = feed.getInstrument(pos.symbol);
      const assetClass = inst.assetClass ?? inferAssetClass(pos.symbol);
      const symCandles = candleMap.get(pos.symbol);
      if (!symCandles || symCandles.length === 0) {
        surviving.push(pos);
        continue;
      }

      const livePrice = symCandles[symCandles.length - 1].close;
      const liveAtr = atrMap.get(pos.symbol) ?? livePrice * 0.006;

      // Enforce 3:15 PM IST MIS auto square-off for NSE equities ONLY (global 24h assets bypass)
      if (
        assetClass === 'nse' &&
        state.risk.autoSquareOffMis &&
        pos.productType === 'MIS' &&
        squareOffNow
      ) {
        const closed = closeSinglePositionOnState(
          state,
          pos,
          pos.quantity,
          livePrice,
          '3:15 PM MIS Auto Square-Off',
          inst,
          nowMs
        );
        newlyClosed.push(closed.trade);
        changed = true;
        continue;
      }

      const prevPrice = pos.currentPrice;
      const prevSl = pos.stopLoss;
      const prevQty = pos.quantity;
      const tickEval = evaluatePositionTick(pos, livePrice, liveAtr, state.risk);

      if (tickEval.event === 'PARTIAL_BOOK') {
        const closed = closeSinglePositionOnState(
          state,
          pos,
          tickEval.exitQty,
          tickEval.exitPrice,
          'Partial Target (50% Booked)',
          inst,
          nowMs
        );
        newlyClosed.push(closed.trade);
        surviving.push(tickEval.updatedPosition);
        changed = true;
      } else if (
        tickEval.event === 'TARGET_HIT' ||
        tickEval.event === 'STOP_LOSS' ||
        tickEval.event === 'TRAILING_SL'
      ) {
        const label =
          tickEval.event === 'TARGET_HIT'
            ? 'Target Hit'
            : tickEval.event === 'TRAILING_SL'
              ? 'Trailing Stop-Loss'
              : 'Hard Stop-Loss';
        const closed = closeSinglePositionOnState(
          state,
          pos,
          tickEval.exitQty,
          tickEval.exitPrice,
          label,
          inst,
          nowMs
        );
        newlyClosed.push(closed.trade);
        changed = true;
      } else {
        if (livePrice !== prevPrice || tickEval.updatedPosition.stopLoss !== prevSl || tickEval.updatedPosition.quantity !== prevQty) {
          changed = true;
        }
        surviving.push(tickEval.updatedPosition);
      }
    }
    state.openPositions = surviving;
  }

  // 2) Scan for new automated entries when botRunning is ON
  if (state.botRunning) {
    state.lastScanAt = nowMs;
    state.scanCount += 1;
    changed = true;

    const unrealizedPnl = state.openPositions.reduce((sum, p) => {
      const diff = p.side === 'BUY' ? p.currentPrice - p.entryPrice : p.entryPrice - p.currentPrice;
      return sum + diff * p.quantity;
    }, 0);
    const equity = state.cashBalance + unrealizedPnl;
    const dayLossPct =
      state.startingCapital > 0
        ? Math.max(0, (-(state.dayRealizedPnl + unrealizedPnl) / state.startingCapital) * 100)
        : 0;
    const dailyLossTripped = dayLossPct >= state.risk.maxDailyLossPct;
    const inCooldown = nowMs < state.cooldownUntil;
    const maxTradesToday =
      state.risk.brokerageMode === 'zero_brokerage' ? 3 : 2;
    const nseOpen = feed.isNseOpenForEntries(nowMs);

    if (!dailyLossTripped && !inCooldown && state.openPositions.length < state.risk.maxOpenPositions) {
      for (const sym of scanSymbols) {
        if (state.openPositions.length >= state.risk.maxOpenPositions) break;
        if (state.openPositions.some((p) => p.symbol === sym)) continue;

        const inst = feed.getInstrument(sym);
        const assetClass = inst.assetClass ?? inferAssetClass(sym);
        const isNseIntraday = assetClass === 'nse' && state.risk.tradingMode === 'intraday';

        // Respect NSE active intraday window (09:30–14:45 IST); 24h assets scan anytime
        if (isNseIntraday && !nseOpen) continue;
        // Daily trade cap to prevent brokerage bleed
        if (state.dayTradesCount >= (assetClass === 'nse' ? maxTradesToday : maxTradesToday + 3)) {
          continue;
        }

        const symCandles = candleMap.get(sym);
        const ind = indicatorMap.get(sym);
        if (!symCandles || !ind || symCandles.length < 30) continue;

        let newsItems: MarketNewsItem[] = [];
        try {
          newsItems = await feed.getNews(sym);
        } catch {
          newsItems = [];
        }
        const newsSummary = evaluateNewsCatalyst(newsItems, Math.floor(nowMs / 1000), 96);
        const decision = evaluateEnsembleSignal(
          symCandles,
          ind,
          symCandles.length - 1,
          state.weights,
          state.enabledStrategies,
          state.risk,
          newsSummary
        );

        if (decision.action === 'HOLD' || decision.vetoReason) continue;
        if (decision.action === 'SELL' && state.risk.productType === 'CNC') continue;

        const lastPrice = symCandles[symCandles.length - 1].close;
        const atr = atrMap.get(sym) ?? lastPrice * 0.006;
        const execPrice = applySlippage(lastPrice, decision.action, state.risk.slippageBps, inst.tickSize);
        const plan = computePositionPlan({
          equity,
          entryPrice: execPrice,
          side: decision.action,
          atr,
          risk: state.risk,
          tickSize: inst.tickSize,
        });

        // Fee-saver guard: require expected reward >= 4.5x charges (discount MIS) or 3.0x (zero brokerage)
        if (assetClass === 'nse') {
          const buyP = decision.action === 'BUY' ? execPrice : plan.targetPrice;
          const sellP = decision.action === 'BUY' ? plan.targetPrice : execPrice;
          const estCharges = calculateIndianCharges(
            buyP,
            sellP,
            plan.quantity,
            state.risk.productType,
            state.risk.brokerageMode
          ).totalCharges;
          const expectedReward = Math.abs(plan.targetPrice - execPrice) * plan.quantity;
          const minMult = state.risk.brokerageMode === 'zero_brokerage' ? 3.0 : 4.5;
          if (expectedReward < estCharges * minMult) continue;
        }

        const pos: OpenPosition = {
          id: `pos_${nowMs}_${Math.random().toString(36).slice(2, 6)}`,
          symbol: inst.symbol,
          shortName: inst.shortName,
          name: inst.name,
          side: decision.action,
          productType: state.risk.productType,
          quantity: plan.quantity,
          initialQuantity: plan.quantity,
          entryPrice: execPrice,
          currentPrice: execPrice,
          stopLoss: plan.stopLoss,
          targetPrice: plan.targetPrice,
          partialTargetPrice: plan.partialTargetPrice,
          partialBooked: false,
          trailingActive: false,
          highWaterMark: execPrice,
          entryTime: nowMs,
          primaryStrategy: decision.primaryStrategy,
          signals: decision.activeSignals,
          regime: decision.regime,
          confidence: decision.confidence,
          entryCharges: 0,
        };

        state.openPositions = [pos, ...state.openPositions];
        state.dayTradesCount += 1;
        state.logs = [
          makeLog(
            'EXECUTION',
            'info',
            `24×7 Auto-Bot ${decision.action} ${plan.quantity} ${inst.shortName} (${state.risk.productType}) @ ${formatInstrumentPrice(execPrice, inst)} | SL ${formatInstrumentPrice(plan.stopLoss, inst)} · TGT ${formatInstrumentPrice(plan.targetPrice, inst)} · ${decision.confidence}% conf`,
            nowMs,
            inst.shortName
          ),
          ...state.logs,
        ].slice(0, MAX_LOGS);
      }
    }
  }

  if (changed) {
    state.updatedAt = nowMs;
  }

  return { state, changed, newlyClosed };
}

/**
 * Thread-safe, atomic file-backed store for all users' always-on Auto-Bot states.
 * Survives browser close, logout, phone lock, and server restarts.
 */
export class ServerAutoBotManager {
  private readonly states = new Map<string, ServerBotState>();
  private readonly dataDir: string;
  private readonly filePath: string;
  private readonly feed: BotMarketFeed;
  private readonly inFlight = new Set<string>();
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private loopTimer: ReturnType<typeof setInterval> | null = null;
  private scanIntervalMs: number;
  private lastEngineTickAt: number | null = null;

  constructor(feed: BotMarketFeed, baseDir = path.resolve(process.cwd(), '.data'), scanIntervalMs = 20_000) {
    this.feed = feed;
    this.dataDir = path.resolve(baseDir);
    const resolvedTarget = path.resolve(this.dataDir, 'autobot-state.json');
    if (!resolvedTarget.startsWith(this.dataDir + path.sep)) {
      throw new Error('Invalid bot state storage path.');
    }
    this.filePath = resolvedTarget;
    this.scanIntervalMs = scanIntervalMs;
    this.loadFromDisk();
  }

  private loadFromDisk(): void {
    try {
      if (!fs.existsSync(this.filePath)) return;
      const raw = fs.readFileSync(this.filePath, 'utf8');
      const parsed = JSON.parse(raw) as Record<string, ServerBotState>;
      if (!parsed || typeof parsed !== 'object') return;
      for (const [ownerId, st] of Object.entries(parsed)) {
        if (!st || typeof st !== 'object' || st.ownerId !== ownerId) continue;
        this.states.set(ownerId, {
          ...createInitialBotState(ownerId),
          ...st,
          risk: { ...PRESET_CONFIGS.nse_intraday.risk, ...(st.risk ?? {}) },
          weights: { ...DEFAULT_STRATEGY_WEIGHTS, ...(st.weights ?? {}) },
          enabledStrategies: { ...DEFAULT_STRATEGY_ENABLED, ...(st.enabledStrategies ?? {}) },
          openPositions: Array.isArray(st.openPositions) ? st.openPositions : [],
          tradeHistory: Array.isArray(st.tradeHistory) ? st.tradeHistory.slice(0, MAX_TRADE_HISTORY) : [],
          logs: Array.isArray(st.logs) ? st.logs.slice(0, MAX_LOGS) : [],
          watchSymbols:
            Array.isArray(st.watchSymbols) && st.watchSymbols.length > 0
              ? st.watchSymbols.slice(0, MAX_WATCH_SYMBOLS)
              : [...DEFAULT_WATCH_SYMBOLS],
        });
      }
    } catch {
      // Corrupt state file shouldn't crash server startup
    }
  }

  private flushToDisk(): void {
    try {
      fs.mkdirSync(this.dataDir, { recursive: true });
      const tmpPath = `${this.filePath}.tmp`;
      const payload: Record<string, ServerBotState> = {};
      for (const [k, v] of this.states.entries()) {
        payload[k] = v;
      }
      fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2), 'utf8');
      fs.renameSync(tmpPath, this.filePath);
    } catch {
      // Ignore transient disk write error in read-only sandboxes
    }
  }

  private scheduleSave(immediate = false): void {
    if (immediate) {
      if (this.saveTimer) {
        clearTimeout(this.saveTimer);
        this.saveTimer = null;
      }
      this.flushToDisk();
      return;
    }
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.flushToDisk();
    }, 600);
  }

  public getState(ownerId: string): ServerBotState {
    let st = this.states.get(ownerId);
    if (!st) {
      st = createInitialBotState(ownerId);
      this.states.set(ownerId, st);
      this.scheduleSave();
    }
    return st;
  }

  public hasState(ownerId: string): boolean {
    return this.states.has(ownerId);
  }

  public getEngineStats() {
    let runningBots = 0;
    let totalOpenPositions = 0;
    for (const st of this.states.values()) {
      if (st.botRunning) runningBots += 1;
      totalOpenPositions += st.openPositions.length;
    }
    return {
      runningBots,
      totalUsersTracked: this.states.size,
      totalOpenPositions,
      scanIntervalSec: Math.round(this.scanIntervalMs / 1000),
      lastEngineTickAt: this.lastEngineTickAt,
    };
  }

  public startBot(
    ownerId: string,
    patch?: Partial<Pick<ServerBotState, 'selectedSymbol' | 'watchSymbols' | 'timeframe' | 'risk' | 'weights' | 'enabledStrategies' | 'appliedProfileName'>>
  ): ServerBotState {
    const nowMs = Date.now();
    const st = this.getState(ownerId);
    if (patch) this.applyConfigPatch(st, patch, nowMs);
    st.botRunning = true;
    st.startedAt = st.startedAt ?? nowMs;
    st.updatedAt = nowMs;
    st.logs = [
      makeLog(
        'RISK',
        'success',
        `24×7 Server Auto-Bot STARTED (${st.risk.productType} · ${st.risk.tradingMode}). Keeps running even when you exit the screen.`,
        nowMs
      ),
      ...st.logs,
    ].slice(0, MAX_LOGS);
    this.scheduleSave(true);
    // Trigger an immediate background scan (non-blocking)
    void this.tickOwner(ownerId);
    return st;
  }

  public pauseBot(ownerId: string): ServerBotState {
    const nowMs = Date.now();
    const st = this.getState(ownerId);
    st.botRunning = false;
    st.updatedAt = nowMs;
    st.logs = [
      makeLog(
        'RISK',
        'info',
        'Auto-Bot PAUSED. Existing open positions remain monitored & protected by Stop-Loss / Target on the server.',
        nowMs
      ),
      ...st.logs,
    ].slice(0, MAX_LOGS);
    this.scheduleSave(true);
    return st;
  }

  private applyConfigPatch(
    st: ServerBotState,
    patch: Partial<
      Pick<
        ServerBotState,
        | 'selectedSymbol'
        | 'watchSymbols'
        | 'timeframe'
        | 'risk'
        | 'weights'
        | 'enabledStrategies'
        | 'appliedProfileName'
        | 'selfTrainCycles'
      >
    >,
    nowMs: number
  ): void {
    if (typeof patch.selectedSymbol === 'string' && patch.selectedSymbol.length <= 24) {
      st.selectedSymbol = patch.selectedSymbol;
    }
    if (Array.isArray(patch.watchSymbols) && patch.watchSymbols.length > 0) {
      st.watchSymbols = Array.from(new Set(patch.watchSymbols.slice(0, MAX_WATCH_SYMBOLS)));
    }
    if (patch.timeframe && ['1m', '5m', '15m', '1h', '1d'].includes(patch.timeframe)) {
      st.timeframe = patch.timeframe;
    }
    if (patch.risk && typeof patch.risk === 'object') {
      st.risk = {
        ...st.risk,
        ...patch.risk,
        riskPerTradePct: Math.max(0.1, Math.min(5, Number(patch.risk.riskPerTradePct ?? st.risk.riskPerTradePct))),
        maxDailyLossPct: Math.max(0.5, Math.min(15, Number(patch.risk.maxDailyLossPct ?? st.risk.maxDailyLossPct))),
        stopLossAtrMult: Math.max(0.5, Math.min(5, Number(patch.risk.stopLossAtrMult ?? st.risk.stopLossAtrMult))),
        takeProfitRr: Math.max(1.0, Math.min(6, Number(patch.risk.takeProfitRr ?? st.risk.takeProfitRr))),
        minConfidence: Math.max(30, Math.min(95, Number(patch.risk.minConfidence ?? st.risk.minConfidence))),
        maxOpenPositions: Math.max(1, Math.min(10, Math.round(Number(patch.risk.maxOpenPositions ?? st.risk.maxOpenPositions)))),
      };
    }
    if (patch.weights && typeof patch.weights === 'object') {
      const clampW = (v: unknown, fb: number) =>
        typeof v === 'number' && Number.isFinite(v) ? Number(Math.max(0, Math.min(2.5, v)).toFixed(2)) : fb;
      st.weights = {
        orb: clampW(patch.weights.orb, st.weights.orb),
        vwap: clampW(patch.weights.vwap, st.weights.vwap),
        supertrend: clampW(patch.weights.supertrend, st.weights.supertrend),
        emaCross: clampW(patch.weights.emaCross, st.weights.emaCross),
        rsi: clampW(patch.weights.rsi, st.weights.rsi),
        macd: clampW(patch.weights.macd, st.weights.macd),
        bollinger: clampW(patch.weights.bollinger, st.weights.bollinger),
        cpr: clampW(patch.weights.cpr, st.weights.cpr),
      };
    }
    if (patch.enabledStrategies && typeof patch.enabledStrategies === 'object') {
      st.enabledStrategies = { ...st.enabledStrategies, ...patch.enabledStrategies };
    }
    if (patch.appliedProfileName !== undefined) {
      st.appliedProfileName =
        typeof patch.appliedProfileName === 'string' ? patch.appliedProfileName.slice(0, 80) : null;
    }
    if (typeof patch.selfTrainCycles === 'number' && Number.isFinite(patch.selfTrainCycles)) {
      st.selfTrainCycles = Math.max(st.selfTrainCycles, Math.round(patch.selfTrainCycles));
    }
    st.updatedAt = nowMs;
  }

  public updateConfig(
    ownerId: string,
    patch: Partial<
      Pick<
        ServerBotState,
        | 'selectedSymbol'
        | 'watchSymbols'
        | 'timeframe'
        | 'risk'
        | 'weights'
        | 'enabledStrategies'
        | 'appliedProfileName'
        | 'selfTrainCycles'
      >
    >
  ): ServerBotState {
    const st = this.getState(ownerId);
    this.applyConfigPatch(st, patch, Date.now());
    this.scheduleSave();
    return st;
  }

  public async placeManualOrder(
    ownerId: string,
    params: {
      symbol: string;
      side: OrderSide;
      customQty?: number;
      priceHint?: number;
      atrHint?: number;
      primaryStrategy?: OpenPosition['primaryStrategy'];
      signals?: OpenPosition['signals'];
      regime?: OpenPosition['regime'];
      confidence?: number;
    }
  ): Promise<{ ok: boolean; error?: string; state: ServerBotState; position?: OpenPosition }> {
    const nowMs = Date.now();
    const st = this.getState(ownerId);
    const inst = this.feed.getInstrument(params.symbol);

    if (params.side === 'SELL' && st.risk.productType === 'CNC') {
      return { ok: false, error: 'Short selling is disabled in CNC Delivery mode (NSE rule).', state: st };
    }
    if (st.openPositions.length >= st.risk.maxOpenPositions) {
      return { ok: false, error: `Max open positions (${st.risk.maxOpenPositions}) reached.`, state: st };
    }
    if (st.openPositions.some((p) => p.symbol === inst.symbol)) {
      return { ok: false, error: `Position already open on ${inst.shortName}.`, state: st };
    }

    let refPrice = params.priceHint && params.priceHint > 0 ? params.priceHint : inst.basePrice;
    let atr = params.atrHint && params.atrHint > 0 ? params.atrHint : refPrice * 0.006;
    try {
      const data = await this.feed.getCandles(inst.symbol, st.timeframe);
      if (data.candles.length >= 20) {
        refPrice = data.candles[data.candles.length - 1].close;
        const ind = computeAllIndicators(data.candles);
        atr = ind.atr14[data.candles.length - 1] ?? atr;
      }
    } catch {
      // Use priceHint / basePrice if feed temporarily unavailable
    }

    const unrealized = st.openPositions.reduce((s, p) => {
      const d = p.side === 'BUY' ? p.currentPrice - p.entryPrice : p.entryPrice - p.currentPrice;
      return s + d * p.quantity;
    }, 0);
    const execPrice = applySlippage(refPrice, params.side, st.risk.slippageBps, inst.tickSize);
    const plan = computePositionPlan({
      equity: Math.max(1000, st.cashBalance + unrealized),
      entryPrice: execPrice,
      side: params.side,
      atr,
      risk: st.risk,
      tickSize: inst.tickSize,
    });
    const qty =
      params.customQty && Number.isFinite(params.customQty) && params.customQty > 0
        ? Math.min(1_000_000, Math.round(params.customQty))
        : plan.quantity;

    const pos: OpenPosition = {
      id: `pos_${nowMs}_${Math.random().toString(36).slice(2, 6)}`,
      symbol: inst.symbol,
      shortName: inst.shortName,
      name: inst.name,
      side: params.side,
      productType: st.risk.productType,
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
      entryTime: nowMs,
      primaryStrategy: params.primaryStrategy ?? 'supertrend',
      signals: params.signals?.slice(0, 8) ?? ['supertrend'],
      regime: params.regime ?? 'trending',
      confidence: Math.max(0, Math.min(100, Math.round(params.confidence ?? 70))),
      entryCharges: 0,
    };

    st.openPositions = [pos, ...st.openPositions];
    st.updatedAt = nowMs;
    st.logs = [
      makeLog(
        'EXECUTION',
        'info',
        `Manual ${params.side} ${qty} ${inst.shortName} (${st.risk.productType}) @ ${formatInstrumentPrice(execPrice, inst)} | SL ${formatInstrumentPrice(plan.stopLoss, inst)} · TGT ${formatInstrumentPrice(plan.targetPrice, inst)}`,
        nowMs,
        inst.shortName
      ),
      ...st.logs,
    ].slice(0, MAX_LOGS);

    this.scheduleSave(true);
    return { ok: true, state: st, position: pos };
  }

  public closePositions(
    ownerId: string,
    opts: { positionId?: string; closeAll?: boolean; reason?: string }
  ): { state: ServerBotState; closed: TradeRecord[] } {
    const nowMs = Date.now();
    const st = this.getState(ownerId);
    const closed: TradeRecord[] = [];
    const surviving: OpenPosition[] = [];

    for (const pos of st.openPositions) {
      const shouldClose = opts.closeAll || (opts.positionId && pos.id === opts.positionId);
      if (!shouldClose) {
        surviving.push(pos);
        continue;
      }
      const inst = this.feed.getInstrument(pos.symbol);
      const { trade } = closeSinglePositionOnState(
        st,
        pos,
        pos.quantity,
        pos.currentPrice,
        opts.reason || (opts.closeAll ? 'Manual Square-Off All' : 'Manual Exit'),
        inst,
        nowMs
      );
      closed.push(trade);
    }

    st.openPositions = surviving;
    st.updatedAt = nowMs;
    this.scheduleSave(true);
    return { state: st, closed };
  }

  public mergeTrades(ownerId: string, trades: TradeRecord[]): { state: ServerBotState; addedCount: number } {
    const st = this.getState(ownerId);
    const res = mergeUniqueTrades(st.tradeHistory, trades);
    if (res.addedCount > 0) {
      st.tradeHistory = res.merged;
      st.updatedAt = Date.now();
      this.scheduleSave(true);
    }
    return { state: st, addedCount: res.addedCount };
  }

  public hydrateFromCloud(ownerId: string, snapshot: Partial<ServerBotState>): ServerBotState {
    const existed = this.states.has(ownerId);
    const st = this.getState(ownerId);
    const incomingUpdated = typeof snapshot.updatedAt === 'number' ? snapshot.updatedAt : 0;

    // Only overwrite when server has no existing state or cloud snapshot is strictly newer
    if (!existed || incomingUpdated > st.updatedAt || (st.tradeHistory.length === 0 && Array.isArray(snapshot.tradeHistory) && snapshot.tradeHistory.length > 0)) {
      if (typeof snapshot.startingCapital === 'number' && snapshot.startingCapital >= 1000) {
        st.startingCapital = snapshot.startingCapital;
      }
      if (typeof snapshot.cashBalance === 'number' && Number.isFinite(snapshot.cashBalance)) {
        st.cashBalance = snapshot.cashBalance;
      }
      if (typeof snapshot.realizedPnl === 'number' && Number.isFinite(snapshot.realizedPnl)) {
        st.realizedPnl = snapshot.realizedPnl;
      }
      if (typeof snapshot.totalCharges === 'number' && snapshot.totalCharges >= 0) {
        st.totalCharges = snapshot.totalCharges;
      }
      if (typeof snapshot.botRunning === 'boolean' && (!existed || incomingUpdated > st.updatedAt)) {
        st.botRunning = snapshot.botRunning;
        if (st.botRunning && !st.startedAt) st.startedAt = Date.now();
      }
      if (Array.isArray(snapshot.openPositions) && (!existed || incomingUpdated > st.updatedAt)) {
        st.openPositions = snapshot.openPositions.slice(0, 12);
      }
      if (Array.isArray(snapshot.tradeHistory) && snapshot.tradeHistory.length > 0) {
        const merged = mergeUniqueTrades(st.tradeHistory, snapshot.tradeHistory);
        st.tradeHistory = merged.merged;
      }
      this.applyConfigPatch(
        st,
        {
          selectedSymbol: snapshot.selectedSymbol,
          watchSymbols: snapshot.watchSymbols,
          timeframe: snapshot.timeframe,
          risk: snapshot.risk,
          weights: snapshot.weights,
          enabledStrategies: snapshot.enabledStrategies,
          appliedProfileName: snapshot.appliedProfileName,
          selfTrainCycles: snapshot.selfTrainCycles,
        },
        Math.max(Date.now(), incomingUpdated)
      );
      if (Array.isArray(snapshot.logs) && st.logs.length <= 1) {
        st.logs = snapshot.logs.slice(0, MAX_LOGS);
      }
      this.scheduleSave(true);
    }
    return st;
  }

  public resetAccount(ownerId: string): ServerBotState {
    const nowMs = Date.now();
    const st = this.getState(ownerId);
    const keepRunning = false;
    const reset = createInitialBotState(ownerId, nowMs);
    reset.watchSymbols = [...st.watchSymbols];
    reset.selectedSymbol = st.selectedSymbol;
    reset.timeframe = st.timeframe;
    reset.risk = { ...st.risk };
    reset.weights = { ...st.weights };
    reset.enabledStrategies = { ...st.enabledStrategies };
    reset.appliedProfileName = st.appliedProfileName;
    reset.botRunning = keepRunning;
    reset.logs = [
      makeLog('RISK', 'info', 'Paper account reset to ₹1,00,000.00 starting capital. Auto-Bot paused.', nowMs),
    ];
    this.states.set(ownerId, reset);
    this.scheduleSave(true);
    return reset;
  }

  public async tickOwner(ownerId: string): Promise<void> {
    if (this.inFlight.has(ownerId)) return;
    const current = this.states.get(ownerId);
    if (!current || (!current.botRunning && current.openPositions.length === 0)) return;

    this.inFlight.add(ownerId);
    try {
      const result = await stepServerBotState(current, this.feed, Date.now());
      if (result.changed) {
        this.states.set(ownerId, result.state);
        this.scheduleSave(result.newlyClosed.length > 0);
      }
    } catch {
      // Keep running smoothly on next interval
    } finally {
      this.inFlight.delete(ownerId);
    }
  }

  public async tickAll(): Promise<void> {
    this.lastEngineTickAt = Date.now();
    const ids = Array.from(this.states.keys());
    for (const ownerId of ids) {
      await this.tickOwner(ownerId);
    }
  }

  public startLoop(): void {
    if (this.loopTimer) return;
    this.loopTimer = setInterval(() => {
      void this.tickAll();
    }, this.scanIntervalMs);
    this.loopTimer.unref();
    // Run an immediate recovery tick 3s after boot so resumed bots pick up right away
    setTimeout(() => {
      void this.tickAll();
    }, 3000).unref();
  }

  public stopLoop(): void {
    if (this.loopTimer) {
      clearInterval(this.loopTimer);
      this.loopTimer = null;
    }
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    this.flushToDisk();
  }
}

export function getKnownInstrumentFallback(symbol: string): NseInstrument {
  const known = NSE_SYMBOL_MAP[symbol];
  if (known) return known;
  const assetClass = inferAssetClass(symbol);
  return {
    symbol,
    shortName: symbol.replace(/\.(NS|BO|=X|=F)$/i, '') || symbol,
    name: symbol,
    sector:
      assetClass === 'commodity'
        ? 'Commodities'
        : assetClass === 'forex'
          ? 'Forex'
          : assetClass === 'crypto'
            ? 'Crypto (24×7)'
            : 'Custom Stock',
    isIndex: symbol.startsWith('^'),
    assetClass,
    currency: symbol.endsWith('.NS') || symbol.endsWith('.BO') || symIsInr(symbol) ? 'INR' : 'USD',
    decimals: symbol.endsWith('=X') ? (symbol.includes('INR') || symbol.includes('JPY') ? 3 : 4) : 2,
    tickSize: symbol.endsWith('=X') ? (symbol.includes('INR') || symbol.includes('JPY') ? 0.001 : 0.0001) : 0.05,
    basePrice: 100,
    typicalVolPct: 1.5,
    beginnerNote: 'Custom watchlist instrument.',
  };
}

function symIsInr(sym: string): boolean {
  return sym.startsWith('^NSE') || sym === 'INR=X';
}
