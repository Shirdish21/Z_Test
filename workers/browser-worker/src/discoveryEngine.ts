import crypto from 'node:crypto';
import type { Browser, BrowserContext, Page } from 'playwright';
import { artifactStore } from './artifactStore.ts';
import { createGuardedContext, launchIsolatedBrowser, safeCloseBrowser } from './browser.ts';
import { workerConfig } from './config.ts';
import type { WorkerDiscoveryInput } from './schemas.ts';
import {
  isSameScopeOrigin,
  matchesPathRules,
  normalizeUrlForDedupe,
  validateUrlForWorkerFetch,
} from './ssrf.ts';
import type {
  DiscoveredElementSummary,
  DiscoveredPageReport,
  DiscoveryCheckFinding,
  DiscoveryJob,
} from './types.ts';

export class BrowserLaunchError extends Error {
  constructor(message: string, cause?: unknown) {
    super(message);
    this.name = 'BrowserLaunchError';
    if (cause !== undefined) {
      (this as { cause?: unknown }).cause = cause;
    }
  }
}

interface CrawlQueueItem {
  url: string;
  depth: number;
  referrerUrl?: string;
}

function makeFindingId(): string {
  return `fnd_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
}

function isSameOrigin(a: string, b: string): boolean {
  try {
    return new URL(a).origin === new URL(b).origin;
  } catch {
    return false;
  }
}

function shouldSkipNonHtmlHref(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return true;
    const ext = u.pathname.toLowerCase();
    return /\.(png|jpe?g|gif|webp|svg|ico|pdf|zip|tar|gz|mp4|mp3|woff2?|ttf|eot|css|js|json|xml)$/i.test(ext);
  } catch {
    return true;
  }
}

export async function runDiscoveryJob(
  job: DiscoveryJob,
  input: WorkerDiscoveryInput,
  signal: AbortSignal
): Promise<void> {
  const startTime = Date.now();
  job.status = 'running';
  job.startedAt = new Date().toISOString();
  job.pages = [];
  job.findings = [];
  job.skippedUrls = [];
  job.pagesVisited = 0;

  const initialSsrf = await validateUrlForWorkerFetch(input.targetUrl, {
    allowLocalhost: workerConfig.allowLocalhostTargets,
  });
  if (!initialSsrf.allowed || !initialSsrf.normalizedUrl) {
    job.status = 'failed';
    job.errorMessage = initialSsrf.reason ?? 'Target URL rejected by SSRF policy.';
    job.completedAt = new Date().toISOString();
    job.durationMs = Date.now() - startTime;
    return;
  }

  let browser: Browser | null = null;
  let context: BrowserContext | null = null;

  try {
    try {
      browser = await launchIsolatedBrowser(input.browser);
    } catch (err) {
      throw new BrowserLaunchError(
        err instanceof Error ? err.message : 'Failed to launch isolated Chromium browser.',
        err
      );
    }

    const guarded = await createGuardedContext(browser, input.viewport, {
      allowLocalhost: workerConfig.allowLocalhostTargets,
    });
    context = guarded.context;

    const queue: CrawlQueueItem[] = [{ url: initialSsrf.normalizedUrl, depth: 0 }];
    const visitedNormalized = new Set<string>();
    const queuedNormalized = new Set<string>([normalizeUrlForDedupe(initialSsrf.normalizedUrl)]);
    const linkReferrers = new Map<string, Set<string>>();

    while (queue.length > 0 && job.pages.length < input.maxPages) {
      if (signal.aborted) {
        job.status = 'cancelled';
        job.errorMessage = 'Discovery job was cancelled or timed out.';
        break;
      }

      const current = queue.shift()!;
      const normCurrent = normalizeUrlForDedupe(current.url);
      if (visitedNormalized.has(normCurrent)) {
        job.skippedUrls.push({ url: current.url, reason: 'Duplicate URL already visited' });
        continue;
      }
      visitedNormalized.add(normCurrent);

      // Revalidate SSRF right before navigation
      const preCheck = await validateUrlForWorkerFetch(current.url, {
        allowLocalhost: workerConfig.allowLocalhostTargets,
      });
      if (!preCheck.allowed || !preCheck.normalizedUrl) {
        job.skippedUrls.push({ url: current.url, reason: preCheck.reason ?? 'Blocked by SSRF policy' });
        job.findings.push({
          id: makeFindingId(),
          kind: 'warning',
          check: 'navigation_error',
          pageUrl: current.referrerUrl ?? input.targetUrl,
          targetUrl: current.url,
          message: `Skipped disallowed URL: ${preCheck.reason ?? 'SSRF restriction'}`,
        });
        continue;
      }

      let page: Page | null = null;
      const pageStart = Date.now();
      const consoleErrors: Array<{ text: string; location?: string }> = [];
      const failedRequests: Array<{
        url: string;
        method: string;
        statusCode?: number;
        failureText?: string;
        thirdParty: boolean;
      }> = [];

      const report: DiscoveredPageReport = {
        url: current.url,
        finalUrl: current.url,
        depth: current.depth,
        title: '',
        statusCode: 0,
        loadDurationMs: 0,
        headings: [],
        sections: [],
        links: [],
        buttons: [],
        forms: [],
        images: [],
        consoleErrors,
        failedRequests,
        screenshotArtifactId: null,
        navigationError: null,
      };

      try {
        page = await context.newPage();
        page.setDefaultTimeout(12_000);

        page.on('console', (msg) => {
          if (msg.type() === 'error') {
            const loc = msg.location();
            consoleErrors.push({
              text: msg.text().slice(0, 500),
              location: loc?.url ? `${loc.url}:${loc.lineNumber ?? 0}` : undefined,
            });
          }
        });

        page.on('pageerror', (err) => {
          consoleErrors.push({
            text: `Uncaught exception: ${err.message}`.slice(0, 500),
          });
        });

        page.on('requestfailed', (req) => {
          const reqUrl = req.url();
          failedRequests.push({
            url: reqUrl,
            method: req.method(),
            failureText: req.failure()?.errorText ?? 'Request failed',
            thirdParty: !isSameOrigin(reqUrl, input.targetUrl),
          });
        });

        page.on('response', (res) => {
          const status = res.status();
          const reqUrl = res.url();
          // Skip main document response here; it is recorded explicitly on report.statusCode
          if (status >= 400 && res.request().resourceType() !== 'document') {
            failedRequests.push({
              url: reqUrl,
              method: res.request().method(),
              statusCode: status,
              failureText: `HTTP ${status}`,
              thirdParty: !isSameOrigin(reqUrl, input.targetUrl),
            });
          }
        });

        const response = await page.goto(preCheck.normalizedUrl, {
          waitUntil: 'domcontentloaded',
          timeout: 15_000,
        });
        await page.waitForLoadState('networkidle', { timeout: 3_000 }).catch(() => {
          // Best-effort settle for SPAs and async images
        });

        report.finalUrl = page.url();
        report.statusCode = response?.status() ?? 0;

        // Revalidate redirected destination against SSRF & scope
        if (report.finalUrl && report.finalUrl !== 'about:blank') {
          const redirectCheck = await validateUrlForWorkerFetch(report.finalUrl, {
            allowLocalhost: workerConfig.allowLocalhostTargets,
          });
          if (!redirectCheck.allowed) {
            report.navigationError = `Redirect destination blocked: ${redirectCheck.reason ?? 'SSRF policy'}`;
          }
        }

        // Extract structured page DOM metadata inside the browser
        if (!report.navigationError) {
          const extracted = (await page.evaluate(`(() => {
            const trimText = (el, max) => ((el && el.textContent) || '').replace(/\\s+/g, ' ').trim().slice(0, max);

            const headings = Array.from(document.querySelectorAll('h1, h2, h3, h4'))
              .map((h) => ({ level: h.tagName.toLowerCase(), text: trimText(h, 160) }))
              .filter((h) => h.text.length > 0)
              .slice(0, 60);

            const sections = Array.from(
              document.querySelectorAll('header, nav, main, section, article, aside, footer')
            )
              .map((el) => {
                const label = el.getAttribute('aria-label');
                const heading = el.querySelector('h1, h2, h3');
                const summary = label || trimText(heading, 80);
                return summary ? el.tagName.toLowerCase() + ': ' + summary : el.tagName.toLowerCase();
              })
              .slice(0, 40);

            const links = Array.from(document.querySelectorAll('a[href]'))
              .map((a) => ({
                href: a.href,
                text: trimText(a, 100) || a.getAttribute('aria-label') || '(untitled link)',
              }))
              .filter((l) => l.href.startsWith('http://') || l.href.startsWith('https://'))
              .slice(0, 200);

            const buttons = Array.from(
              document.querySelectorAll('button, input[type="button"], input[type="submit"], [role="button"]')
            )
              .map((el) => {
                const text =
                  trimText(el, 100) ||
                  el.value ||
                  el.getAttribute('aria-label') ||
                  el.getAttribute('title') ||
                  '(unlabeled button)';
                const id = el.getAttribute('id');
                const testId = el.getAttribute('data-testid');
                const selectorHint = testId
                  ? 'testid=' + testId
                  : id
                    ? '#' + id
                    : 'role=button[name="' + text.replace(/"/g, '\\\\"') + '"]';
                return {
                  tag: el.tagName.toLowerCase(),
                  role: el.getAttribute('role') || 'button',
                  text,
                  selectorHint,
                  type: el.getAttribute('type') || undefined,
                  name: el.getAttribute('name') || undefined,
                  disabled: 'disabled' in el ? Boolean(el.disabled) : false,
                };
              })
              .slice(0, 100);

            const forms = Array.from(document.querySelectorAll('form'))
              .map((form) => {
                const rawFields = Array.from(form.querySelectorAll('input, select, textarea')).slice(0, 40);
                const fields = rawFields.map((field) => {
                  const id = field.getAttribute('id');
                  const name = field.getAttribute('name');
                  const testId = field.getAttribute('data-testid');
                  const labelEl = id ? document.querySelector('label[for="' + CSS.escape(id) + '"]') : null;
                  const labelText = trimText(labelEl, 80);
                  const placeholder = field.getAttribute('placeholder') || '';
                  const selectorHint = testId
                    ? 'testid=' + testId
                    : labelText
                      ? 'label=' + labelText
                      : id
                        ? '#' + id
                        : name
                          ? '[name="' + name + '"]'
                          : placeholder
                            ? 'placeholder=' + placeholder
                            : field.tagName.toLowerCase();
                  return {
                    tag: field.tagName.toLowerCase(),
                    role: field.getAttribute('role') || field.tagName.toLowerCase(),
                    text: labelText || placeholder || name || field.tagName.toLowerCase(),
                    selectorHint,
                    type: field.getAttribute('type') || undefined,
                    name: name || undefined,
                    disabled: Boolean(field.disabled),
                    required: Boolean(field.required),
                  };
                });

                return {
                  action: form.getAttribute('action') || window.location.pathname,
                  method: (form.getAttribute('method') || 'get').toUpperCase(),
                  inputCount: fields.length,
                  hasRequiredFields: fields.some((f) => f.required),
                  fields,
                };
              })
              .slice(0, 30);

            const images = Array.from(document.querySelectorAll('img'))
              .map((img) => ({
                src: img.currentSrc || img.getAttribute('src') || '',
                alt: (img.getAttribute('alt') || '').slice(0, 120),
                naturalWidth: img.naturalWidth,
                broken: !img.complete || img.naturalWidth === 0,
              }))
              .slice(0, 100);

            return {
              title: document.title.trim().slice(0, 200),
              headings,
              sections,
              links,
              buttons,
              forms,
              images,
            };
          })()`)) as {
            title: string;
            headings: Array<{ level: string; text: string }>;
            sections: string[];
            links: Array<{ href: string; text: string }>;
            buttons: DiscoveredElementSummary[];
            forms: DiscoveredPageReport['forms'];
            images: DiscoveredPageReport['images'];
          };

          report.title = extracted.title;
          report.headings = extracted.headings;
          report.sections = extracted.sections;
          report.buttons = extracted.buttons;
          report.forms = extracted.forms;
          report.images = extracted.images;
          report.links = extracted.links.map((l) => ({
            href: l.href,
            text: l.text,
            internal: isSameScopeOrigin(l.href, input.targetUrl, input.includeSubdomains),
          }));

          // Capture screenshot evidence for the discovered page
          try {
            const shot = await page.screenshot({ type: 'png', fullPage: false, timeout: 8_000 });
            report.screenshotArtifactId = artifactStore.saveScreenshot({
              ownerId: job.ownerId,
              projectId: job.projectId,
              runId: job.jobId,
              label: `disc_${job.pages.length + 1}_${report.title || 'page'}`,
              data: shot,
            });
          } catch {
            // Non-fatal: page still reported even if screenshot capture timed out
          }

          // Enqueue internal links if enabled and within depth cap
          if (input.followInternalLinks && current.depth < input.maxDepth) {
            for (const link of report.links) {
              if (!link.internal) continue;
              if (shouldSkipNonHtmlHref(link.href)) continue;
              let parsedLink: URL;
              try {
                parsedLink = new URL(link.href);
              } catch {
                continue;
              }
              const pathRule = matchesPathRules(parsedLink.pathname, input.allowedPaths, input.excludedPaths);
              if (!pathRule.allowed) {
                job.skippedUrls.push({ url: link.href, reason: pathRule.reason ?? 'Excluded by path rules' });
                continue;
              }
              const normLink = normalizeUrlForDedupe(link.href);
              if (!linkReferrers.has(normLink)) linkReferrers.set(normLink, new Set());
              linkReferrers.get(normLink)!.add(current.url);

              if (visitedNormalized.has(normLink) || queuedNormalized.has(normLink)) {
                continue;
              }
              queuedNormalized.add(normLink);
              queue.push({ url: link.href, depth: current.depth + 1, referrerUrl: current.url });
            }
          }
        }
      } catch (err) {
        report.navigationError = err instanceof Error ? err.message : 'Navigation failed.';
      } finally {
        report.loadDurationMs = Date.now() - pageStart;
        if (page) {
          await page.close().catch(() => {});
        }
      }

      job.pages.push(report);
      job.pagesVisited = job.pages.length;

      // Record objectively verifiable findings for this page
      if (input.runBasicChecks) {
        const pageFindings = buildPageFindings(report, current.referrerUrl);
        job.findings.push(...pageFindings);
      }
    }

    if (job.status === 'running') {
      job.status = 'completed';
    }
  } catch (err) {
    if (err instanceof BrowserLaunchError) {
      throw err;
    }
    job.status = signal.aborted ? 'cancelled' : 'failed';
    job.errorMessage = err instanceof Error ? err.message : 'Unexpected discovery failure.';
  } finally {
    await safeCloseBrowser(browser, context);
    job.completedAt = new Date().toISOString();
    job.durationMs = Date.now() - startTime;
  }
}

function buildPageFindings(
  report: DiscoveredPageReport,
  referrerUrl?: string
): DiscoveryCheckFinding[] {
  const findings: DiscoveryCheckFinding[] = [];

  // 1. Navigation error or HTTP >= 400
  if (report.navigationError) {
    findings.push({
      id: makeFindingId(),
      kind: 'failure',
      check: 'navigation_error',
      pageUrl: report.url,
      targetUrl: report.finalUrl,
      message: `Navigation failed: ${report.navigationError}`,
    });
  } else if (report.statusCode >= 400) {
    const isBrokenLink = Boolean(referrerUrl);
    findings.push({
      id: makeFindingId(),
      kind: 'failure',
      check: isBrokenLink ? 'broken_link' : 'http_error',
      pageUrl: referrerUrl ?? report.url,
      targetUrl: report.url,
      statusCode: report.statusCode,
      message: isBrokenLink
        ? `Internal link "${report.url}" returned HTTP ${report.statusCode} (linked from ${referrerUrl}).`
        : `Page "${report.url}" returned HTTP ${report.statusCode}.`,
    });
  }

  // 2. Console errors (confirmed runtime error observations / failures)
  for (const err of report.consoleErrors) {
    findings.push({
      id: makeFindingId(),
      kind: 'failure',
      check: 'console_error',
      pageUrl: report.url,
      message: `Browser console error: ${err.text}`,
    });
  }

  // 3. Broken images
  for (const img of report.images) {
    if (img.broken) {
      findings.push({
        id: makeFindingId(),
        kind: 'failure',
        check: 'broken_image',
        pageUrl: report.url,
        targetUrl: img.src,
        message: `Image failed to load (naturalWidth=0): ${img.src || '(empty src)'}`,
      });
    }
  }

  // 4. Failed network requests: first-party = failure, third-party = warning
  for (const req of report.failedRequests) {
    // Avoid duplicating a broken <img> that already failed as a subresource
    const isThirdParty = req.thirdParty;
    findings.push({
      id: makeFindingId(),
      kind: isThirdParty ? 'warning' : 'failure',
      check: 'network_failure',
      pageUrl: report.url,
      targetUrl: req.url,
      statusCode: req.statusCode,
      thirdParty: isThirdParty,
      message: isThirdParty
        ? `Third-party request failed (${req.method} ${req.url}): ${req.statusCode ? `HTTP ${req.statusCode}` : req.failureText}`
        : `First-party request failed (${req.method} ${req.url}): ${req.statusCode ? `HTTP ${req.statusCode}` : req.failureText}`,
    });
  }

  // 5. Observations (not failures): interactive controls and forms with required fields
  if (report.buttons.length > 0) {
    findings.push({
      id: makeFindingId(),
      kind: 'observation',
      check: 'interactive_control',
      pageUrl: report.url,
      message: `Discovered ${report.buttons.length} interactive button control(s).`,
    });
  }
  for (const form of report.forms) {
    if (form.hasRequiredFields) {
      findings.push({
        id: makeFindingId(),
        kind: 'observation',
        check: 'form_validation',
        pageUrl: report.url,
        message: `Form (${form.method} ${form.action}) exposes required-field validation across ${form.inputCount} field(s).`,
      });
    }
  }

  return findings;
}
