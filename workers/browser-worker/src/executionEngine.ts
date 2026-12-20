import type { Browser, BrowserContext, Page } from 'playwright';
import { artifactStore } from './artifactStore.ts';
import { createGuardedContext, launchIsolatedBrowser, safeCloseBrowser } from './browser.ts';
import { workerConfig } from './config.ts';
import { BrowserLaunchError } from './discoveryEngine.ts';
import { AmbiguousSelectorError, ElementNotFoundError, resolveLocatorCount, resolveUniqueLocator } from './locator.ts';
import type { WorkerRunInput, WorkerStepInput } from './schemas.ts';
import { validateUrlForWorkerFetch } from './ssrf.ts';
import type { ExecutionCaseResult, ExecutionRunJob, ExecutionStepResult } from './types.ts';

function resolveTargetUrl(rawTarget: string, baseUrl: string): string {
  const trimmed = rawTarget.trim();
  if (!trimmed) return baseUrl;
  try {
    return new URL(trimmed, baseUrl).toString();
  } catch {
    return trimmed;
  }
}

export async function runExecutionJob(
  job: ExecutionRunJob,
  input: WorkerRunInput,
  signal: AbortSignal
): Promise<void> {
  const startTime = Date.now();
  job.status = 'running';
  job.startedAt = new Date().toISOString();
  job.results = [];
  job.passedCount = 0;
  job.failedCount = 0;
  job.blockedCount = 0;
  job.skippedCount = 0;

  const baseCheck = await validateUrlForWorkerFetch(input.baseUrl, {
    allowLocalhost: workerConfig.allowLocalhostTargets,
  });
  if (!baseCheck.allowed) {
    job.status = 'blocked';
    job.errorMessage = baseCheck.reason ?? 'Base URL blocked by SSRF policy.';
    job.completedAt = new Date().toISOString();
    job.durationMs = Date.now() - startTime;
    return;
  }

  let browser: Browser | null = null;

  try {
    try {
      browser = await launchIsolatedBrowser(input.browser);
    } catch (err) {
      throw new BrowserLaunchError(
        err instanceof Error ? err.message : 'Failed to launch isolated Chromium browser.',
        err
      );
    }

    for (const tc of input.testCases) {
      if (signal.aborted) {
        job.results.push({
          testCaseId: tc.id,
          testCaseName: tc.name,
          status: 'cancelled',
          durationMs: 0,
          errorMessage: 'Run cancelled or timed out before this test case started.',
          failedUrl: null,
          consoleErrors: [],
          failedRequests: [],
          steps: [],
          failureScreenshotArtifactId: null,
        });
        job.skippedCount += 1;
        continue;
      }

      const caseResult = await executeSingleTestCase(browser, job, input, tc, signal);
      job.results.push(caseResult);

      if (caseResult.status === 'passed') job.passedCount += 1;
      else if (caseResult.status === 'failed') job.failedCount += 1;
      else if (caseResult.status === 'blocked') job.blockedCount += 1;
      else job.skippedCount += 1;
    }

    if (signal.aborted) {
      job.status = 'cancelled';
      job.errorMessage = job.errorMessage ?? 'Execution was cancelled or timed out.';
    } else if (job.failedCount > 0) {
      job.status = 'failed';
    } else if (job.blockedCount > 0 && job.passedCount === 0) {
      job.status = 'blocked';
    } else if (job.blockedCount > 0) {
      job.status = 'blocked';
    } else {
      job.status = 'passed';
    }
  } catch (err) {
    if (err instanceof BrowserLaunchError) {
      throw err;
    }
    job.status = signal.aborted ? 'cancelled' : 'failed';
    job.errorMessage = err instanceof Error ? err.message : 'Unexpected execution failure.';
  } finally {
    await safeCloseBrowser(browser, null);
    job.completedAt = new Date().toISOString();
    job.durationMs = Date.now() - startTime;
  }
}

async function executeSingleTestCase(
  browser: Browser,
  job: ExecutionRunJob,
  input: WorkerRunInput,
  tc: WorkerRunInput['testCases'][number],
  signal: AbortSignal
): Promise<ExecutionCaseResult> {
  const caseStart = Date.now();
  const consoleErrors: Array<{ text: string; location?: string }> = [];
  const failedRequests: Array<{ url: string; method: string; statusCode?: number; failureText?: string }> = [];
  const stepResults: ExecutionStepResult[] = [];

  let context: BrowserContext | null = null;
  let page: Page | null = null;
  let caseStatus: ExecutionCaseResult['status'] = 'passed';
  let caseError: string | null = null;
  let failedUrl: string | null = null;
  let failureScreenshotArtifactId: string | null = null;

  try {
    const guarded = await createGuardedContext(browser, input.viewport, {
      allowLocalhost: workerConfig.allowLocalhostTargets,
    });
    context = guarded.context;
    page = await context.newPage();
    page.setDefaultTimeout(10_000);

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
      consoleErrors.push({ text: `Uncaught exception: ${err.message}`.slice(0, 500) });
    });
    page.on('requestfailed', (req) => {
      failedRequests.push({
        url: req.url(),
        method: req.method(),
        failureText: req.failure()?.errorText ?? 'Request failed',
      });
    });
    page.on('response', (res) => {
      if (res.status() >= 400) {
        failedRequests.push({
          url: res.url(),
          method: res.request().method(),
          statusCode: res.status(),
          failureText: `HTTP ${res.status()}`,
        });
      }
    });

    const sortedSteps = [...tc.steps].sort((a, b) => a.order - b.order);

    let halted = false;
    for (const step of sortedSteps) {
      if (signal.aborted) {
        stepResults.push({
          order: step.order,
          action: step.action,
          actionType: step.actionType ?? null,
          selectorHint: step.selectorHint,
          expectedResult: step.expectedResult,
          actualResult: 'Cancelled before execution.',
          status: 'cancelled',
          durationMs: 0,
          url: page.url(),
          errorMessage: 'Execution cancelled or timed out.',
          screenshotArtifactId: null,
        });
        caseStatus = 'cancelled';
        caseError = 'Execution cancelled or timed out.';
        halted = true;
        continue;
      }

      if (halted) {
        stepResults.push({
          order: step.order,
          action: step.action,
          actionType: step.actionType ?? null,
          selectorHint: step.selectorHint,
          expectedResult: step.expectedResult,
          actualResult: 'Skipped due to earlier step outcome.',
          status: 'skipped',
          durationMs: 0,
          url: page.url(),
          errorMessage: null,
          screenshotArtifactId: null,
        });
        continue;
      }

      const stepRes = await executeStep(page, job, tc.id, step, input.baseUrl);
      stepResults.push(stepRes);

      if (stepRes.status === 'failed' || stepRes.status === 'blocked') {
        caseStatus = stepRes.status;
        caseError = stepRes.errorMessage;
        failedUrl = page.url();
        halted = true;

        if (!stepRes.screenshotArtifactId) {
          try {
            const shot = await page.screenshot({ type: 'png', fullPage: false, timeout: 6_000 });
            failureScreenshotArtifactId = artifactStore.saveScreenshot({
              ownerId: job.ownerId,
              projectId: job.projectId,
              runId: job.runId,
              label: `fail_${tc.id}_step${step.order}`,
              data: shot,
            });
            stepRes.screenshotArtifactId = failureScreenshotArtifactId;
          } catch {
            // Best-effort failure evidence capture
          }
        } else {
          failureScreenshotArtifactId = stepRes.screenshotArtifactId;
        }
      }
    }
  } catch (err) {
    caseStatus = 'failed';
    caseError = err instanceof Error ? err.message : 'Test case failed unexpectedly.';
    failedUrl = page?.url() ?? input.baseUrl;
  } finally {
    if (page) await page.close().catch(() => {});
    if (context) await context.close().catch(() => {});
  }

  return {
    testCaseId: tc.id,
    testCaseName: tc.name,
    status: caseStatus,
    durationMs: Date.now() - caseStart,
    errorMessage: caseError,
    failedUrl,
    consoleErrors,
    failedRequests,
    steps: stepResults,
    failureScreenshotArtifactId,
  };
}

async function executeStep(
  page: Page,
  job: ExecutionRunJob,
  testCaseId: string,
  step: WorkerStepInput,
  baseUrl: string
): Promise<ExecutionStepResult> {
  const start = Date.now();
  const baseResult: ExecutionStepResult = {
    order: step.order,
    action: step.action,
    actionType: step.actionType ?? null,
    selectorHint: step.selectorHint,
    expectedResult: step.expectedResult,
    actualResult: '',
    status: 'passed',
    durationMs: 0,
    url: page.url(),
    errorMessage: null,
    screenshotArtifactId: null,
  };

  if (!step.actionType) {
    return {
      ...baseResult,
      status: 'blocked',
      actualResult: 'Manual step has no structured actionType assigned.',
      errorMessage:
        'Assign an automation actionType (e.g., navigate, click, fill, assert_visible) to run this step in Playwright.',
      durationMs: Date.now() - start,
    };
  }

  const strategy = step.locatorStrategy ?? 'auto';
  const hint = step.selectorHint.trim();
  const val = step.value ?? '';

  try {
    switch (step.actionType) {
      case 'navigate': {
        const target = resolveTargetUrl(val || hint, baseUrl);
        const check = await validateUrlForWorkerFetch(target, {
          allowLocalhost: workerConfig.allowLocalhostTargets,
        });
        if (!check.allowed || !check.normalizedUrl) {
          return {
            ...baseResult,
            status: 'blocked',
            url: target,
            actualResult: 'Navigation blocked by SSRF policy.',
            errorMessage: check.reason ?? 'Target URL blocked by SSRF policy.',
            durationMs: Date.now() - start,
          };
        }
        const res = await page.goto(check.normalizedUrl, { waitUntil: 'domcontentloaded', timeout: 15_000 });
        const status = res?.status() ?? 0;
        baseResult.url = page.url();
        if (status >= 400) {
          return {
            ...baseResult,
            status: 'failed',
            actualResult: `Navigated to ${page.url()} but received HTTP ${status}.`,
            errorMessage: `HTTP error response: ${status}`,
            durationMs: Date.now() - start,
          };
        }
        baseResult.actualResult = `Navigated to ${page.url()} (HTTP ${status || 'ok'}).`;
        break;
      }

      case 'click': {
        const loc = await resolveUniqueLocator(page, hint, strategy);
        await loc.click({ timeout: 8_000 });
        baseResult.url = page.url();
        baseResult.actualResult = `Clicked element "${hint}".`;
        break;
      }

      case 'fill': {
        const loc = await resolveUniqueLocator(page, hint, strategy);
        await loc.fill(val, { timeout: 8_000 });
        baseResult.actualResult = `Filled "${hint}".`;
        break;
      }

      case 'clear': {
        const loc = await resolveUniqueLocator(page, hint, strategy);
        await loc.fill('', { timeout: 8_000 });
        baseResult.actualResult = `Cleared "${hint}".`;
        break;
      }

      case 'select': {
        const loc = await resolveUniqueLocator(page, hint, strategy);
        try {
          await loc.selectOption({ label: val }, { timeout: 8_000 });
        } catch {
          await loc.selectOption({ value: val }, { timeout: 8_000 });
        }
        baseResult.actualResult = `Selected "${val}" on "${hint}".`;
        break;
      }

      case 'check': {
        const loc = await resolveUniqueLocator(page, hint, strategy);
        await loc.check({ timeout: 8_000 });
        baseResult.actualResult = `Checked "${hint}".`;
        break;
      }

      case 'uncheck': {
        const loc = await resolveUniqueLocator(page, hint, strategy);
        await loc.uncheck({ timeout: 8_000 });
        baseResult.actualResult = `Unchecked "${hint}".`;
        break;
      }

      case 'submit': {
        const loc = await resolveUniqueLocator(page, hint, strategy);
        const tagName = await loc.evaluate((el) => el.tagName.toLowerCase());
        if (tagName === 'form') {
          await loc.evaluate((form) => {
            const f = form as HTMLFormElement;
            if (typeof f.requestSubmit === 'function') f.requestSubmit();
            else f.submit();
          });
        } else {
          await loc.click({ timeout: 8_000 });
        }
        baseResult.url = page.url();
        baseResult.actualResult = `Submitted "${hint}".`;
        break;
      }

      case 'wait_for': {
        const loc = await resolveUniqueLocator(page, hint, strategy);
        await loc.waitFor({ state: 'visible', timeout: 10_000 });
        baseResult.actualResult = `Element "${hint}" became visible.`;
        break;
      }

      case 'screenshot': {
        const shot = await page.screenshot({ type: 'png', fullPage: false, timeout: 8_000 });
        const artifactId = artifactStore.saveScreenshot({
          ownerId: job.ownerId,
          projectId: job.projectId,
          runId: job.runId,
          label: `${testCaseId}_step${step.order}`,
          data: shot,
        });
        if (!artifactId) {
          return {
            ...baseResult,
            status: 'failed',
            actualResult: 'Screenshot could not be saved (size limit exceeded or empty).',
            errorMessage: 'Screenshot artifact storage rejected buffer.',
            durationMs: Date.now() - start,
          };
        }
        baseResult.screenshotArtifactId = artifactId;
        baseResult.actualResult = `Captured PNG screenshot (${Math.round(shot.length / 1024)} KB).`;
        break;
      }

      case 'assert_visible': {
        const loc = await resolveUniqueLocator(page, hint, strategy);
        try {
          await loc.waitFor({ state: 'visible', timeout: 3_000 });
          baseResult.actualResult = `Element "${hint}" is visible.`;
        } catch {
          return {
            ...baseResult,
            status: 'failed',
            actualResult: `Element "${hint}" exists in DOM but is not visible.`,
            errorMessage: `Visibility assertion failed for "${hint}".`,
            durationMs: Date.now() - start,
          };
        }
        break;
      }

      case 'assert_text': {
        const loc = await resolveUniqueLocator(page, hint, strategy);
        const expected = val || step.expectedResult;
        const actual = ((await loc.textContent()) ?? '').replace(/\s+/g, ' ').trim();
        if (!actual.includes(expected)) {
          return {
            ...baseResult,
            status: 'failed',
            actualResult: `Actual text: "${actual.slice(0, 200)}"`,
            errorMessage: `Expected text to include "${expected}", got "${actual.slice(0, 200)}".`,
            durationMs: Date.now() - start,
          };
        }
        baseResult.actualResult = `Element text matched "${expected}".`;
        break;
      }

      case 'assert_url': {
        const expected = val || hint;
        const currentUrl = page.url();
        baseResult.url = currentUrl;
        if (!expected) {
          return {
            ...baseResult,
            status: 'blocked',
            actualResult: 'No expected URL pattern supplied.',
            errorMessage: 'Provide an expected URL or path in the step value field.',
            durationMs: Date.now() - start,
          };
        }
        if (!currentUrl.includes(expected)) {
          return {
            ...baseResult,
            status: 'failed',
            actualResult: `Current URL: ${currentUrl}`,
            errorMessage: `Expected URL to contain "${expected}", got "${currentUrl}".`,
            durationMs: Date.now() - start,
          };
        }
        baseResult.actualResult = `URL matched "${expected}".`;
        break;
      }

      case 'assert_count': {
        const expectedCount = Number.parseInt(val, 10);
        if (Number.isNaN(expectedCount) || expectedCount < 0) {
          return {
            ...baseResult,
            status: 'blocked',
            actualResult: `Invalid expected count "${val}".`,
            errorMessage: 'Provide a non-negative integer in the step value field for assert_count.',
            durationMs: Date.now() - start,
          };
        }
        const actualCount = await resolveLocatorCount(page, hint, strategy);
        if (actualCount !== expectedCount) {
          return {
            ...baseResult,
            status: 'failed',
            actualResult: `Found ${actualCount} matching element(s).`,
            errorMessage: `Expected count ${expectedCount} for "${hint}", found ${actualCount}.`,
            durationMs: Date.now() - start,
          };
        }
        baseResult.actualResult = `Element count verified: ${actualCount}.`;
        break;
      }

      case 'assert_enabled': {
        const loc = await resolveUniqueLocator(page, hint, strategy);
        const enabled = await loc.isEnabled();
        if (!enabled) {
          return {
            ...baseResult,
            status: 'failed',
            actualResult: `Element "${hint}" is disabled.`,
            errorMessage: `Expected "${hint}" to be enabled.`,
            durationMs: Date.now() - start,
          };
        }
        baseResult.actualResult = `Element "${hint}" is enabled.`;
        break;
      }

      case 'assert_disabled': {
        const loc = await resolveUniqueLocator(page, hint, strategy);
        const disabled = await loc.isDisabled();
        if (!disabled) {
          return {
            ...baseResult,
            status: 'failed',
            actualResult: `Element "${hint}" is enabled.`,
            errorMessage: `Expected "${hint}" to be disabled.`,
            durationMs: Date.now() - start,
          };
        }
        baseResult.actualResult = `Element "${hint}" is disabled.`;
        break;
      }
    }
  } catch (err) {
    if (err instanceof AmbiguousSelectorError || err instanceof ElementNotFoundError) {
      return {
        ...baseResult,
        status: 'blocked',
        url: page.url(),
        actualResult: err.message,
        errorMessage: err.message,
        durationMs: Date.now() - start,
      };
    }
    return {
      ...baseResult,
      status: 'failed',
      url: page.url(),
      actualResult: err instanceof Error ? err.message : 'Step execution failed.',
      errorMessage: err instanceof Error ? err.message : 'Step execution failed.',
      durationMs: Date.now() - start,
    };
  }

  baseResult.durationMs = Date.now() - start;
  return baseResult;
}
