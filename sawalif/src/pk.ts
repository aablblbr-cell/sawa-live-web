import { redis } from './core';

export const DARES = [
  'أكل نص ليمونة بقشرها مباشر قدام الكاميرا 🍋',
  'غناء موال عراقي حزين لمدة 30 ثانية 🎤',
  '20 تمرين ضغط مباشر بدون توقف 💪',
  'الاتصال بصديق ويگله مشتاقلك وأحبك 😂',
  'رسم شارب بالكحل والبقاء بيه 5 دقائق 🥸',
  'الركض بالمكان 20 ثانية والصياح عاشت ايد الداعم 🏃',
];

export interface BattleState {
  liveId: string;
  opponentName: string;
  scoreA: number;
  scoreB: number;
  endsAt: number;
  gloveUntil: number;
  mistUntil: number;
}

const mem = new Map<string, BattleState>();

export async function startBattle(liveId: string, opponentName = 'منافس لايف', durationSec = 180): Promise<BattleState> {
  const b: BattleState = {
    liveId,
    opponentName: String(opponentName).slice(0, 40),
    scoreA: 0,
    scoreB: 0,
    endsAt: Date.now() + durationSec * 1000,
    gloveUntil: 0,
    mistUntil: 0,
  };
  mem.set(liveId, b);
  await redis.set(`pk:${liveId}`, JSON.stringify(b), 'EX', durationSec + 60).catch(() => {});
  return b;
}

export async function getBattle(liveId: string): Promise<BattleState | null> {
  const local = mem.get(liveId);
  if (local) return local;
  const raw = await redis.get(`pk:${liveId}`).catch(() => null);
  return raw ? (JSON.parse(raw) as BattleState) : null;
}

export async function addBattleScore(liveId: string, coins: number, side: 'A' | 'B' = 'A') {
  const b = await getBattle(liveId);
  if (!b || Date.now() > b.endsAt) return null;
  const mult = side === 'A' && Date.now() < b.gloveUntil ? 5 : 1;
  if (side === 'A') b.scoreA += coins * mult;
  else b.scoreB += coins;
  mem.set(liveId, b);
  await redis.set(`pk:${liveId}`, JSON.stringify(b), 'EX', 300).catch(() => {});
  return { battle: b, mult };
}

export async function activateGlove(liveId: string, sec = 30) {
  const b = await getBattle(liveId);
  if (!b) return null;
  b.gloveUntil = Date.now() + sec * 1000;
  mem.set(liveId, b);
  await redis.set(`pk:${liveId}`, JSON.stringify(b), 'EX', 300).catch(() => {});
  return b;
}

export async function activateMist(liveId: string, sec = 20) {
  const b = await getBattle(liveId);
  if (!b) return null;
  b.mistUntil = Date.now() + sec * 1000;
  mem.set(liveId, b);
  await redis.set(`pk:${liveId}`, JSON.stringify(b), 'EX', 300).catch(() => {});
  return b;
}

export function rollDare() {
  return DARES[Math.floor(Math.random() * DARES.length)];
}
