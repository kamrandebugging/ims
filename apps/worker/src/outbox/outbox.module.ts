import { Module } from '@nestjs/common';
import { OutboxRelay } from './outbox-relay.js';

/** Moves saved events to their queues. The database and Redis come from global modules. */
@Module({ providers: [OutboxRelay] })
export class OutboxModule {}
