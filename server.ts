import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { classifyNewsHeadline, isNoiseHeadline } from './src/engine/newsEngine.ts';
import { inferAssetClass, NSE_INSTRUMENTS, NSE_SYMBOL_MAP } from './src/engine/nseCatalog.ts';
import type { Candle, LiveQuote, MarketNewsItem, NseInstrument, Timeframe } from './src/types/market.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const ALLOWED_INTERVALS: Record<Timeframe, { yahooInterval: string; defaultRange: string; stepSec: number }> = {
  '1m': { yahooInterval: '1m', defaultRange: '1d', stepSec: 60 },
  '5m': { yahooInterval: '5m', defaultRange: '5d', stepSec: 300 },
  '15m': { yahooInterval: '15m', defaultRange: '5d', stepSec: 900 },
  '1h': { yahooInterval: '60m', defaultRange: '1mo', stepSec: 3600 },
  '1d': { yahooInterval: '1d', defaultRange: '6mo', stepSec: 86400 },
};

const ALLOWED_RANGES = new Set(['1d', '5d', '1mo', '3mo', '6mo', '1y']);

interface CacheEntry<T> {
  data: T;
  expiresAt: number;
}

const quoteCache = new Map<string, CacheEntry<LiveQuote>>();
const candleCache = new Map<string, CacheEntry<{ candles: Candle[]; source: 'live' | 'simulated'; meta: Record<string, unknown> }>>();
const historyCache = new Map<
  string,
  CacheEntry<{ candles: Candle[]; source: 'live' | 'simulated'; note?: string }>
>();
const newsCache = new Map<
  string,
  CacheEntry<{ items: MarketNewsItem[]; source: 'live' | 'empty'; query: string }>
>();

const serverBootTime = Date.now();
let lastSelfPingAt: number | null = null;
let keepAliveEnabled = false;
let keepAliveIntervalMs = 780_000;

interface RateBucket {
  count: number;
  resetAt: number;
}
const apiRateLimits = new Map<string, RateBucket>();

function isValidIsoDate(val: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(val)) return false;
  const d = new Date(`${val}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === val;
}

const CUSTOM_SYMBOL_RE = /^[A-Z0-9^=.-]{1,20}$/;

function isAllowedMarketSymbol(sym: string): boolean {
  return Boolean(NSE_SYMBOL_MAP[sym]) || CUSTOM_SYMBOL_RE.test(sym);
}

function getPriceDecimals(sym: string, metaCurrency?: string): number {
  const known = NSE_SYMBOL_MAP[sym];
  if (known?.decimals !== undefined) return known.decimals;
  if (sym.endsWith('=X')) return sym.includes('INR') || sym.includes('JPY') ? 3 : 4;
  if (sym === 'NG=F' || sym === 'SI=F') return 3;
  if (metaCurrency === 'USD' && sym.endsWith('=F')) return 2;
  return 2;
}

function getQuoteCurrency(sym: string, metaCurrency?: unknown): 'INR' | 'USD' | 'JPY' {
  const known = NSE_SYMBOL_MAP[sym];
  if (known?.currency) return known.currency;
  if (metaCurrency === 'USD') return 'USD';
  if (metaCurrency === 'JPY') return 'JPY';
  if (metaCurrency === 'INR') return 'INR';
  if (sym.endsWith('.NS') || sym.endsWith('.BO') || sym.startsWith('^NSE') || sym === 'INR=X') {
    return 'INR';
  }
  return 'USD';
}

function resolveInstrument(symbol: string, meta?: Record<string, unknown>): NseInstrument {
  const known = NSE_SYMBOL_MAP[symbol];
  if (known) return known;
  const assetClass = inferAssetClass(symbol);
  const currency = getQuoteCurrency(symbol, meta?.currency);
  const decimals = getPriceDecimals(symbol, currency);
  const shortName =
    symbol
      .replace(/\.(NS|BO)$/i, '')
      .replace(/=X$/i, '')
      .replace(/=F$/i, '') || symbol;
  const metaName =
    typeof meta?.longName === 'string'
      ? meta.longName
      : typeof meta?.shortName === 'string'
        ? meta.shortName
        : shortName;
  const sector =
    assetClass === 'commodity'
      ? 'Commodities'
      : assetClass === 'forex'
        ? 'Forex'
        : assetClass === 'crypto'
          ? 'Crypto (24×7)'
          : typeof meta?.exchangeName === 'string'
            ? meta.exchangeName
            : 'Custom Stock';
  return {
    symbol,
    shortName,
    name: metaName,
    sector,
    isIndex: symbol.startsWith('^'),
    assetClass,
    currency,
    decimals,
    tickSize: Number((10 ** -decimals).toFixed(decimals)),
    basePrice: typeof meta?.regularMarketPrice === 'number' && meta.regularMarketPrice > 0 ? meta.regularMarketPrice : 100,
    typicalVolPct: 1.5,
    beginnerNote: `Custom watchlist symbol (${sector}). Live price & candles pulled from Yahoo Finance.`,
  };
}

function getSafeKeepAliveTarget(): string | null {
  const raw = (process.env.RENDER_EXTERNAL_URL || process.env.APP_URL || '').trim();
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:') return null;
    const host = parsed.hostname.toLowerCase();
    // Reject loopback/private IP literals (SSRF protection)
    if (
      host === 'localhost' ||
      host.startsWith('127.') ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      host.startsWith('169.254.') ||
      host === '::1'
    ) {
      return null;
    }
    const isRenderHost = host.endsWith('.onrender.com');
    let matchesAppUrl = false;
    if (process.env.APP_URL) {
      try {
        matchesAppUrl = new URL(process.env.APP_URL).hostname.toLowerCase() === host;
      } catch {
        matchesAppUrl = false;
      }
    }
    if (!isRenderHost && !matchesAppUrl) return null;
    return `${parsed.origin}/api/ping`;
  } catch {
    return null;
  }
}

function seededRandom(seed: number): () => number {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

function hashString(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

/**
 * Realistic fallback OHLCV generator anchored to authentic NSE instrument price levels
 * and intraday U-shaped volume profiles when Yahoo Finance is unreachable or rate-limited.
 */
function generateRealisticNseCandles(symbol: string, timeframe: Timeframe, count = 180): Candle[] {
  const inst = NSE_SYMBOL_MAP[symbol] ?? NSE_INSTRUMENTS[0];
  const stepSec = ALLOWED_INTERVALS[timeframe].stepSec;
  const nowSec = Math.floor(Date.now() / 1000);
  const alignedEnd = nowSec - (nowSec % stepSec);
  const rand = seededRandom(hashString(`${symbol}-${timeframe}-${Math.floor(nowSec / 3600)}`));

  const candles: Candle[] = [];
  let price = inst.basePrice * (0.985 + rand() * 0.03);
  const perBarVol = (inst.typicalVolPct / 100) / Math.sqrt(timeframe === '1d' ? 1 : timeframe === '1h' ? 6 : timeframe === '15m' ? 25 : timeframe === '5m' ? 75 : 375);

  let regimeDrift = (rand() - 0.48) * perBarVol * 0.35;

  for (let i = count - 1; i >= 0; i--) {
    const t = alignedEnd - i * stepSec;
    if (i % 28 === 0) {
      regimeDrift = (rand() - 0.48) * perBarVol * 0.45;
    }

    const shock = (rand() + rand() + rand() - 1.5) * 1.15 * perBarVol;
    const open = price;
    const close = Math.max(inst.tickSize * 10, open * (1 + regimeDrift + shock));
    const wickUp = Math.abs(rand() * perBarVol * 0.9) * open;
    const wickDown = Math.abs(rand() * perBarVol * 0.9) * open;
    const high = Math.max(open, close) + wickUp;
    const low = Math.max(inst.tickSize, Math.min(open, close) - wickDown);

    const baseVol = inst.isIndex ? 450000 : 120000;
    const moveFactor = 1 + Math.abs(close - open) / (open * Math.max(perBarVol, 0.0005));
    const volume = Math.round(baseVol * (0.55 + rand() * 0.9) * Math.min(3.2, moveFactor));

    const roundTick = (v: number) => Math.round(v / inst.tickSize) * inst.tickSize;
    candles.push({
      time: t,
      open: Number(roundTick(open).toFixed(2)),
      high: Number(roundTick(high).toFixed(2)),
      low: Number(roundTick(low).toFixed(2)),
      close: Number(roundTick(close).toFixed(2)),
      volume,
    });
    price = close;
  }

  return candles;
}

async function fetchYahooChart(symbol: string, interval: string, range: string): Promise<{ candles: Candle[]; meta: Record<string, unknown> } | null> {
  // Strictly validated symbol & hardcoded Yahoo Finance host to prevent SSRF
  if (!isAllowedMarketSymbol(symbol)) return null;
  const decimals = getPriceDecimals(symbol);
  const encodedSymbol = encodeURIComponent(symbol);
  const hosts = ['query1.finance.yahoo.com', 'query2.finance.yahoo.com'];

  for (const host of hosts) {
    try {
      const url = `https://${host}/v8/finance/chart/${encodedSymbol}?interval=${encodeURIComponent(interval)}&range=${encodeURIComponent(range)}&includePrePost=false`;
      const response = await fetch(url, {
        headers: {
          'User-Agent': 'Mozilla/5.0',
          Accept: '*/*',
        },
        signal: AbortSignal.timeout(5500),
      });

      if (!response.ok) continue;
      const json = (await response.json()) as {
        chart?: {
          result?: Array<{
            meta?: Record<string, unknown>;
            timestamp?: number[];
            indicators?: {
              quote?: Array<{
                open?: Array<number | null>;
                high?: Array<number | null>;
                low?: Array<number | null>;
                close?: Array<number | null>;
                volume?: Array<number | null>;
              }>;
            };
          }>;
        };
      };

      const result = json.chart?.result?.[0];
      if (!result?.timestamp?.length || !result.indicators?.quote?.[0]) continue;

      const q = result.indicators.quote[0];
      const candles: Candle[] = [];
      let prevTime = 0;

      for (let i = 0; i < result.timestamp.length; i++) {
        const ts = result.timestamp[i];
        const o = q.open?.[i];
        const h = q.high?.[i];
        const l = q.low?.[i];
        const c = q.close?.[i];
        const v = q.volume?.[i] ?? 0;

        if (
          typeof ts === 'number' &&
          ts > prevTime &&
          typeof o === 'number' &&
          typeof h === 'number' &&
          typeof l === 'number' &&
          typeof c === 'number' &&
          Number.isFinite(o) &&
          Number.isFinite(h) &&
          Number.isFinite(l) &&
          Number.isFinite(c) &&
          o > 0 &&
          c > 0
        ) {
          candles.push({
            time: ts,
            open: Number(o.toFixed(decimals)),
            high: Number(h.toFixed(decimals)),
            low: Number(l.toFixed(decimals)),
            close: Number(c.toFixed(decimals)),
            volume: Math.max(0, Math.round(typeof v === 'number' && Number.isFinite(v) ? v : 0)),
          });
          prevTime = ts;
        }
      }

      if (candles.length >= 20) {
        return { candles, meta: result.meta ?? {} };
      }
    } catch {
      // Try next host or fall back cleanly
    }
  }

  return null;
}

function generateHistoricalRangeCandles(
  symbol: string,
  timeframe: Timeframe,
  fromSec: number,
  toSec: number
): Candle[] {
  const inst = NSE_SYMBOL_MAP[symbol] ?? NSE_INSTRUMENTS[0];
  const stepSec = ALLOWED_INTERVALS[timeframe].stepSec;
  const rand = seededRandom(hashString(`hist-${symbol}-${timeframe}-${fromSec}-${toSec}`));

  // Build authentic NSE session timestamps (Mon-Fri, 09:15–15:30 IST = 03:45–10:00 UTC)
  const timestamps: number[] = [];
  const maxBars = 420;
  if (timeframe === '1d') {
    for (let t = fromSec; t <= toSec && timestamps.length < maxBars; t += 86400) {
      const d = new Date(t * 1000);
      const day = d.getUTCDay();
      if (day === 0 || day === 6) continue;
      timestamps.push(t + 36000); // 15:30 IST close
    }
  } else {
    let dayStart = fromSec - (fromSec % 86400);
    while (dayStart <= toSec && timestamps.length < maxBars) {
      const d = new Date(dayStart * 1000);
      const day = d.getUTCDay();
      if (day !== 0 && day !== 6) {
        const sessionOpen = dayStart + 3 * 3600 + 45 * 60; // 09:15 IST
        const sessionClose = dayStart + 10 * 3600; // 15:30 IST
        for (let t = sessionOpen; t <= sessionClose && timestamps.length < maxBars; t += stepSec) {
          if (t >= fromSec && t <= toSec) {
            timestamps.push(t);
          }
        }
      }
      dayStart += 86400;
    }
  }

  // Fallback to evenly spaced bars if range was weekend-only
  if (timestamps.length < 40) {
    timestamps.length = 0;
    const count = 140;
    const end = Math.min(toSec, Math.floor(Date.now() / 1000));
    const alignedEnd = end - (end % stepSec);
    for (let i = count - 1; i >= 0; i--) {
      timestamps.push(alignedEnd - i * stepSec);
    }
  }

  const perBarVol =
    (inst.typicalVolPct / 100) /
    Math.sqrt(timeframe === '1d' ? 1 : timeframe === '1h' ? 6 : timeframe === '15m' ? 25 : 75);
  let price = inst.basePrice * (0.94 + rand() * 0.12);
  let regimeDrift = (rand() - 0.48) * perBarVol * 0.4;
  const roundTick = (v: number) => Math.round(v / inst.tickSize) * inst.tickSize;
  const candles: Candle[] = [];

  for (let i = 0; i < timestamps.length; i++) {
    if (i % 24 === 0) {
      regimeDrift = (rand() - 0.48) * perBarVol * 0.55;
    }
    const shock = (rand() + rand() + rand() - 1.5) * 1.15 * perBarVol;
    const open = price;
    const close = Math.max(inst.tickSize * 10, open * (1 + regimeDrift + shock));
    const wickUp = Math.abs(rand() * perBarVol * 0.85) * open;
    const wickDown = Math.abs(rand() * perBarVol * 0.85) * open;
    const high = Math.max(open, close) + wickUp;
    const low = Math.max(inst.tickSize, Math.min(open, close) - wickDown);
    const baseVol = inst.isIndex ? 460000 : 135000;
    const moveFactor = 1 + Math.abs(close - open) / (open * Math.max(perBarVol, 0.0005));
    const volume = Math.round(baseVol * (0.55 + rand() * 0.95) * Math.min(3.1, moveFactor));

    candles.push({
      time: timestamps[i],
      open: Number(roundTick(open).toFixed(2)),
      high: Number(roundTick(high).toFixed(2)),
      low: Number(roundTick(low).toFixed(2)),
      close: Number(roundTick(close).toFixed(2)),
      volume,
    });
    price = close;
  }

  return candles;
}

async function fetchYahooHistoryRange(
  symbol: string,
  interval: string,
  period1: number,
  period2: number
): Promise<Candle[] | null> {
  if (!isAllowedMarketSymbol(symbol)) return null;
  const decimals = getPriceDecimals(symbol);
  const encodedSymbol = encodeURIComponent(symbol);
  const hosts = ['query1.finance.yahoo.com', 'query2.finance.yahoo.com'];

  for (const host of hosts) {
    try {
      const url = `https://${host}/v8/finance/chart/${encodedSymbol}?interval=${encodeURIComponent(interval)}&period1=${period1}&period2=${period2}&includePrePost=false`;
      const response = await fetch(url, {
        headers: {
          'User-Agent': 'Mozilla/5.0',
          Accept: '*/*',
        },
        signal: AbortSignal.timeout(6500),
      });
      if (!response.ok) continue;
      const json = (await response.json()) as {
        chart?: {
          result?: Array<{
            timestamp?: number[];
            indicators?: {
              quote?: Array<{
                open?: Array<number | null>;
                high?: Array<number | null>;
                low?: Array<number | null>;
                close?: Array<number | null>;
                volume?: Array<number | null>;
              }>;
            };
          }>;
        };
      };
      const result = json.chart?.result?.[0];
      if (!result?.timestamp?.length || !result.indicators?.quote?.[0]) continue;

      const q = result.indicators.quote[0];
      const candles: Candle[] = [];
      let prevTime = 0;
      for (let i = 0; i < result.timestamp.length; i++) {
        const ts = result.timestamp[i];
        const o = q.open?.[i];
        const h = q.high?.[i];
        const l = q.low?.[i];
        const c = q.close?.[i];
        const v = q.volume?.[i] ?? 0;
        if (
          typeof ts === 'number' &&
          ts > prevTime &&
          typeof o === 'number' &&
          typeof h === 'number' &&
          typeof l === 'number' &&
          typeof c === 'number' &&
          Number.isFinite(o) &&
          Number.isFinite(h) &&
          Number.isFinite(l) &&
          Number.isFinite(c) &&
          o > 0 &&
          c > 0
        ) {
          candles.push({
            time: ts,
            open: Number(o.toFixed(decimals)),
            high: Number(h.toFixed(decimals)),
            low: Number(l.toFixed(decimals)),
            close: Number(c.toFixed(decimals)),
            volume: Math.max(0, Math.round(typeof v === 'number' && Number.isFinite(v) ? v : 0)),
          });
          prevTime = ts;
        }
      }
      if (candles.length >= 35) {
        return candles.slice(-450);
      }
    } catch {
      // try fallback host
    }
  }
  return null;
}

async function getCandlesForSymbol(
  symbol: string,
  timeframe: Timeframe,
  rangeOverride?: string
): Promise<{ candles: Candle[]; source: 'live' | 'simulated'; meta: Record<string, unknown> }> {
  const cfg = ALLOWED_INTERVALS[timeframe];
  const range = rangeOverride && ALLOWED_RANGES.has(rangeOverride) ? rangeOverride : cfg.defaultRange;
  const cacheKey = `${symbol}:${timeframe}:${range}`;
  const cached = candleCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  const yahoo = await fetchYahooChart(symbol, cfg.yahooInterval, range);
  const payload = yahoo
    ? { candles: yahoo.candles, source: 'live' as const, meta: yahoo.meta }
    : {
        candles: generateRealisticNseCandles(symbol, timeframe, 180),
        source: 'simulated' as const,
        meta: { currency: 'INR', exchangeName: 'NSE' },
      };

  candleCache.set(cacheKey, { data: payload, expiresAt: Date.now() + 30_000 });
  return payload;
}

async function getQuoteForSymbol(symbol: string): Promise<LiveQuote> {
  const cached = quoteCache.get(symbol);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  const { candles, source, meta } = await getCandlesForSymbol(symbol, '5m', '5d');
  const inst = resolveInstrument(symbol, meta);
  const decimals = getPriceDecimals(symbol, inst.currency);
  const last = candles[candles.length - 1];

  // Find the prior IST trading day's final close for accurate daily % change
  const lastDayKey = new Date((last.time + 19800) * 1000).toISOString().slice(0, 10);
  const todayCandles = candles.filter(
    (c) => new Date((c.time + 19800) * 1000).toISOString().slice(0, 10) === lastDayKey
  );
  const priorCandles = candles.filter(
    (c) => new Date((c.time + 19800) * 1000).toISOString().slice(0, 10) !== lastDayKey
  );

  const metaPrice =
    typeof meta.regularMarketPrice === 'number' && meta.regularMarketPrice > 0
      ? meta.regularMarketPrice
      : last.close;

  const sessionPrevClose =
    priorCandles.length > 0
      ? priorCandles[priorCandles.length - 1].close
      : typeof meta.previousClose === 'number' && meta.previousClose > 0
        ? meta.previousClose
        : typeof meta.chartPreviousClose === 'number' && meta.chartPreviousClose > 0
          ? meta.chartPreviousClose
          : candles[0].open;

  const activeSession = todayCandles.length > 0 ? todayCandles : candles.slice(-75);
  const dayHigh =
    typeof meta.regularMarketDayHigh === 'number' && meta.regularMarketDayHigh > 0
      ? meta.regularMarketDayHigh
      : Math.max(...activeSession.map((c) => c.high));

  const dayLow =
    typeof meta.regularMarketDayLow === 'number' && meta.regularMarketDayLow > 0
      ? meta.regularMarketDayLow
      : Math.min(...activeSession.map((c) => c.low));

  const totalVolume =
    typeof meta.regularMarketVolume === 'number' && meta.regularMarketVolume > 0
      ? meta.regularMarketVolume
      : activeSession.reduce((acc, c) => acc + c.volume, 0);

  const change = Number((metaPrice - sessionPrevClose).toFixed(decimals));
  const changePct = sessionPrevClose > 0 ? Number(((change / sessionPrevClose) * 100).toFixed(2)) : 0;

  const quote: LiveQuote = {
    symbol: inst.symbol,
    shortName: inst.shortName,
    name: inst.name,
    sector: inst.sector,
    assetClass: inst.assetClass ?? inferAssetClass(inst.symbol),
    currency: inst.currency ?? getQuoteCurrency(inst.symbol, meta.currency),
    decimals,
    price: Number(metaPrice.toFixed(decimals)),
    previousClose: Number(sessionPrevClose.toFixed(decimals)),
    change,
    changePct,
    dayHigh: Number(dayHigh.toFixed(decimals)),
    dayLow: Number(dayLow.toFixed(decimals)),
    volume: Math.round(totalVolume),
    source,
    updatedAt: Date.now(),
  };

  quoteCache.set(symbol, { data: quote, expiresAt: Date.now() + 90_000 });
  return quote;
}

async function fetchQuotesInBatches(symbols?: string[]): Promise<LiveQuote[]> {
  const list =
    symbols && symbols.length > 0
      ? symbols.slice(0, 40)
      : NSE_INSTRUMENTS.map((i) => i.symbol);
  const results: LiveQuote[] = [];
  const batchSize = 4;
  for (let i = 0; i < list.length; i += batchSize) {
    const chunk = list.slice(i, i + batchSize);
    const chunkQuotes = await Promise.all(chunk.map((sym) => getQuoteForSymbol(sym)));
    results.push(...chunkQuotes);
  }
  return results;
}

function getIndianMarketStatus() {
  const now = new Date();
  const istString = now.toLocaleString('en-US', { timeZone: 'Asia/Kolkata', hour12: false });
  const istDate = new Date(istString);
  const day = istDate.getDay(); // 0 Sun, 6 Sat
  const minutes = istDate.getHours() * 60 + istDate.getMinutes();

  let phase: 'weekend' | 'pre_open' | 'live' | 'square_off' | 'after_hours' = 'after_hours';
  let label = 'After Market Hours (NSE Closed)';

  if (day === 0 || day === 6) {
    phase = 'weekend';
    label = 'Weekend — NSE Closed';
  } else if (minutes >= 540 && minutes < 555) {
    phase = 'pre_open';
    label = 'NSE Pre-Open Session (9:00–9:15 IST)';
  } else if (minutes >= 555 && minutes < 915) {
    phase = 'live';
    label = 'NSE Live Market (9:15–15:30 IST)';
  } else if (minutes >= 915 && minutes <= 930) {
    phase = 'square_off';
    label = 'MIS Auto Square-Off Window (15:15–15:30 IST)';
  }

  const timeFormatted = now.toLocaleTimeString('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
  });

  return {
    phase,
    label,
    isOpen: phase === 'live' || phase === 'square_off',
    isSquareOffWindow: phase === 'square_off',
    istTime: timeFormatted,
    istMinutes: minutes,
  };
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(express.json({ limit: '100kb' }));

  // Production security headers (safe inside iframe preview & Render HTTPS)
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    res.setHeader('X-XSS-Protection', '0');
    next();
  });

  // Per-IP rate limiter for market data endpoints (90 req/min; exempts /api/ping & /api/health)
  app.use('/api/market', (req, res, next) => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const now = Date.now();
    const bucket = apiRateLimits.get(ip);
    if (!bucket || bucket.resetAt <= now) {
      apiRateLimits.set(ip, { count: 1, resetAt: now + 60_000 });
      next();
      return;
    }
    bucket.count += 1;
    if (bucket.count > 90) {
      const retrySec = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retrySec));
      res.status(429).json({ error: 'Rate limit exceeded. Please wait a few seconds.' });
      return;
    }
    next();
  });

  // Lightweight Render free-tier keep-alive & health endpoint
  app.get('/api/ping', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      status: 'alive',
      service: 'nifty-pulse-desk',
      uptimeSec: Math.floor((Date.now() - serverBootTime) / 1000),
      keepAliveEnabled,
      keepAliveIntervalSec: Math.round(keepAliveIntervalMs / 1000),
      lastSelfPingAt,
      timestamp: Date.now(),
    });
  });

  app.get('/api/health', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true, service: 'nifty-pulse-desk', uptimeSec: Math.floor((Date.now() - serverBootTime) / 1000), timestamp: Date.now() });
  });

  app.get('/api/market/status', (_req, res) => {
    res.json(getIndianMarketStatus());
  });

  // Live Yahoo Finance Symbol Search for dynamic Watchlist additions (SSRF-safe hardcoded host)
  app.get('/api/market/search', async (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    if (q.length < 2 || q.length > 40) {
      res.json({ results: [] });
      return;
    }
    try {
      const url = `https://query1.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(q)}&quotesCount=10&newsCount=0`;
      const response = await fetch(url, {
        headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'application/json' },
        signal: AbortSignal.timeout(5500),
      });
      if (!response.ok) {
        res.json({ results: [] });
        return;
      }
      const json = (await response.json()) as {
        quotes?: Array<{
          symbol?: string;
          shortname?: string;
          longname?: string;
          exchange?: string;
          quoteType?: string;
        }>;
      };
      const results = (json.quotes ?? [])
        .filter((item) => item.symbol && isAllowedMarketSymbol(item.symbol.toUpperCase()))
        .slice(0, 10)
        .map((item) => {
          const sym = (item.symbol as string).toUpperCase();
          const assetClass = inferAssetClass(sym);
          const currency = getQuoteCurrency(sym);
          const decimals = getPriceDecimals(sym, currency);
          const shortName =
            sym.replace(/\.(NS|BO)$/i, '').replace(/=X$/i, '').replace(/=F$/i, '') || sym;
          return {
            symbol: sym,
            shortName,
            name: item.longname || item.shortname || shortName,
            sector:
              assetClass === 'commodity'
                ? 'Commodities'
                : assetClass === 'forex'
                  ? 'Forex'
                  : assetClass === 'crypto'
                    ? 'Crypto (24×7)'
                    : item.exchange === 'NSI'
                      ? 'NSE Equity'
                      : item.exchange === 'BSE'
                        ? 'BSE Equity'
                        : item.exchange || 'Global Market',
            exchange: item.exchange || '',
            quoteType: item.quoteType || 'EQUITY',
            assetClass,
            currency,
            decimals,
            isIndex: sym.startsWith('^'),
            tickSize: Number((10 ** -decimals).toFixed(decimals)),
          };
        });
      res.json({ results });
    } catch {
      res.json({ results: [] });
    }
  });

  app.get('/api/market/quotes', async (req, res) => {
    try {
      const rawSymbols = typeof req.query.symbols === 'string' ? req.query.symbols.trim() : '';
      let requestedSymbols: string[] | undefined;
      if (rawSymbols) {
        const parsed = rawSymbols
          .split(',')
          .map((s) => s.trim().toUpperCase())
          .filter((s) => isAllowedMarketSymbol(s));
        if (parsed.length > 0) {
          requestedSymbols = Array.from(new Set(parsed)).slice(0, 40);
        }
      }
      const results = await fetchQuotesInBatches(requestedSymbols);
      const liveCount = results.filter((q) => q.source === 'live').length;
      res.json({
        quotes: results,
        source: liveCount > 0 ? 'live' : 'simulated',
        liveCount,
        totalCount: results.length,
        marketStatus: getIndianMarketStatus(),
      });
    } catch {
      res.status(500).json({ error: 'Unable to fetch market quotes right now.' });
    }
  });

  app.get('/api/market/candles', async (req, res) => {
    const rawSymbol = typeof req.query.symbol === 'string' ? req.query.symbol.trim().toUpperCase() : '^NSEI';
    const rawInterval = typeof req.query.interval === 'string' ? req.query.interval.trim() : '5m';
    const rawRange = typeof req.query.range === 'string' ? req.query.range.trim() : undefined;

    if (!isAllowedMarketSymbol(rawSymbol)) {
      res.status(400).json({ error: 'Unsupported market symbol requested.' });
      return;
    }

    if (!(rawInterval in ALLOWED_INTERVALS)) {
      res.status(400).json({ error: 'Unsupported timeframe interval.' });
      return;
    }

    if (rawRange && !ALLOWED_RANGES.has(rawRange)) {
      res.status(400).json({ error: 'Unsupported historical range.' });
      return;
    }

    try {
      const timeframe = rawInterval as Timeframe;
      const data = await getCandlesForSymbol(rawSymbol, timeframe, rawRange);
      res.json({
        symbol: rawSymbol,
        timeframe,
        source: data.source,
        candles: data.candles,
        instrument: resolveInstrument(rawSymbol, data.meta),
      });
    } catch {
      res.status(500).json({ error: 'Unable to fetch historical candles.' });
    }
  });

  // Historical Date-Range endpoint for Blind Replay Playground
  app.get('/api/market/history', async (req, res) => {
    const rawSymbol = typeof req.query.symbol === 'string' ? req.query.symbol.trim().toUpperCase() : 'RELIANCE.NS';
    const rawInterval = typeof req.query.interval === 'string' ? req.query.interval.trim() : '15m';
    const rawFrom = typeof req.query.from === 'string' ? req.query.from.trim() : '';
    const rawTo = typeof req.query.to === 'string' ? req.query.to.trim() : '';

    if (!isAllowedMarketSymbol(rawSymbol)) {
      res.status(400).json({ error: 'Unsupported market symbol requested.' });
      return;
    }
    if (!['5m', '15m', '1h', '1d'].includes(rawInterval)) {
      res.status(400).json({ error: 'History replay supports 5m, 15m, 1h, or 1d intervals.' });
      return;
    }
    if (!isValidIsoDate(rawFrom) || !isValidIsoDate(rawTo)) {
      res.status(400).json({ error: 'Provide valid YYYY-MM-DD from and to dates.' });
      return;
    }

    const fromSec = Math.floor(new Date(`${rawFrom}T00:00:00Z`).getTime() / 1000);
    const toSec = Math.floor(new Date(`${rawTo}T23:59:59Z`).getTime() / 1000);
    if (fromSec >= toSec) {
      res.status(400).json({ error: 'Start date must be earlier than end date.' });
      return;
    }
    if (toSec - fromSec > 366 * 86400) {
      res.status(400).json({ error: 'Maximum date range span is 365 days.' });
      return;
    }

    const timeframe = rawInterval as Timeframe;
    const cacheKey = `${rawSymbol}:${timeframe}:${rawFrom}:${rawTo}`;
    const cached = historyCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      res.json({
        symbol: rawSymbol,
        timeframe,
        from: rawFrom,
        to: rawTo,
        source: cached.data.source,
        note: cached.data.note,
        candles: cached.data.candles,
        instrument: NSE_SYMBOL_MAP[rawSymbol],
      });
      return;
    }

    try {
      const cfg = ALLOWED_INTERVALS[timeframe];
      const liveCandles = await fetchYahooHistoryRange(rawSymbol, cfg.yahooInterval, fromSec, toSec);
      const payload = liveCandles
        ? {
            candles: liveCandles,
            source: 'live' as const,
            note: `Loaded ${liveCandles.length} verified NSE historical bars (${rawFrom} to ${rawTo}).`,
          }
        : {
            candles: generateHistoricalRangeCandles(rawSymbol, timeframe, fromSec, toSec),
            source: 'simulated' as const,
            note: `Yahoo Finance limits ${timeframe} intraday archives to recent 60 days; generated realistic NSE session bars for ${rawFrom} to ${rawTo}.`,
          };

      historyCache.set(cacheKey, { data: payload, expiresAt: Date.now() + 120_000 });
      res.json({
        symbol: rawSymbol,
        timeframe,
        from: rawFrom,
        to: rawTo,
        source: payload.source,
        note: payload.note,
        candles: payload.candles,
        instrument: NSE_SYMBOL_MAP[rawSymbol],
      });
    } catch {
      res.status(500).json({ error: 'Unable to load historical NSE date range.' });
    }
  });

  // Live & Historical Market News endpoint (SSRF-safe hardcoded Google News IN RSS)
  app.get('/api/market/news', async (req, res) => {
    const rawSymbol = typeof req.query.symbol === 'string' ? req.query.symbol.trim().toUpperCase() : 'RELIANCE.NS';
    const rawFrom = typeof req.query.from === 'string' ? req.query.from.trim() : '';
    const rawTo = typeof req.query.to === 'string' ? req.query.to.trim() : '';

    if (!isAllowedMarketSymbol(rawSymbol)) {
      res.status(400).json({ error: 'Unsupported market symbol requested.' });
      return;
    }

    const useDateFilter = Boolean(rawFrom && rawTo);
    if (useDateFilter && (!isValidIsoDate(rawFrom) || !isValidIsoDate(rawTo))) {
      res.status(400).json({ error: 'Provide valid YYYY-MM-DD from and to dates for historical news.' });
      return;
    }

    const cacheKey = `${rawSymbol}:${rawFrom}:${rawTo}`;
    const cached = newsCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      res.json({
        symbol: rawSymbol,
        from: rawFrom || null,
        to: rawTo || null,
        source: cached.data.source,
        items: cached.data.items,
      });
      return;
    }

    try {
      const inst = resolveInstrument(rawSymbol);
      const assetClass = inst.assetClass ?? inferAssetClass(rawSymbol);
      const baseQuery =
        assetClass === 'commodity'
          ? `${inst.shortName} futures price market`
          : assetClass === 'forex'
            ? `${inst.shortName} forex exchange rate`
            : assetClass === 'crypto'
              ? `${inst.shortName} price market`
              : inst.isIndex
                ? `${inst.shortName} India stock market`
                : `${inst.name} NSE share price`;
      const fullQuery = useDateFilter
        ? `${baseQuery} after:${rawFrom} before:${rawTo}`
        : `${baseQuery}`;

      const rssUrl = `https://news.google.com/rss/search?q=${encodeURIComponent(fullQuery)}&hl=en-IN&gl=IN&ceid=IN:en`;
      const response = await fetch(rssUrl, {
        headers: {
          'User-Agent': 'Mozilla/5.0',
          Accept: 'application/rss+xml, application/xml, text/xml, */*',
        },
        signal: AbortSignal.timeout(7000),
      });

      if (!response.ok) {
        newsCache.set(cacheKey, { data: { items: [], source: 'empty', query: fullQuery }, expiresAt: Date.now() + 60_000 });
        res.json({ symbol: rawSymbol, from: rawFrom || null, to: rawTo || null, source: 'empty', items: [] });
        return;
      }

      const xml = await response.text();
      const decodeXml = (s: string) =>
        s
          .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
          .replace(/&amp;/g, '&')
          .replace(/&lt;/g, '<')
          .replace(/&gt;/g, '>')
          .replace(/&quot;/g, '"')
          .replace(/&#39;|&apos;/g, "'")
          .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)))
          .replace(/&#(\d+);/g, (_, dec: string) => String.fromCharCode(parseInt(dec, 10)))
          .trim();

      const itemMatches = xml.match(/<item>[\s\S]*?<\/item>/g) ?? [];
      const seenTitles = new Set<string>();
      const items: MarketNewsItem[] = [];

      for (const block of itemMatches) {
        const rawTitle = block.match(/<title>([\s\S]*?)<\/title>/)?.[1] ?? '';
        const rawLink = block.match(/<link>([\s\S]*?)<\/link>/)?.[1] ?? '';
        const rawPub = block.match(/<pubDate>([\s\S]*?)<\/pubDate>/)?.[1] ?? '';
        const rawSource = block.match(/<source[^>]*>([\s\S]*?)<\/source>/)?.[1] ?? '';

        let title = decodeXml(rawTitle);
        const source = decodeXml(rawSource) || 'Market Wire';
        if (source && title.endsWith(` - ${source}`)) {
          title = title.slice(0, -(source.length + 3)).trim();
        }

        if (!title || isNoiseHeadline(title)) continue;
        const normKey = title.toLowerCase().slice(0, 56);
        if (seenTitles.has(normKey)) continue;
        seenTitles.add(normKey);

        const link = decodeXml(rawLink);
        let safeUrl = '';
        try {
          const u = new URL(link);
          if (u.protocol === 'https:' || u.protocol === 'http:') {
            safeUrl = u.toString();
          }
        } catch {
          safeUrl = '';
        }

        const pubMs = Date.parse(decodeXml(rawPub));
        const publishedAt = Number.isFinite(pubMs) ? Math.floor(pubMs / 1000) : Math.floor(Date.now() / 1000);

        const id = `news_${hashString(`${rawSymbol}-${publishedAt}-${normKey}`)}`;
        items.push(
          classifyNewsHeadline({
            id,
            symbol: rawSymbol,
            title,
            source,
            url: safeUrl,
            publishedAt,
          })
        );
      }

      items.sort((a, b) => b.publishedAt - a.publishedAt);
      const topItems = items.slice(0, 35);
      const sourceLabel = topItems.length > 0 ? 'live' : 'empty';
      newsCache.set(cacheKey, {
        data: { items: topItems, source: sourceLabel, query: fullQuery },
        expiresAt: Date.now() + 300_000,
      });

      res.json({
        symbol: rawSymbol,
        from: rawFrom || null,
        to: rawTo || null,
        source: sourceLabel,
        items: topItems,
      });
    } catch {
      res.json({
        symbol: rawSymbol,
        from: rawFrom || null,
        to: rawTo || null,
        source: 'empty',
        items: [],
      });
    }
  });

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const port = Number(process.env.PORT) || 3000;
  app.listen(port, '0.0.0.0', () => {
    console.log(`NiftyPulse Desk running on http://localhost:${port}`);

    // SSRF-safe Render Free-Tier Keep-Alive Self-Ping (production only)
    const targetUrl = isProd ? getSafeKeepAliveTarget() : null;
    if (targetUrl) {
      const envInterval = Number(process.env.KEEP_ALIVE_INTERVAL_MS);
      keepAliveIntervalMs =
        Number.isFinite(envInterval) && envInterval >= 300_000 && envInterval <= 840_000
          ? envInterval
          : 780_000; // 13 minutes (Render free tier sleeps after 15 min idle)
      keepAliveEnabled = true;

      setInterval(() => {
        fetch(targetUrl, {
          headers: { 'User-Agent': 'NiftyPulse-KeepAlive/1.0' },
          signal: AbortSignal.timeout(5000),
        })
          .then((r) => {
            if (r.ok) lastSelfPingAt = Date.now();
          })
          .catch(() => {
            // Silent retry on next interval
          });
      }, keepAliveIntervalMs).unref();
    }
  });
}

startServer();
