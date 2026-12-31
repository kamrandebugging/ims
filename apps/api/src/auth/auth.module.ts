import { Module } from '@nestjs/common';
import { AuthController } from './auth.controller.js';
import { Keys } from './keys.js';
import { LoginCodes } from './login-codes.js';
import { LoginService } from './login.service.js';
import { PasswordResetService } from './password-reset.service.js';
import { RateLimiter } from './rate-limiter.js';
import { RedisModule } from './redis.module.js';

/** Staff login: password, second step and password reset. */
@Module({
  imports: [RedisModule],
  controllers: [AuthController],
  providers: [Keys, RateLimiter, LoginCodes, LoginService, PasswordResetService],
})
export class AuthModule {}
