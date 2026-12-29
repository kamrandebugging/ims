import { Global, Inject, Injectable, Module, type OnApplicationShutdown } from '@nestjs/common';
import { createPrismaClient, PrismaClient } from '@ims/db';
import { ENV, type Env } from '../env.js';

@Injectable()
class DatabaseShutdown implements OnApplicationShutdown {
  constructor(@Inject(PrismaClient) private readonly db: PrismaClient) {}

  async onApplicationShutdown() {
    await this.db.$disconnect();
  }
}

/** One database client for the whole process. It connects through PgBouncer. */
@Global()
@Module({
  providers: [
    {
      provide: PrismaClient,
      inject: [ENV],
      useFactory: (env: Env) => createPrismaClient(env.DATABASE_URL),
    },
    DatabaseShutdown,
  ],
  exports: [PrismaClient],
})
export class DatabaseModule {}
