import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  defectInputSchema,
  discoveryConfigInputSchema,
  entityIdSchema,
  isValidHttpUrl,
  projectInputSchema,
  testCaseInputSchema,
  testSuiteInputSchema,
  userProfileUpdateSchema,
} from '../shared/schemas.ts';
import { isBlockedIpAddress, validateUrlSyntaxForSsrf } from '../server/security/ssrf.ts';
import { getDependencyStatuses } from '../server/config.ts';

describe('URL validation', () => {
  it('accepts valid public HTTP and HTTPS URLs', () => {
    assert.equal(isValidHttpUrl('https://example.com'), true);
    assert.equal(isValidHttpUrl('http://staging.example.org/app?tab=1'), true);
  });

  it('rejects unsupported schemes, malformed inputs, and embedded credentials', () => {
    assert.equal(isValidHttpUrl('javascript:alert(1)'), false);
    assert.equal(isValidHttpUrl('data:text/html,<h1>hi</h1>'), false);
    assert.equal(isValidHttpUrl('ftp://example.com/file'), false);
    assert.equal(isValidHttpUrl('https://user:pass@example.com'), false);
    assert.equal(isValidHttpUrl('not-a-url'), false);
    assert.equal(isValidHttpUrl(''), false);
  });
});

describe('SSRF protection policy', () => {
  it('blocks loopback, private networks, link-local metadata, and internal hosts', () => {
    const blockedUrls = [
      'http://localhost:3000',
      'http://127.0.0.1/admin',
      'http://10.0.0.1/internal',
      'http://172.16.0.5',
      'http://192.168.1.10',
      'http://169.254.169.254/latest/meta-data/',
      'http://metadata.google.internal/computeMetadata/v1/',
      'http://[::1]/',
      'http://0.0.0.0/',
      'http://service.internal/api',
      'http://printer.local',
      'http://2130706433/',
      'http://0x7f000001/',
    ];
    for (const url of blockedUrls) {
      const result = validateUrlSyntaxForSsrf(url);
      assert.equal(result.allowed, false, `Expected ${url} to be blocked`);
    }
  });

  it('blocks IPv4-mapped IPv6 loopback and private addresses', () => {
    assert.equal(isBlockedIpAddress('::ffff:127.0.0.1').blocked, true);
    assert.equal(isBlockedIpAddress('::ffff:169.254.169.254').blocked, true);
    assert.equal(isBlockedIpAddress('fc00::1').blocked, true);
    assert.equal(isBlockedIpAddress('fe80::1').blocked, true);
    assert.equal(isBlockedIpAddress('93.184.216.34').blocked, false);
  });

  it('allows valid public HTTPS origins', () => {
    const result = validateUrlSyntaxForSsrf('https://example.com/app');
    assert.equal(result.allowed, true);
    assert.equal(result.hostname, 'example.com');
  });
});

describe('Shared Zod validation schemas', () => {
  it('validates project input and enforces field constraints', () => {
    const valid = projectInputSchema.safeParse({
      name: 'Customer Portal',
      description: 'Core web app',
      baseUrl: 'https://staging.example.com',
      environmentName: 'Staging',
      environmentType: 'staging',
      defaultBrowser: 'chromium',
      defaultViewport: 'desktop',
    });
    assert.equal(valid.success, true);

    const invalidScheme = projectInputSchema.safeParse({
      name: 'Bad Scheme',
      baseUrl: 'javascript:void(0)',
      environmentName: 'Dev',
      environmentType: 'development',
      defaultBrowser: 'chromium',
      defaultViewport: 'desktop',
    });
    assert.equal(invalidScheme.success, false);
  });

  it('validates discovery configuration bounds and path patterns', () => {
    const valid = discoveryConfigInputSchema.safeParse({
      projectId: 'proj_123',
      targetUrl: 'https://example.com',
      maxPages: 50,
      maxDepth: 3,
      allowedPaths: ['/app', '/docs'],
      excludedPaths: ['/logout'],
      followInternalLinks: true,
      includeSubdomains: false,
      requiresAuthentication: false,
      authMode: 'none',
      browser: 'chromium',
      viewport: 'desktop',
    });
    assert.equal(valid.success, true);

    const badPath = discoveryConfigInputSchema.safeParse({
      projectId: 'proj_123',
      targetUrl: 'https://example.com',
      maxPages: 50,
      maxDepth: 3,
      allowedPaths: ['no-leading-slash'],
    });
    assert.equal(badPath.success, false);

    const excessivePages = discoveryConfigInputSchema.safeParse({
      projectId: 'proj_123',
      targetUrl: 'https://example.com',
      maxPages: 9999,
      maxDepth: 3,
    });
    assert.equal(excessivePages.success, false);
  });

  it('validates structured test suites and ordered test cases', () => {
    assert.equal(
      testSuiteInputSchema.safeParse({ projectId: 'proj-1', name: 'Auth Suite', description: '' }).success,
      true
    );

    const validCase = testCaseInputSchema.safeParse({
      projectId: 'proj-1',
      suiteId: 'suite-1',
      name: 'User signs in',
      description: 'Valid credentials authenticate',
      category: 'Functional',
      priority: 'high',
      preconditions: 'Account exists',
      steps: [
        { order: 1, action: 'Enter email and password', expectedResult: 'Inputs populated' },
        { order: 2, action: 'Click sign in', expectedResult: 'Redirects to overview' },
      ],
      expectedResults: 'Session established',
    });
    assert.equal(validCase.success, true);

    const emptySteps = testCaseInputSchema.safeParse({
      projectId: 'proj-1',
      suiteId: 'suite-1',
      name: 'No steps case',
      category: 'UI',
      priority: 'low',
      steps: [],
      expectedResults: 'Should fail validation',
    });
    assert.equal(emptySteps.success, false);
  });

  it('validates defect input, entity IDs, and profile updates', () => {
    assert.equal(entityIdSchema.safeParse('valid_ID-123').success, true);
    assert.equal(entityIdSchema.safeParse('../escape').success, false);
    assert.equal(entityIdSchema.safeParse('a'.repeat(129)).success, false);

    assert.equal(
      defectInputSchema.safeParse({
        projectId: 'proj-1',
        title: 'Button overlap on mobile',
        severity: 'high',
        status: 'open',
        category: 'UI',
      }).success,
      true
    );

    assert.equal(
      userProfileUpdateSchema.safeParse({ displayName: 'Alex Morgan', organization: 'QA' }).success,
      true
    );
    assert.equal(
      userProfileUpdateSchema.safeParse({ displayName: '', organization: 'QA' }).success,
      false
    );
  });
});

describe('Server dependency health reporting', () => {
  it('never marks unconfigured Phase 2 workers as connected', () => {
    const statuses = getDependencyStatuses(false);
    const playwright = statuses.find((s) => s.id === 'playwright-worker');
    const adminFirestore = statuses.find((s) => s.id === 'firebase-admin-firestore');
    assert.ok(playwright);
    assert.notEqual(playwright.status, 'connected');
    assert.ok(adminFirestore);
    assert.equal(adminFirestore.configured, false);
  });
});
