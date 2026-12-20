import { chromium, type Browser, type BrowserContext } from 'playwright';
import { workerConfig } from './config.ts';
import { validateUrlForWorkerFetch } from './ssrf.ts';
import type { BrowserType, ViewportPreset } from './types.ts';

export const VIEWPORT_DIMENSIONS: Record<ViewportPreset, { width: number; height: number }> = {
  desktop: { width: 1440, height: 900 },
  tablet: { width: 768, height: 1024 },
  mobile: { width: 390, height: 844 },
};

export async function launchIsolatedBrowser(requestedBrowser: BrowserType): Promise<Browser> {
  if (requestedBrowser !== 'chromium') {
    throw new Error(
      `Browser "${requestedBrowser}" is not enabled on this worker instance yet. Currently Chromium is installed.`
    );
  }

  const browser = await chromium.launch({
    headless: true,
    executablePath: workerConfig.executablePath,
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-dev-shm-usage',
      '--disable-gpu-sandbox',
      '--disable-extensions',
      '--disable-background-networking',
    ],
  });

  return browser;
}

/**
 * Creates a strictly isolated browser context with SSRF route interception
 * on every outbound request (including redirects and subresources).
 */
export async function createGuardedContext(
  browser: Browser,
  viewportPreset: ViewportPreset,
  options: { allowLocalhost?: boolean } = {}
): Promise<{ context: BrowserContext; blockedRequests: Array<{ url: string; reason: string }> }> {
  const viewport = VIEWPORT_DIMENSIONS[viewportPreset] ?? VIEWPORT_DIMENSIONS.desktop;
  const context = await browser.newContext({
    viewport,
    ignoreHTTPSErrors: false,
    javaScriptEnabled: true,
    acceptDownloads: false,
    userAgent: 'Z-Test-BrowserWorker/2.0 (Authorized QA Automation)',
  });

  const blockedRequests: Array<{ url: string; reason: string }> = [];

  await context.route('**/*', async (route) => {
    const requestUrl = route.request().url();
    if (requestUrl.startsWith('data:') || requestUrl.startsWith('blob:') || requestUrl === 'about:blank') {
      await route.continue();
      return;
    }

    const check = await validateUrlForWorkerFetch(requestUrl, {
      allowLocalhost: options.allowLocalhost ?? workerConfig.allowLocalhostTargets,
    });

    if (!check.allowed) {
      blockedRequests.push({ url: requestUrl, reason: check.reason ?? 'Blocked by SSRF policy' });
      await route.abort('blockedbyclient');
      return;
    }

    await route.continue();
  });

  return { context, blockedRequests };
}

export async function safeCloseBrowser(browser: Browser | null, context: BrowserContext | null): Promise<void> {
  if (context) {
    try {
      await context.close();
    } catch {
      // Ignore already-closed context errors during cleanup
    }
  }
  if (browser) {
    try {
      await browser.close();
    } catch {
      // Ignore already-closed browser errors during cleanup
    }
  }
}
