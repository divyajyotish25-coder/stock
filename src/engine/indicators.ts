import type { Candle, CprLevels, IndicatorBundle, OrbRange } from '../types/market';

export function calculateEMA(values: number[], period: number): (number | null)[] {
  const out: (number | null)[] = new Array(values.length).fill(null);
  if (values.length < period || period <= 0) return out;

  let sum = 0;
  for (let i = 0; i < period; i++) {
    sum += values[i];
  }
  let prev = sum / period;
  out[period - 1] = Number(prev.toFixed(2));

  const k = 2 / (period + 1);
  for (let i = period; i < values.length; i++) {
    prev = values[i] * k + prev * (1 - k);
    out[i] = Number(prev.toFixed(2));
  }
  return out;
}

export function calculateRSI(closes: number[], period = 14): (number | null)[] {
  const out: (number | null)[] = new Array(closes.length).fill(null);
  if (closes.length <= period) return out;

  let gainSum = 0;
  let lossSum = 0;
  for (let i = 1; i <= period; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff >= 0) gainSum += diff;
    else lossSum += Math.abs(diff);
  }

  let avgGain = gainSum / period;
  let avgLoss = lossSum / period;
  out[period] = avgLoss === 0 ? 100 : Number((100 - 100 / (1 + avgGain / avgLoss)).toFixed(2));

  for (let i = period + 1; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? Math.abs(diff) : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
    const rsi = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
    out[i] = Number(rsi.toFixed(2));
  }
  return out;
}

export function calculateMACD(
  closes: number[],
  fast = 12,
  slow = 26,
  signalPeriod = 9
): {
  macdLine: (number | null)[];
  macdSignal: (number | null)[];
  macdHist: (number | null)[];
} {
  const emaFast = calculateEMA(closes, fast);
  const emaSlow = calculateEMA(closes, slow);
  const macdLine: (number | null)[] = closes.map((_, i) =>
    emaFast[i] !== null && emaSlow[i] !== null ? Number(((emaFast[i] as number) - (emaSlow[i] as number)).toFixed(3)) : null
  );

  const validMacd: number[] = [];
  const validIndices: number[] = [];
  macdLine.forEach((v, idx) => {
    if (v !== null) {
      validMacd.push(v);
      validIndices.push(idx);
    }
  });

  const sigRaw = calculateEMA(validMacd, signalPeriod);
  const macdSignal: (number | null)[] = new Array(closes.length).fill(null);
  const macdHist: (number | null)[] = new Array(closes.length).fill(null);

  sigRaw.forEach((val, j) => {
    const idx = validIndices[j];
    if (val !== null && macdLine[idx] !== null) {
      macdSignal[idx] = Number(val.toFixed(3));
      macdHist[idx] = Number(((macdLine[idx] as number) - val).toFixed(3));
    }
  });

  return { macdLine, macdSignal, macdHist };
}

export function calculateATR(candles: Candle[], period = 14): (number | null)[] {
  const out: (number | null)[] = new Array(candles.length).fill(null);
  if (candles.length <= period) return out;

  const tr: number[] = [candles[0].high - candles[0].low];
  for (let i = 1; i < candles.length; i++) {
    const c = candles[i];
    const prevClose = candles[i - 1].close;
    tr.push(Math.max(c.high - c.low, Math.abs(c.high - prevClose), Math.abs(c.low - prevClose)));
  }

  let atr = tr.slice(1, period + 1).reduce((a, b) => a + b, 0) / period;
  out[period] = Number(atr.toFixed(2));

  for (let i = period + 1; i < candles.length; i++) {
    atr = (atr * (period - 1) + tr[i]) / period;
    out[i] = Number(atr.toFixed(2));
  }
  return out;
}

export function calculateSuperTrend(
  candles: Candle[],
  period = 10,
  multiplier = 3
): { values: (number | null)[]; direction: (1 | -1 | null)[] } {
  const values: (number | null)[] = new Array(candles.length).fill(null);
  const direction: (1 | -1 | null)[] = new Array(candles.length).fill(null);
  const atr = calculateATR(candles, period);

  const finalUpper: number[] = new Array(candles.length).fill(0);
  const finalLower: number[] = new Array(candles.length).fill(0);

  for (let i = 0; i < candles.length; i++) {
    const a = atr[i];
    if (a === null) continue;
    const hl2 = (candles[i].high + candles[i].low) / 2;
    const basicUpper = hl2 + multiplier * a;
    const basicLower = hl2 - multiplier * a;

    if (i === period || values[i - 1] === null) {
      finalUpper[i] = basicUpper;
      finalLower[i] = basicLower;
      direction[i] = candles[i].close >= hl2 ? 1 : -1;
      values[i] = Number((direction[i] === 1 ? finalLower[i] : finalUpper[i]).toFixed(2));
      continue;
    }

    finalUpper[i] =
      basicUpper < finalUpper[i - 1] || candles[i - 1].close > finalUpper[i - 1]
        ? basicUpper
        : finalUpper[i - 1];
    finalLower[i] =
      basicLower > finalLower[i - 1] || candles[i - 1].close < finalLower[i - 1]
        ? basicLower
        : finalLower[i - 1];

    const prevDir = direction[i - 1] ?? 1;
    if (prevDir === -1 && candles[i].close > finalUpper[i - 1]) {
      direction[i] = 1;
    } else if (prevDir === 1 && candles[i].close < finalLower[i - 1]) {
      direction[i] = -1;
    } else {
      direction[i] = prevDir;
    }

    values[i] = Number((direction[i] === 1 ? finalLower[i] : finalUpper[i]).toFixed(2));
  }

  return { values, direction };
}

export function calculateBollingerBands(
  closes: number[],
  period = 20,
  stdMult = 2
): {
  upper: (number | null)[];
  middle: (number | null)[];
  lower: (number | null)[];
} {
  const upper: (number | null)[] = new Array(closes.length).fill(null);
  const middle: (number | null)[] = new Array(closes.length).fill(null);
  const lower: (number | null)[] = new Array(closes.length).fill(null);

  for (let i = period - 1; i < closes.length; i++) {
    const slice = closes.slice(i - period + 1, i + 1);
    const mean = slice.reduce((a, b) => a + b, 0) / period;
    const variance = slice.reduce((acc, v) => acc + (v - mean) ** 2, 0) / period;
    const sd = Math.sqrt(variance);
    middle[i] = Number(mean.toFixed(2));
    upper[i] = Number((mean + stdMult * sd).toFixed(2));
    lower[i] = Number((mean - stdMult * sd).toFixed(2));
  }
  return { upper, middle, lower };
}

function getIstDayKey(unixSeconds: number): string {
  // Shift by +5:30 IST (19800s) for clean day grouping without slow Intl per bar
  const istMs = (unixSeconds + 19800) * 1000;
  const d = new Date(istMs);
  return `${d.getUTCFullYear()}-${d.getUTCMonth()}-${d.getUTCDate()}`;
}

export function calculateVWAP(candles: Candle[]): (number | null)[] {
  const out: (number | null)[] = new Array(candles.length).fill(null);
  let cumPV = 0;
  let cumVol = 0;
  let lastDay = '';

  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    const dayKey = getIstDayKey(c.time);
    if (dayKey !== lastDay) {
      cumPV = 0;
      cumVol = 0;
      lastDay = dayKey;
    }
    const typical = (c.high + c.low + c.close) / 3;
    const vol = c.volume > 0 ? c.volume : 1;
    cumPV += typical * vol;
    cumVol += vol;
    out[i] = Number((cumPV / cumVol).toFixed(2));
  }
  return out;
}

export function calculateADX(candles: Candle[], period = 14): (number | null)[] {
  const out: (number | null)[] = new Array(candles.length).fill(null);
  if (candles.length < period * 2) return out;

  const plusDM: number[] = [0];
  const minusDM: number[] = [0];
  const tr: number[] = [candles[0].high - candles[0].low];

  for (let i = 1; i < candles.length; i++) {
    const upMove = candles[i].high - candles[i - 1].high;
    const downMove = candles[i - 1].low - candles[i].low;
    plusDM.push(upMove > downMove && upMove > 0 ? upMove : 0);
    minusDM.push(downMove > upMove && downMove > 0 ? downMove : 0);
    tr.push(
      Math.max(
        candles[i].high - candles[i].low,
        Math.abs(candles[i].high - candles[i - 1].close),
        Math.abs(candles[i].low - candles[i - 1].close)
      )
    );
  }

  let smoothTR = tr.slice(1, period + 1).reduce((a, b) => a + b, 0);
  let smoothPlus = plusDM.slice(1, period + 1).reduce((a, b) => a + b, 0);
  let smoothMinus = minusDM.slice(1, period + 1).reduce((a, b) => a + b, 0);

  const dxList: number[] = [];
  for (let i = period; i < candles.length; i++) {
    if (i > period) {
      smoothTR = smoothTR - smoothTR / period + tr[i];
      smoothPlus = smoothPlus - smoothPlus / period + plusDM[i];
      smoothMinus = smoothMinus - smoothMinus / period + minusDM[i];
    }
    const plusDI = smoothTR > 0 ? (100 * smoothPlus) / smoothTR : 0;
    const minusDI = smoothTR > 0 ? (100 * smoothMinus) / smoothTR : 0;
    const denom = plusDI + minusDI;
    const dx = denom > 0 ? (100 * Math.abs(plusDI - minusDI)) / denom : 0;
    dxList.push(dx);

    if (dxList.length === period) {
      const firstAdx = dxList.reduce((a, b) => a + b, 0) / period;
      out[i] = Number(firstAdx.toFixed(2));
    } else if (dxList.length > period) {
      const prevAdx = out[i - 1] ?? dx;
      const adx = (prevAdx * (period - 1) + dx) / period;
      out[i] = Number(adx.toFixed(2));
    }
  }

  return out;
}

export function calculateRVOL(candles: Candle[], lookback = 20): (number | null)[] {
  const out: (number | null)[] = new Array(candles.length).fill(null);
  for (let i = lookback; i < candles.length; i++) {
    const avg = candles.slice(i - lookback, i).reduce((acc, c) => acc + Math.max(1, c.volume), 0) / lookback;
    out[i] = avg > 0 ? Number((Math.max(1, candles[i].volume) / avg).toFixed(2)) : 1;
  }
  return out;
}

export function calculateCPR(candles: Candle[]): CprLevels | null {
  if (candles.length < 10) return null;

  // Group by IST day; use prior session if >= 2 sessions exist, else first half of visible bars
  const sessions = new Map<string, Candle[]>();
  for (const c of candles) {
    const key = getIstDayKey(c.time);
    const list = sessions.get(key) ?? [];
    list.push(c);
    sessions.set(key, list);
  }

  const sessionKeys = Array.from(sessions.keys());
  const refCandles =
    sessionKeys.length >= 2
      ? sessions.get(sessionKeys[sessionKeys.length - 2])!
      : candles.slice(0, Math.floor(candles.length * 0.6));

  const high = Math.max(...refCandles.map((c) => c.high));
  const low = Math.min(...refCandles.map((c) => c.low));
  const close = refCandles[refCandles.length - 1].close;

  const pivot = (high + low + close) / 3;
  const bcRaw = (high + low) / 2;
  const tcRaw = 2 * pivot - bcRaw;
  const bc = Math.min(bcRaw, tcRaw);
  const tc = Math.max(bcRaw, tcRaw);
  const r1 = 2 * pivot - low;
  const s1 = 2 * pivot - high;
  const r2 = pivot + (high - low);
  const s2 = pivot - (high - low);
  const widthPct = pivot > 0 ? ((tc - bc) / pivot) * 100 : 1;

  const r = (n: number) => Number(n.toFixed(2));
  return {
    pivot: r(pivot),
    bc: r(bc),
    tc: r(tc),
    r1: r(r1),
    r2: r(r2),
    s1: r(s1),
    s2: r(s2),
    isNarrow: widthPct < 0.25,
  };
}

export function calculateORB(candles: Candle[]): OrbRange | null {
  if (candles.length < 6) return null;
  const lastDay = getIstDayKey(candles[candles.length - 1].time);
  const todayCandles = candles.filter((c) => getIstDayKey(c.time) === lastDay);
  // On intraday charts, wait until the full 3-bar opening range has formed
  if (todayCandles.length > 0 && todayCandles.length < 3) {
    // Distinguish intraday vs daily: if prior session also has <= 1 bar, it's daily
    const prevBar = candles[candles.length - 1 - todayCandles.length];
    const prevBarDay = prevBar ? getIstDayKey(prevBar.time) : null;
    const isDaily = prevBarDay !== null && prevBarDay !== lastDay && candles.filter((c) => getIstDayKey(c.time) === prevBarDay).length === 1;
    if (!isDaily) return null;
  }
  const openingBars = (todayCandles.length >= 3 ? todayCandles : candles.slice(-30)).slice(0, 3);
  if (openingBars.length < 3) return null;

  return {
    high: Number(Math.max(...openingBars.map((c) => c.high)).toFixed(2)),
    low: Number(Math.min(...openingBars.map((c) => c.low)).toFixed(2)),
    startTime: openingBars[0].time,
    endTime: openingBars[openingBars.length - 1].time,
  };
}

export function computeAllIndicators(candles: Candle[]): IndicatorBundle {
  const closes = candles.map((c) => c.close);
  const ema9 = calculateEMA(closes, 9);
  const ema21 = calculateEMA(closes, 21);
  const ema200 = calculateEMA(closes, Math.min(200, Math.max(50, Math.floor(closes.length * 0.6))));
  const vwap = calculateVWAP(candles);
  const st = calculateSuperTrend(candles, 10, 3);
  const rsi14 = calculateRSI(closes, 14);
  const macd = calculateMACD(closes, 12, 26, 9);
  const bb = calculateBollingerBands(closes, 20, 2);
  const atr14 = calculateATR(candles, 14);
  const adx14 = calculateADX(candles, 14);
  const rvol = calculateRVOL(candles, 20);
  const cpr = calculateCPR(candles);
  const orb = calculateORB(candles);

  return {
    ema9,
    ema21,
    ema200,
    vwap,
    supertrend: st.values,
    supertrendDir: st.direction,
    rsi14,
    macdLine: macd.macdLine,
    macdSignal: macd.macdSignal,
    macdHist: macd.macdHist,
    bbUpper: bb.upper,
    bbMiddle: bb.middle,
    bbLower: bb.lower,
    atr14,
    adx14,
    rvol,
    cpr,
    orb,
  };
}
