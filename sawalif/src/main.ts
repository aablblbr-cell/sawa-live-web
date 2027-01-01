import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { Api } from './http';
import { Social } from './social';
import { LiveGateway } from './gateway';
import { env } from './core';

@Module({ controllers: [Api, Social], providers: [LiveGateway] })
class App {}
env('JWT_SECRET');
NestFactory.create(App, { cors: true }).then((a) => a.listen(process.env.PORT ?? 3000));
