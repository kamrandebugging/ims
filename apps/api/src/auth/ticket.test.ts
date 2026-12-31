import { deriveKey } from '@ims/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readTicket, signTicket, TICKET_MINUTES } from './ticket.js';

const key = deriveKey('test-secret-with-at-least-32-characters', 'ticket');
const content = {
  userId: '01900000-0000-7000-8000-000000000001',
  method: 'authenticator' as const,
  passwordAt: 0,
};

describe('the ticket between the two steps', () => {
  afterEach(() => vi.useRealTimers());

  it('is read back unchanged', () => {
    expect(readTicket(key, signTicket(key, content))).toMatchObject(content);
  });

  it('is refused when changed, signed with another key or empty', () => {
    const [body = '', signature = ''] = signTicket(key, content).split('.');
    const other = Buffer.from(
      JSON.stringify({ ...content, method: 'message_code', expiresAt: Date.now() + 60_000 }),
    ).toString('base64url');

    expect(readTicket(key, `${other}.${signature}`)).toBeNull();
    expect(readTicket(deriveKey('x'.repeat(32), 'ticket'), `${body}.${signature}`)).toBeNull();
    expect(readTicket(key, '')).toBeNull();
    expect(readTicket(key, body)).toBeNull();
  });

  it('expires', () => {
    vi.useFakeTimers();
    const ticket = signTicket(key, content);
    vi.advanceTimersByTime(TICKET_MINUTES * 60_000);

    expect(readTicket(key, ticket)).toBeNull();
  });
});
