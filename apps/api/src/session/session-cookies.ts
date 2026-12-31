import { ACCESS_COOKIE, cookie, REFRESH_COOKIE } from '../auth/cookies.js';
import { ACCESS_SECONDS, type Tokens } from './session.service.js';

export const sessionCookies = ({ access, refresh }: Tokens): string[] => [
  cookie(ACCESS_COOKIE, access, ACCESS_SECONDS),
  ...(refresh ? [cookie(REFRESH_COOKIE, refresh.token, refresh.seconds)] : []),
];

export const clearedCookies = (): string[] => [
  cookie(ACCESS_COOKIE, '', 0),
  cookie(REFRESH_COOKIE, '', 0),
];
