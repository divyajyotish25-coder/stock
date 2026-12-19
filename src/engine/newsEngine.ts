import type {
  MarketNewsItem,
  NewsCategory,
  NewsSentiment,
  NewsTriggerSummary,
  OrderSide,
} from '../types/market.ts';

interface KeywordRule {
  pattern: RegExp;
  weight: number;
  tag: string;
  highImpact?: boolean;
  category?: NewsCategory;
}

const BULLISH_RULES: KeywordRule[] = [
  { pattern: /\b(beat[s]?|surges?|soars?|rall(?:y|ies)|jumps?|spikes?|recovers?|rebounds?|breakout)\b/i, weight: 28, tag: 'rally', category: 'Market Move' },
  { pattern: /\b(profit (?:jumps?|rises?|grows?|up|surges?)|net profit|record profit|strong (?:q[1-4]|results|earnings|quarter)|guidance raised)\b/i, weight: 40, tag: 'earnings beat', highImpact: true, category: 'Earnings' },
  { pattern: /\b(wins? (?:order|contract|deal|bid)|bags? (?:order|contract|deal)|secures? (?:order|deal)|approves?|launch(?:es|ed)?|expansion|partnership|joint venture)\b/i, weight: 32, tag: 'order/deal', highImpact: true, category: 'Order / Deal' },
  { pattern: /\b(promoters? buy|stake buy|buys? .* shares|bulk deal|block deal.*buy|buyback|bonus issue|dividend)\b/i, weight: 34, tag: 'buying/capital', highImpact: true, category: 'Promoter / Block' },
  { pattern: /\b(upgrade[ds]?|outperform|overweight|target raised|upside|buy rating|top pick|bullish)\b/i, weight: 28, tag: 'broker upgrade', category: 'Broker Rating' },
  { pattern: /\b(all-time high|52-week high|record high|revenue up|margin expands?|debt reduced|clearance|relief)\b/i, weight: 24, tag: 'positive catalyst', category: 'Market Move' },
  { pattern: /\b(rbi rate cut|fii buying|inflow|stimulus|gdp growth)\b/i, weight: 22, tag: 'macro tailwind', category: 'Macro / Sector' },
];

const BEARISH_RULES: KeywordRule[] = [
  { pattern: /\b(plunges?|crashes?|tanks?|slumps?|tumbles?|falls?|drops?|slips?|sinks?|sell-?off|wiped out|bleeds?)\b/i, weight: -28, tag: 'sell-off', category: 'Market Move' },
  { pattern: /\b(profit (?:falls?|drops?|slumps?|down|declines?)|net loss|misses? estimates?|weak (?:q[1-4]|results|earnings|quarter)|guidance cut|revenue drops?)\b/i, weight: -40, tag: 'earnings miss', highImpact: true, category: 'Earnings' },
  { pattern: /\b(penalty|fined?|sebi|probe|investigation|fraud|lawsuit|default|raid|notice|tax demand|ban|suspended|regulatory)\b/i, weight: -42, tag: 'regulatory risk', highImpact: true, category: 'Regulatory' },
  { pattern: /\b(downgrade[ds]?|underperform|underweight|sell rating|target cut|downside|bearish|overhang)\b/i, weight: -28, tag: 'broker downgrade', category: 'Broker Rating' },
  { pattern: /\b(promoters? sell|stake sale|offloads?|dumps?|exits?|margin squeeze|debt concern|resigns?|ceo exits?|delay)\b/i, weight: -32, tag: 'selling/exit', highImpact: true, category: 'Promoter / Block' },
  { pattern: /\b(52-week low|record low|all-time low|warning|outflow|fii selling|rate hike|inflation spike)\b/i, weight: -24, tag: 'negative catalyst', category: 'Macro / Sector' },
];

const NOISE_TITLE_PATTERNS = [
  /live nse:\s*[a-z0-9&-]+\s*stock price\s*&?\s*chart/i,
  /stock price,\s*news,\s*quote\s*&\s*history/i,
  /share price,\s*stock price today\s*-\s*nse\/bse live/i,
  /share price today\s*-\s*live updates/i,
];

export function isNoiseHeadline(title: string): boolean {
  const clean = title.trim();
  if (clean.length < 18) return true;
  return NOISE_TITLE_PATTERNS.some((re) => re.test(clean));
}

function detectCategory(title: string, matchedCategory?: NewsCategory): NewsCategory {
  if (/\b(dividend|buyback|bonus|split)\b/i.test(title)) return 'Dividend / Buyback';
  if (/\b(q[1-4]|earnings|results|net profit|revenue|ebitda|margin)\b/i.test(title)) return 'Earnings';
  if (/\b(sebi|rbi|penalty|fine|probe|court|tax|notice|raid|lawsuit|regulatory)\b/i.test(title)) return 'Regulatory';
  if (/\b(order|contract|deal|tender|acquisition|merger|joint venture|launch)\b/i.test(title)) return 'Order / Deal';
  if (/\b(promoter|stake|block deal|bulk deal|fii|dii)\b/i.test(title)) return 'Promoter / Block';
  if (/\b(goldman|motilal|morgan|jp morgan|jefferies|clsa|nomura|brokerage|target|rating|upgrade|downgrade|upside)\b/i.test(title)) {
    return 'Broker Rating';
  }
  if (/\b(nifty|sensex|fed|gdp|inflation|rupee|crude|tariff|budget)\b/i.test(title)) return 'Macro / Sector';
  return matchedCategory ?? 'Market Move';
}

export function classifyNewsHeadline(params: {
  id: string;
  symbol: string;
  title: string;
  source: string;
  url: string;
  publishedAt: number;
}): MarketNewsItem {
  const { id, symbol, title, source, url, publishedAt } = params;
  let score = 0;
  let highImpact = false;
  let matchedCategory: NewsCategory | undefined;
  const matchedKeywords: string[] = [];

  for (const rule of BULLISH_RULES) {
    if (rule.pattern.test(title)) {
      score += rule.weight;
      matchedKeywords.push(rule.tag);
      if (rule.highImpact) highImpact = true;
      if (!matchedCategory && rule.category) matchedCategory = rule.category;
    }
  }

  for (const rule of BEARISH_RULES) {
    if (rule.pattern.test(title)) {
      score += rule.weight;
      matchedKeywords.push(rule.tag);
      if (rule.highImpact) highImpact = true;
      if (!matchedCategory && rule.category) matchedCategory = rule.category;
    }
  }

  // Handle mixed headlines (e.g., "drops 21%, but Motilal sees 18% upside") honestly
  const clampedScore = Math.max(-100, Math.min(100, Math.round(score)));
  const sentiment: NewsSentiment =
    clampedScore >= 18 ? 'BULLISH' : clampedScore <= -18 ? 'BEARISH' : 'NEUTRAL';
  const impact: 'HIGH' | 'MEDIUM' | 'LOW' =
    highImpact || Math.abs(clampedScore) >= 40
      ? 'HIGH'
      : Math.abs(clampedScore) >= 20
        ? 'MEDIUM'
        : 'LOW';

  return {
    id,
    symbol,
    title: title.trim(),
    source: source.trim() || 'Market Wire',
    url,
    publishedAt,
    sentiment,
    score: clampedScore,
    impact,
    category: detectCategory(title, matchedCategory),
    matchedKeywords: Array.from(new Set(matchedKeywords)).slice(0, 4),
  };
}

/**
 * Evaluates active news catalyst triggers strictly UP TO `asOfUnixSec` (zero look-ahead bias!).
 * Recent headlines inside `lookbackHours` (default 96h) are time-decayed so fresh triggers matter most.
 */
export function evaluateNewsCatalyst(
  news: MarketNewsItem[],
  asOfUnixSec: number,
  lookbackHours = 96
): NewsTriggerSummary {
  const windowSec = lookbackHours * 3600;
  // STRICT zero-look-ahead filter: never allow future headlines published after `asOfUnixSec`
  const visible = news
    .filter((item) => item.publishedAt <= asOfUnixSec)
    .sort((a, b) => b.publishedAt - a.publishedAt);

  const recent = visible.filter((item) => asOfUnixSec - item.publishedAt <= windowSec);

  if (recent.length === 0) {
    return {
      score: 0,
      sentiment: 'NEUTRAL',
      highImpact: false,
      vetoSide: null,
      triggerCount: 0,
      headline: visible[0]?.title ?? null,
      activeItems: visible.slice(0, 12),
      plainSummary:
        visible.length > 0
          ? 'No fresh news triggers in the active window; older headlines tracked for context.'
          : 'No published headlines available up to this timestamp yet.',
    };
  }

  let weightSum = 0;
  let scoreSum = 0;
  let highImpactBearish = false;
  let highImpactBullish = false;

  for (const item of recent) {
    const ageHours = Math.max(0, (asOfUnixSec - item.publishedAt) / 3600);
    // Exponential time decay: very fresh news (<24h) has strongest influence
    const recencyWeight = Math.exp(-ageHours / (lookbackHours * 0.55));
    const impactMult = item.impact === 'HIGH' ? 1.55 : item.impact === 'MEDIUM' ? 1.1 : 0.7;
    const w = recencyWeight * impactMult;

    weightSum += w;
    scoreSum += item.score * w;

    if (item.impact === 'HIGH' && ageHours <= 48) {
      if (item.score <= -35) highImpactBearish = true;
      if (item.score >= 35) highImpactBullish = true;
    }
  }

  const netScore = weightSum > 0 ? Math.max(-100, Math.min(100, Math.round(scoreSum / weightSum))) : 0;
  const sentiment: NewsSentiment =
    netScore >= 18 ? 'BULLISH' : netScore <= -18 ? 'BEARISH' : 'NEUTRAL';
  const highImpact = highImpactBearish || highImpactBullish || Math.abs(netScore) >= 42;

  // Veto trading *against* a severe fresh news shock
  let vetoSide: OrderSide | null = null;
  if (highImpactBearish && !highImpactBullish && netScore <= -26) {
    vetoSide = 'BUY';
  } else if (highImpactBullish && !highImpactBearish && netScore >= 26) {
    vetoSide = 'SELL';
  }

  const leadItem =
    recent.find((i) => i.impact === 'HIGH' && i.sentiment !== 'NEUTRAL') ?? recent[0];

  const plainSummary = vetoSide === 'BUY'
    ? `Bearish shock news vetoing BUY entries: "${leadItem.title.slice(0, 72)}"`
    : vetoSide === 'SELL'
      ? `Bullish catalyst vetoing short SELL entries: "${leadItem.title.slice(0, 72)}"`
      : sentiment === 'BULLISH'
        ? `Bullish news tailwind (${netScore > 0 ? '+' : ''}${netScore}) from ${recent.length} recent ${recent.length === 1 ? 'headline' : 'headlines'}.`
        : sentiment === 'BEARISH'
          ? `Bearish news pressure (${netScore}) from ${recent.length} recent ${recent.length === 1 ? 'headline' : 'headlines'}.`
          : `Mixed/neutral news flow across ${recent.length} recent ${recent.length === 1 ? 'headline' : 'headlines'}.`;

  return {
    score: netScore,
    sentiment,
    highImpact,
    vetoSide,
    triggerCount: recent.length,
    headline: leadItem?.title ?? null,
    activeItems: visible.slice(0, 12),
    plainSummary,
  };
}
