import { Inject, Injectable } from '@nestjs/common';
import puppeteer, { type Browser } from 'puppeteer-core';
import { ENV, type Env } from '../env.js';

const TIMEOUT_MS = 20_000;

/**
 * Makes PDFs with one Chromium for the whole worker. It starts with the first PDF, and again
 * after a crash. A page can run no script and reach no address, so text that somebody typed
 * can do nothing.
 */
@Injectable()
export class PdfPrinter {
  private browser: Promise<Browser> | undefined;

  constructor(@Inject(ENV) private readonly env: Pick<Env, 'CHROME_PATH'>) {}

  async print(html: string): Promise<Buffer> {
    const browser = await this.open();
    const context = await browser.createBrowserContext();
    try {
      const page = await context.newPage();
      page.setDefaultTimeout(TIMEOUT_MS);
      await page.setJavaScriptEnabled(false);
      await page.setOfflineMode(true);
      await page.setContent(html, { waitUntil: 'load' });
      const margin = { top: '15mm', bottom: '15mm', left: '15mm', right: '15mm' };
      return Buffer.from(await page.pdf({ format: 'A4', margin, timeout: TIMEOUT_MS }));
    } finally {
      await context.close().catch(() => 'The browser is gone, and its pages with it.');
    }
  }

  async close(): Promise<void> {
    const browser = await this.browser?.catch(() => undefined);
    await browser?.close();
  }

  private open(): Promise<Browser> {
    if (this.browser) return this.browser;
    const started = puppeteer.launch({
      // The image has Chromium. A developer and CI use the Chrome of the computer.
      ...(this.env.CHROME_PATH
        ? { executablePath: this.env.CHROME_PATH }
        : { channel: 'chrome' as const }),
      // A container gives Chromium no rights for its own sandbox. The container is the sandbox,
      // the user is not root, and the pages are only ours.
      args: ['--no-sandbox', '--disable-dev-shm-usage'],
      timeout: TIMEOUT_MS,
      // The worker stops by itself and finishes its jobs first.
      handleSIGINT: false,
      handleSIGTERM: false,
      handleSIGHUP: false,
    });
    const forget = () => {
      if (this.browser === started) this.browser = undefined;
    };
    this.browser = started;
    started.then((browser) => browser.once('disconnected', forget), forget);
    return started;
  }
}
