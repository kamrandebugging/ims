import { Controller, Get } from '@nestjs/common';
import { FEATURES } from '@ims/contracts';
import { Authenticated, Public, RequireFeature, RequirePermission } from '../session/decorators.js';

/** One endpoint for each feature, for anybody who is signed in. */
export function featureProbe() {
  @Controller('feature')
  class FeatureProbeController {
    @Get('for-managers')
    @RequirePermission('institute.manage')
    @RequireFeature('family_vouchers')
    forManagers() {
      return { ok: true };
    }

    /** A mistake: nobody is signed in, so the feature cannot be checked. */
    @Get('public-mistake')
    @Public()
    @RequireFeature('fees')
    mistake() {
      return { ok: true };
    }
  }

  for (const feature of FEATURES) {
    const { prototype } = FeatureProbeController;
    Object.defineProperty(prototype, feature, {
      value: () => ({ ok: true }),
      configurable: true,
      writable: true,
    });
    const handler = Object.getOwnPropertyDescriptor(prototype, feature)!;
    Get(feature)(prototype, feature, handler);
    Authenticated()(prototype, feature, handler);
    RequireFeature(feature)(prototype, feature, handler);
  }
  return FeatureProbeController;
}
