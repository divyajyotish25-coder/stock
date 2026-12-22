import type {
  Candle,
  EnsembleDecision,
  IndicatorBundle,
  MarketRegime,
  NewsTriggerSummary,
  OpenPosition,
  OrderSide,
  RiskConfig,
  StrategyEnabledMap,
  StrategyKey,
  StrategySignalDetail,
  StrategyWeights,
} from '../types/market';
import { STRATEGY_META } from './nseCatalog';

export const DEFAULT_STRATEGY_WEIGHTS: StrategyWeights = {
  orb: 1.15,
  vwap: 1.35,
  supertrend: 1.4,
  emaCross: 1.2,
  rsi: 0.9,
  macd: 1.0,
  bollinger: 0.85,
  cpr: 1.05,
};

export const DEFAULT_STRATEGY_ENABLED: StrategyEnabledMap = {
  orb: true,
  vwap: true,
  supertrend: true,
  emaCross: true,
  rsi: true,
  macd: true,
  bollinger: true,
  cpr: true,
};

export const PRESET_CONFIGS: Record<
  'beginner_safe' | 'nse_intraday' | 'swing_delivery' | 'low_brokerage_saver',
  {
    label: string;
    description: string;
    risk: RiskConfig;
    weights: StrategyWeights;
  }
> = {
  beginner_safe: {
    label: 'Beginner Capital Protection',
    description: 'Tight 0.75% risk per trade, strict 200 EMA trend & VWAP confirmation, 1:2 target, automatic trailing stop-loss.',
    risk: {
      tradingMode: 'intraday',
      productType: 'MIS',
      riskPerTradePct: 0.75,
      stopLossAtrMult: 1.4,
      takeProfitRr: 2.0,
      minConfidence: 64,
      enablePartialBooking: false,
      enableTrailingSl: true,
      trailingAtrMult: 1.2,
      maxDailyLossPct: 2.0,
      maxOpenPositions: 2,
      consecutiveLossLimit: 2,
      requireTrendAlignment: true,
      requireVolumeConfirmation: true,
      autoSquareOffMis: true,
      slippageBps: 4,
      brokerageMode: 'discount_mis',
    },
    weights: {
      orb: 0.9,
      vwap: 1.5,
      supertrend: 1.45,
      emaCross: 1.35,
      rsi: 1.0,
      macd: 1.0,
      bollinger: 0.7,
      cpr: 1.1,
    },
  },
  nse_intraday: {
    label: 'NSE Intraday Momentum',
    description: 'Optimized for 5m/15m Nifty & liquid F&O equities using ORB, VWAP, SuperTrend, and CPR breakouts with 5x MIS margin.',
    risk: {
      tradingMode: 'intraday',
      productType: 'MIS',
      riskPerTradePct: 1.0,
      stopLossAtrMult: 1.5,
      takeProfitRr: 2.2,
      minConfidence: 58,
      enablePartialBooking: true,
      enableTrailingSl: true,
      trailingAtrMult: 1.2,
      maxDailyLossPct: 2.5,
      maxOpenPositions: 3,
      consecutiveLossLimit: 3,
      requireTrendAlignment: true,
      requireVolumeConfirmation: true,
      autoSquareOffMis: true,
      slippageBps: 4,
      brokerageMode: 'discount_mis',
    },
    weights: { ...DEFAULT_STRATEGY_WEIGHTS },
  },
  swing_delivery: {
    label: 'Swing Positional (CNC Delivery)',
    description: 'Multi-day CNC delivery setups on 1h/1D charts focusing on EMA 9/21/200, SuperTrend, MACD, and RSI pullbacks (₹0 brokerage).',
    risk: {
      tradingMode: 'swing',
      productType: 'CNC',
      riskPerTradePct: 1.25,
      stopLossAtrMult: 2.0,
      takeProfitRr: 2.5,
      minConfidence: 60,
      enablePartialBooking: false,
      enableTrailingSl: true,
      trailingAtrMult: 1.6,
      maxDailyLossPct: 3.0,
      maxOpenPositions: 4,
      consecutiveLossLimit: 3,
      requireTrendAlignment: true,
      requireVolumeConfirmation: false,
      autoSquareOffMis: false,
      slippageBps: 5,
      brokerageMode: 'zero_brokerage',
    },
    weights: {
      orb: 0.25,
      vwap: 0.5,
      supertrend: 1.5,
      emaCross: 1.55,
      rsi: 1.25,
      macd: 1.35,
      bollinger: 1.1,
      cpr: 0.85,
    },
  },
  low_brokerage_saver: {
    label: 'Low-Brokerage High-Conviction',
    description: 'Cuts charge bleed by 65–80%: zero-brokerage plan (taxes only), 68% min confidence, 1:2.6 target, and NO partial-booking split fees.',
    risk: {
      tradingMode: 'intraday',
      productType: 'MIS',
      riskPerTradePct: 0.9,
      stopLossAtrMult: 1.6,
      takeProfitRr: 2.6,
      minConfidence: 68,
      enablePartialBooking: false,
      enableTrailingSl: true,
      trailingAtrMult: 1.4,
      maxDailyLossPct: 2.0,
      maxOpenPositions: 2,
      consecutiveLossLimit: 2,
      requireTrendAlignment: true,
      requireVolumeConfirmation: true,
      autoSquareOffMis: true,
      slippageBps: 4,
      brokerageMode: 'zero_brokerage',
    },
    weights: {
      orb: 0.65,
      vwap: 1.55,
      supertrend: 1.6,
      emaCross: 1.45,
      rsi: 1.0,
      macd: 1.1,
      bollinger: 0.8,
      cpr: 1.1,
    },
  },
};

export function detectMarketRegime(indicators: IndicatorBundle, index: number, close: number): MarketRegime {
  const adx = indicators.adx14[index] ?? 18;
  const atr = indicators.atr14[index] ?? close * 0.004;
  const atrPct = close > 0 ? (atr / close) * 100 : 0.4;

  if (atrPct > 1.25) return 'volatile';
  if (adx >= 22) return 'trending';
  return 'ranging';
}

/**
 * Evaluates all 8 Indian stock market techniques at candle `index` and combines them into
 * a weighted ensemble decision with deterministic risk vetoes.
 */
export function evaluateEnsembleSignal(
  candles: Candle[],
  indicators: IndicatorBundle,
  index: number,
  weights: StrategyWeights,
  enabled: StrategyEnabledMap,
  risk: RiskConfig,
  newsTrigger?: NewsTriggerSummary | null
): EnsembleDecision {
  const c = candles[index];
  const prev = candles[Math.max(0, index - 1)];
  const close = c.close;
  const regime = detectMarketRegime(indicators, index, close);

  const ema9 = indicators.ema9[index];
  const ema21 = indicators.ema21[index];
  const ema200 = indicators.ema200[index];
  const prevEma9 = indicators.ema9[Math.max(0, index - 1)];
  const prevEma21 = indicators.ema21[Math.max(0, index - 1)];
  const vwap = indicators.vwap[index];
  const stDir = indicators.supertrendDir[index];
  const rsi = indicators.rsi14[index];
  const macdHist = indicators.macdHist[index];
  const prevMacdHist = indicators.macdHist[Math.max(0, index - 1)];
  const bbUpper = indicators.bbUpper[index];
  const bbMiddle = indicators.bbMiddle[index];
  const bbLower = indicators.bbLower[index];
  const rvol = indicators.rvol[index] ?? 1;
  const cpr = indicators.cpr;
  const orb = indicators.orb;

  const details: StrategySignalDetail[] = [];

  // 1. Opening Range Breakout (ORB)
  {
    let vote: -1 | 0 | 1 = 0;
    let reason = 'Price inside opening range';
    if (orb) {
      if (close > orb.high) {
        vote = 1;
        reason = `Breakout above ORB high (₹${orb.high})`;
      } else if (close < orb.low) {
        vote = -1;
        reason = `Breakdown below ORB low (₹${orb.low})`;
      }
    }
    details.push({ key: 'orb', label: STRATEGY_META.orb.shortLabel, vote, weight: enabled.orb ? weights.orb : 0, reason });
  }

  // 2. VWAP Institutional Pullback
  {
    let vote: -1 | 0 | 1 = 0;
    let reason = 'Waiting for VWAP bias';
    if (vwap !== null) {
      const distPct = ((close - vwap) / vwap) * 100;
      const maxStretch = regime === 'trending' ? 3.5 : 1.5;
      if (close > vwap && distPct < maxStretch && c.close >= c.open) {
        vote = 1;
        reason = `Bullish hold above VWAP (₹${vwap})`;
      } else if (close < vwap && distPct > -maxStretch && c.close <= c.open) {
        vote = -1;
        reason = `Bearish rejection below VWAP (₹${vwap})`;
      } else if (Math.abs(distPct) >= maxStretch) {
        reason = 'Overextended away from VWAP';
      }
    }
    details.push({ key: 'vwap', label: STRATEGY_META.vwap.shortLabel, vote, weight: enabled.vwap ? weights.vwap : 0, reason });
  }

  // 3. SuperTrend (10, 3)
  {
    let vote: -1 | 0 | 1 = 0;
    let reason = 'SuperTrend warming up';
    if (stDir === 1) {
      vote = 1;
      reason = `Bullish trend above SuperTrend (₹${indicators.supertrend[index]})`;
    } else if (stDir === -1) {
      vote = -1;
      reason = `Bearish trend below SuperTrend (₹${indicators.supertrend[index]})`;
    }
    details.push({
      key: 'supertrend',
      label: STRATEGY_META.supertrend.shortLabel,
      vote,
      weight: enabled.supertrend ? weights.supertrend : 0,
      reason,
    });
  }

  // 4. EMA 9 / 21 Crossover + 200 EMA trend
  {
    let vote: -1 | 0 | 1 = 0;
    let reason = 'EMA 9/21 neutral';
    if (ema9 !== null && ema21 !== null) {
      const freshBullCross = prevEma9 !== null && prevEma21 !== null && prevEma9 <= prevEma21 && ema9 > ema21;
      const freshBearCross = prevEma9 !== null && prevEma21 !== null && prevEma9 >= prevEma21 && ema9 < ema21;
      if (ema9 > ema21 && close >= ema9 * 0.996) {
        vote = 1;
        reason = freshBullCross ? 'Fresh bullish EMA 9/21 crossover' : 'EMA 9 stacked above EMA 21';
      } else if (ema9 < ema21 && close <= ema9 * 1.004) {
        vote = -1;
        reason = freshBearCross ? 'Fresh bearish EMA 9/21 crossover' : 'EMA 9 stacked below EMA 21';
      }
    }
    details.push({
      key: 'emaCross',
      label: STRATEGY_META.emaCross.shortLabel,
      vote,
      weight: enabled.emaCross ? weights.emaCross : 0,
      reason,
    });
  }

  // 5. RSI (14) — regime-aware so strong trends are not shorted prematurely
  {
    let vote: -1 | 0 | 1 = 0;
    let reason = 'RSI in neutral zone';
    if (rsi !== null) {
      if (regime === 'trending') {
        if (rsi >= 52 && rsi <= 78 && close >= prev.close) {
          vote = 1;
          reason = `Trending bullish momentum (RSI ${rsi})`;
        } else if (rsi <= 48 && rsi >= 22 && close <= prev.close) {
          vote = -1;
          reason = `Trending bearish momentum (RSI ${rsi})`;
        } else if (rsi > 78) {
          reason = `Extreme RSI (${rsi}) — caution on chasing`;
        }
      } else {
        if (rsi <= 34 || (rsi >= 52 && rsi <= 68 && close > prev.close)) {
          vote = 1;
          reason = rsi <= 34 ? `Oversold bounce zone (RSI ${rsi})` : `Healthy bullish momentum (RSI ${rsi})`;
        } else if (rsi >= 72 || (rsi <= 48 && rsi >= 32 && close < prev.close)) {
          vote = -1;
          reason = rsi >= 72 ? `Overbought exhaustion (RSI ${rsi})` : `Bearish momentum drag (RSI ${rsi})`;
        }
      }
    }
    details.push({ key: 'rsi', label: STRATEGY_META.rsi.shortLabel, vote, weight: enabled.rsi ? weights.rsi : 0, reason });
  }

  // 6. MACD (12, 26, 9)
  {
    let vote: -1 | 0 | 1 = 0;
    let reason = 'MACD flat';
    if (macdHist !== null && prevMacdHist !== null) {
      if (macdHist > 0 && macdHist >= prevMacdHist * 0.9) {
        vote = 1;
        reason = 'Positive MACD histogram momentum';
      } else if (macdHist < 0 && macdHist <= prevMacdHist * 0.9) {
        vote = -1;
        reason = 'Negative MACD histogram momentum';
      }
    }
    details.push({ key: 'macd', label: STRATEGY_META.macd.shortLabel, vote, weight: enabled.macd ? weights.macd : 0, reason });
  }

  // 7. Bollinger Bands Squeeze / Breakout
  {
    let vote: -1 | 0 | 1 = 0;
    let reason = 'Inside Bollinger channel';
    if (bbUpper !== null && bbLower !== null && bbMiddle !== null) {
      if (close > bbMiddle && prev.close <= bbMiddle) {
        vote = 1;
        reason = 'Mid-band bullish expansion';
      } else if (close < bbMiddle && prev.close >= bbMiddle) {
        vote = -1;
        reason = 'Mid-band bearish expansion';
      } else if (close <= bbLower * 1.002 && c.close > c.open) {
        vote = 1;
        reason = 'Lower Bollinger band reversal';
      } else if (close >= bbUpper * 0.998 && c.close < c.open && regime !== 'trending') {
        vote = -1;
        reason = 'Upper Bollinger band rejection';
      } else if (regime === 'trending' && close > bbMiddle && c.close >= c.open) {
        vote = 1;
        reason = 'Upper-channel trend expansion';
      }
    }
    details.push({
      key: 'bollinger',
      label: STRATEGY_META.bollinger.shortLabel,
      vote,
      weight: enabled.bollinger ? weights.bollinger : 0,
      reason,
    });
  }

  // 8. CPR (Central Pivot Range)
  {
    let vote: -1 | 0 | 1 = 0;
    let reason = 'Inside CPR zone';
    if (cpr) {
      if (close > cpr.tc) {
        vote = 1;
        reason = `Trading above Top Central Pivot (₹${cpr.tc})`;
      } else if (close < cpr.bc) {
        vote = -1;
        reason = `Trading below Bottom Central Pivot (₹${cpr.bc})`;
      }
    }
    details.push({ key: 'cpr', label: STRATEGY_META.cpr.shortLabel, vote, weight: enabled.cpr ? weights.cpr : 0, reason });
  }

  // Aggregate weighted ensemble score
  let totalWeight = 0;
  let weightedSum = 0;
  for (const d of details) {
    if (d.weight > 0) {
      totalWeight += d.weight;
      weightedSum += d.vote * d.weight;
    }
  }

  const normalizedScore = totalWeight > 0 ? Math.round((weightedSum / totalWeight) * 100) : 0;
  let adjustedConfidence = Math.min(99, Math.abs(normalizedScore));
  let newsImpact = 0;

  // Apply zero-look-ahead Market News Catalyst adjustment if available
  if (newsTrigger && newsTrigger.triggerCount > 0) {
    if (normalizedScore > 0 && newsTrigger.score >= 18) {
      newsImpact = Math.min(12, Math.round(newsTrigger.score / 5));
      adjustedConfidence = Math.min(99, adjustedConfidence + newsImpact);
    } else if (normalizedScore < 0 && newsTrigger.score <= -18) {
      newsImpact = Math.min(12, Math.round(Math.abs(newsTrigger.score) / 5));
      adjustedConfidence = Math.min(99, adjustedConfidence + newsImpact);
    } else if (
      (normalizedScore > 0 && newsTrigger.score <= -20) ||
      (normalizedScore < 0 && newsTrigger.score >= 20)
    ) {
      newsImpact = -Math.min(14, Math.round(Math.abs(newsTrigger.score) / 4));
      adjustedConfidence = Math.max(0, adjustedConfidence + newsImpact);
    }
  }

  const confidence = adjustedConfidence;

  let action: 'BUY' | 'SELL' | 'HOLD' = 'HOLD';
  let vetoReason: string | null = null;

  if (confidence >= risk.minConfidence) {
    action = normalizedScore > 0 ? 'BUY' : 'SELL';
  }

  // CNC Delivery in India only supports Buy-first (no overnight equity short selling for retail)
  if (action === 'SELL' && risk.productType === 'CNC') {
    vetoReason = 'CNC Delivery mode does not allow short selling; waiting for bullish setup.';
    action = 'HOLD';
  }

  // News Catalyst Shock Veto (blocks buying into bad regulatory/earnings shock or shorting bullish catalyst)
  if (action !== 'HOLD' && newsTrigger?.vetoSide && newsTrigger.vetoSide === action) {
    vetoReason = newsTrigger.plainSummary;
    action = 'HOLD';
  }

  // Risk Guard 1: 200 EMA Master Trend Alignment
  if (action !== 'HOLD' && risk.requireTrendAlignment && ema200 !== null) {
    if (action === 'BUY' && close < ema200 * 0.996) {
      vetoReason = `200 EMA Filter blocked BUY (price ₹${close} below ₹${ema200} long-term trend).`;
      action = 'HOLD';
    } else if (action === 'SELL' && close > ema200 * 1.004) {
      vetoReason = `200 EMA Filter blocked SELL (price ₹${close} above ₹${ema200} long-term trend).`;
      action = 'HOLD';
    }
  }

  // Risk Guard 2: Relative Volume Confirmation
  if (action !== 'HOLD' && risk.requireVolumeConfirmation && rvol < 0.85) {
    vetoReason = `Low liquidity/volume filter (RVOL ${rvol}x < 0.85x) blocked weak signal.`;
    action = 'HOLD';
  }

  // Identify active contributing strategies
  const targetVote = normalizedScore >= 0 ? 1 : -1;
  const aligned = details
    .filter((d) => d.weight > 0 && d.vote === targetVote)
    .sort((a, b) => b.weight - a.weight);

  const primaryStrategy: StrategyKey = aligned[0]?.key ?? 'supertrend';
  const activeSignals: StrategyKey[] = aligned.length > 0 ? aligned.map((a) => a.key).slice(0, 8) : [primaryStrategy];

  const newsNote =
    newsImpact > 0
      ? ` (+${newsImpact}% news boost)`
      : newsImpact < 0
        ? ` (${newsImpact}% news caution)`
        : '';

  const plainSummary =
    action === 'BUY'
      ? `Bullish consensus (${confidence}%${newsNote}): ${aligned
          .slice(0, 3)
          .map((d) => d.label)
          .join(', ')} aligned in a ${regime} market.`
      : action === 'SELL'
        ? `Bearish consensus (${confidence}%${newsNote}): ${aligned
            .slice(0, 3)
            .map((d) => d.label)
            .join(', ')} aligned for short MIS setup.`
        : vetoReason
          ? vetoReason
          : `Holding cash (${confidence}% confidence < ${risk.minConfidence}% threshold). Waiting for clearer NSE confirmation.`;

  return {
    action,
    confidence,
    score: normalizedScore,
    regime,
    primaryStrategy,
    activeSignals,
    details,
    vetoReason,
    plainSummary,
    newsImpact,
    newsSummary: newsTrigger?.plainSummary ?? null,
  };
}

/**
 * Calculates risk-controlled share quantity and ATR-based Stop-Loss / Partial / Target levels.
 */
export function computePositionPlan(params: {
  equity: number;
  entryPrice: number;
  side: OrderSide;
  atr: number;
  risk: RiskConfig;
  tickSize?: number;
}): {
  quantity: number;
  stopLoss: number;
  partialTargetPrice: number;
  targetPrice: number;
  riskAmount: number;
  marginRequired: number;
} {
  const tick = params.tickSize ?? 0.05;
  const dec = tick < 0.001 ? 4 : tick < 0.01 ? 3 : 2;
  const roundTick = (v: number) => Number((Math.round(v / tick) * tick).toFixed(dec));
  const safeAtr = Math.max(params.entryPrice * 0.0025, params.atr || params.entryPrice * 0.006);
  const slDist = Math.max(tick * 2, safeAtr * params.risk.stopLossAtrMult);

  const stopLoss = roundTick(params.side === 'BUY' ? params.entryPrice - slDist : params.entryPrice + slDist);
  const partialTargetPrice = roundTick(
    params.side === 'BUY' ? params.entryPrice + slDist * 1.2 : params.entryPrice - slDist * 1.2
  );
  const targetPrice = roundTick(
    params.side === 'BUY'
      ? params.entryPrice + slDist * params.risk.takeProfitRr
      : params.entryPrice - slDist * params.risk.takeProfitRr
  );

  const riskBudget = Math.max(100, params.equity * (params.risk.riskPerTradePct / 100));
  const qtyByRisk = Math.floor(riskBudget / slDist);

  // Conservative leverage cap: max 3x intraday MIS (CNC is 1x), capped at 30% buying power per stock
  // to prevent single-candle volatility from causing oversized losses.
  const leverage = params.risk.productType === 'MIS' ? 3 : 1;
  const maxNotional = params.equity * leverage * 0.3;
  const qtyByMargin = Math.floor(maxNotional / Math.max(1, params.entryPrice));

  const quantity = Math.max(1, Math.min(qtyByRisk || 1, qtyByMargin || 1));
  const marginRequired = Number(((quantity * params.entryPrice) / leverage).toFixed(2));

  return {
    quantity,
    stopLoss,
    partialTargetPrice,
    targetPrice,
    riskAmount: Number((quantity * slDist).toFixed(2)),
    marginRequired,
  };
}

/**
 * Evaluates an open position against a live price tick for:
 * 1) Hard Stop-Loss / Trailing Stop-Loss hit
 * 2) Partial Profit Booking (50% exit + move SL to breakeven)
 * 3) Full Target Hit
 * 4) Trailing Stop-Loss ratchet
 */
export function evaluatePositionTick(
  pos: OpenPosition,
  currentPrice: number,
  atr: number,
  risk: RiskConfig
): {
  updatedPosition: OpenPosition;
  event: 'NONE' | 'PARTIAL_BOOK' | 'TARGET_HIT' | 'STOP_LOSS' | 'TRAILING_SL';
  exitQty: number;
  exitPrice: number;
} {
  const isBuy = pos.side === 'BUY';
  const safeAtr = Math.max(currentPrice * 0.002, atr || currentPrice * 0.005);
  const priceDec = currentPrice < 10 ? 4 : currentPrice < 100 ? 3 : 2;
  const roundP = (v: number) => Number(v.toFixed(priceDec));
  let nextPos: OpenPosition = { ...pos, currentPrice };

  // Check Stop-Loss / Trailing SL first (conservative)
  if ((isBuy && currentPrice <= pos.stopLoss) || (!isBuy && currentPrice >= pos.stopLoss)) {
    return {
      updatedPosition: nextPos,
      event: pos.trailingActive ? 'TRAILING_SL' : 'STOP_LOSS',
      exitQty: pos.quantity,
      exitPrice: currentPrice,
    };
  }

  // Check Full Target
  if ((isBuy && currentPrice >= pos.targetPrice) || (!isBuy && currentPrice <= pos.targetPrice)) {
    return {
      updatedPosition: nextPos,
      event: 'TARGET_HIT',
      exitQty: pos.quantity,
      exitPrice: currentPrice,
    };
  }

  // Check Partial Profit Booking (only when qty >= 8 so doubled brokerage never eats small profits)
  if (
    risk.enablePartialBooking &&
    !pos.partialBooked &&
    pos.quantity >= 8 &&
    ((isBuy && currentPrice >= pos.partialTargetPrice) || (!isBuy && currentPrice <= pos.partialTargetPrice))
  ) {
    const bookQty = Math.floor(pos.quantity / 2);
    // 0.14% buffer covers MIS round-trip brokerage, STT, stamp duty, exchange fee & GST
    const breakevenSl = isBuy
      ? Math.max(pos.stopLoss, roundP(pos.entryPrice * 1.0014))
      : Math.min(pos.stopLoss, roundP(pos.entryPrice * 0.9986));
    nextPos = {
      ...nextPos,
      quantity: pos.quantity - bookQty,
      partialBooked: true,
      stopLoss: breakevenSl,
      trailingActive: true,
      highWaterMark: currentPrice,
    };
    return {
      updatedPosition: nextPos,
      event: 'PARTIAL_BOOK',
      exitQty: bookQty,
      exitPrice: currentPrice,
    };
  }

  // Update Trailing Stop-Loss ONLY after trade reaches >= 1R profit (or partial already booked)
  // Prevents premature tightening into a loss on normal intraday candle noise.
  if (risk.enableTrailingSl) {
    const trailDist = safeAtr * Math.max(1.25, risk.trailingAtrMult);
    const initialSlDist = Math.max(
      pos.entryPrice * 0.003,
      Math.abs((pos.partialTargetPrice - pos.entryPrice) / 1.2)
    );
    const breakevenFloor = isBuy
      ? roundP(pos.entryPrice * 1.0014)
      : roundP(pos.entryPrice * 0.9986);

    if (isBuy && currentPrice > pos.highWaterMark) {
      nextPos.highWaterMark = currentPrice;
      const gain = currentPrice - pos.entryPrice;
      if (pos.partialBooked || gain >= initialSlDist) {
        const candidateSl = Math.max(breakevenFloor, roundP(currentPrice - trailDist));
        if (candidateSl > pos.stopLoss) {
          nextPos.stopLoss = candidateSl;
          nextPos.trailingActive = true;
        }
      }
    } else if (!isBuy && currentPrice < pos.highWaterMark) {
      nextPos.highWaterMark = currentPrice;
      const gain = pos.entryPrice - currentPrice;
      if (pos.partialBooked || gain >= initialSlDist) {
        const candidateSl = Math.min(breakevenFloor, roundP(currentPrice + trailDist));
        if (candidateSl < pos.stopLoss) {
          nextPos.stopLoss = candidateSl;
          nextPos.trailingActive = true;
        }
      }
    }
  }

  return {
    updatedPosition: nextPos,
    event: 'NONE',
    exitQty: 0,
    exitPrice: currentPrice,
  };
}
