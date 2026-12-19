export type Timeframe = '1m' | '5m' | '15m' | '1h' | '1d';
export type TradingMode = 'intraday' | 'swing' | 'scalping';
export type ProductType = 'MIS' | 'CNC';
export type OrderSide = 'BUY' | 'SELL';
export type MarketRegime = 'trending' | 'ranging' | 'volatile';

export type StrategyKey =
  | 'orb'
  | 'vwap'
  | 'supertrend'
  | 'emaCross'
  | 'rsi'
  | 'macd'
  | 'bollinger'
  | 'cpr';

export type AssetClass = 'nse' | 'commodity' | 'forex' | 'crypto';
export type QuoteCurrency = 'INR' | 'USD' | 'JPY';
export type BrokerageMode = 'discount_mis' | 'zero_brokerage';

export interface NseInstrument {
  symbol: string;
  shortName: string;
  name: string;
  sector: string;
  isIndex: boolean;
  assetClass?: AssetClass;
  currency?: QuoteCurrency;
  decimals?: number;
  tickSize: number;
  basePrice: number;
  typicalVolPct: number;
  beginnerNote: string;
}

export interface Candle {
  time: number; // Unix timestamp in seconds (lightweight-charts format)
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface LiveQuote {
  symbol: string;
  shortName: string;
  name: string;
  sector: string;
  assetClass?: AssetClass;
  currency?: QuoteCurrency;
  decimals?: number;
  price: number;
  previousClose: number;
  change: number;
  changePct: number;
  dayHigh: number;
  dayLow: number;
  volume: number;
  source: 'live' | 'simulated';
  updatedAt: number;
}

export interface CprLevels {
  pivot: number;
  bc: number;
  tc: number;
  r1: number;
  r2: number;
  s1: number;
  s2: number;
  isNarrow: boolean;
}

export interface OrbRange {
  high: number;
  low: number;
  startTime: number;
  endTime: number;
}

export interface IndicatorBundle {
  ema9: (number | null)[];
  ema21: (number | null)[];
  ema200: (number | null)[];
  vwap: (number | null)[];
  supertrend: (number | null)[];
  supertrendDir: (1 | -1 | null)[];
  rsi14: (number | null)[];
  macdLine: (number | null)[];
  macdSignal: (number | null)[];
  macdHist: (number | null)[];
  bbUpper: (number | null)[];
  bbMiddle: (number | null)[];
  bbLower: (number | null)[];
  atr14: (number | null)[];
  adx14: (number | null)[];
  rvol: (number | null)[];
  cpr: CprLevels | null;
  orb: OrbRange | null;
}

export interface ChartOverlays {
  ema921: boolean;
  ema200: boolean;
  vwap: boolean;
  supertrend: boolean;
  bollinger: boolean;
  cpr: boolean;
  orb: boolean;
  volume: boolean;
  signals: boolean;
}

export type StrategyWeights = Record<StrategyKey, number>;
export type StrategyEnabledMap = Record<StrategyKey, boolean>;

export interface StrategySignalDetail {
  key: StrategyKey;
  label: string;
  vote: -1 | 0 | 1;
  weight: number;
  reason: string;
}

export interface EnsembleDecision {
  action: 'BUY' | 'SELL' | 'HOLD';
  confidence: number; // 0 to 100
  score: number; // -100 to +100
  regime: MarketRegime;
  primaryStrategy: StrategyKey;
  activeSignals: StrategyKey[];
  details: StrategySignalDetail[];
  vetoReason: string | null;
  plainSummary: string;
  newsImpact?: number; // -15 to +15 confidence adjustment from news catalyst
  newsSummary?: string | null;
}

export interface RiskConfig {
  tradingMode: TradingMode;
  productType: ProductType;
  riskPerTradePct: number; // e.g., 1.0%
  stopLossAtrMult: number; // e.g., 1.5x ATR
  takeProfitRr: number; // e.g., 2.0 (1:2 Risk-Reward)
  minConfidence: number; // e.g., 60
  enablePartialBooking: boolean; // Book 50% at 1:1.2 R:R and move SL to breakeven
  enableTrailingSl: boolean; // Trail SL as price moves in favor
  trailingAtrMult: number; // e.g., 1.2x ATR
  maxDailyLossPct: number; // e.g., 2.5% circuit breaker
  maxOpenPositions: number; // e.g., 3
  consecutiveLossLimit: number; // e.g., 3 losses triggers cooldown
  requireTrendAlignment: boolean; // Filter counter-trend entries using 200 EMA
  requireVolumeConfirmation: boolean; // Require RVOL >= 1.1
  autoSquareOffMis: boolean; // Enforce 3:15 PM IST square-off for MIS
  slippageBps: number; // Realistic execution slippage in basis points (e.g., 4 bps = 0.04%)
  brokerageMode?: BrokerageMode; // 'discount_mis' (₹20/order) vs 'zero_brokerage' (₹0 brok, taxes still apply)
}

export interface OpenPosition {
  id: string;
  symbol: string;
  shortName: string;
  name: string;
  side: OrderSide;
  productType: ProductType;
  quantity: number;
  initialQuantity: number;
  entryPrice: number;
  currentPrice: number;
  stopLoss: number;
  targetPrice: number;
  partialTargetPrice: number;
  partialBooked: boolean;
  trailingActive: boolean;
  highWaterMark: number;
  entryTime: number;
  primaryStrategy: StrategyKey;
  signals: StrategyKey[];
  regime: MarketRegime;
  confidence: number;
  entryCharges: number;
}

export interface IndianChargeBreakdown {
  turnover: number;
  brokerage: number;
  stt: number;
  exchangeTxn: number;
  sebiCharges: number;
  stampDuty: number;
  gst: number;
  totalCharges: number;
  breakevenPoints: number;
}

export interface TradeRecord {
  id: string;
  ownerId: string;
  symbol: string;
  name: string;
  side: OrderSide;
  productType: ProductType;
  quantity: number;
  entryPrice: number;
  exitPrice: number;
  grossPnl: number;
  charges: number;
  netPnl: number;
  exitReason: string;
  primaryStrategy: StrategyKey;
  signals: StrategyKey[];
  regime: MarketRegime;
  confidence: number;
  entryTime: number;
  exitTime: number;
  status: 'closed';
}

export interface BotLogEntry {
  id: string;
  time: number;
  module: 'SCOUT' | 'NEWS' | 'SIGNAL' | 'VOLUME' | 'RISK' | 'EXECUTION' | 'TRAINER';
  severity: 'info' | 'success' | 'warning' | 'danger';
  message: string;
  symbol?: string;
}

export interface StrategyAttribution {
  key: StrategyKey;
  label: string;
  trades: number;
  winRate: number;
  netPnl: number;
  oldWeight: number;
  newWeight: number;
  delta: number;
}

export interface BacktestMetrics {
  totalTrades: number;
  wins: number;
  losses: number;
  winRate: number;
  netPnl: number;
  grossProfit: number;
  grossLoss: number;
  totalCharges: number;
  profitFactor: number;
  maxDrawdownPct: number;
  expectancy: number;
}

export interface TrainingResult {
  id: string;
  trainedAt: number;
  symbol: string;
  timeframe: Timeframe;
  candlesAnalyzed: number;
  historyTradesAnalyzed: number;
  baseline: BacktestMetrics;
  optimized: BacktestMetrics;
  recommendedWeights: StrategyWeights;
  recommendedStopLossAtrMult: number;
  recommendedTakeProfitRr: number;
  recommendedMinConfidence: number;
  attributions: StrategyAttribution[];
  equityCurve: { index: number; baselineEquity: number; optimizedEquity: number }[];
  summaryNotes: string[];
}

export type NewsSentiment = 'BULLISH' | 'BEARISH' | 'NEUTRAL';
export type NewsCategory =
  | 'Earnings'
  | 'Order / Deal'
  | 'Promoter / Block'
  | 'Broker Rating'
  | 'Regulatory'
  | 'Dividend / Buyback'
  | 'Market Move'
  | 'Macro / Sector';

export interface MarketNewsItem {
  id: string;
  symbol: string;
  title: string;
  source: string;
  url: string;
  publishedAt: number; // Unix seconds
  sentiment: NewsSentiment;
  score: number; // -100 to +100
  impact: 'HIGH' | 'MEDIUM' | 'LOW';
  category: NewsCategory;
  matchedKeywords: string[];
}

export interface NewsTriggerSummary {
  score: number; // -100 to +100 weighted recent sentiment
  sentiment: NewsSentiment;
  highImpact: boolean;
  vetoSide: OrderSide | null; // Blocks BUY on major bearish shock or SELL on major bullish surge
  triggerCount: number;
  headline: string | null;
  activeItems: MarketNewsItem[]; // Strictly published <= current bar timestamp
  plainSummary: string;
}

