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

@Injectable()
class RedisShutdown implements OnApplicationShutdown {
  constructor(@Inject(Redis) private readonly redis: Redis) {}

  onApplicationShutdown() {
    this.redis.disconnect();
  }
}

/** The connection to redis-cache. It gives up quickly, so a request never hangs. */
@Global()
@Module({
  providers: [
    {
      provide: Redis,
      inject: [ENV],
      useFactory: (env: Env) => {
        const redis = new Redis(env.CACHE_REDIS_URL, {
          lazyConnect: true,
          maxRetriesPerRequest: 1,
          commandTimeout: 2_000,
        });
        const logger = new Logger('CacheRedis');
        redis.on('error', (error) => logger.warn(`Cache Redis: ${error.message}`));
        return redis;
      },
    },
    RedisShutdown,
  ],
  exports: [Redis],
})
export class RedisModule {}
