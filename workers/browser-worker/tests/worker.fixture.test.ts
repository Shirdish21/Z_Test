// Must be set before importing worker config so localhost fixture is allowed in this test process only
process.env.ALLOW_LOCALHOST_TARGETS = 'true';

import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, describe, it } from 'node:test';
import { startFixtureServer, type FixtureServerHandle } from './fixtureServer.ts';

const TEST_SECRET = 'phase2-ephemeral-worker-secret-test-key-987654';
const OWNER_A = 'owner_alpha_1';
const OWNER_B = 'owner_beta_2';

let fixture: FixtureServerHandle;
let workerServer: http.Server;
let workerUrl: string;

async function pollJson<T extends { status: string }>(
  path: string,
  ownerId: string,
  timeoutMs = 45_000
): Promise<T> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const res = await fetch(`${workerUrl}${path}`, {
      headers: {
        'X-Worker-Secret': TEST_SECRET,
        'X-Owner-Id': ownerId,
      },
    });
    assert.equal(res.status, 200, `Expected 200 polling ${path}, got ${res.status}`);
    const body = (await res.json()) as T;
    if (!['queued', 'running'].includes(body.status)) {
      return body;
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Timed out waiting for job completion on ${path}`);
}

describe('Z-Test Playwright browser worker (real Chromium against local fixture)', () => {
  before(async () => {
    fixture = await startFixtureServer();
    const { createWorkerApp } = await import('../src/server.ts');
    const app = createWorkerApp({ secret: TEST_SECRET });
    workerServer = http.createServer(app);
    await new Promise<void>((resolve) => workerServer.listen(0, '127.0.0.1', () => resolve()));
    const addr = workerServer.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    workerUrl = `http://127.0.0.1:${port}`;
  });

  after(async () => {
    await new Promise<void>((resolve) => workerServer.close(() => resolve()));
    await fixture.close();
  });

  it('Check 1 & 10: /health reports Chromium ready; /v1 rejects missing/wrong secret', async () => {
    const healthRes = await fetch(`${workerUrl}/health`);
    assert.equal(healthRes.status, 200);
    const health = (await healthRes.json()) as {
      status: string;
      browserReady: boolean;
      supportedBrowsers: string[];
      activeJobs: number;
    };
    assert.equal(health.status, 'ok');
    assert.equal(health.browserReady, true);
    assert.deepEqual(health.supportedBrowsers, ['chromium']);

    // No secret -> 401
    const noSecret = await fetch(`${workerUrl}/v1/runs`, { headers: { 'X-Owner-Id': OWNER_A } });
    assert.equal(noSecret.status, 401);

    // Wrong secret -> 401
    const wrongSecret = await fetch(`${workerUrl}/v1/runs`, {
      headers: { 'X-Worker-Secret': 'wrong', 'X-Owner-Id': OWNER_A },
    });
    assert.equal(wrongSecret.status, 401);
  });

  it('Checks 2, 3, 4, 7, 8, 9: Discovery crawls fixture, respects limits, dedupes URLs, captures PNGs & classifies findings', async () => {
    const enqueueRes = await fetch(`${workerUrl}/v1/discovery`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Worker-Secret': TEST_SECRET,
      },
      body: JSON.stringify({
        ownerId: OWNER_A,
        projectId: 'proj_fixture',
        targetUrl: fixture.baseUrl,
        maxPages: 10,
        maxDepth: 2,
        allowedPaths: [],
        excludedPaths: [],
        followInternalLinks: true,
        includeSubdomains: false,
        browser: 'chromium',
        viewport: 'desktop',
        runBasicChecks: true,
        authorizationConfirmed: true,
      }),
    });
    assert.equal(enqueueRes.status, 202);
    const initial = (await enqueueRes.json()) as { jobId: string; status: string };
    assert.ok(initial.status === 'queued' || initial.status === 'running');

    const job = await pollJson<{
      jobId: string;
      status: string;
      pagesVisited: number;
      pages: Array<{
        url: string;
        title: string;
        statusCode: number;
        headings: Array<{ level: string; text: string }>;
        buttons: Array<{ text: string }>;
        forms: Array<{ inputCount: number; hasRequiredFields: boolean }>;
        images: Array<{ src: string; broken: boolean }>;
        consoleErrors: Array<{ text: string }>;
        screenshotArtifactId: string | null;
      }>;
      findings: Array<{ kind: string; check: string; pageUrl: string; targetUrl?: string; statusCode?: number; message: string }>;
    }>(`/v1/discovery/${initial.jobId}`, OWNER_A);

    assert.equal(job.status, 'completed');
    // Home + /about + /form + /console-error + /missing + /error = 6 unique pages (duplicates skipped!)
    assert.equal(job.pagesVisited, 6, `Expected 6 deduplicated pages, got ${job.pagesVisited}`);

    const homePage = job.pages.find((p) => p.url.endsWith('/') || p.url === fixture.baseUrl);
    assert.ok(homePage, 'Home page discovered');
    assert.equal(homePage.title, 'Z-Test Fixture Home');
    assert.ok(homePage.headings.some((h) => h.text.includes('Z-Test Fixture Home')));
    assert.ok(homePage.buttons.length >= 3);
    assert.ok(homePage.images.some((i) => i.src.includes('/ok.png') && !i.broken));
    assert.ok(homePage.images.some((i) => i.src.includes('/broken.png') && i.broken));
    assert.ok(homePage.screenshotArtifactId, 'Screenshot artifact captured');

    // Verify artifact bytes are a valid PNG for OWNER_A and blocked (404) for OWNER_B
    const artRes = await fetch(`${workerUrl}/v1/artifacts/${homePage.screenshotArtifactId}`, {
      headers: { 'X-Worker-Secret': TEST_SECRET, 'X-Owner-Id': OWNER_A },
    });
    assert.equal(artRes.status, 200);
    assert.equal(artRes.headers.get('content-type'), 'image/png');
    const bytes = Buffer.from(await artRes.arrayBuffer());
    assert.equal(bytes[0], 0x89);
    assert.equal(bytes[1], 0x50); // P
    assert.equal(bytes[2], 0x4e); // N
    assert.equal(bytes[3], 0x47); // G

    const crossOwnerArt = await fetch(`${workerUrl}/v1/artifacts/${homePage.screenshotArtifactId}`, {
      headers: { 'X-Worker-Secret': TEST_SECRET, 'X-Owner-Id': OWNER_B },
    });
    assert.equal(crossOwnerArt.status, 404);

    // Cross-owner job read -> 404
    const crossOwnerJob = await fetch(`${workerUrl}/v1/discovery/${initial.jobId}`, {
      headers: { 'X-Worker-Secret': TEST_SECRET, 'X-Owner-Id': OWNER_B },
    });
    assert.equal(crossOwnerJob.status, 404);

    const formPage = job.pages.find((p) => p.url.endsWith('/form'));
    assert.ok(formPage && formPage.forms.length === 1 && formPage.forms[0].hasRequiredFields);

    // Findings properly distinguish failures vs observations
    assert.ok(job.findings.some((f) => f.kind === 'failure' && f.check === 'broken_image'));
    assert.ok(job.findings.some((f) => f.kind === 'failure' && f.check === 'console_error'));
    assert.ok(job.findings.some((f) => f.kind === 'failure' && f.check === 'broken_link' && f.statusCode === 404));
    assert.ok(job.findings.some((f) => f.kind === 'failure' && f.check === 'broken_link' && f.statusCode === 500));
    assert.ok(job.findings.some((f) => f.kind === 'observation' && f.check === 'form_validation'));
    assert.ok(job.findings.some((f) => f.kind === 'observation' && f.check === 'interactive_control'));

    // Verify maxPages=2 and maxDepth=0 cap is respected
    const capRes = await fetch(`${workerUrl}/v1/discovery`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Worker-Secret': TEST_SECRET },
      body: JSON.stringify({
        ownerId: OWNER_A,
        projectId: 'proj_fixture',
        targetUrl: fixture.baseUrl,
        maxPages: 2,
        maxDepth: 0,
        authorizationConfirmed: true,
      }),
    });
    const capInitial = (await capRes.json()) as { jobId: string };
    const capJob = await pollJson<{ status: string; pagesVisited: number }>(`/v1/discovery/${capInitial.jobId}`, OWNER_A);
    assert.equal(capJob.status, 'completed');
    assert.equal(capJob.pagesVisited, 1, 'maxDepth=0 should visit only root URL');
  });

  it('Checks 5, 6, 7, 9, 12: Real test execution supports all actions, assertions, ambiguity detection, failure evidence, and cleanup', async () => {
    const enqueueRes = await fetch(`${workerUrl}/v1/runs`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Worker-Secret': TEST_SECRET,
      },
      body: JSON.stringify({
        ownerId: OWNER_A,
        projectId: 'proj_fixture',
        suiteId: 'suite_fixture',
        name: 'Fixture End-to-End Verification',
        baseUrl: fixture.baseUrl,
        browser: 'chromium',
        viewport: 'desktop',
        authorizationConfirmed: true,
        testCases: [
          {
            id: 'tc_pass_flow',
            name: 'Passing form, controls, and assertions',
            steps: [
              { order: 1, action: 'Open home page', actionType: 'navigate', selectorHint: '', value: '/', expectedResult: 'Home loads' },
              { order: 2, action: 'Click action button', actionType: 'click', selectorHint: 'testid=action-btn', expectedResult: 'DOM updates' },
              { order: 3, action: 'Verify action text', actionType: 'assert_text', selectorHint: 'testid=action-output', value: 'Action Executed', expectedResult: 'Text changes' },
              { order: 4, action: 'Check duplicate count', actionType: 'assert_count', selectorHint: 'role=button[name="Duplicate Action"]', value: '2', expectedResult: '2 buttons exist' },
              { order: 5, action: 'Open form', actionType: 'navigate', selectorHint: '', value: '/form', expectedResult: 'Form loads' },
              { order: 6, action: 'Verify form URL', actionType: 'assert_url', selectorHint: '', value: '/form', expectedResult: 'URL contains /form' },
              { order: 7, action: 'Fill email', actionType: 'fill', selectorHint: 'label=Work Email', value: 'temp@example.com', expectedResult: 'Filled' },
              { order: 8, action: 'Clear email', actionType: 'clear', selectorHint: 'label=Work Email', expectedResult: 'Cleared' },
              { order: 9, action: 'Fill final email', actionType: 'fill', selectorHint: 'label=Work Email', value: 'qa@example.com', expectedResult: 'Filled' },
              { order: 10, action: 'Select role', actionType: 'select', selectorHint: 'label=Role', value: 'Developer', expectedResult: 'Selected' },
              { order: 11, action: 'Check alerts', actionType: 'check', selectorHint: 'label=Enable Alerts', expectedResult: 'Checked' },
              { order: 12, action: 'Uncheck alerts', actionType: 'uncheck', selectorHint: 'label=Enable Alerts', expectedResult: 'Unchecked' },
              { order: 13, action: 'Check alerts again', actionType: 'check', selectorHint: 'label=Enable Alerts', expectedResult: 'Checked' },
              { order: 14, action: 'Assert submit enabled', actionType: 'assert_enabled', selectorHint: '#submit-btn', expectedResult: 'Enabled' },
              { order: 15, action: 'Assert locked disabled', actionType: 'assert_disabled', selectorHint: '#disabled-btn', expectedResult: 'Disabled' },
              { order: 16, action: 'Submit form', actionType: 'submit', selectorHint: '#pref-form', expectedResult: 'Submitted' },
              { order: 17, action: 'Wait for result', actionType: 'wait_for', selectorHint: 'testid=form-result', expectedResult: 'Result visible' },
              { order: 18, action: 'Verify result text', actionType: 'assert_text', selectorHint: 'testid=form-result', value: 'qa@example.com (dev, alerts=true)', expectedResult: 'Saved output shown' },
              { order: 19, action: 'Capture screenshot', actionType: 'screenshot', selectorHint: '', expectedResult: 'PNG saved' },
            ],
          },
          {
            id: 'tc_fail_hidden',
            name: 'Non-visible element assertion fails honestly',
            steps: [
              { order: 1, action: 'Open home page', actionType: 'navigate', selectorHint: '', value: '/', expectedResult: 'Home loads' },
              { order: 2, action: 'Assert hidden element visible', actionType: 'assert_visible', selectorHint: 'testid=hidden-note', expectedResult: 'Fails because display:none' },
            ],
          },
          {
            id: 'tc_block_ambiguous',
            name: 'Ambiguous duplicate button selector is explicitly blocked',
            steps: [
              { order: 1, action: 'Open home page', actionType: 'navigate', selectorHint: '', value: '/', expectedResult: 'Home loads' },
              { order: 2, action: 'Click ambiguous button', actionType: 'click', selectorHint: 'Duplicate Action', expectedResult: 'Rejected explicitly' },
            ],
          },
          {
            id: 'tc_fail_500',
            name: 'HTTP 500 error page fails navigation check',
            steps: [
              { order: 1, action: 'Open error page', actionType: 'navigate', selectorHint: '', value: '/error', expectedResult: 'HTTP 500 detected' },
            ],
          },
          {
            id: 'tc_block_manual',
            name: 'Legacy manual step without actionType is marked blocked',
            steps: [
              { order: 1, action: 'Verify visually', selectorHint: '', expectedResult: 'Looks clean' },
            ],
          },
        ],
      }),
    });

    assert.equal(enqueueRes.status, 202);
    const initial = (await enqueueRes.json()) as { runId: string };
    const run = await pollJson<{
      status: string;
      passedCount: number;
      failedCount: number;
      blockedCount: number;
      results: Array<{
        testCaseId: string;
        status: string;
        errorMessage: string | null;
        failureScreenshotArtifactId: string | null;
        steps: Array<{ order: number; status: string; screenshotArtifactId: string | null }>;
      }>;
    }>(`/v1/runs/${initial.runId}`, OWNER_A);

    assert.equal(run.status, 'failed');
    assert.equal(run.passedCount, 1);
    assert.equal(run.failedCount, 2);
    assert.equal(run.blockedCount, 2);

    const passCase = run.results.find((r) => r.testCaseId === 'tc_pass_flow')!;
    assert.equal(passCase.status, 'passed');
    const step19 = passCase.steps.find((s) => s.order === 19)!;
    assert.ok(step19.screenshotArtifactId, 'Step 19 screenshot captured');

    const hiddenCase = run.results.find((r) => r.testCaseId === 'tc_fail_hidden')!;
    assert.equal(hiddenCase.status, 'failed');
    assert.ok(hiddenCase.failureScreenshotArtifactId, 'Failure screenshot captured for hidden assertion');

    const ambigCase = run.results.find((r) => r.testCaseId === 'tc_block_ambiguous')!;
    assert.equal(ambigCase.status, 'blocked');
    assert.match(ambigCase.errorMessage ?? '', /Ambiguous selector/i);

    const err500Case = run.results.find((r) => r.testCaseId === 'tc_fail_500')!;
    assert.equal(err500Case.status, 'failed');
    assert.match(err500Case.errorMessage ?? '', /500/);

    const manualCase = run.results.find((r) => r.testCaseId === 'tc_block_manual')!;
    assert.equal(manualCase.status, 'blocked');

    // Check 12: verify zero active jobs remain after completion (browsers cleaned up)
    const healthAfter = (await (await fetch(`${workerUrl}/health`)).json()) as { activeJobs: number };
    assert.equal(healthAfter.activeJobs, 0);
  });
});
