import crypto from 'node:crypto';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import express, { type NextFunction, type Request, type Response } from 'express';
import helmet from 'helmet';
import { artifactStore } from './artifactStore.ts';
import { workerConfig } from './config.ts';
import { jobManager } from './jobManager.ts';
import { workerDiscoverySchema, workerRunSchema } from './schemas.ts';

function timingSafeEqualString(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function formatZodIssues(issues: Array<{ path: PropertyKey[]; message: string }>) {
  return issues.map((issue) => ({
    path: issue.path.map(String).join('.'),
    message: issue.message,
  }));
}

export function createWorkerApp(options: { secret?: string } = {}) {
  const app = express();
  app.use(helmet());
  app.use(express.json({ limit: '512kb' }));

  const getSecret = () => options.secret ?? workerConfig.secret;

  // Unauthenticated readiness probe exposing non-sensitive runtime status only
  app.get('/health', (_req, res) => {
    const executableFound = Boolean(workerConfig.executablePath && fs.existsSync(workerConfig.executablePath));
    const secretConfigured = getSecret().length > 0;
    res.status(200).json({
      status: executableFound && secretConfigured ? 'ok' : 'degraded',
      service: 'z-test-browser-worker',
      browserReady: executableFound,
      executableFound,
      secretConfigured,
      supportedBrowsers: ['chromium'],
      activeJobs: jobManager.activeJobs(),
      queuedJobs: jobManager.queuedJobs(),
      maxConcurrency: workerConfig.maxConcurrency,
      artifactCount: artifactStore.count(),
      allowLocalhostTargets: workerConfig.allowLocalhostTargets,
      timestamp: new Date().toISOString(),
    });
  });

  // Fail-closed secret verification for all /v1 routes
  app.use('/v1', (req: Request, res: Response, next: NextFunction) => {
    const configuredSecret = getSecret();
    if (!configuredSecret) {
      res.status(503).json({
        error: {
          code: 'WORKER_SECRET_NOT_CONFIGURED',
          message: 'PLAYWRIGHT_WORKER_SECRET must be set on the worker before accepting jobs.',
        },
      });
      return;
    }

    const provided = req.header('x-worker-secret') ?? '';
    if (!provided || !timingSafeEqualString(provided, configuredSecret)) {
      res.status(401).json({
        error: {
          code: 'UNAUTHORIZED_WORKER_CALL',
          message: 'Missing or invalid X-Worker-Secret header.',
        },
      });
      return;
    }
    next();
  });

  const requireOwnerHeader = (req: Request, res: Response): string | null => {
    const ownerId = (req.header('x-owner-id') ?? '').trim();
    if (!ownerId || !/^[a-zA-Z0-9_-]{1,128}$/.test(ownerId)) {
      res.status(400).json({
        error: {
          code: 'MISSING_OWNER_ID',
          message: 'Valid X-Owner-Id header is required.',
        },
      });
      return null;
    }
    return ownerId;
  };

  // Discovery endpoints
  app.post('/v1/discovery', (req, res) => {
    const parsed = workerDiscoverySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid discovery request payload.',
          details: formatZodIssues(parsed.error.issues),
        },
      });
      return;
    }
    const job = jobManager.enqueueDiscovery(parsed.data);
    res.status(202).json(job);
  });

  app.get('/v1/discovery', (req, res) => {
    const ownerId = requireOwnerHeader(req, res);
    if (!ownerId) return;
    const projectId = typeof req.query.projectId === 'string' ? req.query.projectId.trim() : undefined;
    res.json({ jobs: jobManager.listDiscoveryOwned(ownerId, projectId || undefined) });
  });

  app.get('/v1/discovery/:jobId', (req, res) => {
    const ownerId = requireOwnerHeader(req, res);
    if (!ownerId) return;
    const job = jobManager.getDiscoveryOwned(req.params.jobId, ownerId);
    if (!job) {
      res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Discovery job not found.' } });
      return;
    }
    res.json(job);
  });

  app.post('/v1/discovery/:jobId/cancel', (req, res) => {
    const ownerId = requireOwnerHeader(req, res);
    if (!ownerId) return;
    const job = jobManager.cancelDiscoveryOwned(req.params.jobId, ownerId);
    if (!job) {
      res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Discovery job not found.' } });
      return;
    }
    res.json(job);
  });

  // Test Execution endpoints
  app.post('/v1/runs', (req, res) => {
    const parsed = workerRunSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid test run payload.',
          details: formatZodIssues(parsed.error.issues),
        },
      });
      return;
    }
    const job = jobManager.enqueueRun(parsed.data);
    res.status(202).json(job);
  });

  app.get('/v1/runs', (req, res) => {
    const ownerId = requireOwnerHeader(req, res);
    if (!ownerId) return;
    const projectId = typeof req.query.projectId === 'string' ? req.query.projectId.trim() : undefined;
    res.json({ runs: jobManager.listRunsOwned(ownerId, projectId || undefined) });
  });

  app.get('/v1/runs/:runId', (req, res) => {
    const ownerId = requireOwnerHeader(req, res);
    if (!ownerId) return;
    const run = jobManager.getRunOwned(req.params.runId, ownerId);
    if (!run) {
      res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Execution run not found.' } });
      return;
    }
    res.json(run);
  });

  app.post('/v1/runs/:runId/cancel', (req, res) => {
    const ownerId = requireOwnerHeader(req, res);
    if (!ownerId) return;
    const run = jobManager.cancelRunOwned(req.params.runId, ownerId);
    if (!run) {
      res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Execution run not found.' } });
      return;
    }
    res.json(run);
  });

  // Evidence artifact retrieval (strictly owner-scoped)
  app.get('/v1/artifacts/:artifactId', (req, res) => {
    const ownerId = requireOwnerHeader(req, res);
    if (!ownerId) return;
    const item = artifactStore.getOwned(req.params.artifactId, ownerId);
    if (!item) {
      res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Artifact not found.' } });
      return;
    }
    res.setHeader('Content-Type', item.mimeType);
    res.setHeader('Content-Length', String(item.sizeBytes));
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(item.data);
  });

  // Express 5 safe catch-all 404 handler
  app.use((_req, res) => {
    res.status(404).json({
      error: {
        code: 'NOT_FOUND',
        message: 'Worker endpoint not found.',
      },
    });
  });

  app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    console.error('[browser-worker] unhandled error:', err.message);
    res.status(500).json({
      error: {
        code: 'INTERNAL_WORKER_ERROR',
        message: 'Browser worker encountered an internal error.',
      },
    });
  });

  return app;
}

const isMain = process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url;
if (isMain) {
  const app = createWorkerApp();
  app.listen(workerConfig.port, '127.0.0.1', () => {
    console.log(
      `Z-Test Playwright browser worker listening on http://127.0.0.1:${workerConfig.port} (chromiumReady=${Boolean(
        workerConfig.executablePath
      )}, secretSet=${workerConfig.secret.length > 0})`
    );
  });
}
