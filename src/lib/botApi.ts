import { auth } from './firebase';
import type { ServerBotState } from '../server/autoBotEngine';
import type {
  MarketRegime,
  OrderSide,
  RiskConfig,
  StrategyEnabledMap,
  StrategyKey,
  StrategyWeights,
  Timeframe,
  TradeRecord,
} from '../types/market';

export interface BotEngineStats {
  runningBots: number;
  totalUsersTracked: number;
  totalOpenPositions: number;
  scanIntervalSec: number;
  lastEngineTickAt: number | null;
}

export interface BotApiResponse {
  state: ServerBotState;
  engine?: BotEngineStats;
  isCloudUser?: boolean;
  error?: string;
}

async function buildAuthHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  const currentUser = auth.currentUser;
  if (currentUser && currentUser.emailVerified) {
    try {
      const token = await currentUser.getIdToken();
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }
    } catch {
      // Fallback safely; server will return 401 if auth is strictly required
    }
  }
  return headers;
}

export async function fetchServerBotState(): Promise<BotApiResponse | null> {
  try {
    const headers = await buildAuthHeaders();
    const res = await fetch('/api/bot/state', { headers, cache: 'no-store' });
    if (!res.ok) return null;
    return (await res.json()) as BotApiResponse;
  } catch {
    return null;
  }
}

export async function startServerBot(patch: {
  selectedSymbol: string;
  watchSymbols: string[];
  timeframe: Timeframe;
  risk: RiskConfig;
  weights: StrategyWeights;
  enabledStrategies: StrategyEnabledMap;
  appliedProfileName: string | null;
}): Promise<BotApiResponse | null> {
  try {
    const headers = await buildAuthHeaders();
    const res = await fetch('/api/bot/start', {
      method: 'POST',
      headers,
      body: JSON.stringify(patch),
    });
    if (!res.ok) return null;
    return (await res.json()) as BotApiResponse;
  } catch {
    return null;
  }
}

export async function pauseServerBot(): Promise<BotApiResponse | null> {
  try {
    const headers = await buildAuthHeaders();
    const res = await fetch('/api/bot/pause', {
      method: 'POST',
      headers,
    });
    if (!res.ok) return null;
    return (await res.json()) as BotApiResponse;
  } catch {
    return null;
  }
}

export async function updateServerBotConfig(patch: {
  selectedSymbol?: string;
  watchSymbols?: string[];
  timeframe?: Timeframe;
  risk?: RiskConfig;
  weights?: StrategyWeights;
  enabledStrategies?: StrategyEnabledMap;
  appliedProfileName?: string | null;
  selfTrainCycles?: number;
}): Promise<BotApiResponse | null> {
  try {
    const headers = await buildAuthHeaders();
    const res = await fetch('/api/bot/config', {
      method: 'POST',
      headers,
      body: JSON.stringify(patch),
    });
    if (!res.ok) return null;
    return (await res.json()) as BotApiResponse;
  } catch {
    return null;
  }
}

export async function placeServerManualOrder(payload: {
  symbol: string;
  side: OrderSide;
  quantity?: number;
  priceHint?: number;
  atrHint?: number;
  primaryStrategy?: StrategyKey;
  signals?: StrategyKey[];
  regime?: MarketRegime;
  confidence?: number;
}): Promise<BotApiResponse> {
  const headers = await buildAuthHeaders();
  const res = await fetch('/api/bot/order', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  const data = (await res.json()) as BotApiResponse;
  if (!res.ok && !data.error) {
    data.error = 'Unable to place paper order on server.';
  }
  return data;
}

export async function closeServerPositions(payload: {
  positionId?: string;
  closeAll?: boolean;
  reason?: string;
}): Promise<BotApiResponse | null> {
  try {
    const headers = await buildAuthHeaders();
    const res = await fetch('/api/bot/close', {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    });
    if (!res.ok) return null;
    return (await res.json()) as BotApiResponse;
  } catch {
    return null;
  }
}

export async function recordServerTrades(trades: TradeRecord[]): Promise<BotApiResponse | null> {
  try {
    const headers = await buildAuthHeaders();
    const res = await fetch('/api/bot/trades/record', {
      method: 'POST',
      headers,
      body: JSON.stringify({ trades }),
    });
    if (!res.ok) return null;
    return (await res.json()) as BotApiResponse;
  } catch {
    return null;
  }
}

export async function hydrateServerBotFromSnapshot(snapshot: Partial<ServerBotState>): Promise<BotApiResponse | null> {
  try {
    const headers = await buildAuthHeaders();
    const res = await fetch('/api/bot/hydrate', {
      method: 'POST',
      headers,
      body: JSON.stringify(snapshot),
    });
    if (!res.ok) return null;
    return (await res.json()) as BotApiResponse;
  } catch {
    return null;
  }
}

export async function resetServerBotAccount(): Promise<BotApiResponse | null> {
  try {
    const headers = await buildAuthHeaders();
    const res = await fetch('/api/bot/reset', {
      method: 'POST',
      headers,
    });
    if (!res.ok) return null;
    return (await res.json()) as BotApiResponse;
  } catch {
    return null;
  }
}
