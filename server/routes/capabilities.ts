import { Router } from 'express';
import { ARCHITECTURE_CONTRACTS } from '../../shared/workers.ts';
import { getDependencyStatuses, serverConfig } from '../config.ts';
import { isAdminAuthVerificationReady, requireAuth } from '../middleware/auth.ts';

export const capabilitiesRouter = Router();

capabilitiesRouter.use(requireAuth);

capabilitiesRouter.get('/', (_req, res) => {
  const dependencies = getDependencyStatuses(isAdminAuthVerificationReady());
  res.json({
    phase: 'phase_1',
    persistenceMode: 'client_firestore_with_security_rules',
    activeFeatures: [
      'firebase_authentication',
      'server_id_token_verification',
      'project_management_crud',
      'environment_configuration_crud',
      'website_discovery_configuration',
      'ssrf_url_validation',
      'test_suite_crud',
      'structured_test_case_crud',
      'defect_tracking_crud',
      'real_time_dashboard_aggregations',
      'audit_logging',
    ],
    unavailableFeatures: [
      {
        feature: 'automated_website_discovery',
        reason: serverConfig.playwrightWorkerUrlConfigured
          ? 'Playwright worker adapter is scheduled for Phase 2.'
          : 'PLAYWRIGHT_WORKER_URL is not configured.',
      },
      {
        feature: 'automated_test_execution',
        reason: 'Playwright browser worker service is not connected.',
      },
      {
        feature: 'ai_test_generation',
        reason: serverConfig.geminiApiKeyConfigured
          ? 'AI generation pipeline is scheduled for Phase 2.'
          : 'GEMINI_API_KEY is not configured on the server.',
      },
      {
        feature: 'encrypted_credential_vault',
        reason: serverConfig.credentialVaultKeyConfigured
          ? 'Vault adapter is scheduled for Phase 2.'
          : 'CREDENTIAL_VAULT_KEY is not configured.',
      },
    ],
    dependencies,
  });
});

capabilitiesRouter.get('/contracts', (_req, res) => {
  res.json({
    contracts: ARCHITECTURE_CONTRACTS,
  });
});
