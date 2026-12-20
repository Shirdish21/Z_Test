import fs from 'node:fs';
import path from 'node:path';
import type { ServiceDependencyStatus } from '../shared/types.ts';

export interface FirebaseClientConfigSummary {
  configured: boolean;
  projectId: string | null;
  firestoreDatabaseId: string | null;
  storageBucket: string | null;
}

export function loadFirebaseConfigSummary(): FirebaseClientConfigSummary {
  try {
    const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (!fs.existsSync(configPath)) {
      return {
        configured: false,
        projectId: null,
        firestoreDatabaseId: null,
        storageBucket: null,
      };
    }
    const raw = JSON.parse(fs.readFileSync(configPath, 'utf-8')) as Record<string, unknown>;
    const projectId = typeof raw.projectId === 'string' && raw.projectId.trim() ? raw.projectId.trim() : null;
    const firestoreDatabaseId =
      typeof raw.firestoreDatabaseId === 'string' && raw.firestoreDatabaseId.trim()
        ? raw.firestoreDatabaseId.trim()
        : null;
    const storageBucket =
      typeof raw.storageBucket === 'string' && raw.storageBucket.trim() ? raw.storageBucket.trim() : null;

    const isPlaceholder =
      projectId === 'remixed-project-id' || firestoreDatabaseId === 'remixed-firestore-database-id';

    return {
      configured: Boolean(projectId && firestoreDatabaseId && !isPlaceholder),
      projectId: isPlaceholder ? null : projectId,
      firestoreDatabaseId: isPlaceholder ? null : firestoreDatabaseId,
      storageBucket: isPlaceholder ? null : storageBucket,
    };
  } catch {
    return {
      configured: false,
      projectId: null,
      firestoreDatabaseId: null,
      storageBucket: null,
    };
  }
}

export const serverConfig = {
  port: Number.parseInt(process.env.PORT ?? '3000', 10) || 3000,
  nodeEnv: process.env.NODE_ENV ?? 'development',
  appUrl: process.env.APP_URL?.trim() || '',
  geminiApiKeyConfigured: Boolean(
    process.env.GEMINI_API_KEY &&
      process.env.GEMINI_API_KEY.trim().length > 0 &&
      process.env.GEMINI_API_KEY.trim() !== 'MY_GEMINI_API_KEY'
  ),
  playwrightWorkerUrl: process.env.PLAYWRIGHT_WORKER_URL?.trim().replace(/\/+$/, '') ?? '',
  playwrightWorkerSecret: process.env.PLAYWRIGHT_WORKER_SECRET?.trim() ?? '',
  playwrightWorkerUrlConfigured: Boolean(
    process.env.PLAYWRIGHT_WORKER_URL && process.env.PLAYWRIGHT_WORKER_URL.trim().length > 0
  ),
  playwrightWorkerSecretConfigured: Boolean(
    process.env.PLAYWRIGHT_WORKER_SECRET && process.env.PLAYWRIGHT_WORKER_SECRET.trim().length > 0
  ),
  credentialVaultKeyConfigured: Boolean(
    process.env.CREDENTIAL_VAULT_KEY && process.env.CREDENTIAL_VAULT_KEY.trim().length >= 32
  ),
  rateLimitWindowMs: Number.parseInt(process.env.RATE_LIMIT_WINDOW_MS ?? '900000', 10) || 900_000,
  rateLimitMaxRequests: Number.parseInt(process.env.RATE_LIMIT_MAX_REQUESTS ?? '120', 10) || 120,
};

export function getDependencyStatuses(
  adminAuthReady: boolean,
  workerProbe?: { reachable: boolean; browserReady: boolean; reason?: string }
): ServiceDependencyStatus[] {
  const fb = loadFirebaseConfigSummary();

  const workerConfigured = serverConfig.playwrightWorkerUrlConfigured && serverConfig.playwrightWorkerSecretConfigured;
  const workerStatus: ServiceDependencyStatus['status'] = !workerConfigured
    ? serverConfig.playwrightWorkerUrlConfigured
      ? 'configured'
      : 'not_configured'
    : workerProbe?.reachable && workerProbe.browserReady
      ? 'connected'
      : 'error';

  const workerDetails = !serverConfig.playwrightWorkerUrlConfigured
    ? 'PLAYWRIGHT_WORKER_URL is not configured. Deploy workers/browser-worker and configure PLAYWRIGHT_WORKER_URL and PLAYWRIGHT_WORKER_SECRET.'
    : !serverConfig.playwrightWorkerSecretConfigured
      ? 'PLAYWRIGHT_WORKER_URL is set, but PLAYWRIGHT_WORKER_SECRET is missing on the server.'
      : workerProbe?.reachable && workerProbe.browserReady
        ? 'Authenticated Playwright Chromium worker is reachable and ready for discovery and browser test execution.'
        : workerProbe?.reason ?? 'Configured Playwright worker is currently unreachable or browser runtime is unavailable.';

  return [
    {
      id: 'firebase-firestore',
      name: 'Cloud Firestore',
      category: 'infrastructure',
      status: fb.configured ? 'connected' : 'not_configured',
      configured: fb.configured,
      details: fb.configured
        ? `Provisioned database configured for project ${fb.projectId}. Access enforced via deployed Firestore security rules.`
        : 'firebase-applet-config.json is missing or incomplete.',
      requiredFor: 'Persistent storage for projects, environments, discovery settings, test suites, test cases, defects, and audit logs.',
    },
    {
      id: 'firebase-auth-client',
      name: 'Firebase Authentication',
      category: 'security',
      status: fb.configured ? 'configured' : 'not_configured',
      configured: fb.configured,
      details: fb.configured
        ? 'Google Sign-In is provisioned by default. Email/Password login requires enabling the Email/Password provider in Firebase Console.'
        : 'Firebase project configuration is missing.',
      requiredFor: 'User registration, login, session persistence, password reset, and email verification.',
    },
    {
      id: 'firebase-token-verification',
      name: 'Backend ID Token Verification',
      category: 'security',
      status: adminAuthReady ? 'connected' : 'not_configured',
      configured: adminAuthReady,
      details: adminAuthReady
        ? 'Server verifies Firebase ID tokens via firebase-admin/auth using projectId (no elevated IAM required).'
        : 'Server-side token verification could not initialize without a valid Firebase projectId.',
      requiredFor: 'Protecting backend REST endpoints against unauthenticated or spoofed callers.',
    },
    {
      id: 'firebase-admin-firestore',
      name: 'Server-Side Admin Firestore',
      category: 'infrastructure',
      status: 'not_configured',
      configured: false,
      details:
        'Not active on Google-hosted Starter Tier projects without IAM grants. Worker run results and screenshots are held in worker session memory unless upgraded to a user-owned Cloud project with roles/datastore.user and roles/storage.objectAdmin.',
      requiredFor: 'Durable server-side writes to testRuns, testResults, discovery reports, and artifact metadata.',
    },
    {
      id: 'playwright-worker',
      name: 'Playwright Testing & Discovery Worker',
      category: 'execution',
      status: workerStatus,
      configured: workerConfigured,
      details: workerDetails,
      requiredFor: 'Website discovery crawling, functional, UI, accessibility, performance, and regression execution.',
    },
    {
      id: 'gemini-ai',
      name: 'Gemini API (Server-Side)',
      category: 'ai',
      status: serverConfig.geminiApiKeyConfigured ? 'configured' : 'not_configured',
      configured: serverConfig.geminiApiKeyConfigured,
      details: serverConfig.geminiApiKeyConfigured
        ? 'GEMINI_API_KEY is present on the server environment; AI test generation workflows are scheduled for Phase 2.'
        : 'GEMINI_API_KEY is not configured. AI-powered test generation and failure analysis remain unavailable.',
      requiredFor: 'Generating structured test cases from discovered routes and analyzing execution failures.',
    },
    {
      id: 'cloud-storage',
      name: 'Firebase Cloud Storage',
      category: 'storage',
      status: fb.storageBucket ? 'configured' : 'not_configured',
      configured: Boolean(fb.storageBucket),
      details: fb.storageBucket
        ? `Bucket metadata (${fb.storageBucket}) is present. Evidence upload rules and worker adapters are scheduled for Phase 2.`
        : 'Storage bucket is not configured.',
      requiredFor: 'Storing screenshots, Playwright traces, HAR logs, videos, and exported reports.',
    },
    {
      id: 'credential-vault',
      name: 'Encrypted Credential Vault',
      category: 'security',
      status: serverConfig.credentialVaultKeyConfigured ? 'configured' : 'not_configured',
      configured: serverConfig.credentialVaultKeyConfigured,
      details: serverConfig.credentialVaultKeyConfigured
        ? 'Encryption key environment variable detected. Envelope encryption adapter is not yet activated in Phase 1.'
        : 'CREDENTIAL_VAULT_KEY is not configured. Plaintext credentials are never accepted or stored.',
      requiredFor: 'Securely storing target-application login secrets and third-party integration tokens.',
    },
  ];
}
