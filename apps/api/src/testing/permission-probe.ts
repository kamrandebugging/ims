import { Controller, Get } from '@nestjs/common';
import { PERMISSIONS } from '@ims/contracts';
import { CurrentAccess, RequirePermission } from '../session/decorators.js';
import type { RequestAccess } from '../session/principal.js';

/** One endpoint for each right, so that every cell of the table is asked over HTTP. */
export function permissionProbe() {
  @Controller('probe')
  class ProbeController {}

  for (const permission of PERMISSIONS) {
    const name = permission.replace('.', '_');
    Object.defineProperty(ProbeController.prototype, name, {
      value: (access: RequestAccess) => ({ scope: access.scope }),
      configurable: true,
      writable: true,
    });
    const handler = Object.getOwnPropertyDescriptor(ProbeController.prototype, name)!;
    Get(permission)(ProbeController.prototype, name, handler);
    RequirePermission(permission)(ProbeController.prototype, name, handler);
    CurrentAccess()(ProbeController.prototype, name, 0);
  }
  return ProbeController;
}
