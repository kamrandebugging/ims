import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { AuthController } from './auth.controller.js';
import { CodeLoginService } from './code-login.service.js';
import { Keys } from './keys.js';
import { LoginCodes } from './login-codes.js';
import { LoginService } from './login.service.js';
import { PasswordResetService } from './password-reset.service.js';
import { RateLimiter } from './rate-limiter.js';
import { RedisModule } from './redis.module.js';
import { FilesModule } from '../files/files.module.js';
import { AuthGuard } from '../session/auth.guard.js';
import { CsrfGuard } from '../session/csrf.guard.js';
import { MeController, SessionController } from '../session/session.controller.js';
import { SessionService } from '../session/session.service.js';

/** Login: staff with a password and a second step, parents and students with a code. */
@Module({
  imports: [RedisModule, FilesModule],
  controllers: [AuthController, SessionController, MeController],
  providers: [
    Keys,
    RateLimiter,
    LoginCodes,
    LoginService,
    PasswordResetService,
    CodeLoginService,
    SessionService,
    {
      provide: JwtService,
      inject: [Keys],
      useFactory: (keys: Keys) => new JwtService({ secret: keys.access }),
    },
    // For every endpoint of the app, in this order.
    { provide: APP_GUARD, useClass: CsrfGuard },
    { provide: APP_GUARD, useClass: AuthGuard },
  ],
  exports: [Keys, LoginCodes, RateLimiter],
})
export class AuthModule {}
