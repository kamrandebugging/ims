import {
  applyDecorators,
  type CanActivate,
  createParamDecorator,
  type ExecutionContext,
  SetMetadata,
  type Type,
  UseGuards,
} from '@nestjs/common';
import type { Principal } from './principal.js';

export const PUBLIC = 'ims:public';
export const RECENT_PASSWORD = 'ims:recent-password';
export const SIGNED_WEBHOOK = 'ims:signed-webhook';

/** No login needed. Without this, every endpoint needs a session. */
export const Public = () => SetMetadata(PUBLIC, true);

/** The person must have entered the password in the last minutes. */
export const RequiresRecentPassword = () => SetMetadata(RECENT_PASSWORD, true);

/**
 * For another company's server calling us. It has no cookie, so the forged request check
 * and the login do not apply. It cannot be used without a guard that checks the signature.
 */
export const SignedWebhook = (signatureGuard: Type<CanActivate>) =>
  applyDecorators(SetMetadata(SIGNED_WEBHOOK, true), Public(), UseGuards(signatureGuard));

/** The person making the request. */
export const CurrentPrincipal = createParamDecorator(
  (_: unknown, context: ExecutionContext) =>
    context.switchToHttp().getRequest<{ principal: Principal }>().principal,
);
