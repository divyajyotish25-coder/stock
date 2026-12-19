import { applySlippage, calculateIndianCharges, formatInr } from './indianCharges';
import { computeAllIndicators } from './indicators';
import { evaluateNewsCatalyst } from './newsEngine';
import {
  computePositionPlan,
  evaluateEnsembleSignal,
  evaluatePositionTick,
} from './strategyEngine';
import type {
  Candle,
  EnsembleDecision,
  IndicatorBundle,
  MarketNewsItem,
  NewsTriggerSummary,
  NseInstrument,
  OpenPosition,
  OrderSide,
  RiskConfig,
  StrategyEnabledMap,
  StrategyWeights,
  TradeRecord,
} from '../types/market';

export interface ReplayLogItem {
  id: string;
  barTime: number;
  module: 'PLAYGROUND' | 'NEWS' | 'EXECUTION' | 'RISK' | 'TRAINER';
  severity: 'info' | 'success' | 'warning' | 'danger';
  message: string;
}

export interface BlindReplayState {
  cursor: number;
  startingCapital: number;
  cashBalance: number;
  realizedPnl: number;
  totalCharges: number;
  currentDayKey: string | null;
  dayRealizedPnl: number;
  dayStartEquity: number;
  dayLimitPaused: boolean;
  dayTradesCount: number;
  activePosition: OpenPosition | null;
  closedTrades: TradeRecord[];
  consecutiveLosses: number;
  cooldownBarsRemaining: number;
  seenNewsIds: string[];
}

export interface BlindStepResult {
  nextState: BlindReplayState;
  visibleCandles: Candle[];
  indicators: IndicatorBundle | null;
  decision: EnsembleDecision | null;
  newsTrigger: NewsTriggerSummary;
  newlyClosedTrades: TradeRecord[];
  events: ReplayLogItem[];
}

function toIstDayKey(unixSec: number): string {
  return new Date((unixSec + 19800) * 1000).toISOString().slice(0, 10);
}

function toIstMinutes(unixSec: number): number {
  const d = new Date((unixSec + 19800) * 1000);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
}

function isIntradaySeries(candles: Candle[]): boolean {
  if (candles.length < 3) return true;
  const recent = candles.slice(-Math.min(12, candles.length));
  const diffs: number[] = [];
  for (let i = 1; i < recent.length; i++) {
    const d = recent[i].time - recent[i - 1].time;
    if (d > 0) diffs.push(d);
  }
  if (diffs.length === 0) return true;
  diffs.sort((a, b) => a - b);
  return diffs[Math.floor(diffs.length / 2)] < 12 * 3600;
}

const MAX_INTRADAY_TRADES_DISCOUNT = 2;
const MAX_INTRADAY_TRADES_ZERO_BROK = 3;

/**
 * Strictly slices historical candles up to the current blind cursor.
 * Enforces zero look-ahead bias: no indicator, agent, or strategy can see beyond cursorIndex.
 */
export function getBlindVisibleCandles(allCandles: Candle[], cursorIndex: number): Candle[] {
  if (allCandles.length === 0 || cursorIndex < 0) return [];
  const clampedEnd = Math.min(allCandles.length, cursorIndex + 1);
  return allCandles.slice(0, clampedEnd);
}

export function createInitialBlindReplayState(
  allCandles: Candle[],
  startingCapital = 100000
): BlindReplayState {
  const warmup =
    allCandles.length > 40
      ? Math.min(34, Math.floor(allCandles.length * 0.28))
      : Math.max(0, allCandles.length - 1);
  const startBar = allCandles[warmup];
  return {
    cursor: warmup,
    startingCapital,
    cashBalance: startingCapital,
    realizedPnl: 0,
    totalCharges: 0,
    currentDayKey: startBar ? toIstDayKey(startBar.time) : null,
    dayRealizedPnl: 0,
    dayStartEquity: startingCapital,
    dayLimitPaused: false,
    dayTradesCount: 0,
    activePosition: null,
    closedTrades: [],
    consecutiveLosses: 0,
    cooldownBarsRemaining: 0,
    seenNewsIds: [],
  };
}

function makeClosedTrade(params: {
  pos: OpenPosition;
  exitQty: number;
  rawExitPrice: number;
  exitReason: string;
  barTimeSec: number;
  risk: RiskConfig;
  instrument: NseInstrument;
  ownerId: string;
}): { record: TradeRecord; netPnl: number; charges: number } {
  const { pos, exitQty, rawExitPrice, exitReason, barTimeSec, risk, instrument, ownerId } = params;
  const closeSide: OrderSide = pos.side === 'BUY' ? 'SELL' : 'BUY';
  const execExit = applySlippage(rawExitPrice, closeSide, risk.slippageBps, instrument.tickSize);
  const buyP = pos.side === 'BUY' ? pos.entryPrice : execExit;
  const sellP = pos.side === 'BUY' ? execExit : pos.entryPrice;
  const charges = calculateIndianCharges(buyP, sellP, exitQty, pos.productType, risk.brokerageMode);
  const grossPnl = (sellP - buyP) * exitQty;
  const netPnl = grossPnl - charges.totalCharges;

  const reasonSlug = exitReason.toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 20);
  const symSlug = pos.symbol.replace(/[^a-zA-Z0-9]+/g, '').toLowerCase();
  const record: TradeRecord = {
    id: `pg_${symSlug}_${Math.floor(pos.entryTime / 1000)}_${barTimeSec}_${reasonSlug}_${exitQty}`,
    ownerId,
    symbol: pos.symbol,
    name: pos.name,
    side: pos.side,
    productType: pos.productType,
    quantity: exitQty,
    entryPrice: pos.entryPrice,
    exitPrice: execExit,
    grossPnl: Number(grossPnl.toFixed(2)),
    charges: charges.totalCharges,
    netPnl: Number(netPnl.toFixed(2)),
    exitReason: exitReason.slice(0, 60),
    primaryStrategy: pos.primaryStrategy,
    signals: pos.signals,
    regime: pos.regime,
    confidence: pos.confidence,
    entryTime: pos.entryTime,
    exitTime: barTimeSec * 1000,
    status: 'closed',
  };

  return { record, netPnl, charges: charges.totalCharges };
}

/**
 * Advances the blind replay by exactly 1 historical candle without any knowledge of future bars.
 * Fixes:
 * - Realistic stop-loss & target order fill prices (no unfair exit at worst wick low/high)
 * - Per-IST-day daily loss circuit breaker reset (pauses only the bad day, resumes next morning)
 * - Strict zero-look-ahead news catalyst trigger evaluation
 */
export function stepBlindReplayBar(params: {
  state: BlindReplayState;
  allCandles: Candle[];
  instrument: NseInstrument;
  weights: StrategyWeights;
  enabled: StrategyEnabledMap;
  risk: RiskConfig;
  ownerId: string;
  historicalNews?: MarketNewsItem[];
  forceCloseIfFinalBar?: boolean;
}): BlindStepResult {
  const {
    state,
    allCandles,
    instrument,
    weights,
    enabled,
    risk,
    ownerId,
    historicalNews = [],
    forceCloseIfFinalBar = true,
  } = params;

  const nextCursor = Math.min(allCandles.length - 1, state.cursor + 1);
  const visibleCandles = getBlindVisibleCandles(allCandles, nextCursor);
  const bar = visibleCandles[visibleCandles.length - 1];
  const emptyNews = evaluateNewsCatalyst([], bar?.time ?? 0);

  if (!bar || visibleCandles.length < 20) {
    return {
      nextState: { ...state, cursor: nextCursor },
      visibleCandles,
      indicators: null,
      decision: null,
      newsTrigger: emptyNews,
      newlyClosedTrades: [],
      events: [],
    };
  }

  let cashBalance = state.cashBalance;
  let realizedPnl = state.realizedPnl;
  let totalCharges = state.totalCharges;
  let currentDayKey = state.currentDayKey;
  let dayRealizedPnl = state.dayRealizedPnl;
  let dayStartEquity = state.dayStartEquity;
  let dayLimitPaused = state.dayLimitPaused;
  let dayTradesCount = state.dayTradesCount ?? 0;
  let activePosition = state.activePosition ? { ...state.activePosition } : null;
  let consecutiveLosses = state.consecutiveLosses;
  let cooldownBarsRemaining = Math.max(0, state.cooldownBarsRemaining - 1);
  const seenNewsSet = new Set(state.seenNewsIds);
  const newlyClosedTrades: TradeRecord[] = [];
  const events: ReplayLogItem[] = [];
  const isNseAsset = (instrument.assetClass ?? 'nse') === 'nse';
  const intraday = isIntradaySeries(visibleCandles);
  const barIstMinutes = toIstMinutes(bar.time);

  // Reset daily loss limit & trade count automatically at the start of each new NSE trading day (IST)
  const barDayKey = toIstDayKey(bar.time);
  if (currentDayKey !== null && barDayKey !== currentDayKey) {
    if (dayLimitPaused) {
      events.push({
        id: `ev_${bar.time}_newday`,
        barTime: bar.time,
        module: 'RISK',
        severity: 'info',
        message: `New NSE trading session (${barDayKey}): daily risk circuit breaker reset — bot resumed.`,
      });
    }
    currentDayKey = barDayKey;
    dayRealizedPnl = 0;
    dayStartEquity = cashBalance;
    dayLimitPaused = false;
    dayTradesCount = 0;
    consecutiveLosses = 0;
    cooldownBarsRemaining = 0;
  } else if (currentDayKey === null) {
    currentDayKey = barDayKey;
  }

  // Evaluate news strictly up to current bar timestamp (zero look-ahead)
  const newsTrigger = evaluateNewsCatalyst(historicalNews, bar.time, 96);
  for (const item of newsTrigger.activeItems) {
    if (!seenNewsSet.has(item.id) && bar.time - item.publishedAt <= 96 * 3600) {
      seenNewsSet.add(item.id);
      if (item.impact === 'HIGH' || item.sentiment !== 'NEUTRAL') {
        events.push({
          id: `ev_${bar.time}_nw_${item.id.slice(-5)}`,
          barTime: bar.time,
          module: 'NEWS',
          severity:
            item.sentiment === 'BULLISH'
              ? 'success'
              : item.sentiment === 'BEARISH'
                ? 'warning'
                : 'info',
          message: `News trigger (${item.sentiment} ${item.score > 0 ? '+' : ''}${item.score}): ${item.title.slice(0, 90)}`,
        });
      }
    }
  }

  const indicators = computeAllIndicators(visibleCandles);
  const decision = evaluateEnsembleSignal(
    visibleCandles,
    indicators,
    visibleCandles.length - 1,
    weights,
    enabled,
    risk,
    newsTrigger
  );
  const atr = indicators.atr14[visibleCandles.length - 1] ?? bar.close * 0.006;

  // 1. Evaluate open position using REALISTIC stop-order & limit-order fills
  if (activePosition) {
    const isBuy = activePosition.side === 'BUY';
    const hitSl = isBuy ? bar.low <= activePosition.stopLoss : bar.high >= activePosition.stopLoss;
    const hitTarget = isBuy
      ? bar.high >= activePosition.targetPrice
      : bar.low <= activePosition.targetPrice;

    if (hitSl) {
      // Gap-aware realistic SL fill: fill at stopLoss price on intraday wick, or bar.open on true adverse gap
      const realisticSlFill = isBuy
        ? Math.min(bar.open, activePosition.stopLoss)
        : Math.max(bar.open, activePosition.stopLoss);
      const label = activePosition.trailingActive
        ? 'Playground: Trailing SL'
        : 'Playground: Stop-Loss';
      const closed = makeClosedTrade({
        pos: activePosition,
        exitQty: activePosition.quantity,
        rawExitPrice: realisticSlFill,
        exitReason: label,
        barTimeSec: bar.time,
        risk,
        instrument,
        ownerId,
      });
      cashBalance = Number((cashBalance + closed.netPnl).toFixed(2));
      realizedPnl = Number((realizedPnl + closed.netPnl).toFixed(2));
      dayRealizedPnl = Number((dayRealizedPnl + closed.netPnl).toFixed(2));
      totalCharges = Number((totalCharges + closed.charges).toFixed(2));
      newlyClosedTrades.push(closed.record);
      activePosition = null;

      if (closed.netPnl < 0) {
        consecutiveLosses += 1;
        if (consecutiveLosses >= risk.consecutiveLossLimit) {
          cooldownBarsRemaining = 3;
          consecutiveLosses = 0;
          events.push({
            id: `ev_${bar.time}_cd`,
            barTime: bar.time,
            module: 'RISK',
            severity: 'warning',
            message: `Consecutive loss guard activated — cooling down for 3 bars.`,
          });
        }
      } else {
        consecutiveLosses = 0;
      }

      events.push({
        id: `ev_${bar.time}_cl`,
        barTime: bar.time,
        module: 'EXECUTION',
        severity: closed.netPnl >= 0 ? 'success' : 'danger',
        message: `${label}: Closed ${closed.record.quantity} ${instrument.shortName} @ ₹${closed.record.exitPrice.toFixed(2)} | Net ${formatInr(closed.netPnl, true)}`,
      });
    } else if (hitTarget) {
      // Realistic target fill (favorable gap fills at open, normal touch fills at targetPrice)
      const realisticTargetFill = isBuy
        ? Math.max(bar.open, activePosition.targetPrice)
        : Math.min(bar.open, activePosition.targetPrice);
      const closed = makeClosedTrade({
        pos: activePosition,
        exitQty: activePosition.quantity,
        rawExitPrice: realisticTargetFill,
        exitReason: 'Playground: Target Hit',
        barTimeSec: bar.time,
        risk,
        instrument,
        ownerId,
      });
      cashBalance = Number((cashBalance + closed.netPnl).toFixed(2));
      realizedPnl = Number((realizedPnl + closed.netPnl).toFixed(2));
      dayRealizedPnl = Number((dayRealizedPnl + closed.netPnl).toFixed(2));
      totalCharges = Number((totalCharges + closed.charges).toFixed(2));
      newlyClosedTrades.push(closed.record);
      activePosition = null;
      consecutiveLosses = 0;

      events.push({
        id: `ev_${bar.time}_tg`,
        barTime: bar.time,
        module: 'EXECUTION',
        severity: 'success',
        message: `Target Hit: Closed ${closed.record.quantity} ${instrument.shortName} @ ₹${closed.record.exitPrice.toFixed(2)} | Net ${formatInr(closed.netPnl, true)}`,
      });
    } else {
      // Check partial booking at exact partialTargetPrice (only when qty >= 8 and profit clearly exceeds charges)
      const hitPartial =
        risk.enablePartialBooking &&
        !activePosition.partialBooked &&
        activePosition.quantity >= 8 &&
        (isBuy
          ? bar.high >= activePosition.partialTargetPrice
          : bar.low <= activePosition.partialTargetPrice);

      if (hitPartial) {
        const halfQty = Math.floor(activePosition.quantity / 2);
        const partialEstCharges = calculateIndianCharges(
          isBuy ? activePosition.entryPrice : activePosition.partialTargetPrice,
          isBuy ? activePosition.partialTargetPrice : activePosition.entryPrice,
          halfQty,
          activePosition.productType,
          risk.brokerageMode
        ).totalCharges;
        const partialGross =
          Math.abs(activePosition.partialTargetPrice - activePosition.entryPrice) * halfQty;

        if (partialGross >= partialEstCharges * 2.5) {
          const tickEval = evaluatePositionTick(
            activePosition,
            activePosition.partialTargetPrice,
            atr,
            risk
          );
          if (tickEval.event === 'PARTIAL_BOOK') {
            const closed = makeClosedTrade({
              pos: activePosition,
              exitQty: tickEval.exitQty,
              rawExitPrice: activePosition.partialTargetPrice,
              exitReason: 'Playground: Partial 50% Booked',
              barTimeSec: bar.time,
              risk,
              instrument,
              ownerId,
            });
            cashBalance = Number((cashBalance + closed.netPnl).toFixed(2));
            realizedPnl = Number((realizedPnl + closed.netPnl).toFixed(2));
            dayRealizedPnl = Number((dayRealizedPnl + closed.netPnl).toFixed(2));
            totalCharges = Number((totalCharges + closed.charges).toFixed(2));
            newlyClosedTrades.push(closed.record);
            activePosition = { ...tickEval.updatedPosition, currentPrice: bar.close };
            events.push({
              id: `ev_${bar.time}_pb`,
              barTime: bar.time,
              module: 'EXECUTION',
              severity: 'success',
              message: `Booked 50% (${closed.record.quantity} ${instrument.shortName}) @ ₹${closed.record.exitPrice.toFixed(2)} | Net ${formatInr(closed.netPnl, true)} · SL moved past breakeven`,
            });
          }
        }
      } else {
        // Ratchet trailing SL only after >= +1R (enforced inside evaluatePositionTick)
        const favorablePx = isBuy ? bar.high : bar.low;
        const trailEval = evaluatePositionTick(activePosition, favorablePx, atr, risk);
        activePosition = { ...trailEval.updatedPosition, currentPrice: bar.close };
      }
    }
  }

  // Real NSE intraday MIS auto-square-off at/after 15:15 IST (only for NSE equities/indices, not 24h Gold/Oil/Forex/Crypto)
  if (
    activePosition &&
    isNseAsset &&
    intraday &&
    risk.autoSquareOffMis &&
    activePosition.productType === 'MIS' &&
    barIstMinutes >= 15 * 60 + 15
  ) {
    const closed = makeClosedTrade({
      pos: activePosition,
      exitQty: activePosition.quantity,
      rawExitPrice: bar.close,
      exitReason: 'Playground: MIS 15:15 Square-Off',
      barTimeSec: bar.time,
      risk,
      instrument,
      ownerId,
    });
    cashBalance = Number((cashBalance + closed.netPnl).toFixed(2));
    realizedPnl = Number((realizedPnl + closed.netPnl).toFixed(2));
    dayRealizedPnl = Number((dayRealizedPnl + closed.netPnl).toFixed(2));
    totalCharges = Number((totalCharges + closed.charges).toFixed(2));
    newlyClosedTrades.push(closed.record);
    activePosition = null;
    events.push({
      id: `ev_${bar.time}_mis_sq`,
      barTime: bar.time,
      module: 'RISK',
      severity: closed.netPnl >= 0 ? 'success' : 'warning',
      message: `MIS EOD auto square-off @ ₹${closed.record.exitPrice.toFixed(2)} (no overnight gap risk) | Net ${formatInr(closed.netPnl, true)}`,
    });
  }

  // Update daily loss circuit breaker (only pauses the *current* IST day)
  const dayLossPct =
    dayStartEquity > 0 ? Math.max(0, (-dayRealizedPnl / dayStartEquity) * 100) : 0;
  if (!dayLimitPaused && dayLossPct >= risk.maxDailyLossPct) {
    dayLimitPaused = true;
    events.push({
      id: `ev_${bar.time}_dl`,
      barTime: bar.time,
      module: 'RISK',
      severity: 'warning',
      message: `Daily max loss (${risk.maxDailyLossPct}%) hit on ${barDayKey}. Pausing entries until next NSE session.`,
    });
  }

  // 2. Square off open position at final bar of historical range
  const isFinalBar = nextCursor >= allCandles.length - 1;
  if (isFinalBar && forceCloseIfFinalBar && activePosition) {
    const closed = makeClosedTrade({
      pos: activePosition,
      exitQty: activePosition.quantity,
      rawExitPrice: bar.close,
      exitReason: 'Playground: Session Close',
      barTimeSec: bar.time,
      risk,
      instrument,
      ownerId,
    });
    cashBalance = Number((cashBalance + closed.netPnl).toFixed(2));
    realizedPnl = Number((realizedPnl + closed.netPnl).toFixed(2));
    dayRealizedPnl = Number((dayRealizedPnl + closed.netPnl).toFixed(2));
    totalCharges = Number((totalCharges + closed.charges).toFixed(2));
    newlyClosedTrades.push(closed.record);
    activePosition = null;
    events.push({
      id: `ev_${bar.time}_eod`,
      barTime: bar.time,
      module: 'EXECUTION',
      severity: closed.netPnl >= 0 ? 'success' : 'warning',
      message: `Session end square-off @ ₹${closed.record.exitPrice.toFixed(2)} | Net ${formatInr(closed.netPnl, true)}`,
    });
  }

  // 3. Evaluate new blind entry if flat, not paused for the day, inside valid intraday window, and not at final bar
  const outsideMisEntryWindow =
    isNseAsset &&
    intraday &&
    risk.productType === 'MIS' &&
    risk.autoSquareOffMis &&
    (barIstMinutes < 9 * 60 + 30 || barIstMinutes >= 14 * 60 + 45);
  const dailyCap =
    risk.brokerageMode === 'zero_brokerage'
      ? MAX_INTRADAY_TRADES_ZERO_BROK
      : MAX_INTRADAY_TRADES_DISCOUNT;
  const hitDayTradeCap = intraday && dayTradesCount >= dailyCap;

  if (
    !isFinalBar &&
    !activePosition &&
    !dayLimitPaused &&
    !outsideMisEntryWindow &&
    !hitDayTradeCap &&
    cooldownBarsRemaining === 0 &&
    decision.action !== 'HOLD'
  ) {
    if (!(decision.action === 'SELL' && risk.productType === 'CNC')) {
      const execPrice = applySlippage(
        bar.close,
        decision.action,
        risk.slippageBps,
        instrument.tickSize
      );
      const plan = computePositionPlan({
        equity: Math.max(10000, cashBalance),
        entryPrice: execPrice,
        side: decision.action,
        atr,
        risk,
        tickSize: instrument.tickSize,
      });

      // Minimum Reward-to-Charges Guard: skip trades where expected target doesn't clear brokerage & STT cleanly
      const estRoundTripCharges = calculateIndianCharges(
        decision.action === 'BUY' ? execPrice : plan.targetPrice,
        decision.action === 'BUY' ? plan.targetPrice : execPrice,
        plan.quantity,
        risk.productType,
        risk.brokerageMode
      ).totalCharges;
      const expectedTargetProfit = Math.abs(plan.targetPrice - execPrice) * plan.quantity;
      const minMultiple = risk.brokerageMode === 'zero_brokerage' ? 3.0 : 4.5;

      if (expectedTargetProfit >= estRoundTripCharges * minMultiple) {
        dayTradesCount += 1;
        activePosition = {
          id: `pgpos_${bar.time}`,
          symbol: instrument.symbol,
          shortName: instrument.shortName,
          name: instrument.name,
          side: decision.action,
          productType: risk.productType,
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
          entryTime: bar.time * 1000,
          primaryStrategy: decision.primaryStrategy,
          signals: decision.activeSignals,
          regime: decision.regime,
          confidence: decision.confidence,
          entryCharges: 0,
        };

        const newsTag =
          decision.newsImpact && decision.newsImpact !== 0
            ? ` · News ${decision.newsImpact > 0 ? '+' : ''}${decision.newsImpact}%`
            : '';
        events.push({
          id: `ev_${bar.time}_en`,
          barTime: bar.time,
          module: 'EXECUTION',
          severity: 'info',
          message: `Blind ${decision.action} ${plan.quantity} ${instrument.shortName} @ ₹${execPrice.toFixed(2)} (${decision.confidence}% conf${newsTag}) | SL ₹${plan.stopLoss.toFixed(2)} · TGT ₹${plan.targetPrice.toFixed(2)}`,
        });
      }
    }
  }

  return {
    nextState: {
      ...state,
      cursor: nextCursor,
      cashBalance,
      realizedPnl,
      totalCharges,
      currentDayKey,
      dayRealizedPnl,
      dayStartEquity,
      dayLimitPaused,
      dayTradesCount,
      activePosition,
      closedTrades: [...newlyClosedTrades.reverse(), ...state.closedTrades],
      consecutiveLosses,
      cooldownBarsRemaining,
      seenNewsIds: Array.from(seenNewsSet).slice(-120),
    },
    visibleCandles,
    indicators,
    decision,
    newsTrigger,
    newlyClosedTrades,
    events,
  };
}
