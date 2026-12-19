import test from 'node:test';
import assert from 'node:assert/strict';
import { applySlippage, calculateIndianCharges, formatInr } from './indianCharges';
import { computeAllIndicators } from './indicators';
import {
  computePositionPlan,
  DEFAULT_STRATEGY_ENABLED,
  DEFAULT_STRATEGY_WEIGHTS,
  evaluateEnsembleSignal,
  evaluatePositionTick,
  PRESET_CONFIGS,
} from './strategyEngine';
import { trainAdaptiveStrategyModel } from './modelTrainer';
import type { Candle, OpenPosition, TradeRecord } from '../types/market';

function makeTrendingCandles(count: number, startPrice = 1000, trendPerBar = 0.25): Candle[] {
  const candles: Candle[] = [];
  let price = startPrice;
  const baseTs = 1765943700; // NSE session timestamp
  for (let i = 0; i < count; i++) {
    // Realistic NSE oscillation with slight upward drift and healthy pullback before breakout
    const wave = Math.sin(i / 5) * 2.4;
    const boost = i >= count - 4 ? 1.8 : 0;
    const open = price;
    const close = Math.max(50, open + trendPerBar + wave * 0.35 + boost);
    const high = Math.max(open, close) + 1.8;
    const low = Math.min(open, close) - 1.6;
    candles.push({
      time: baseTs + i * 300,
      open: Number(open.toFixed(2)),
      high: Number(high.toFixed(2)),
      low: Number(low.toFixed(2)),
      close: Number(close.toFixed(2)),
      volume: 110000 + (i % 7) * 18000 + (close > open ? 30000 : 0),
    });
    price = close;
  }
  return candles;
}

test('Indian MIS vs CNC statutory charges and breakeven calculation', () => {
  const mis = calculateIndianCharges(1000, 1020, 50, 'MIS');
  assert.equal(mis.turnover, 101000);
  assert.ok(mis.brokerage > 0 && mis.brokerage <= 40, 'MIS brokerage capped at ₹20/leg');
  assert.equal(mis.stt, Number((51000 * 0.00025).toFixed(2)));
  assert.ok(mis.totalCharges > 0);
  assert.ok(mis.breakevenPoints > 0 && mis.breakevenPoints < 2);

  const cnc = calculateIndianCharges(1000, 1020, 50, 'CNC');
  assert.equal(cnc.brokerage, 0, 'CNC equity delivery has zero brokerage');
  assert.equal(cnc.stt, Number((101000 * 0.001).toFixed(2)), 'CNC STT is 0.1% on both legs');
  assert.ok(cnc.totalCharges > mis.totalCharges, 'CNC STT makes delivery total charges higher');

  assert.equal(applySlippage(1000, 'BUY', 5, 0.05), 1000.5);
  assert.equal(applySlippage(1000, 'SELL', 5, 0.05), 999.5);
  assert.equal(formatInr(12500.5, true), '+₹12,500.50');
  assert.equal(formatInr(-450.25), '-₹450.25');
});

test('Technical indicator bundle computes EMA, VWAP, SuperTrend, RSI, MACD, Bollinger, ATR, ADX, CPR, ORB', () => {
  const candles = makeTrendingCandles(120, 1500, 0.35);
  const ind = computeAllIndicators(candles);
  const last = candles.length - 1;

  assert.ok(ind.ema9[last] !== null && ind.ema21[last] !== null);
  assert.ok((ind.ema9[last] as number) > (ind.ema21[last] as number), 'Uptrend should have EMA9 > EMA21');
  assert.ok(ind.vwap[last] !== null);
  assert.equal(ind.supertrendDir[last], 1, 'Strong uptrend should have bullish SuperTrend');
  assert.ok((ind.rsi14[last] as number) > 50 && (ind.rsi14[last] as number) <= 100);
  assert.ok(ind.macdHist[last] !== null);
  assert.ok((ind.bbUpper[last] as number) > (ind.bbLower[last] as number));
  assert.ok((ind.atr14[last] as number) > 0);
  assert.ok((ind.adx14[last] as number) > 10);
  assert.ok(ind.cpr !== null && ind.cpr.r1 > ind.cpr.pivot && ind.cpr.s1 < ind.cpr.pivot);
  assert.ok(ind.orb !== null && ind.orb.high >= ind.orb.low);
});

test('Strategy ensemble generates bullish signal in uptrend and enforces risk sizing, partial booking, and trailing SL', () => {
  const candles = makeTrendingCandles(120, 1200, 0.25);
  // Give the breakout candle realistic institutional volume spike (RVOL > 1.2)
  candles[candles.length - 1].volume = 340000;
  const ind = computeAllIndicators(candles);
  const last = candles.length - 1;
  const risk = PRESET_CONFIGS.nse_intraday.risk;

  const decision = evaluateEnsembleSignal(
    candles,
    ind,
    last,
    DEFAULT_STRATEGY_WEIGHTS,
    DEFAULT_STRATEGY_ENABLED,
    risk
  );
  assert.equal(decision.action, 'BUY');
  assert.ok(decision.confidence >= risk.minConfidence);
  assert.ok(decision.activeSignals.length >= 2);

  // Verify low-volume veto blocks weak liquidity entries
  const lowVolCandles = makeTrendingCandles(120, 1200, 0.25);
  lowVolCandles[lowVolCandles.length - 1].volume = 50000;
  const lowVolInd = computeAllIndicators(lowVolCandles);
  const vetoDecision = evaluateEnsembleSignal(
    lowVolCandles,
    lowVolInd,
    last,
    DEFAULT_STRATEGY_WEIGHTS,
    DEFAULT_STRATEGY_ENABLED,
    risk
  );
  assert.equal(vetoDecision.action, 'HOLD');
  assert.ok(vetoDecision.vetoReason && vetoDecision.vetoReason.includes('RVOL'));

  const plan = computePositionPlan({
    equity: 100000,
    entryPrice: 1500,
    side: 'BUY',
    atr: 10,
    risk,
  });
  assert.ok(plan.quantity >= 1);
  assert.ok(plan.stopLoss < 1500);
  assert.ok(plan.partialTargetPrice > 1500 && plan.partialTargetPrice < plan.targetPrice);

  const pos: OpenPosition = {
    id: 'pos_1',
    symbol: 'RELIANCE.NS',
    shortName: 'RELIANCE',
    name: 'Reliance Industries',
    side: 'BUY',
    productType: 'MIS',
    quantity: 10,
    initialQuantity: 10,
    entryPrice: 1500,
    currentPrice: 1500,
    stopLoss: 1485,
    partialTargetPrice: 1518,
    targetPrice: 1533,
    partialBooked: false,
    trailingActive: false,
    highWaterMark: 1500,
    entryTime: Date.now(),
    primaryStrategy: 'supertrend',
    signals: ['supertrend', 'vwap'],
    regime: 'trending',
    confidence: 78,
    entryCharges: 12,
  };

  // Partial profit booking triggers at 1519 -> books 5 shares and moves SL to breakeven
  const partialRes = evaluatePositionTick(pos, 1519, 10, risk);
  assert.equal(partialRes.event, 'PARTIAL_BOOK');
  assert.equal(partialRes.exitQty, 5);
  assert.equal(partialRes.updatedPosition.quantity, 5);
  assert.ok(partialRes.updatedPosition.stopLoss >= 1500);
  assert.equal(partialRes.updatedPosition.partialBooked, true);

  // Stop loss hit on remaining shares
  const slRes = evaluatePositionTick(partialRes.updatedPosition, 1499, 10, risk);
  assert.equal(slRes.event, 'TRAILING_SL');
  assert.equal(slRes.exitQty, 5);
});

test('Adaptive model trainer learns from saved trade history and historical candles', () => {
  const candles = makeTrendingCandles(160, 2000, 0.2);
  const now = Date.now();
  const savedTrades: TradeRecord[] = [
    {
      id: 't1',
      ownerId: 'demo',
      symbol: 'RELIANCE.NS',
      name: 'Reliance Industries',
      side: 'BUY',
      productType: 'MIS',
      quantity: 20,
      entryPrice: 1300,
      exitPrice: 1345,
      grossPnl: 900,
      charges: 26,
      netPnl: 874,
      exitReason: 'Target Hit',
      primaryStrategy: 'supertrend',
      signals: ['supertrend', 'vwap'],
      regime: 'trending',
      confidence: 80,
      entryTime: now - 3600000,
      exitTime: now - 1800000,
      status: 'closed',
    },
    ...['t2', 't3', 't4', 't5'].map((id, idx) => ({
      id,
      ownerId: 'demo',
      symbol: 'RELIANCE.NS',
      name: 'Reliance Industries',
      side: 'BUY' as const,
      productType: 'MIS' as const,
      quantity: 25,
      entryPrice: 1320,
      exitPrice: 1280,
      grossPnl: -1000,
      charges: 25,
      netPnl: -1025,
      exitReason: 'Hard SL',
      primaryStrategy: 'bollinger' as const,
      signals: ['bollinger' as const],
      regime: 'ranging' as const,
      confidence: 55,
      entryTime: now - (idx + 2) * 3600000,
      exitTime: now - (idx + 1) * 3600000,
      status: 'closed' as const,
    })),
  ];

  const result = trainAdaptiveStrategyModel({
    symbol: 'RELIANCE.NS',
    timeframe: '5m',
    candles,
    savedTrades,
    currentWeights: DEFAULT_STRATEGY_WEIGHTS,
    enabled: DEFAULT_STRATEGY_ENABLED,
    currentRisk: PRESET_CONFIGS.nse_intraday.risk,
  });

  assert.equal(result.candlesAnalyzed, 160);
  assert.equal(result.historyTradesAnalyzed, 5);
  assert.equal(result.attributions.length, 8);
  assert.ok(result.equityCurve.length >= 2);
  assert.ok(result.summaryNotes.length >= 3);
  assert.ok(result.recommendedWeights.bollinger <= DEFAULT_STRATEGY_WEIGHTS.bollinger);
});
