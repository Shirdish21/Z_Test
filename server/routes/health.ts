import { Router } from 'express';
import { getDependencyStatuses, serverConfig } from '../config.ts';
import { isAdminAuthVerificationReady } from '../middleware/auth.ts';
import { probeWorkerStatus } from '../services/workerClient.ts';
import type { HealthResponse } from '../../shared/types.ts';

export const healthRouter = Router();

const startedAt = Date.now();

healthRouter.get('/', async (_req, res) => {
  const adminAuthReady = isAdminAuthVerificationReady();
  const workerProbe =
    serverConfig.playwrightWorkerUrlConfigured && serverConfig.playwrightWorkerSecretConfigured
      ? await probeWorkerStatus()
      : undefined;
  const dependencies = getDependencyStatuses(adminAuthReady, workerProbe);

  const coreReady = dependencies
    .filter((d) => d.id === 'firebase-firestore' || d.id === 'firebase-token-verification')
    .every((d) => d.configured);

  const payload: HealthResponse = {
    status: coreReady ? 'ok' : 'degraded',
    timestamp: new Date().toISOString(),
    service: 'z-test-api',
    phase: 'Phase 2 — Real Playwright Testing Engine',
    uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000),
    dependencies,
  };

  res.status(coreReady ? 200 : 503).json(payload);
});
