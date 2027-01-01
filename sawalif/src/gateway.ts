import { ConnectedSocket, MessageBody, OnGatewayConnection, OnGatewayDisconnect, SubscribeMessage, WebSocketGateway, WebSocketServer } from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { db, verify, banned, rooms } from './core';
import { sendGift } from './gifts';

@WebSocketGateway({ cors: { origin: '*' } })
export class LiveGateway implements OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer() io!: Server;
  handleConnection(s: Socket) {
    try { s.data.userId = verify(s.handshake.auth.token); s.join(`user:${s.data.userId}`); } catch { s.disconnect(); }
  }
  private async count(id: string) { this.io.to(id).emit('viewers', (await this.io.in(id).fetchSockets()).length); }
  private async leave(s: Socket) {
    const id = s.data.liveId; if (!id) return;
    await s.leave(id); s.data.liveId = null;
    this.io.to(id).emit('user:left', s.data.userId); await this.count(id);
  }
  handleDisconnect(s: Socket) { return this.leave(s); }

  @SubscribeMessage('join') async join(@ConnectedSocket() s: Socket, @MessageBody() b: { liveId: string }) {
    const live = await db.liveStream.findFirst({ where: { id: String(b.liveId), status: 'live' } });
    if (!live || await banned(live.hostId, s.data.userId)) return { error: 'forbidden' };
    await this.leave(s);
    s.data.liveId = live.id; s.data.hostId = live.hostId; await s.join(live.id);
    const user = await db.user.findUnique({ where: { id: s.data.userId } });
    s.data.name = user?.username;
    this.io.to(live.id).emit('user:joined', { userId: s.data.userId, name: s.data.name });
    await this.count(live.id); return { ok: true };
  }
  @SubscribeMessage('chat') chat(@ConnectedSocket() s: Socket, @MessageBody() b: { text: string }) {
    const { liveId, userId, name } = s.data;
    if (!liveId || Date.now() - (s.data.last ?? 0) < 700) return { error: 'slow down' };
    s.data.last = Date.now();
    this.io.to(liveId).emit('chat', { userId, name, text: String(b.text).slice(0, 300) });
    return { ok: true };
  }
  @SubscribeMessage('gift') async gift(@ConnectedSocket() s: Socket, @MessageBody() b: any) {
    try {
      const r = await sendGift(s.data.userId, s.data.liveId ?? '', b.giftId, b.key, b.message);
      if (!r.duplicate) this.io.to(s.data.liveId).emit('gift', { from: s.data.name, ...r });
      return { ok: true };
    } catch (e: any) { return { error: e.message }; }
  }
  @SubscribeMessage('guest:request') request(@ConnectedSocket() s: Socket) {
    if (s.data.liveId) this.io.to(`user:${s.data.hostId}`).emit('guest:request', { userId: s.data.userId, name: s.data.name });
    return { ok: true };
  }
  @SubscribeMessage('guest:set') async guest(@ConnectedSocket() s: Socket, @MessageBody() b: { userId: string; allow: boolean }) {
    if (s.data.userId !== s.data.hostId) return { error: 'host only' };
    await rooms.updateParticipant(s.data.liveId, b.userId, undefined, { canPublish: !!b.allow, canSubscribe: true });
    return { ok: true };
  }
  @SubscribeMessage('ban') async ban(@ConnectedSocket() s: Socket, @MessageBody() b: { userId: string }) {
    const { hostId, userId, liveId } = s.data;
    if (!liveId || !b.userId || b.userId === hostId) return { error: 'forbidden' };
    const key = { hostId, userId: String(b.userId) };
    if (userId !== hostId && !await db.moderator.findUnique({ where: { hostId_userId: { hostId, userId } } })) return { error: 'forbidden' };
    await db.ban.upsert({ where: { hostId_userId: key }, create: key, update: {} });
    for (const x of await this.io.in(`user:${key.userId}`).fetchSockets()) x.leave(liveId);
    await rooms.removeParticipant(liveId, key.userId).catch(() => {});
    await this.count(liveId); return { ok: true };
  }
}
