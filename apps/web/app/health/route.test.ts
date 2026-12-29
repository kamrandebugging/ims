import { expect, it } from 'vitest';
import { GET } from './route';

it('answers when the process is running', async () => {
  const response = GET();
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ status: 'ok', service: 'web' });
});
