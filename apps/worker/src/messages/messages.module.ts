import { Module } from '@nestjs/common';
import { MessageWorker } from './message.worker.js';

/** Sending messages. The database and Redis come from global modules. */
@Module({ providers: [MessageWorker] })
export class MessagesModule {}
