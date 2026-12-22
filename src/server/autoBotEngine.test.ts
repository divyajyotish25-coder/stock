import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  type BotMarketFeed,
  createInitialBotState,
  defaultIsNseOpenForEntries,
  defaultIsNseSquareOffWindow,
  getIstDayKey,
  getKnownInstrumentFallback,
  mergeUniqueTrades,
  ServerAutoBotManager,
  stepServerBotState,
} from './autoBotEngine.ts';
import type { Candle, OpenPosition, TradeRecord } from '../types/market.ts';

function makeTrendingCandles(count: number, startPrice = 1200, trendPerBar = 0.25, lastCloseOverride?: number): Candle[] {
  const candles: Candle[] = [];
  let price = startPrice;
  const baseTs = 1765943700;
  for (let i = 0; i < count; i++) {
    const wave = Math.sin(i / 5) * 2.4;
    const boost = i >= count - 4 ? 1.8 : 0;
    const open = price;
    let close = Math.max(50, open + trendPerBar + wave * 0.35 + boost);
    if (i === count - 1 && lastCloseOverride !== undefined) {
      close = lastCloseOverride;
    }
    const high = Math.max(open, close) + 1.8;
    const low = Math.min(open, close) - 1.6;
    candles.push({
      time: baseTs + i * 300,
      open: Number(open.toFixed(2)),
      high: Number(high.toFixed(2)),
      low: Number(low.toFixed(2)),
      close: Number(close.toFixed(2)),
      volume: i === count - 1 ? 340000 : 110000 + (i % 7) * 18000 + (close > open ? 30000 : 0),
    });
    price = close;
  }
  return candles;
}

function makeFakeFeed(options: {
  candlesBySymbol: Record<string, Candle[]>;
  nseOpen?: boolean;
  squareOff?: boolean;
}): BotMarketFeed {
  return {
    getCandles: async (symbol) => ({
      candles: options.candlesBySymbol[symbol] ?? makeTrendingCandles(120, 1200, 0.25),
      source: 'live',
    }),
    getNews: async () => [],
    getInstrument: (symbol) => getKnownInstrumentFallback(symbol),
    isNseOpenForEntries: () => options.nseOpen ?? true,
    isNseSquareOffWindow: () => options.squareOff ?? false,
  };
}

function makeSamplePosition(overrides: Partial<OpenPosition> = {}): OpenPosition {
  return {
    id: 'pos_test_1',
    symbol: 'RELIANCE.NS',
    shortName: 'RELIANCE',
    name: 'Reliance Industries Ltd',
    side: 'BUY',
    productType: 'MIS',
    quantity: 10,
    initialQuantity: 10,
    entryPrice: 1500,
    currentPrice: 1500,
    stopLoss: 1485,
    partialTargetPrice: 1520,
    targetPrice: 1540,
    partialBooked: false,
    trailingActive: false,
    highWaterMark: 1500,
    entryTime: Date.now() - 60_000,
    primaryStrategy: 'supertrend',
    signals: ['supertrend', 'vwap'],
    regime: 'trending',
    confidence: 78,
    entryCharges: 0,
    ...overrides,
  };
}

test('ServerAutoBotManager persists running state, positions, trades, and balance across restarts', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'niftypulse-bot-test-'));
  try {
    const feed = makeFakeFeed({
      candlesBySymbol: {
        'RELIANCE.NS': makeTrendingCandles(120, 1500, 0.1, 1505),
      },
      nseOpen: false,
    });

    const manager1 = new ServerAutoBotManager(feed, tmpDir, 60_000);
    manager1.startBot('user_a', {
      selectedSymbol: 'RELIANCE.NS',
      watchSymbols: ['RELIANCE.NS', 'GC=F'],
      appliedProfileName: 'Fee Saver Profile',
    });
    const orderRes = await manager1.placeManualOrder('user_a', {
      symbol: 'RELIANCE.NS',
      side: 'BUY',
      customQty: 5,
    });
    assert.equal(orderRes.ok, true);
    assert.equal(manager1.getState('user_a').openPositions.length, 1);

    const closeRes = manager1.closePositions('user_a', {
      positionId: orderRes.position!.id,
      reason: 'Checkpoint Exit',
    });
    assert.equal(closeRes.closed.length, 1);
    const savedBeforeRestart = structuredClone(manager1.getState('user_a'));
    manager1.stopLoop();

    // Create a brand-new manager instance simulating a server restart
    const manager2 = new ServerAutoBotManager(feed, tmpDir, 60_000);
    assert.equal(manager2.hasState('user_a'), true);
    const recovered = manager2.getState('user_a');
    assert.equal(recovered.botRunning, true);
    assert.equal(recovered.appliedProfileName, 'Fee Saver Profile');
    assert.deepEqual(recovered.watchSymbols, ['RELIANCE.NS', 'GC=F']);
    assert.equal(recovered.tradeHistory.length, 1);
    assert.equal(recovered.tradeHistory[0].exitReason, 'Checkpoint Exit');
    assert.equal(recovered.cashBalance, savedBeforeRestart.cashBalance);
    assert.equal(recovered.realizedPnl, savedBeforeRestart.realizedPnl);
    manager2.stopLoop();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('stepServerBotState enforces SL/TP/partial booking even when paused and opens entries only when running', async () => {
  const now = Date.parse('2026-12-22T05:00:00Z'); // 10:30 AM IST (Tuesday)
  const pausedState = createInitialBotState('owner_1', now);
  pausedState.botRunning = false;
  pausedState.openPositions = [makeSamplePosition()];

  const feedHitTarget = makeFakeFeed({
    candlesBySymbol: {
      'RELIANCE.NS': makeTrendingCandles(120, 1500, 0.1, 1545),
    },
    nseOpen: true,
    squareOff: false,
  });

  const targetResult = await stepServerBotState(pausedState, feedHitTarget, now + 20_000);
  assert.equal(targetResult.changed, true);
  assert.equal(targetResult.newlyClosed.length, 1);
  assert.equal(targetResult.state.openPositions.length, 0);
  assert.equal(targetResult.state.tradeHistory.length, 1);
  assert.ok(targetResult.state.realizedPnl > 0);
  assert.equal(targetResult.state.scanCount, 0, 'Paused bot should manage exits without running entry scans');

  // Verify running bot scans and opens an entry on a strong uptrend breakout
  const runningState = createInitialBotState('owner_1', now);
  runningState.botRunning = true;
  runningState.watchSymbols = ['GC=F'];
  runningState.selectedSymbol = 'GC=F';
  runningState.risk.minConfidence = 40;
  runningState.risk.brokerageMode = 'zero_brokerage';

  const runningResult = await stepServerBotState(
    runningState,
    makeFakeFeed({
      candlesBySymbol: { 'GC=F': makeTrendingCandles(120, 2600, 0.6) },
      nseOpen: false,
    }),
    now + 30_000
  );
  assert.equal(runningResult.state.scanCount, 1);
  assert.equal(runningResult.state.openPositions.length, 1);
  assert.equal(runningResult.state.openPositions[0].symbol, 'GC=F');
});

test('24x7 global assets bypass NSE session and 3:15 PM square-off while NSE MIS squares off', async () => {
  // 2026-12-22 09:50 UTC == 15:20 IST (Tuesday) -> NSE square-off window
  const squareOffMs = Date.parse('2026-12-22T09:50:00Z');
  assert.equal(defaultIsNseOpenForEntries(squareOffMs), false);
  assert.equal(defaultIsNseSquareOffWindow(squareOffMs), true);

  const st = createInitialBotState('owner_2', squareOffMs);
  st.botRunning = false;
  st.openPositions = [
    makeSamplePosition({ id: 'pos_nse', symbol: 'RELIANCE.NS', shortName: 'RELIANCE' }),
    makeSamplePosition({
      id: 'pos_gold',
      symbol: 'GC=F',
      shortName: 'GOLD',
      name: 'Gold Futures',
      entryPrice: 2650,
      currentPrice: 2650,
      stopLoss: 2620,
      partialTargetPrice: 2690,
      targetPrice: 2730,
      highWaterMark: 2650,
    }),
  ];

  const res = await stepServerBotState(
    st,
    makeFakeFeed({
      candlesBySymbol: {
        'RELIANCE.NS': makeTrendingCandles(120, 1500, 0.01, 1502),
        'GC=F': makeTrendingCandles(120, 2650, 0.01, 2655),
      },
      nseOpen: false,
      squareOff: true,
    }),
    squareOffMs
  );

  assert.equal(res.newlyClosed.length, 1);
  assert.equal(res.newlyClosed[0].symbol, 'RELIANCE.NS');
  assert.equal(res.newlyClosed[0].exitReason, '3:15 PM MIS Auto Square-Off');
  assert.equal(res.state.openPositions.length, 1);
  assert.equal(res.state.openPositions[0].symbol, 'GC=F');
});

test('IST midnight rollover resets daily counters and cooldown', async () => {
  const day1 = Date.parse('2026-12-21T18:20:00Z'); // 23:50 IST on Dec 21
  const day2 = Date.parse('2026-12-21T18:40:00Z'); // 00:10 IST on Dec 22
  assert.notEqual(getIstDayKey(day1), getIstDayKey(day2));

  const st = createInitialBotState('owner_3', day1);
  st.dayKey = getIstDayKey(day1);
  st.dayRealizedPnl = -2500;
  st.dayTradesCount = 4;
  st.consecutiveLosses = 2;
  st.cooldownUntil = day2 + 60_000;

  const res = await stepServerBotState(st, makeFakeFeed({ candlesBySymbol: {} }), day2);
  assert.equal(res.changed, true);
  assert.equal(res.state.dayKey, getIstDayKey(day2));
  assert.equal(res.state.dayRealizedPnl, 0);
  assert.equal(res.state.dayTradesCount, 0);
  assert.equal(res.state.consecutiveLosses, 0);
  assert.equal(res.state.cooldownUntil, 0);
});

test('mergeUniqueTrades deduplicates by id and signature, and hydrateFromCloud respects newer server state', () => {
  const makeTrade = (id: string, entryTime: number, exitTime: number, symbol = 'TCS.NS'): TradeRecord => ({
    id,
    ownerId: 'owner_4',
    symbol,
    name: symbol,
    side: 'BUY',
    productType: 'MIS',
    quantity: 10,
    entryPrice: 3000,
    exitPrice: 3030,
    grossPnl: 300,
    charges: 15,
    netPnl: 285,
    exitReason: 'Target Hit',
    primaryStrategy: 'vwap',
    signals: ['vwap', 'supertrend'],
    regime: 'trending',
    confidence: 80,
    entryTime,
    exitTime,
    status: 'closed',
  });

  const existing = [makeTrade('t1', 1000, 2000)];
  const incoming = [
    makeTrade('t1', 1000, 2000), // duplicate id
    makeTrade('t2_dup_sig', 1000, 2000), // duplicate signature
    makeTrade('t3', 3000, 4000), // genuinely new
  ];

  const merged = mergeUniqueTrades(existing, incoming);
  assert.equal(merged.addedCount, 1);
  assert.equal(merged.merged.length, 2);
  assert.equal(merged.merged[0].id, 't3');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'niftypulse-hydrate-test-'));
  try {
    const manager = new ServerAutoBotManager(makeFakeFeed({ candlesBySymbol: {} }), tmpDir, 60_000);
    manager.startBot('owner_4');
    const serverUpdated = manager.getState('owner_4').updatedAt;
    // Older cloud snapshot must NOT pause a newly started server bot
    manager.hydrateFromCloud('owner_4', {
      botRunning: false,
      updatedAt: serverUpdated - 60_000,
      cashBalance: 50000,
    });
    assert.equal(manager.getState('owner_4').botRunning, true);
    assert.equal(manager.getState('owner_4').cashBalance, 100000);
    manager.stopLoop();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
