import { Router, type Request, type Response } from 'express';
import { startDiscoveryRequestSchema, startExecutionRequestSchema } from '../../shared/schemas.ts';
import { requireAuth } from '../middleware/auth.ts';
import { validateTargetUrlForSsrf } from '../security/ssrf.ts';
import {
  WorkerUnavailableError,
  probeWorkerStatus,
  workerCancelDiscovery,
  workerCancelRun,
  workerFetchArtifact,
  workerGetDiscovery,
  workerGetRun,
  workerListDiscovery,
  workerListRuns,
  workerStartDiscovery,
  workerStartRun,
} from '../services/workerClient.ts';

export const engineRouter = Router();

engineRouter.use(requireAuth);

function sendEngineError(req: Request, res: Response, err: unknown) {
  if (err instanceof WorkerUnavailableError) {
    res.status(err.statusCode).json({
      error: {
        code: err.code,
        message: err.message,
        requestId: req.requestId,
      },
    });
    return;
  }
  res.status(500).json({
    error: {
      code: 'ENGINE_ERROR',
      message: err instanceof Error ? err.message : 'Unexpected execution engine error.',
      requestId: req.requestId,
    },
  });
}

function isSafeId(id: string): boolean {
  return /^[a-zA-Z0-9_-]{1,128}$/.test(id);
}

engineRouter.get('/status', async (_req, res) => {
  const status = await probeWorkerStatus();
  res.json(status);
});

// Discovery orchestration
engineRouter.post('/discovery', async (req, res) => {
  const parsed = startDiscoveryRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Invalid discovery launch request.',
        details: parsed.error.issues.reduce<Record<string, string[]>>((acc, issue) => {
          const key = issue.path.map(String).join('.') || 'body';
          acc[key] = acc[key] ? [...acc[key], issue.message] : [issue.message];
          return acc;
        }, {}),
        requestId: req.requestId,
      },
    });
    return;
  }

  const ssrf = await validateTargetUrlForSsrf(parsed.data.targetUrl);
  if (!ssrf.allowed || !ssrf.normalizedUrl) {
    res.status(400).json({
      error: {
        code: 'SSRF_BLOCKED',
        message: ssrf.reason ?? 'Target URL blocked by SSRF security policy.',
        requestId: req.requestId,
      },
    });
    return;
  }

  try {
    const job = await workerStartDiscovery(req.authUser!.uid, {
      projectId: parsed.data.projectId,
      targetUrl: ssrf.normalizedUrl,
      maxPages: parsed.data.maxPages,
      maxDepth: parsed.data.maxDepth,
      allowedPaths: parsed.data.allowedPaths,
      excludedPaths: parsed.data.excludedPaths,
      followInternalLinks: parsed.data.followInternalLinks,
      includeSubdomains: parsed.data.includeSubdomains,
      browser: parsed.data.browser,
      viewport: parsed.data.viewport,
      runBasicChecks: parsed.data.runBasicChecks,
      authorizationConfirmed: true,
      timeoutMs: parsed.data.timeoutMs,
    });
    res.status(202).json(job);
  } catch (err) {
    sendEngineError(req, res, err);
  }
});

engineRouter.get('/discovery', async (req, res) => {
  const projectId = typeof req.query.projectId === 'string' ? req.query.projectId.trim() : undefined;
  if (projectId && !isSafeId(projectId)) {
    res.status(400).json({ error: { code: 'INVALID_ID', message: 'Invalid projectId.', requestId: req.requestId } });
    return;
  }
  try {
    const jobs = await workerListDiscovery(req.authUser!.uid, projectId || undefined);
    res.json({ jobs });
  } catch (err) {
    sendEngineError(req, res, err);
  }
});

engineRouter.get('/discovery/:jobId', async (req, res) => {
  if (!isSafeId(req.params.jobId)) {
    res.status(400).json({ error: { code: 'INVALID_ID', message: 'Invalid jobId.', requestId: req.requestId } });
    return;
  }
  try {
    const job = await workerGetDiscovery(req.authUser!.uid, req.params.jobId);
    res.json(job);
  } catch (err) {
    sendEngineError(req, res, err);
  }
});

engineRouter.post('/discovery/:jobId/cancel', async (req, res) => {
  if (!isSafeId(req.params.jobId)) {
    res.status(400).json({ error: { code: 'INVALID_ID', message: 'Invalid jobId.', requestId: req.requestId } });
    return;
  }
  try {
    const job = await workerCancelDiscovery(req.authUser!.uid, req.params.jobId);
    res.json(job);
  } catch (err) {
    sendEngineError(req, res, err);
  }
});

// Test execution orchestration
engineRouter.post('/runs', async (req, res) => {
  const parsed = startExecutionRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Invalid execution launch request.',
        details: parsed.error.issues.reduce<Record<string, string[]>>((acc, issue) => {
          const key = issue.path.map(String).join('.') || 'body';
          acc[key] = acc[key] ? [...acc[key], issue.message] : [issue.message];
          return acc;
        }, {}),
        requestId: req.requestId,
      },
    });
    return;
  }

  const ssrf = await validateTargetUrlForSsrf(parsed.data.baseUrl);
  if (!ssrf.allowed || !ssrf.normalizedUrl) {
    res.status(400).json({
      error: {
        code: 'SSRF_BLOCKED',
        message: ssrf.reason ?? 'Target base URL blocked by SSRF security policy.',
        requestId: req.requestId,
      },
    });
    return;
  }

  try {
    const run = await workerStartRun(req.authUser!.uid, {
      ...parsed.data,
      baseUrl: ssrf.normalizedUrl,
    });
    res.status(202).json(run);
  } catch (err) {
    sendEngineError(req, res, err);
  }
});

engineRouter.get('/runs', async (req, res) => {
  const projectId = typeof req.query.projectId === 'string' ? req.query.projectId.trim() : undefined;
  if (projectId && !isSafeId(projectId)) {
    res.status(400).json({ error: { code: 'INVALID_ID', message: 'Invalid projectId.', requestId: req.requestId } });
    return;
  }
  try {
    const runs = await workerListRuns(req.authUser!.uid, projectId || undefined);
    res.json({ runs });
  } catch (err) {
    sendEngineError(req, res, err);
  }
});

engineRouter.get('/runs/:runId', async (req, res) => {
  if (!isSafeId(req.params.runId)) {
    res.status(400).json({ error: { code: 'INVALID_ID', message: 'Invalid runId.', requestId: req.requestId } });
    return;
  }
  try {
    const run = await workerGetRun(req.authUser!.uid, req.params.runId);
    res.json(run);
  } catch (err) {
    sendEngineError(req, res, err);
  }
});

engineRouter.post('/runs/:runId/cancel', async (req, res) => {
  if (!isSafeId(req.params.runId)) {
    res.status(400).json({ error: { code: 'INVALID_ID', message: 'Invalid runId.', requestId: req.requestId } });
    return;
  }
  try {
    const run = await workerCancelRun(req.authUser!.uid, req.params.runId);
    res.json(run);
  } catch (err) {
    sendEngineError(req, res, err);
  }
});

// Owner-scoped screenshot evidence proxy (never exposes worker URL or secret to browser)
engineRouter.get('/artifacts/:artifactId', async (req, res) => {
  if (!isSafeId(req.params.artifactId)) {
    res.status(400).json({ error: { code: 'INVALID_ID', message: 'Invalid artifactId.', requestId: req.requestId } });
    return;
  }
  try {
    const { buffer, mimeType } = await workerFetchArtifact(req.authUser!.uid, req.params.artifactId);
    res.setHeader('Content-Type', mimeType);
    res.setHeader('Content-Length', String(buffer.length));
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(buffer);
  } catch (err) {
    sendEngineError(req, res, err);
  }
});

// Explicit non-simulated boundary for future AI test generation phase
engineRouter.post('/ai-generate', (req, res) => {
  res.status(501).json({
    error: {
      code: 'AI_ANALYSIS_NOT_CONNECTED',
      message:
        'AI test generation is not yet enabled in Phase 2. Use the real Playwright discovery engine and Test Laboratory to author and execute automated test steps.',
      requestId: req.requestId,
    },
  });
});
