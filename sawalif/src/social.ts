import { Body, Controller, Get, Headers, HttpException, Param, Post } from '@nestjs/common';
import { S3Client, PutObjectCommand, HeadObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { randomUUID } from 'crypto';
import { db, env } from './core';
import { me } from './http';

const r2 = () => {
  if (!process.env.R2_ENDPOINT) throw new HttpException('تخزين الفيديو غير مفعّل بعد', 503);
  return new S3Client({ region: 'auto', endpoint: env('R2_ENDPOINT'), requestChecksumCalculation: 'WHEN_REQUIRED', credentials: { accessKeyId: env('R2_KEY_ID'), secretAccessKey: env('R2_SECRET') } });
};
const names = async (ids: string[]) => new Map((await db.user.findMany({ where: { id: { in: ids } } })).map((u) => [u.id, u.username]));
const video = async (id: string) => { const v = await db.video.findUnique({ where: { id } }); if (!v) throw new HttpException('not found', 404); return v; };

@Controller()
export class Social {
  @Post('videos') async create(@Headers('authorization') h: string, @Body() b: any) {
    const userId = me(h), size = Number(b.size);
    if (!['video/mp4', 'video/webm'].includes(b.type) || !(size > 0 && size <= 50e6)) throw new HttpException('mp4 أو webm بحد 50MB', 400);
    const s3 = r2(), key = `videos/${userId}/${randomUUID()}`;
    const uploadUrl = await getSignedUrl(s3, new PutObjectCommand({ Bucket: env('R2_BUCKET'), Key: key, ContentType: b.type, ContentLength: size }), { expiresIn: 600 });
    const v = await db.video.create({ data: { userId, key, title: String(b.title ?? '').slice(0, 120) } });
    return { id: v.id, uploadUrl };
  }
  @Post('videos/:id/done') async done(@Headers('authorization') h: string, @Param('id') id: string) {
    const v = await video(id);
    if (v.userId !== me(h)) throw new HttpException('forbidden', 403);
    await r2().send(new HeadObjectCommand({ Bucket: env('R2_BUCKET'), Key: v.key }));
    await db.video.update({ where: { id }, data: { ready: true } });
    return { ok: true };
  }
  @Get('videos') async feed(@Headers('authorization') h: string) {
    me(h);
    const list = await db.video.findMany({ where: { ready: true }, orderBy: { createdAt: 'desc' }, take: 20 });
    const n = await names(list.map((v) => v.userId));
    return Promise.all(list.map(async (v) => ({ id: v.id, userId: v.userId, name: n.get(v.userId), title: v.title, views: v.views, url: `${process.env.R2_PUBLIC_URL}/${v.key}`, likes: await db.like.count({ where: { videoId: v.id } }) })));
  }
  @Post('videos/:id/view') async view(@Headers('authorization') h: string, @Param('id') id: string) {
    me(h); await db.video.updateMany({ where: { id }, data: { views: { increment: 1 } } }); return { ok: true };
  }
  @Post('videos/:id/like') async like(@Headers('authorization') h: string, @Param('id') id: string) {
    const k = { videoId: id, userId: me(h) }; await video(id);
    if (!(await db.like.deleteMany({ where: k })).count) await db.like.create({ data: k });
    return { likes: await db.like.count({ where: { videoId: id } }) };
  }
  @Get('videos/:id/comments') async comments(@Param('id') id: string) {
    const list = await db.comment.findMany({ where: { videoId: id }, orderBy: { createdAt: 'desc' }, take: 20 });
    const n = await names(list.map((c) => c.userId));
    return list.map((c) => ({ name: n.get(c.userId), text: c.text }));
  }
  @Post('videos/:id/comments') async comment(@Headers('authorization') h: string, @Param('id') id: string, @Body() b: any) {
    const userId = me(h), text = String(b.text ?? '').trim().slice(0, 300); await video(id);
    if (!text) throw new HttpException('empty', 400);
    await db.comment.create({ data: { videoId: id, userId, text } }); return { ok: true };
  }
  @Post('users/:id/follow') async follow(@Headers('authorization') h: string, @Param('id') id: string) {
    const k = { followerId: me(h), followingId: id };
    if (id === k.followerId || !await db.user.findUnique({ where: { id } })) throw new HttpException('غير ممكن', 400);
    const removed = (await db.follow.deleteMany({ where: k })).count;
    if (!removed) await db.follow.create({ data: k });
    return { following: !removed };
  }
  @Get('me/stats') async stats(@Headers('authorization') h: string) {
    const id = me(h);
    return { followers: await db.follow.count({ where: { followingId: id } }), following: await db.follow.count({ where: { followerId: id } }), videos: await db.video.count({ where: { userId: id, ready: true } }) };
  }
}
