import { Router } from 'express';
import {
  defectInputSchema,
  discoveryConfigInputSchema,
  environmentInputSchema,
  projectInputSchema,
  testCaseInputSchema,
  testSuiteInputSchema,
  urlValidationRequestSchema,
} from '../../shared/schemas.ts';
import { requireAuth } from '../middleware/auth.ts';
import { validationRateLimiter } from '../middleware/rateLimit.ts';
import { validateTargetUrlForSsrf } from '../security/ssrf.ts';

export const validationRouter = Router();

validationRouter.use(requireAuth, validationRateLimiter);

function sendZodError(res: Parameters<Parameters<typeof validationRouter.post>[1]>[1], issues: ReadonlyArray<{ path: PropertyKey[]; message: string }>, requestId?: string) {
  const details: Record<string, string[]> = {};
  for (const issue of issues) {
    const key = issue.path.length > 0 ? issue.path.map(String).join('.') : '_root';
    details[key] = details[key] ? [...details[key], issue.message] : [issue.message];
  }
  res.status(400).json({
    error: {
      code: 'VALIDATION_ERROR',
      message: 'One or more fields failed validation.',
      details,
      requestId,
    },
  });
}

validationRouter.post('/url', async (req, res) => {
  const parsed = urlValidationRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    sendZodError(res, parsed.error.issues, req.requestId);
    return;
  }

  const ssrf = await validateTargetUrlForSsrf(parsed.data.url);
  if (!ssrf.allowed) {
    res.status(400).json({
      error: {
        code: 'URL_BLOCKED_BY_POLICY',
        message: ssrf.reason ?? 'Target URL is not allowed.',
        requestId: req.requestId,
      },
    });
    return;
  }

  res.json({
    valid: true,
    normalizedUrl: ssrf.normalizedUrl,
    hostname: ssrf.hostname,
    dnsStatus: ssrf.dnsStatus,
  });
});

validationRouter.post('/project', async (req, res) => {
  const parsed = projectInputSchema.safeParse(req.body);
  if (!parsed.success) {
    sendZodError(res, parsed.error.issues, req.requestId);
    return;
  }

  const ssrf = await validateTargetUrlForSsrf(parsed.data.baseUrl);
  if (!ssrf.allowed) {
    res.status(400).json({
      error: {
        code: 'URL_BLOCKED_BY_POLICY',
        message: ssrf.reason ?? 'Project base URL is not allowed.',
        details: { baseUrl: [ssrf.reason ?? 'Target URL blocked by SSRF policy.'] },
        requestId: req.requestId,
      },
    });
    return;
  }

  res.json({
    valid: true,
    data: {
      ...parsed.data,
      baseUrl: ssrf.normalizedUrl ?? parsed.data.baseUrl,
    },
    dnsStatus: ssrf.dnsStatus,
  });
});

validationRouter.post('/environment', async (req, res) => {
  const parsed = environmentInputSchema.safeParse(req.body);
  if (!parsed.success) {
    sendZodError(res, parsed.error.issues, req.requestId);
    return;
  }

  const ssrf = await validateTargetUrlForSsrf(parsed.data.baseUrl);
  if (!ssrf.allowed) {
    res.status(400).json({
      error: {
        code: 'URL_BLOCKED_BY_POLICY',
        message: ssrf.reason ?? 'Environment base URL is not allowed.',
        details: { baseUrl: [ssrf.reason ?? 'Target URL blocked by SSRF policy.'] },
        requestId: req.requestId,
      },
    });
    return;
  }

  res.json({
    valid: true,
    data: {
      ...parsed.data,
      baseUrl: ssrf.normalizedUrl ?? parsed.data.baseUrl,
    },
    dnsStatus: ssrf.dnsStatus,
  });
});

validationRouter.post('/discovery', async (req, res) => {
  const parsed = discoveryConfigInputSchema.safeParse(req.body);
  if (!parsed.success) {
    sendZodError(res, parsed.error.issues, req.requestId);
    return;
  }

  const ssrf = await validateTargetUrlForSsrf(parsed.data.targetUrl);
  if (!ssrf.allowed) {
    res.status(400).json({
      error: {
        code: 'URL_BLOCKED_BY_POLICY',
        message: ssrf.reason ?? 'Discovery target URL is not allowed.',
        details: { targetUrl: [ssrf.reason ?? 'Target URL blocked by SSRF policy.'] },
        requestId: req.requestId,
      },
    });
    return;
  }

  res.json({
    valid: true,
    data: {
      ...parsed.data,
      targetUrl: ssrf.normalizedUrl ?? parsed.data.targetUrl,
    },
    dnsStatus: ssrf.dnsStatus,
    ssrfPolicyApplied: true,
  });
});

validationRouter.post('/test-suite', (req, res) => {
  const parsed = testSuiteInputSchema.safeParse(req.body);
  if (!parsed.success) {
    sendZodError(res, parsed.error.issues, req.requestId);
    return;
  }
  res.json({ valid: true, data: parsed.data });
});

validationRouter.post('/test-case', (req, res) => {
  const parsed = testCaseInputSchema.safeParse(req.body);
  if (!parsed.success) {
    sendZodError(res, parsed.error.issues, req.requestId);
    return;
  }
  const normalizedSteps = parsed.data.steps.map((step, index) => ({
    order: index + 1,
    action: step.action,
    expectedResult: step.expectedResult,
    selectorHint: step.selectorHint ?? '',
  }));
  res.json({
    valid: true,
    data: {
      ...parsed.data,
      steps: normalizedSteps,
    },
  });
});

validationRouter.post('/defect', (req, res) => {
  const parsed = defectInputSchema.safeParse(req.body);
  if (!parsed.success) {
    sendZodError(res, parsed.error.issues, req.requestId);
    return;
  }
  res.json({ valid: true, data: parsed.data });
});
