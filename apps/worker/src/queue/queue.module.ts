import {
  Global,
  Inject,
  Injectable,
  Logger,
  Module,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { Redis } from 'ioredis';
import { ENV, type Env } from '../env.js';
import { JobPublisher } from './job-publisher.js';

@Injectable()
class QueueRedisShutdown implements OnApplicationShutdown {
  constructor(@Inject(Redis) private readonly redis: Redis) {}

  onApplicationShutdown() {
    this.redis.disconnect();
  }
}

/** The connection to redis-queue. Jobs never use redis-cache, because a cache may drop data. */
@Global()
@Module({
  providers: [
    {
      provide: Redis,
      inject: [ENV],
      useFactory: (env: Env) => {
        // BullMQ workers need maxRetriesPerRequest: null, so a job waits for Redis to return.
        const redis = new Redis(env.QUEUE_REDIS_URL, { maxRetriesPerRequest: null });
        const logger = new Logger('QueueRedis');
        redis.on('error', (error) => logger.warn(`Queue Redis: ${error.message}`));
        return redis;
      },
    },
    QueueRedisShutdown,
    JobPublisher,
  ],
  exports: [Redis, JobPublisher],
})
export class QueueModule {}
