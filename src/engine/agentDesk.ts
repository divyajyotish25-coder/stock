import type {
  Candle,
  EnsembleDecision,
  IndicatorBundle,
  NewsTriggerSummary,
  OpenPosition,
  RiskConfig,
} from '../types/market';

export type AgentStatus = 'ACTIVE' | 'BULLISH' | 'BEARISH' | 'VETO' | 'STANDBY' | 'LEARNING';

export interface BotAgentState {
  id:
    | 'chief'
    | 'scout'
    | 'news'
    | 'regime'
    | 'signal'
    | 'volume'
    | 'risk'
    | 'sniper'
    | 'trainer';
  name: string;
  role: string;
  status: AgentStatus;
  metric: string;
  summary: string;
}

/**
 * Computes the real-time state of all 8 collaborating NSE trading agents strictly from
 * currently visible candles (zero look-ahead) and active portfolio/risk state.
 */
export function evaluateMultiAgentDesk(params: {
  symbolShort: string;
  candles: Candle[];
  indicators: IndicatorBundle | null;
  decision: EnsembleDecision | null;
  risk: RiskConfig;
  openPositions: OpenPosition[];
  botRunning: boolean;
  dailyLossTripped: boolean;
  cooldownActive: boolean;
  savedTradesCount: number;
  selfTrainCycles: number;
  isTraining: boolean;
  newsTrigger?: NewsTriggerSummary | null;
}): BotAgentState[] {
  const {
    symbolShort,
    candles,
    indicators,
    decision,
    risk,
    openPositions,
    botRunning,
    dailyLossTripped,
    cooldownActive,
    savedTradesCount,
    selfTrainCycles,
    isTraining,
    newsTrigger,
  } = params;

  const lastIdx = candles.length - 1;
  const lastCandle = lastIdx >= 0 ? candles[lastIdx] : null;
  const adx = indicators && lastIdx >= 0 ? indicators.adx14[lastIdx] : null;
  const atr = indicators && lastIdx >= 0 ? indicators.atr14[lastIdx] : null;
  const rvol = indicators && lastIdx >= 0 ? indicators.rvol[lastIdx] : null;
  const stDir = indicators && lastIdx >= 0 ? indicators.supertrendDir[lastIdx] : null;
  const activePos = openPositions.find((p) => p.shortName === symbolShort) ?? openPositions[0] ?? null;

  const chief: BotAgentState = {
    id: 'chief',
    name: 'Chief Orchestrator',
    role: 'Desk Commander',
    status: dailyLossTripped ? 'VETO' : botRunning ? 'ACTIVE' : 'STANDBY',
    metric: `${risk.productType} · ${risk.tradingMode.toUpperCase()}`,
    summary: dailyLossTripped
      ? 'Daily loss cap hit — pausing until next NSE session.'
      : botRunning
        ? `Coordinating 9 agents on ${symbolShort} (${risk.riskPerTradePct}% risk/trade).`
        : 'Monitoring live feed; click Start Auto-Bot to auto-execute.',
  };

  const scout: BotAgentState = {
    id: 'scout',
    name: 'NSE Scout',
    role: 'Breakout & Range Scanner',
    status: lastCandle ? 'ACTIVE' : 'STANDBY',
    metric: lastCandle ? `₹${lastCandle.close.toFixed(2)}` : 'Warming up',
    summary:
      indicators?.orb && lastCandle
        ? lastCandle.close > indicators.orb.high
          ? `Breakout above ORB ₹${indicators.orb.high}`
          : lastCandle.close < indicators.orb.low
            ? `Breakdown below ORB ₹${indicators.orb.low}`
            : `Tracking ORB ₹${indicators.orb.low}–₹${indicators.orb.high}`
        : 'Scanning NSE intraday price range.',
  };

  const regimeAgent: BotAgentState = {
    id: 'regime',
    name: 'Regime Analyst',
    role: 'ADX & Volatility Filter',
    status:
      decision?.regime === 'trending'
        ? stDir === 1
          ? 'BULLISH'
          : 'BEARISH'
        : decision?.regime === 'volatile'
          ? 'VETO'
          : 'STANDBY',
    metric: `ADX ${adx !== null ? adx.toFixed(1) : '—'} · ATR ₹${atr !== null ? atr.toFixed(1) : '—'}`,
    summary: decision
      ? `Market classified as ${decision.regime.toUpperCase()} regime.`
      : 'Measuring trend strength and ATR range.',
  };

  const bullishVotes = decision ? decision.details.filter((d) => d.weight > 0 && d.vote > 0).length : 0;
  const bearishVotes = decision ? decision.details.filter((d) => d.weight > 0 && d.vote < 0).length : 0;
  const signalAgent: BotAgentState = {
    id: 'signal',
    name: 'Signal Quant',
    role: '8-Strategy Ensemble',
    status:
      decision?.action === 'BUY'
        ? 'BULLISH'
        : decision?.action === 'SELL'
          ? 'BEARISH'
          : 'STANDBY',
    metric: decision ? `${decision.confidence}% conf` : '—',
    summary: decision
      ? `${bullishVotes} Buy / ${bearishVotes} Sell votes (gate ${risk.minConfidence}%).`
      : 'Computing ORB, VWAP, SuperTrend, EMA, RSI, MACD, BB, CPR.',
  };

  const volBlocked = Boolean(decision?.vetoReason && decision.vetoReason.includes('RVOL'));
  const volumeAgent: BotAgentState = {
    id: 'volume',
    name: 'Volume Guard',
    role: 'RVOL Liquidity Check',
    status: volBlocked ? 'VETO' : rvol !== null && rvol >= 1.1 ? 'ACTIVE' : 'STANDBY',
    metric: rvol !== null ? `RVOL ${rvol.toFixed(2)}x` : 'RVOL —',
    summary: volBlocked
      ? 'Blocked weak low-volume move (<0.85x avg).'
      : rvol !== null && rvol >= 1.1
        ? 'Institutional volume confirmation active.'
        : 'Normal NSE session volume.',
  };

  const riskVetoed = dailyLossTripped || cooldownActive || Boolean(decision?.vetoReason);
  const riskAgent: BotAgentState = {
    id: 'risk',
    name: 'Risk Veto',
    role: 'Capital & Trend Shield',
    status: riskVetoed ? 'VETO' : 'ACTIVE',
    metric: `Max DD ${risk.maxDailyLossPct}%`,
    summary: dailyLossTripped
      ? 'Daily max loss reached — blocking new trades.'
      : cooldownActive
        ? 'Cooldown active after consecutive losses.'
        : decision?.vetoReason
          ? decision.vetoReason
          : '200 EMA alignment & exposure limits clear.',
  };

  const sniperAgent: BotAgentState = {
    id: 'sniper',
    name: 'Execution Sniper',
    role: 'Entries, Partial & TSL',
    status: activePos
      ? activePos.side === 'BUY'
        ? 'BULLISH'
        : 'BEARISH'
      : botRunning
        ? 'ACTIVE'
        : 'STANDBY',
    metric: activePos ? `${activePos.quantity} ${activePos.shortName}` : `${openPositions.length}/${risk.maxOpenPositions} slots`,
    summary: activePos
      ? `${activePos.trailingActive ? 'Trailing SL' : 'Hard SL'} ₹${activePos.stopLoss.toFixed(2)} · TGT ₹${activePos.targetPrice.toFixed(2)}`
      : `Ready with ${risk.stopLossAtrMult}x ATR SL and 1:${risk.takeProfitRr} R:R.`,
  };

  const trainerAgent: BotAgentState = {
    id: 'trainer',
    name: 'Self-Trainer AI',
    role: 'Adaptive Weight Learner',
    status: isTraining ? 'LEARNING' : selfTrainCycles > 0 ? 'ACTIVE' : 'STANDBY',
    metric: `${savedTradesCount} trades · ${selfTrainCycles} runs`,
    summary: isTraining
      ? 'Optimizing strategy weights from saved trade outcomes...'
      : selfTrainCycles > 0
        ? `Self-trained ${selfTrainCycles}x to prune losing setups.`
        : 'Collects closed trades to auto-tune weights & SL.',
  };

  const newsAgent: BotAgentState = {
    id: 'news',
    name: 'News Catalyst',
    role: 'Live & Historic News',
    status: newsTrigger?.vetoSide
      ? 'VETO'
      : newsTrigger?.sentiment === 'BULLISH'
        ? 'BULLISH'
        : newsTrigger?.sentiment === 'BEARISH'
          ? 'BEARISH'
          : newsTrigger && newsTrigger.triggerCount > 0
            ? 'ACTIVE'
            : 'STANDBY',
    metric: newsTrigger
      ? `${newsTrigger.score > 0 ? '+' : ''}${newsTrigger.score} · ${newsTrigger.triggerCount} hits`
      : 'No feed',
    summary: newsTrigger?.plainSummary ?? 'Waiting for Indian market headlines.',
  };

  return [chief, scout, newsAgent, regimeAgent, signalAgent, volumeAgent, riskAgent, sniperAgent, trainerAgent];
}
