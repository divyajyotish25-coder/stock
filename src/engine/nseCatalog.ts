import type { NseInstrument, StrategyKey } from '../types/market.ts';

export const NSE_INSTRUMENTS: NseInstrument[] = [
  {
    symbol: '^NSEI',
    shortName: 'NIFTY 50',
    name: 'NIFTY 50 Index',
    sector: 'Benchmark Index',
    isIndex: true,
    tickSize: 0.05,
    basePrice: 24680,
    typicalVolPct: 0.85,
    beginnerNote: 'India’s top 50 NSE companies. High liquidity and cleaner technical trends for intraday ORB & VWAP setups.',
  },
  {
    symbol: '^NSEBANK',
    shortName: 'BANK NIFTY',
    name: 'NIFTY Bank Index',
    sector: 'Banking Index',
    isIndex: true,
    tickSize: 0.05,
    basePrice: 52450,
    typicalVolPct: 1.25,
    beginnerNote: 'Top 12 Indian banks. Higher volatility—requires stricter ATR stop-losses and smaller position sizing.',
  },
  {
    symbol: 'RELIANCE.NS',
    shortName: 'RELIANCE',
    name: 'Reliance Industries',
    sector: 'Energy & Telecom',
    isIndex: false,
    tickSize: 0.05,
    basePrice: 1295,
    typicalVolPct: 1.35,
    beginnerNote: 'Highest NIFTY weightage stock. Respects VWAP and SuperTrend levels reliably during active sessions.',
  },
  {
    symbol: 'TCS.NS',
    shortName: 'TCS',
    name: 'Tata Consultancy Services',
    sector: 'IT Services',
    isIndex: false,
    tickSize: 0.05,
    basePrice: 4185,
    typicalVolPct: 1.15,
    beginnerNote: 'Defensive large-cap IT leader with lower gap risk—good for beginner swing and intraday trend setups.',
  },
  {
    symbol: 'HDFCBANK.NS',
    shortName: 'HDFCBANK',
    name: 'HDFC Bank Ltd',
    sector: 'Private Banking',
    isIndex: false,
    tickSize: 0.05,
    basePrice: 1768,
    typicalVolPct: 1.2,
    beginnerNote: 'Institutional heavyweight. Strong volume confirmation around CPR pivot levels and 200 EMA.',
  },
  {
    symbol: 'ICICIBANK.NS',
    shortName: 'ICICIBANK',
    name: 'ICICI Bank Ltd',
    sector: 'Private Banking',
    isIndex: false,
    tickSize: 0.05,
    basePrice: 1312,
    typicalVolPct: 1.25,
    beginnerNote: 'Consistent trending behavior in Indian banking rallies; pairs well with EMA 9/21 crossovers.',
  },
  {
    symbol: 'INFY.NS',
    shortName: 'INFY',
    name: 'Infosys Ltd',
    sector: 'IT Services',
    isIndex: false,
    tickSize: 0.05,
    basePrice: 1924,
    typicalVolPct: 1.3,
    beginnerNote: 'Liquid IT bellwether that reacts cleanly to Bollinger Band squeezes and RSI mean reversion.',
  },
  {
    symbol: 'SBIN.NS',
    shortName: 'SBIN',
    name: 'State Bank of India',
    sector: 'PSU Banking',
    isIndex: false,
    tickSize: 0.05,
    basePrice: 842,
    typicalVolPct: 1.65,
    beginnerNote: 'High-volume PSU bank stock popular for NSE intraday breakouts; watch RVOL spikes.',
  },
  {
    symbol: 'TATAMOTORS.NS',
    shortName: 'TATAMOTORS',
    name: 'Tata Motors Ltd',
    sector: 'Automobiles',
    isIndex: false,
    tickSize: 0.05,
    basePrice: 792,
    typicalVolPct: 1.95,
    beginnerNote: 'High-beta momentum favorite. Offers strong intraday swings when aligned with SuperTrend & MACD.',
  },
  {
    symbol: 'BHARTIARTL.NS',
    shortName: 'BHARTIARTL',
    name: 'Bharti Airtel Ltd',
    sector: 'Telecom',
    isIndex: false,
    tickSize: 0.05,
    basePrice: 1648,
    typicalVolPct: 1.25,
    beginnerNote: 'Steady institutional accumulation trends; ideal for swing CNC and trailing stop-loss strategies.',
  },
  {
    symbol: 'BAJFINANCE.NS',
    shortName: 'BAJFINANCE',
    name: 'Bajaj Finance Ltd',
    sector: 'NBFC / Finance',
    isIndex: false,
    tickSize: 0.05,
    basePrice: 7140,
    typicalVolPct: 1.75,
    beginnerNote: 'Sharp directional moves after Opening Range Breakouts; always pair with dynamic ATR stops.',
  },
  {
    symbol: 'ITC.NS',
    shortName: 'ITC',
    name: 'ITC Limited',
    sector: 'FMCG',
    isIndex: false,
    tickSize: 0.05,
    basePrice: 472,
    typicalVolPct: 0.95,
    beginnerNote: 'Low-volatility defensive stock—excellent for beginners practicing order sizing and risk discipline.',
  },
];

export const NSE_SYMBOL_MAP: Record<string, NseInstrument> = Object.fromEntries(
  NSE_INSTRUMENTS.map((item) => [item.symbol, item])
);

export const STRATEGY_META: Record<
  StrategyKey,
  {
    label: string;
    shortLabel: string;
    category: 'Intraday' | 'Trend' | 'Momentum' | 'Levels';
    beginnerExplainer: string;
    bestFor: string;
  }
> = {
  orb: {
    label: 'Opening Range Breakout (ORB)',
    shortLabel: 'ORB',
    category: 'Intraday',
    beginnerExplainer:
      'Marks the high and low of the opening 15-minute NSE range (9:15–9:30 AM). A breakout with volume signals institutional direction for the day.',
    bestFor: 'NSE Intraday morning momentum (9:30–11:30 AM IST)',
  },
  vwap: {
    label: 'VWAP Institutional Pullback',
    shortLabel: 'VWAP',
    category: 'Intraday',
    beginnerExplainer:
      'Volume Weighted Average Price is the benchmark used by Indian mutual funds & FIIs. Buying above VWAP and selling below avoids fighting big money.',
    bestFor: 'Intraday trend continuation and pullback entries',
  },
  supertrend: {
    label: 'SuperTrend (10, 3)',
    shortLabel: 'SuperTrend',
    category: 'Trend',
    beginnerExplainer:
      'One of India’s most popular NSE trend indicators. Uses Average True Range (ATR) to flip green in uptrends and red in downtrends, doubling as a trailing stop.',
    bestFor: 'Riding strong directional Nifty & large-cap moves',
  },
  emaCross: {
    label: 'EMA 9 / 21 Crossover + 200 Filter',
    shortLabel: 'EMA 9/21',
    category: 'Trend',
    beginnerExplainer:
      'Fast 9-period EMA crossing above 21-period EMA signals bullish momentum. The 200 EMA acts as a master trend filter to avoid false counter-trend trades.',
    bestFor: 'Both Intraday (5m/15m) and Swing Delivery (1h/1D)',
  },
  rsi: {
    label: 'RSI (14) Momentum & Mean Reversion',
    shortLabel: 'RSI 14',
    category: 'Momentum',
    beginnerExplainer:
      'Measures buying/selling speed on a 0–100 scale. Avoids buying when overbought (>72) and spots oversold rebounds (<32) or bullish 55–68 momentum zones.',
    bestFor: 'Preventing chasing tops & catching oversold pullbacks',
  },
  macd: {
    label: 'MACD (12, 26, 9) Histogram',
    shortLabel: 'MACD',
    category: 'Momentum',
    beginnerExplainer:
      'Tracks acceleration of trend momentum. Rising histogram bars above the signal line confirm buyers are gaining control before entering.',
    bestFor: 'Confirming breakouts and swing reversals',
  },
  bollinger: {
    label: 'Bollinger Bands Squeeze Breakout',
    shortLabel: 'Bollinger',
    category: 'Momentum',
    beginnerExplainer:
      'When bands narrow (low volatility squeeze), a sharp expansion usually follows. Detects volatility breakouts while filtering exhausted extremes.',
    bestFor: 'Catching explosive moves after quiet consolidation',
  },
  cpr: {
    label: 'CPR (Central Pivot Range)',
    shortLabel: 'CPR Pivots',
    category: 'Levels',
    beginnerExplainer:
      'Calculated from prior session High/Low/Close (Pivot, BC, TC, R1, S1). Narrow CPR days in Nifty often produce strong trending sessions.',
    bestFor: 'Key intraday support, resistance, and breakout targets',
  },
};
