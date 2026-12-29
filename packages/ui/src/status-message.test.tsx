import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { StatusMessage } from './index.js';

it('is announced to screen readers', () => {
  expect(renderToStaticMarkup(<StatusMessage>Saved</StatusMessage>)).toBe(
    '<p role="status">Saved</p>',
  );
});
