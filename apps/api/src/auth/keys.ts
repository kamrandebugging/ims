import { Inject, Injectable } from '@nestjs/common';
import { deriveKey } from '@ims/server';
import { ENV, type Env } from '../env.js';

/** One key for each use, so a value made for one is useless for another. */
@Injectable()
export class Keys {
  readonly ticket: Buffer;
  readonly authenticator: Buffer;
  readonly code: Buffer;
  readonly message: Buffer;
  readonly access: Buffer;
  readonly identity: Buffer;

  constructor(@Inject(ENV) env: Env) {
    this.ticket = deriveKey(env.AUTH_SECRET, 'login-ticket');
    this.authenticator = deriveKey(env.AUTH_SECRET, 'authenticator-secret');
    this.code = deriveKey(env.AUTH_SECRET, 'login-code');
    this.message = deriveKey(env.MESSAGE_SECRET, 'message');
    this.access = deriveKey(env.AUTH_SECRET, 'access-token');
    this.identity = deriveKey(env.AUTH_SECRET, 'identity-number');
  }
}
