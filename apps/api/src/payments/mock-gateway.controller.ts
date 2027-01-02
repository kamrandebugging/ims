import {
  All,
  type CanActivate,
  Controller,
  Inject,
  Injectable,
  Module,
  Req,
  Res,
} from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { MockGateway } from '@ims/server';
import { Redis } from 'ioredis';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { ENV, type Env } from '../env.js';
import { SignedWebhook } from '../session/decorators.js';

/** Long enough for the checks of a whole day. */
const KEEP_SECONDS = 2 * 24 * 60 * 60;

/** The mock checks signatures itself. This only makes sure that it is switched on. */
@Injectable()
class MockGatewayOn implements CanActivate {
  constructor(@Inject(ENV) private readonly env: Env) {}

  canActivate(): boolean {
    return this.env.NODE_ENV !== 'production' && this.env.MOCK_GATEWAY_URL !== undefined;
  }
}

/** Plays the other company, in our own API. Only for a developer's computer and tests. */
@Controller('mock-gateway')
@ApiExcludeController()
@SignedWebhook(MockGatewayOn)
class MockGatewayController {
  constructor(@Inject(MockGateway) private readonly gateway: MockGateway) {}

  @All('*path')
  async handle(
    @Req() request: IncomingMessage & { originalUrl: string; rawBody?: Buffer },
    @Res() response: ServerResponse,
  ): Promise<void> {
    const headers = new Headers();
    for (const name of ['content-type', 'x-mock-signature']) {
      const value = request.headers[name];
      if (typeof value === 'string') headers.set(name, value);
    }
    const body = request.method === 'POST' ? new Uint8Array(request.rawBody ?? []) : null;
    const answer = await this.gateway.handle(
      new Request(new URL(request.originalUrl, 'http://localhost'), {
        ...{ method: request.method!, headers, body },
      }),
    );
    response.statusCode = answer.status;
    answer.headers.forEach((value, name) => response.setHeader(name, value));
    response.end(Buffer.from(await answer.arrayBuffer()));
  }
}

@Module({
  controllers: [MockGatewayController],
  providers: [
    MockGatewayOn,
    {
      provide: MockGateway,
      inject: [ENV, Redis],
      useFactory: (env: Env, redis: Redis) =>
        new MockGateway({
          url: env.MOCK_GATEWAY_URL!,
          webUrl: env.WEB_URL,
          store: {
            get: (key) => redis.get(`mock-gateway:${key}`),
            set: async (key, value) =>
              void (await redis.set(`mock-gateway:${key}`, value, 'EX', KEEP_SECONDS)),
          },
        }),
    },
  ],
})
export class MockGatewayModule {}
