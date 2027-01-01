import { Body, Controller, Get, Headers, HttpException, Param, Post } from '@nestjs/common';
import bcrypt from 'bcryptjs';
import { AccessToken } from 'livekit-server-sdk';
import { db, env, sign, verify, banned, rooms } from './core';
import { rankKeys, top10 } from './gifts';

export const me = (h?: string) => { try { return verify(h?.replace('Bearer ', '')); } catch { throw new HttpException('unauthorized', 401); } };

@Controller()
export class Api {
  @Post('auth/register') async register(@Body() b: any) {
    if (!/^\w{3,20}$/.test(b.username) || typeof b.password !== 'string' || b.password.length < 8) throw new HttpException('invalid input', 400);
    if (await db.user.findUnique({ where: { username: b.username } })) throw new HttpException('username taken', 409);
    const u = await db.user.create({ data: { username: b.username, passwordHash: await bcrypt.hash(b.password, 12), wallet: { create: { coins: Number(process.env.TEST_COINS ?? 0) } } } });
    return { token: sign(u.id), userId: u.id };
  }
  @Post('auth/login') async login(@Body() b: any) {
    const u = await db.user.findUnique({ where: { username: String(b.username) } });
    if (!u || !await bcrypt.compare(String(b.password), u.passwordHash)) throw new HttpException('wrong credentials', 401);
    return { token: sign(u.id), userId: u.id };
  }
  @Get('wallet') wallet(@Headers('authorization') h: string) { return db.wallet.findUnique({ where: { userId: me(h) } }); }
  @Get('gifts') gifts() { return db.gift.findMany({ orderBy: { price: 'asc' } }); }
  @Get('lives') lives() { return db.liveStream.findMany({ where: { status: 'live' }, take: 50 }); }
  @Post('lives') start(@Headers('authorization') h: string, @Body() b: any) {
    return db.liveStream.create({ data: { hostId: me(h), title: String(b.title ?? '').slice(0, 80) } });
  }
  @Post('lives/:id/token') async token(@Headers('authorization') h: string, @Param('id') id: string) {
    const userId = me(h);
    const live = await db.liveStream.findFirst({ where: { id, status: 'live' } });
    if (!live || await banned(live.hostId, userId)) throw new HttpException('forbidden', 403);
    const at = new AccessToken(env('LIVEKIT_API_KEY'), env('LIVEKIT_API_SECRET'), { identity: userId, ttl: '10m' });
    at.addGrant({ roomJoin: true, room: id, canPublish: live.hostId === userId, canSubscribe: true });
    return { token: await at.toJwt(), url: env('LIVEKIT_URL').replace(/^http/, 'ws') };
  }
  @Post('lives/:id/end') async end(@Headers('authorization') h: string, @Param('id') id: string) {
    const r = await db.liveStream.updateMany({ where: { id, hostId: me(h) }, data: { status: 'ended' } });
    if (!r.count) throw new HttpException('forbidden', 403);
    await rooms.deleteRoom(id).catch(() => {});
    return { ok: true };
  }
  @Get('hosts/:id/top/:period') top(@Param('id') id: string, @Param('period') p: string) {
    const k = rankKeys(id)[p as 'day' | 'week' | 'month'];
    if (!k) throw new HttpException('day|week|month', 400);
    return top10(k);
  }
}
