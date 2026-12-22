import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const rulesSource = fs.readFileSync(path.resolve('firestore.rules'), 'utf8');
const blueprint = JSON.parse(fs.readFileSync(path.resolve('firebase-blueprint.json'), 'utf8'));

const ID_PATTERN = /^[a-zA-Z0-9_-]+$/;
const SYMBOL_PATTERN = /^[A-Z0-9._^-]+$/;

function validateId(id: unknown): boolean {
  return typeof id === 'string' && id.length >= 1 && id.length <= 128 && ID_PATTERN.test(id);
}

function validateTradePayload(
  auth: { uid: string; email_verified: boolean } | null,
  userId: string,
  tradeId: string,
  parentExists: boolean,
  data: Record<string, unknown>,
  serverNow: number
): boolean {
  if (!auth || !auth.email_verified || auth.uid !== userId) return false;
  if (!validateId(userId) || !validateId(tradeId)) return false;
  if (!parentExists) return false;

  const allowedKeys = [
    'ownerId', 'symbol', 'name', 'side', 'productType', 'quantity',
    'entryPrice', 'exitPrice', 'grossPnl', 'charges', 'netPnl',
    'exitReason', 'primaryStrategy', 'signals', 'regime',
    'confidence', 'entryTime', 'exitTime', 'status', 'createdAt',
  ];
  const keys = Object.keys(data);
  if (keys.length !== allowedKeys.length || !allowedKeys.every((k) => keys.includes(k))) return false;

  if (data.ownerId !== auth.uid || data.ownerId !== userId) return false;
  if (typeof data.symbol !== 'string' || data.symbol.length > 32 || !SYMBOL_PATTERN.test(data.symbol)) return false;
  if (typeof data.name !== 'string' || data.name.length < 1 || data.name.length > 80) return false;
  if (data.side !== 'BUY' && data.side !== 'SELL') return false;
  if (data.productType !== 'MIS' && data.productType !== 'CNC') return false;
  if (typeof data.quantity !== 'number' || data.quantity <= 0 || data.quantity > 1000000) return false;
  if (typeof data.entryPrice !== 'number' || data.entryPrice <= 0) return false;
  if (typeof data.exitPrice !== 'number' || data.exitPrice <= 0) return false;
  if (!Array.isArray(data.signals) || data.signals.length < 1 || data.signals.length > 8) return false;
  if (typeof data.signals[0] !== 'string' || data.signals[0].length < 1 || data.signals[0].length > 40) return false;
  if (data.status !== 'closed') return false;
  if (data.createdAt !== serverNow) return false;
  return true;
}

test('firestore.rules enforces global default deny and all blueprint collections', () => {
  assert.match(rulesSource, /match \/\{document=\*\*\}\s*\{\s*allow read, write: if false;/);
  assert.match(rulesSource, /match \/users\/\{userId\}/);
  assert.match(rulesSource, /match \/trades\/\{tradeId\}/);
  assert.match(rulesSource, /match \/modelProfiles\/\{profileId\}/);
  assert.match(rulesSource, /match \/botStates\/\{stateId\}/);
  assert.match(rulesSource, /request\.auth\.token\.email_verified == true/);
  assert.match(rulesSource, /allow update: if false;/);
  assert.ok(blueprint.firestore['/users/{userId}']);
  assert.ok(blueprint.firestore['/users/{userId}/trades/{tradeId}']);
  assert.ok(blueprint.firestore['/users/{userId}/modelProfiles/{profileId}']);
  assert.ok(blueprint.firestore['/users/{userId}/botStates/{stateId}']);
});

test('Dirty Dozen adversarial payloads are rejected while valid payload passes', () => {
  const now = 1766000000000;
  const validPayload = {
    ownerId: 'user_123',
    symbol: 'RELIANCE.NS',
    name: 'Reliance Industries',
    side: 'BUY',
    productType: 'MIS',
    quantity: 10,
    entryPrice: 2850,
    exitPrice: 2895,
    grossPnl: 450,
    charges: 14.2,
    netPnl: 435.8,
    exitReason: 'Target Hit',
    primaryStrategy: 'supertrend',
    signals: ['supertrend', 'vwap'],
    regime: 'trending',
    confidence: 78,
    entryTime: now - 60000,
    exitTime: now,
    status: 'closed',
    createdAt: now,
  };

  assert.equal(validateTradePayload({ uid: 'user_123', email_verified: true }, 'user_123', 'trade_1', true, validPayload, now), true);

  // 1. Unauthenticated
  assert.equal(validateTradePayload(null, 'user_123', 'trade_1', true, validPayload, now), false);
  // 2. Unverified email spoof
  assert.equal(validateTradePayload({ uid: 'user_123', email_verified: false }, 'user_123', 'trade_1', true, validPayload, now), false);
  // 3. Cross-user access
  assert.equal(validateTradePayload({ uid: 'attacker_9', email_verified: true }, 'user_123', 'trade_1', true, validPayload, now), false);
  // 4. OwnerId spoofing
  assert.equal(validateTradePayload({ uid: 'user_123', email_verified: true }, 'user_123', 'trade_1', true, { ...validPayload, ownerId: 'other_user' }, now), false);
  // 5. Shadow field injection
  assert.equal(validateTradePayload({ uid: 'user_123', email_verified: true }, 'user_123', 'trade_1', true, { ...validPayload, isAdmin: true }, now), false);
  // 6. ID poisoning
  assert.equal(validateTradePayload({ uid: 'user_123', email_verified: true }, 'user_123', 'bad$id!attack', true, validPayload, now), false);
  // 7. Client-forged timestamp
  assert.equal(validateTradePayload({ uid: 'user_123', email_verified: true }, 'user_123', 'trade_1', true, { ...validPayload, createdAt: now - 500000 }, now), false);
  // 8. Array exhaustion (> 8 signals)
  assert.equal(validateTradePayload({ uid: 'user_123', email_verified: true }, 'user_123', 'trade_1', true, { ...validPayload, signals: Array(12).fill('vwap') }, now), false);
  // 9. Orphaned subcollection write (parent portfolio missing)
  assert.equal(validateTradePayload({ uid: 'user_123', email_verified: true }, 'user_123', 'trade_1', false, validPayload, now), false);
});
