import {
  applyDecorators,
  type CanActivate,
  createParamDecorator,
  type ExecutionContext,
  SetMetadata,
  type Type,
  UseGuards,
} from '@nestjs/common';
import type { Feature, Permission } from '@ims/contracts';
import type { Principal, RequestAccess } from './principal.js';

export const PUBLIC = 'ims:public';
export const RECENT_PASSWORD = 'ims:recent-password';
export const AUTHENTICATED = 'ims:authenticated';
export const PERMISSION = 'ims:permission';
export const FEATURE = 'ims:feature';
export const SIGNED_WEBHOOK = 'ims:signed-webhook';

/**
 * Every endpoint says who may use it, with one of @Public(), @Authenticated() or
 * @RequirePermission(). One that says nothing lets nobody in.
 */

/** No login needed. */
export const Public = () => SetMetadata(PUBLIC, true);

/** Any signed-in member, for their own account only. */
export const Authenticated = () => SetMetadata(AUTHENTICATED, true);

/** A member whose role has this right in the institute. */
export const RequirePermission = (permission: Permission) => SetMetadata(PERMISSION, permission);

/**
 * The institute must have this feature switched on and in its plan. Used beside
 * @RequirePermission() or @Authenticated(), on an endpoint or a whole controller.
 */
export const RequireFeature = (feature: Feature) => SetMetadata(FEATURE, feature);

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

/** For an endpoint with @RequirePermission: how far the right reaches, and the branches. */
export const CurrentAccess = createParamDecorator(
  (_: unknown, context: ExecutionContext) =>
    context.switchToHttp().getRequest<{ access: RequestAccess }>().access,
);
