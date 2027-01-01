import { Prisma } from '@prisma/client';
import { db, redis, banned } from './core';

export function rankKeys(hostId: string, d = new Date()) {
  const day = d.toISOString().slice(0, 10);
  const monday = new Date(d); monday.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return { day: `rank:${hostId}:d:${day}`, week: `rank:${hostId}:w:${monday.toISOString().slice(0, 10)}`, month: `rank:${hostId}:m:${day.slice(0, 7)}` };
}

export async function top10(key: string) {
  const r = await redis.zrevrange(key, 0, 9, 'WITHSCORES');
  const users = await db.user.findMany({ where: { id: { in: r.filter((_, i) => i % 2 === 0) } }, select: { id: true, username: true } });
  return Array.from({ length: r.length / 2 }, (_, i) => ({ userId: r[i * 2], name: users.find((u) => u.id === r[i * 2])?.username, coins: Number(r[i * 2 + 1]) }));
}

export async function sendGift(senderId: string, liveId: string, giftId: string, key: string, message?: string) {
  if (!key) throw new Error('idempotency key required');
  const live = await db.liveStream.findFirst({ where: { id: liveId, status: 'live' } });
  const gift = await db.gift.findUnique({ where: { id: giftId || '' } });
  if (!live || !gift) throw new Error('live or gift not found');
  const receiverId = live.hostId;
  if (receiverId === senderId || await banned(receiverId, senderId)) throw new Error('not allowed');
  const earned = Math.floor(gift.price * Number(process.env.CREATOR_SHARE ?? 0.5));
  try {
    const tx = await db.$transaction(async (t) => {
      const g = await t.giftTransaction.create({ data: { liveId, senderId, receiverId, giftId, key, coins: gift.price, message: message?.slice(0, 200) } });
      const debit = await t.wallet.updateMany({ where: { userId: senderId, coins: { gte: gift.price } }, data: { coins: { decrement: gift.price } } });
      if (!debit.count) throw new Error('insufficient balance');
      await t.wallet.update({ where: { userId: receiverId }, data: { diamonds: { increment: earned } } });
      await t.walletTransaction.createMany({ data: [
        { userId: senderId, coins: -gift.price, refId: g.id },
        { userId: receiverId, diamonds: earned, refId: g.id } ] });
      return g;
    });
    const multi = redis.multi();
    for (const k of [`rank:live:${liveId}`, ...Object.values(rankKeys(receiverId))]) multi.zincrby(k, gift.price, senderId);
    await multi.exec();
    const sum = await db.giftTransaction.aggregate({ where: { senderId, receiverId }, _sum: { coins: true }, _count: true });
    const tier = (sum._sum.coins ?? 0) >= Number(process.env.VIP_COINS ?? 10000) ? 'vip' : sum._count === 1 ? 'new' : 'active';
    return { duplicate: false, tx, gift, tier, top: await top10(`rank:live:${liveId}`) };
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') return { duplicate: true };
    throw e;
  }
}
