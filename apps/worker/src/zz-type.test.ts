import { expect, it } from 'vitest';

it('type mistake', () => {
  const count: number = 'three';
  expect(count).toBe('three');
});
