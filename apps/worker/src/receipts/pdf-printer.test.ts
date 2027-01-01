import { EventEmitter } from 'node:events';
import puppeteer from 'puppeteer-core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PdfPrinter } from './pdf-printer.js';

afterEach(() => vi.restoreAllMocks());

function setUp(broken = false) {
  const calls: string[] = [];
  const note = (name: string) => (value?: unknown) => {
    calls.push(`${name} ${typeof value === 'string' || typeof value === 'boolean' ? value : ''}`);
    return Promise.resolve();
  };
  const page = {
    setDefaultTimeout: () => undefined,
    setJavaScriptEnabled: note('script'),
    setOfflineMode: note('offline'),
    setContent: note('content'),
    pdf: () =>
      broken ? Promise.reject(new Error('crashed')) : Promise.resolve(new Uint8Array([1, 2])),
  };
  const browser = Object.assign(new EventEmitter(), {
    createBrowserContext: () =>
      Promise.resolve({ newPage: () => Promise.resolve(page), close: note('context closed') }),
    close: note('browser closed'),
  });
  const launch = vi.spyOn(puppeteer, 'launch').mockResolvedValue(browser as never);
  return { calls, browser, launch };
}

describe('the PDF printer', () => {
  it('uses one browser, without scripts and without a network', async () => {
    const { calls, launch } = setUp();
    const printer = new PdfPrinter({ CHROME_PATH: '/usr/bin/chromium' });
    expect(await printer.print('one')).toEqual(Buffer.from([1, 2]));
    await printer.print('two');
    expect(launch).toHaveBeenCalledTimes(1);
    expect(launch.mock.calls[0]![0]).toMatchObject({ executablePath: '/usr/bin/chromium' });
    expect(calls.slice(0, 4)).toEqual([
      'script false',
      'offline true',
      'content one',
      'context closed ',
    ]);
    await printer.close();
    expect(calls.at(-1)).toBe('browser closed ');
  });

  it('closes the page after an error, and starts again after a crash', async () => {
    const { calls, browser, launch } = setUp(true);
    const printer = new PdfPrinter({ CHROME_PATH: undefined });
    await expect(printer.print('one')).rejects.toThrow('crashed');
    expect(calls.at(-1)).toBe('context closed ');
    browser.emit('disconnected');
    await expect(printer.print('two')).rejects.toThrow('crashed');
    expect(launch).toHaveBeenCalledTimes(2);
    expect(launch.mock.calls[0]![0]).toMatchObject({ channel: 'chrome' });
  });

  it('tries again when the browser did not start, and closes without one', async () => {
    const { launch } = setUp();
    launch.mockRejectedValueOnce(new Error('no browser'));
    const printer = new PdfPrinter({ CHROME_PATH: undefined });
    await printer.close();
    await expect(printer.print('one')).rejects.toThrow('no browser');
    await printer.close();
    await expect(printer.print('one')).resolves.toHaveLength(2);
  });
});
