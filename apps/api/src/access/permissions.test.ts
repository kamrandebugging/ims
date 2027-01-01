import { MetadataScanner, ModulesContainer } from '@nestjs/core';
import { describe, expect, it } from 'vitest';
import { AUTHENTICATED, PERMISSION, PUBLIC } from '../session/decorators.js';
import { createFakeWorld } from '../testing/fake-world.js';
import { permissionProbe } from '../testing/permission-probe.js';
import { permissionScenarios } from '../testing/permission-scenarios.js';

const world = createFakeWorld([permissionProbe()]);
permissionScenarios(world);

describe('every endpoint of the app', () => {
  it('says who may use it, and one without a permission is listed here on purpose', () => {
    const withoutPermission: string[] = [];
    let checked = 0;
    for (const module of world.app().get(ModulesContainer).values()) {
      for (const { metatype } of module.controllers.values()) {
        const { name, prototype } = metatype as unknown as {
          name: string;
          prototype: Record<string, object>;
        };
        if (name === 'ProbeController') continue;

        for (const method of new MetadataScanner().getAllMethodNames(prototype)) {
          const handler = prototype[method]!;
          if (Reflect.getMetadata('path', handler) === undefined) continue;
          const has = (key: string) =>
            (Reflect.getMetadata(key, handler) ?? Reflect.getMetadata(key, metatype!)) !==
            undefined;

          const declared = [PUBLIC, AUTHENTICATED, PERMISSION].filter(has);
          expect(declared, `${name}.${method}`).toHaveLength(1);
          if (!has(PERMISSION)) withoutPermission.push(`${name}.${method}`);
          checked += 1;
        }
      }
    }

    expect(checked).toBeGreaterThan(withoutPermission.length);
    // Adding a line here opens an endpoint to the public or to every member. Think twice.
    expect(withoutPermission.sort()).toEqual([
      // The secret link is the proof. An invited person has no account yet.
      'AcceptInvitationController.accept',
      'AuthController.forgot',
      'AuthController.login',
      'AuthController.requestCode',
      'AuthController.reset',
      'AuthController.secondFactor',
      'AuthController.setUpAuthenticator',
      'AuthController.verifyCode',
      // A payment gateway. Its signature is the proof.
      'CallbacksController.receive',
      'HealthController.live',
      'HealthController.ready',
      'MeController.me',
      'PublicFormController.completeDocument',
      'PublicFormController.requestDocument',
      'PublicFormController.show',
      'PublicFormController.submit',
      'SessionController.logout',
      'SessionController.reauthenticate',
      'SessionController.refresh',
      'SessionController.switchInstitute',
      'SignupController.requestCode',
      'SignupController.signUp',
    ]);
  });
});
