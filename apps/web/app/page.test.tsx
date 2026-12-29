import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import RootLayout from './layout.js';
import Page from './page.js';

it('shows the placeholder page inside the layout', () => {
  const html = renderToStaticMarkup(
    <RootLayout>
      <Page />
    </RootLayout>,
  );
  expect(html).toBe(
    '<html lang="en"><head></head><body><p role="status">IMS web is running.</p></body></html>',
  );
});
