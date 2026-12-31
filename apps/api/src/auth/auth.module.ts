import { Module } from '@nestjs/common';
import { AuthController } from './auth.controller.js';
import { CodeLoginService } from './code-login.service.js';
import { Keys } from './keys.js';
import { LoginCodes } from './login-codes.js';
import { LoginService } from './login.service.js';
import { PasswordResetService } from './password-reset.service.js';
import { RateLimiter } from './rate-limiter.js';
import { RedisModule } from './redis.module.js';

/** Login: staff with a password and a second step, parents and students with a code. */
@Module({
  imports: [RedisModule],
  controllers: [AuthController],
  providers: [Keys, RateLimiter, LoginCodes, LoginService, PasswordResetService, CodeLoginService],
})
export class AuthModule {}
