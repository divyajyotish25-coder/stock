import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateMultiAgentDesk } from './agentDesk';
import {
  createInitialBlindReplayState,
  getBlindVisibleCandles,
  stepBlindReplayBar,
} from './blindReplay';
import { calculateIndianCharges } from './indianCharges';
import { computeAllIndicators } from './indicators';
import { trainAdaptiveStrategyModel } from './modelTrainer';
import { classifyNewsHeadline, evaluateNewsCatalyst, isNoiseHeadline } from './newsEngine';
import { formatInstrumentPrice, NSE_SYMBOL_MAP } from './nseCatalog';
import {
  DEFAULT_STRATEGY_ENABLED,
  DEFAULT_STRATEGY_WEIGHTS,
  evaluateEnsembleSignal,
  evaluatePositionTick,
  PRESET_CONFIGS,
} from './strategyEngine';
import type { Candle } from '../types/market';

function buildSyntheticSession(count = 140): Candle[] {
  const candles: Candle[] = [];
  let price = 1420;
  const start = 1740000000;
  for (let i = 0; i < count; i++) {
    const wave = Math.sin(i / 9) * 14 + (i > 65 ? 1.8 : -0.9);
    const open = price;
    const close = Number(Math.max(100, open + wave * 0.25 + ((i % 5) - 2) * 1.4).toFixed(2));
    const high = Number((Math.max(open, close) + 4.5).toFixed(2));
    const low = Number((Math.min(open, close) - 4.2).toFixed(2));
    const volume = i % 7 === 0 ? 360000 : 190000;
    candles.push({
      time: start + i * 900,
      open,
      high,
      low,
      close,
      volume,
    });
    price = close;
  }
  return candles;
}

test('evaluateMultiAgentDesk returns all 9 collaborating agents including News Catalyst', () => {
  const candles = buildSyntheticSession(90);
  const indicators = computeAllIndicators(candles);
  const risk = PRESET_CONFIGS.nse_intraday.risk;
  const newsTrigger = evaluateNewsCatalyst(
    [
      classifyNewsHeadline({
        id: 'n1',
        symbol: 'RELIANCE.NS',
        title: 'SEBI issues regulatory notice and ₹500 crore penalty probe against firm',
        source: 'Livemint',
        url: 'https://news.google.com/example',
        publishedAt: candles[candles.length - 1].time - 3600,
      }),
    ],
    candles[candles.length - 1].time
  );
  const decision = evaluateEnsembleSignal(
    candles,
    indicators,
    candles.length - 1,
    DEFAULT_STRATEGY_WEIGHTS,
    DEFAULT_STRATEGY_ENABLED,
    risk,
    newsTrigger
  );

  const agents = evaluateMultiAgentDesk({
    symbolShort: 'RELIANCE',
    candles,
    indicators,
    decision,
    risk,
    openPositions: [],
    botRunning: true,
    dailyLossTripped: true,
    cooldownActive: false,
    savedTradesCount: 12,
    selfTrainCycles: 2,
    isTraining: true,
    newsTrigger,
  });

  assert.equal(agents.length, 9);
  assert.equal(agents.find((a) => a.id === 'chief')?.status, 'VETO');
  assert.equal(agents.find((a) => a.id === 'risk')?.status, 'VETO');
  assert.equal(agents.find((a) => a.id === 'news')?.status, 'VETO');
  assert.equal(agents.find((a) => a.id === 'trainer')?.status, 'LEARNING');
});

test('newsEngine filters quote-page noise, classifies catalysts, and enforces zero look-ahead', () => {
  assert.equal(isNoiseHeadline('Reliance Industries Share Price - Live NSE: RELIANCE Stock Price & Chart'), true);
  assert.equal(isNoiseHeadline('TCS Q3 net profit surges 18% and wins ₹4,200 crore order'), false);

  const nowSec = 1740100000;
  const pastBull = classifyNewsHeadline({
    id: 'past_bull',
    symbol: 'TCS.NS',
    title: 'TCS Q3 net profit surges 18% and bags major global order',
    source: 'ET',
    url: 'https://news.google.com/1',
    publishedAt: nowSec - 7200,
  });
  const futureBear = classifyNewsHeadline({
    id: 'future_bear',
    symbol: 'TCS.NS',
    title: 'Major regulatory fraud penalty and profit collapse expected',
    source: 'ET',
    url: 'https://news.google.com/2',
    publishedAt: nowSec + 3600,
  });

  // At `nowSec`, future bearish headline must NOT be visible or veto anything
  const asOfNow = evaluateNewsCatalyst([pastBull, futureBear], nowSec);
  assert.equal(asOfNow.sentiment, 'BULLISH');
  assert.equal(asOfNow.activeItems.length, 1);
  assert.equal(asOfNow.vetoSide, 'SELL');
});

test('blind replay strictly hides future candles (zero look-ahead bias)', () => {
  const baseCandles = buildSyntheticSession(120);
  const alteredFuture = baseCandles.map((c, idx) =>
    idx > 50
      ? {
          ...c,
          open: c.open * 1.45,
          high: c.high * 1.5,
          low: c.low * 1.4,
          close: c.close * 1.48,
          volume: c.volume * 5,
        }
      : c
  );

  const visibleA = getBlindVisibleCandles(baseCandles, 50);
  const visibleB = getBlindVisibleCandles(alteredFuture, 50);
  assert.deepEqual(visibleA, visibleB);

  const inst = NSE_SYMBOL_MAP['RELIANCE.NS'];
  const risk = PRESET_CONFIGS.nse_intraday.risk;
  const initState = { ...createInitialBlindReplayState(baseCandles, 100000), cursor: 49 };

  const stepA = stepBlindReplayBar({
    state: initState,
    allCandles: baseCandles,
    instrument: inst,
    weights: DEFAULT_STRATEGY_WEIGHTS,
    enabled: DEFAULT_STRATEGY_ENABLED,
    risk,
    ownerId: 'test_user',
  });
  const stepB = stepBlindReplayBar({
    state: initState,
    allCandles: alteredFuture,
    instrument: inst,
    weights: DEFAULT_STRATEGY_WEIGHTS,
    enabled: DEFAULT_STRATEGY_ENABLED,
    risk,
    ownerId: 'test_user',
  });

  assert.deepEqual(stepA.decision, stepB.decision);
  assert.equal(stepA.nextState.cashBalance, stepB.nextState.cashBalance);
  assert.equal(stepA.nextState.activePosition?.entryPrice, stepB.nextState.activePosition?.entryPrice);
});

test('blind replay uses realistic stop-loss fill (not worst wick) and resets daily loss limit on next IST day', () => {
  const candles = buildSyntheticSession(60);
  // Make bar 41 stay open above SL with a huge wicked low far below SL
  const inst = NSE_SYMBOL_MAP['RELIANCE.NS'];
  const risk = PRESET_CONFIGS.nse_intraday.risk;
  const day1Bar = candles[40];
  const day2Bar = { ...candles[41], time: day1Bar.time + 86400 };
  const testCandles = [...candles.slice(0, 40), { ...day1Bar, open: 1420, low: 1320, high: 1425, close: 1418 }, day2Bar];

  const baseState = {
    ...createInitialBlindReplayState(testCandles, 100000),
    cursor: 39,
    currentDayKey: new Date((day1Bar.time + 19800) * 1000).toISOString().slice(0, 10),
    dayRealizedPnl: -3000,
    dayLimitPaused: true,
    activePosition: {
      id: 'pos_test',
      symbol: inst.symbol,
      shortName: inst.shortName,
      name: inst.name,
      side: 'BUY' as const,
      productType: 'MIS' as const,
      quantity: 20,
      initialQuantity: 20,
      entryPrice: 1420,
      currentPrice: 1420,
      stopLoss: 1408, // realistic stop order at ₹1408 even though wick dipped to ₹1320
      targetPrice: 1450,
      partialTargetPrice: 1435,
      partialBooked: false,
      trailingActive: false,
      highWaterMark: 1420,
      entryTime: day1Bar.time * 1000,
      primaryStrategy: 'supertrend' as const,
      signals: ['supertrend' as const],
      regime: 'trending' as const,
      confidence: 70,
      entryCharges: 0,
    },
  };

  const stepDay1 = stepBlindReplayBar({
    state: baseState,
    allCandles: testCandles,
    instrument: inst,
    weights: DEFAULT_STRATEGY_WEIGHTS,
    enabled: DEFAULT_STRATEGY_ENABLED,
    risk,
    ownerId: 'test_user',
  });

  // Exit must fill near ₹1408 (SL minus small slippage), NOT ₹1320!
  assert.equal(stepDay1.newlyClosedTrades.length, 1);
  assert.ok(
    stepDay1.newlyClosedTrades[0].exitPrice > 1400,
    `Expected realistic SL fill near 1408, got ${stepDay1.newlyClosedTrades[0].exitPrice}`
  );
  assert.equal(stepDay1.nextState.dayLimitPaused, true);

  // Next IST day must automatically reset daily loss pause so the bot resumes trading!
  const stepDay2 = stepBlindReplayBar({
    state: stepDay1.nextState,
    allCandles: testCandles,
    instrument: inst,
    weights: DEFAULT_STRATEGY_WEIGHTS,
    enabled: DEFAULT_STRATEGY_ENABLED,
    risk,
    ownerId: 'test_user',
  });
  assert.equal(stepDay2.nextState.dayLimitPaused, false);
  assert.equal(stepDay2.nextState.dayRealizedPnl, 0);
});

test('full blind session executes trades with NSE charges and self-trains adaptive weights', () => {
  const candles = buildSyntheticSession(140);
  const inst = NSE_SYMBOL_MAP['RELIANCE.NS'];
  const risk = {
    ...PRESET_CONFIGS.nse_intraday.risk,
    minConfidence: 35,
    requireVolumeConfirmation: false,
    requireTrendAlignment: false,
  };

  let state = createInitialBlindReplayState(candles, 100000);
  const allClosed = [];

  while (state.cursor < candles.length - 1) {
    const res = stepBlindReplayBar({
      state,
      allCandles: candles,
      instrument: inst,
      weights: DEFAULT_STRATEGY_WEIGHTS,
      enabled: DEFAULT_STRATEGY_ENABLED,
      risk,
      ownerId: 'test_user',
    });
    state = res.nextState;
    allClosed.push(...res.newlyClosedTrades);
  }

  assert.equal(state.cursor, candles.length - 1);
  assert.equal(state.activePosition, null);
  assert.ok(allClosed.length > 0, 'Expected at least 1 closed blind replay trade');
  for (const t of allClosed) {
    assert.ok(t.charges > 0, 'Expected realistic Indian NSE charges > 0');
    assert.ok(t.exitReason.length <= 64, 'Exit reason must satisfy Firestore schema length limit');
  }

  const trained = trainAdaptiveStrategyModel({
    symbol: inst.symbol,
    timeframe: '15m',
    candles,
    savedTrades: allClosed,
    currentWeights: DEFAULT_STRATEGY_WEIGHTS,
    enabled: DEFAULT_STRATEGY_ENABLED,
    currentRisk: risk,
  });

  assert.equal(trained.historyTradesAnalyzed, allClosed.length);
  assert.ok(trained.attributions.length === 8);
  assert.ok(trained.recommendedMinConfidence >= 40 && trained.recommendedMinConfidence <= 85);
});

test('trailing SL never tightens into a loss before +1R profit', () => {
  const risk = PRESET_CONFIGS.nse_intraday.risk;
  const pos = {
    id: 'trail_1',
    symbol: 'RELIANCE.NS',
    shortName: 'RELIANCE',
    name: 'Reliance Industries',
    side: 'BUY' as const,
    productType: 'MIS' as const,
    quantity: 40,
    initialQuantity: 40,
    entryPrice: 1250,
    currentPrice: 1250,
    stopLoss: 1242, // 1R = ₹8
    targetPrice: 1268,
    partialTargetPrice: 1259.6, // 1.2R = 9.6
    partialBooked: false,
    trailingActive: false,
    highWaterMark: 1250,
    entryTime: 1740000000 * 1000,
    primaryStrategy: 'vwap' as const,
    signals: ['vwap' as const],
    regime: 'trending' as const,
    confidence: 70,
    entryCharges: 0,
  };

  // Tiny favorable move (+₹3 < +1R ₹8): SL must NOT tighten and trailingActive must stay false
  const smallMove = evaluatePositionTick(pos, 1253, 5, risk);
  assert.equal(smallMove.updatedPosition.stopLoss, 1242);
  assert.equal(smallMove.updatedPosition.trailingActive, false);

  // Move >= +1R (+₹9): trailing activates and SL moves strictly ABOVE breakeven (covering MIS charges)
  const bigMove = evaluatePositionTick(smallMove.updatedPosition, 1259, 5, risk);
  assert.equal(bigMove.updatedPosition.trailingActive, true);
  assert.ok(
    bigMove.updatedPosition.stopLoss >= 1250 * 1.0014,
    `Expected trailed SL >= breakeven floor, got ${bigMove.updatedPosition.stopLoss}`
  );
});

test('blind replay MIS auto-squares off at 15:15 IST to prevent overnight gap risk', () => {
  const candles = buildSyntheticSession(60);
  const inst = NSE_SYMBOL_MAP['RELIANCE.NS'];
  const risk = { ...PRESET_CONFIGS.nse_intraday.risk, autoSquareOffMis: true, productType: 'MIS' as const };
  // 09:45 UTC == 15:15 IST
  const sqOffUnix = Math.floor(Date.UTC(2026, 11, 17, 9, 45, 0) / 1000);
  const testCandles = [
    ...candles.slice(0, 40),
    { ...candles[40], time: sqOffUnix, open: 1255, high: 1258, low: 1252, close: 1256 },
    { ...candles[41], time: sqOffUnix + 86400 - 21600, open: 1200, high: 1205, low: 1195, close: 1202 },
  ];

  const state = {
    ...createInitialBlindReplayState(testCandles, 100000),
    cursor: 39,
    currentDayKey: '2026-12-17',
    activePosition: {
      id: 'mis_eod',
      symbol: inst.symbol,
      shortName: inst.shortName,
      name: inst.name,
      side: 'BUY' as const,
      productType: 'MIS' as const,
      quantity: 30,
      initialQuantity: 30,
      entryPrice: 1254,
      currentPrice: 1254,
      stopLoss: 1244,
      targetPrice: 1272,
      partialTargetPrice: 1266,
      partialBooked: false,
      trailingActive: false,
      highWaterMark: 1254,
      entryTime: (sqOffUnix - 3600) * 1000,
      primaryStrategy: 'vwap' as const,
      signals: ['vwap' as const],
      regime: 'trending' as const,
      confidence: 70,
      entryCharges: 0,
    },
  };

  const step = stepBlindReplayBar({
    state,
    allCandles: testCandles,
    instrument: inst,
    weights: DEFAULT_STRATEGY_WEIGHTS,
    enabled: DEFAULT_STRATEGY_ENABLED,
    risk,
    ownerId: 'test_user',
  });

  assert.equal(step.nextState.activePosition, null);
  assert.equal(step.newlyClosedTrades.length, 1);
  assert.equal(step.newlyClosedTrades[0].exitReason, 'Playground: MIS 15:15 Square-Off');
});

test('model trainer deduplicates repeated trades and ignores cross-symbol price corruption', () => {
  const candles = buildSyntheticSession(90); // ~₹1,420 range
  const validTrade = {
    id: 't1',
    ownerId: 'u1',
    symbol: 'RELIANCE.NS',
    name: 'Reliance Industries',
    side: 'BUY' as const,
    productType: 'MIS' as const,
    quantity: 30,
    entryPrice: 1420,
    exitPrice: 1432,
    grossPnl: 360,
    charges: 70,
    netPnl: 290,
    exitReason: 'Playground: Target Hit',
    primaryStrategy: 'vwap' as const,
    signals: ['vwap' as const],
    regime: 'trending' as const,
    confidence: 65,
    entryTime: 1000,
    exitTime: 2000,
    status: 'closed' as const,
  };
  const duplicateTrade = { ...validTrade, id: 't1_dup' };
  const corruptedPriceTrade = {
    ...validTrade,
    id: 't_bad_price',
    entryTime: 3000,
    exitTime: 4000,
    entryPrice: 25900, // NIFTY 50 price accidentally logged under RELIANCE.NS
    exitPrice: 25800,
  };

  const trained = trainAdaptiveStrategyModel({
    symbol: 'RELIANCE.NS',
    timeframe: '15m',
    candles,
    savedTrades: [validTrade, duplicateTrade, corruptedPriceTrade],
    currentWeights: DEFAULT_STRATEGY_WEIGHTS,
    enabled: DEFAULT_STRATEGY_ENABLED,
    currentRisk: PRESET_CONFIGS.nse_intraday.risk,
  });

  assert.equal(trained.historyTradesAnalyzed, 1);
});

test('formats Gold, Oil, and 4-decimal Forex prices accurately', () => {
  assert.equal(formatInstrumentPrice(3677.9, NSE_SYMBOL_MAP['GC=F']), '$3,677.90');
  assert.equal(formatInstrumentPrice(1.0669, NSE_SYMBOL_MAP['EURUSD=X']), '$1.0669');
  assert.equal(formatInstrumentPrice(92.31, NSE_SYMBOL_MAP['INR=X']), '₹92.310');
});

test('zero-brokerage mode removes ₹40 MIS round-trip brokerage while keeping statutory taxes', () => {
  const discount = calculateIndianCharges(1250, 1250, 72, 'MIS', 'discount_mis');
  const zeroBrok = calculateIndianCharges(1250, 1250, 72, 'MIS', 'zero_brokerage');
  assert.equal(discount.brokerage, 40);
  assert.equal(zeroBrok.brokerage, 0);
  assert.ok(zeroBrok.totalCharges > 0, 'Statutory taxes must still apply');
  assert.ok(discount.totalCharges - zeroBrok.totalCharges > 45, 'Expected brokerage + GST savings > ₹45/trade');
});

test('global 24h Gold/Oil futures bypass NSE 15:15 IST MIS auto square-off', () => {
  const candles = buildSyntheticSession(60);
  const gold = NSE_SYMBOL_MAP['GC=F'];
  const risk = { ...PRESET_CONFIGS.nse_intraday.risk, autoSquareOffMis: true, productType: 'MIS' as const };
  const sqOffUnix = Math.floor(Date.UTC(2026, 11, 17, 9, 45, 0) / 1000); // 15:15 IST
  const testCandles = [
    ...candles.slice(0, 40).map((c) => ({ ...c, open: 3670, high: 3675, low: 3665, close: 3672 })),
    { ...candles[40], time: sqOffUnix, open: 3672, high: 3676, low: 3668, close: 3674 },
  ];
  const state = {
    ...createInitialBlindReplayState(testCandles, 100000),
    cursor: 39,
    currentDayKey: '2026-12-17',
    activePosition: {
      id: 'gold_pos',
      symbol: gold.symbol,
      shortName: gold.shortName,
      name: gold.name,
      side: 'BUY' as const,
      productType: 'MIS' as const,
      quantity: 2,
      initialQuantity: 2,
      entryPrice: 3670,
      currentPrice: 3672,
      stopLoss: 3640,
      targetPrice: 3720,
      partialTargetPrice: 3700,
      partialBooked: false,
      trailingActive: false,
      highWaterMark: 3672,
      entryTime: (sqOffUnix - 3600) * 1000,
      primaryStrategy: 'supertrend' as const,
      signals: ['supertrend' as const],
      regime: 'trending' as const,
      confidence: 70,
      entryCharges: 0,
    },
  };
  const step = stepBlindReplayBar({
    state,
    allCandles: testCandles,
    instrument: gold,
    weights: DEFAULT_STRATEGY_WEIGHTS,
    enabled: DEFAULT_STRATEGY_ENABLED,
    risk,
    ownerId: 'test_user',
    forceCloseIfFinalBar: false,
  });
  assert.ok(step.nextState.activePosition !== null, '24h Gold position should NOT square off at NSE 15:15 IST');
});


