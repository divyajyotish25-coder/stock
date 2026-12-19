import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from './firebase';
import type { StrategyWeights, TradeRecord, TradingMode } from '../types/market';

export interface PortfolioSnapshot {
  startingCapital: number;
  cashBalance: number;
  realizedPnl: number;
  totalCharges: number;
  tradingMode: TradingMode;
}

export interface SavedModelProfile {
  id: string;
  name: string;
  weights: StrategyWeights;
  stopLossAtrMult: number;
  takeProfitRr: number;
  minConfidence: number;
  winRate: number;
  profitFactor: number;
  maxDrawdownPct: number;
  tradesAnalyzed: number;
  candlesAnalyzed: number;
}

const LOCAL_PORTFOLIO_KEY = 'nifty_pulse_portfolio_v1';
const LOCAL_TRADES_KEY = 'nifty_pulse_trades_v1';
const LOCAL_MODEL_KEY = 'nifty_pulse_model_v1';

const VALID_ID_RE = /^[a-zA-Z0-9_-]+$/;
const VALID_SYMBOL_RE = /^[A-Z0-9._^-]+$/;

function sanitizeId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);
  return cleaned && VALID_ID_RE.test(cleaned) ? cleaned : `id_${Date.now()}`;
}

export function loadLocalPortfolio(): PortfolioSnapshot {
  try {
    const raw = localStorage.getItem(LOCAL_PORTFOLIO_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<PortfolioSnapshot>;
      if (typeof parsed.cashBalance === 'number' && typeof parsed.startingCapital === 'number') {
        return {
          startingCapital: parsed.startingCapital,
          cashBalance: parsed.cashBalance,
          realizedPnl: parsed.realizedPnl ?? 0,
          totalCharges: parsed.totalCharges ?? 0,
          tradingMode: parsed.tradingMode ?? 'intraday',
        };
      }
    }
  } catch {
    // fallback to default
  }
  return {
    startingCapital: 100000,
    cashBalance: 100000,
    realizedPnl: 0,
    totalCharges: 0,
    tradingMode: 'intraday',
  };
}

export function saveLocalPortfolio(p: PortfolioSnapshot): void {
  try {
    localStorage.setItem(LOCAL_PORTFOLIO_KEY, JSON.stringify(p));
  } catch {
    // ignore storage quota
  }
}

export function loadLocalTrades(): TradeRecord[] {
  try {
    const raw = localStorage.getItem(LOCAL_TRADES_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed as TradeRecord[];
    }
  } catch {
    // ignore
  }
  return [];
}

export function saveLocalTrades(trades: TradeRecord[]): void {
  try {
    localStorage.setItem(LOCAL_TRADES_KEY, JSON.stringify(trades.slice(0, 200)));
  } catch {
    // ignore
  }
}

export function loadLocalModelProfile(): SavedModelProfile | null {
  try {
    const raw = localStorage.getItem(LOCAL_MODEL_KEY);
    if (raw) return JSON.parse(raw) as SavedModelProfile;
  } catch {
    // ignore
  }
  return null;
}

export function saveLocalModelProfile(profile: SavedModelProfile): void {
  try {
    localStorage.setItem(LOCAL_MODEL_KEY, JSON.stringify(profile));
  } catch {
    // ignore
  }
}

export async function ensureCloudPortfolio(
  uid: string,
  displayName: string,
  initial: PortfolioSnapshot
): Promise<PortfolioSnapshot> {
  const userPath = `users/${uid}`;
  const ref = doc(db, 'users', uid);
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      const d = snap.data();
      return {
        startingCapital: typeof d.startingCapital === 'number' ? d.startingCapital : initial.startingCapital,
        cashBalance: typeof d.cashBalance === 'number' ? d.cashBalance : initial.cashBalance,
        realizedPnl: typeof d.realizedPnl === 'number' ? d.realizedPnl : 0,
        totalCharges: typeof d.totalCharges === 'number' ? d.totalCharges : 0,
        tradingMode:
          d.tradingMode === 'swing' || d.tradingMode === 'scalping' ? d.tradingMode : 'intraday',
      };
    }

    const safeName = (displayName || 'NSE Trader').trim().slice(0, 80) || 'NSE Trader';
    await setDoc(ref, {
      ownerId: uid,
      displayName: safeName,
      startingCapital: initial.startingCapital,
      cashBalance: initial.cashBalance,
      realizedPnl: initial.realizedPnl,
      totalCharges: initial.totalCharges,
      tradingMode: initial.tradingMode,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return initial;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, userPath);
  }
}

export async function updateCloudPortfolio(
  uid: string,
  snapshot: PortfolioSnapshot,
  isReset = false
): Promise<void> {
  if (!auth.currentUser || auth.currentUser.uid !== uid) return;
  const userPath = `users/${uid}`;
  const ref = doc(db, 'users', uid);
  try {
    if (isReset) {
      await updateDoc(ref, {
        startingCapital: Number(snapshot.startingCapital.toFixed(2)),
        cashBalance: Number(snapshot.cashBalance.toFixed(2)),
        realizedPnl: Number(snapshot.realizedPnl.toFixed(2)),
        totalCharges: Number(Math.max(0, snapshot.totalCharges).toFixed(2)),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        cashBalance: Number(snapshot.cashBalance.toFixed(2)),
        realizedPnl: Number(snapshot.realizedPnl.toFixed(2)),
        totalCharges: Number(Math.max(0, snapshot.totalCharges).toFixed(2)),
        tradingMode: snapshot.tradingMode,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, userPath);
  }
}

export async function fetchCloudTrades(uid: string): Promise<TradeRecord[]> {
  if (!auth.currentUser || auth.currentUser.uid !== uid) return [];
  const path = `users/${uid}/trades`;
  try {
    const q = query(
      collection(db, 'users', uid, 'trades'),
      where('ownerId', '==', uid),
      orderBy('exitTime', 'desc'),
      limit(100)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        ownerId: String(data.ownerId),
        symbol: String(data.symbol),
        name: String(data.name),
        side: data.side === 'SELL' ? 'SELL' : 'BUY',
        productType: data.productType === 'CNC' ? 'CNC' : 'MIS',
        quantity: Number(data.quantity),
        entryPrice: Number(data.entryPrice),
        exitPrice: Number(data.exitPrice),
        grossPnl: Number(data.grossPnl),
        charges: Number(data.charges),
        netPnl: Number(data.netPnl),
        exitReason: String(data.exitReason),
        primaryStrategy: data.primaryStrategy,
        signals: Array.isArray(data.signals) ? data.signals : [data.primaryStrategy],
        regime: data.regime ?? 'trending',
        confidence: Number(data.confidence ?? 60),
        entryTime: Number(data.entryTime),
        exitTime: Number(data.exitTime),
        status: 'closed',
      } as TradeRecord;
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function persistCloudTrade(uid: string, trade: TradeRecord): Promise<void> {
  if (!auth.currentUser || auth.currentUser.uid !== uid) return;
  const safeTradeId = sanitizeId(trade.id);
  const path = `users/${uid}/trades/${safeTradeId}`;
  const safeSymbol = VALID_SYMBOL_RE.test(trade.symbol) ? trade.symbol.slice(0, 32) : 'RELIANCE.NS';
  const safeSignals = (trade.signals.length > 0 ? trade.signals : [trade.primaryStrategy])
    .slice(0, 8)
    .map((s) => String(s).slice(0, 40));

  try {
    await setDoc(doc(db, 'users', uid, 'trades', safeTradeId), {
      ownerId: uid,
      symbol: safeSymbol,
      name: trade.name.slice(0, 80),
      side: trade.side,
      productType: trade.productType,
      quantity: Math.max(1, Math.min(1000000, Math.round(trade.quantity))),
      entryPrice: Number(Math.max(0.05, trade.entryPrice).toFixed(2)),
      exitPrice: Number(Math.max(0.05, trade.exitPrice).toFixed(2)),
      grossPnl: Number(trade.grossPnl.toFixed(2)),
      charges: Number(Math.max(0, trade.charges).toFixed(2)),
      netPnl: Number(trade.netPnl.toFixed(2)),
      exitReason: trade.exitReason.slice(0, 64),
      primaryStrategy: String(trade.primaryStrategy).slice(0, 40),
      signals: safeSignals,
      regime: trade.regime,
      confidence: Math.max(0, Math.min(100, Math.round(trade.confidence))),
      entryTime: Math.round(trade.entryTime),
      exitTime: Math.max(Math.round(trade.entryTime), Math.round(trade.exitTime)),
      status: 'closed',
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function clearCloudTrades(uid: string, tradeIds: string[]): Promise<void> {
  if (!auth.currentUser || auth.currentUser.uid !== uid) return;
  for (const id of tradeIds.slice(0, 100)) {
    const safeId = sanitizeId(id);
    const path = `users/${uid}/trades/${safeId}`;
    try {
      await deleteDoc(doc(db, 'users', uid, 'trades', safeId));
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, path);
    }
  }
}

export async function saveCloudModelProfile(uid: string, profile: SavedModelProfile): Promise<void> {
  if (!auth.currentUser || auth.currentUser.uid !== uid) return;
  const profileId = 'active_profile';
  const path = `users/${uid}/modelProfiles/${profileId}`;
  const ref = doc(db, 'users', uid, 'modelProfiles', profileId);

  const clampW = (v: number) => Number(Math.max(0, Math.min(2.5, v)).toFixed(2));
  const sanitizedWeights: StrategyWeights = {
    orb: clampW(profile.weights.orb),
    vwap: clampW(profile.weights.vwap),
    supertrend: clampW(profile.weights.supertrend),
    emaCross: clampW(profile.weights.emaCross),
    rsi: clampW(profile.weights.rsi),
    macd: clampW(profile.weights.macd),
    bollinger: clampW(profile.weights.bollinger),
    cpr: clampW(profile.weights.cpr),
  };

  try {
    const existing = await getDoc(ref);
    if (existing.exists()) {
      await updateDoc(ref, {
        name: profile.name.slice(0, 64),
        weights: sanitizedWeights,
        stopLossAtrMult: Number(Math.max(0.5, Math.min(5.0, profile.stopLossAtrMult)).toFixed(2)),
        takeProfitRr: Number(Math.max(1.0, Math.min(6.0, profile.takeProfitRr)).toFixed(2)),
        minConfidence: Math.max(30, Math.min(95, Math.round(profile.minConfidence))),
        winRate: Number(Math.max(0, Math.min(100, profile.winRate)).toFixed(1)),
        profitFactor: Number(Math.max(0, Math.min(100, profile.profitFactor)).toFixed(2)),
        maxDrawdownPct: Number(Math.max(0, Math.min(100, profile.maxDrawdownPct)).toFixed(2)),
        tradesAnalyzed: Math.max(0, Math.round(profile.tradesAnalyzed)),
        candlesAnalyzed: Math.max(0, Math.round(profile.candlesAnalyzed)),
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        ownerId: uid,
        name: profile.name.slice(0, 64),
        weights: sanitizedWeights,
        stopLossAtrMult: Number(Math.max(0.5, Math.min(5.0, profile.stopLossAtrMult)).toFixed(2)),
        takeProfitRr: Number(Math.max(1.0, Math.min(6.0, profile.takeProfitRr)).toFixed(2)),
        minConfidence: Math.max(30, Math.min(95, Math.round(profile.minConfidence))),
        winRate: Number(Math.max(0, Math.min(100, profile.winRate)).toFixed(1)),
        profitFactor: Number(Math.max(0, Math.min(100, profile.profitFactor)).toFixed(2)),
        maxDrawdownPct: Number(Math.max(0, Math.min(100, profile.maxDrawdownPct)).toFixed(2)),
        tradesAnalyzed: Math.max(0, Math.round(profile.tradesAnalyzed)),
        candlesAnalyzed: Math.max(0, Math.round(profile.candlesAnalyzed)),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function fetchCloudModelProfile(uid: string): Promise<SavedModelProfile | null> {
  if (!auth.currentUser || auth.currentUser.uid !== uid) return null;
  const path = `users/${uid}/modelProfiles/active_profile`;
  try {
    const snap = await getDoc(doc(db, 'users', uid, 'modelProfiles', 'active_profile'));
    if (!snap.exists()) return null;
    const d = snap.data();
    return {
      id: snap.id,
      name: String(d.name),
      weights: d.weights as StrategyWeights,
      stopLossAtrMult: Number(d.stopLossAtrMult),
      takeProfitRr: Number(d.takeProfitRr),
      minConfidence: Number(d.minConfidence),
      winRate: Number(d.winRate),
      profitFactor: Number(d.profitFactor),
      maxDrawdownPct: Number(d.maxDrawdownPct),
      tradesAnalyzed: Number(d.tradesAnalyzed),
      candlesAnalyzed: Number(d.candlesAnalyzed),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}
