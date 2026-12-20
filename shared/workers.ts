import type {
  ArtifactRecord,
  BrowserType,
  DiscoveryConfig,
  TestCategory,
  TestCase,
  TestResult,
  TestRun,
  ViewportPreset,
} from './types.ts';

/**
 * Architectural contracts for Phase 2+ independently deployable testing workers
 * and server-side services.
 *
 * IMPORTANT: None of these interfaces have mock or stubbed success implementations.
 * Concrete adapters will be wired once the corresponding runtime dependencies
 * (Playwright worker container, Gemini server integration, Cloud Storage bucket,
 * KMS/vault encryption key) are provisioned and configured.
 */

export interface WorkerHealthStatus {
  workerId: string;
  available: boolean;
  reason?: string;
}

export interface ExecutionContext {
  requestId: string;
  ownerId: string;
  projectId: string;
  runId: string;
  baseUrl: string;
  browser: BrowserType;
  viewport: ViewportPreset;
  timeoutMs: number;
  authorizationScopeConfirmed: boolean;
}

export interface ExecutionRequest {
  projectId: string;
  suiteId?: string;
  testCaseIds: string[];
  environmentId?: string;
  browser: BrowserType;
  viewport: ViewportPreset;
  category: TestCategory;
}

export interface DiscoveredRoute {
  url: string;
  depth: number;
  title: string;
  statusCode: number;
  interactiveElementCount: number;
  formCount: number;
}

export interface DiscoveryJobResult {
  jobId: string;
  startedAt: string;
  completedAt: string;
  pagesVisited: number;
  routes: DiscoveredRoute[];
  warnings: string[];
}

export interface WebsiteDiscoveryWorker {
  readonly kind: 'website_discovery';
  checkHealth(): Promise<WorkerHealthStatus>;
  discover(config: DiscoveryConfig, context: ExecutionContext): Promise<DiscoveryJobResult>;
  cancel(jobId: string): Promise<void>;
}

export interface PlaywrightBrowserWorker {
  readonly kind: 'playwright_browser';
  checkHealth(): Promise<WorkerHealthStatus>;
  executeBatch(
    request: ExecutionRequest,
    cases: TestCase[],
    context: ExecutionContext
  ): Promise<{ run: TestRun; results: TestResult[]; artifacts: ArtifactRecord[] }>;
  cancel(runId: string): Promise<void>;
}

export interface TestExecutor<TCategory extends TestCategory = TestCategory> {
  readonly category: TCategory;
  checkHealth(): Promise<WorkerHealthStatus>;
  execute(testCase: TestCase, context: ExecutionContext): Promise<TestResult>;
}

export type FunctionalTestExecutor = TestExecutor<'Functional'>;
export type ApiTestExecutor = TestExecutor<'API'>;
export type AccessibilityTestExecutor = TestExecutor<'Accessibility'>;
export type PerformanceTestExecutor = TestExecutor<'Performance'>;
export type SecurityTestExecutor = TestExecutor<'Security'>;
export type RegressionTestExecutor = TestExecutor<'Regression'>;

export interface EvidenceCollectionService {
  checkHealth(): Promise<WorkerHealthStatus>;
  storeArtifact(
    context: ExecutionContext,
    payload: {
      type: ArtifactRecord['type'];
      fileName: string;
      mimeType: string;
      data: Uint8Array;
    }
  ): Promise<ArtifactRecord>;
}

export interface AiAnalysisService {
  checkHealth(): Promise<WorkerHealthStatus>;
  suggestTestCases(input: {
    projectId: string;
    discoveredRoutes: DiscoveredRoute[];
    categories: TestCategory[];
  }): Promise<Array<Omit<TestCase, 'id' | 'ownerId' | 'suiteId' | 'createdAt' | 'updatedAt'>>>;
  summarizeFailure(result: TestResult): Promise<{ rootCauseHint: string; suggestedSeverity: string }>;
}

export interface ReportGenerationService {
  checkHealth(): Promise<WorkerHealthStatus>;
  generateRunReport(run: TestRun, results: TestResult[], format: 'json' | 'csv' | 'html'): Promise<ArtifactRecord>;
}

export interface EncryptedCredentialVaultService {
  checkHealth(): Promise<WorkerHealthStatus>;
  storeSecret(ownerId: string, projectId: string, referenceKey: string, plaintextSecret: string): Promise<{ referenceId: string }>;
  resolveSecret(ownerId: string, projectId: string, referenceId: string): Promise<string>;
  deleteSecret(ownerId: string, projectId: string, referenceId: string): Promise<void>;
}

export interface ArchitectureContractSummary {
  id: string;
  name: string;
  interfaceName: string;
  deploymentModel: 'separate_worker' | 'server_module' | 'cloud_storage';
  status: 'not_configured';
  description: string;
  prerequisite: string;
}

export const ARCHITECTURE_CONTRACTS: ArchitectureContractSummary[] = [
  {
    id: 'website-discovery-worker',
    name: 'Website Discovery Worker',
    interfaceName: 'WebsiteDiscoveryWorker',
    deploymentModel: 'separate_worker',
    status: 'not_configured',
    description: 'Headless crawler respecting SSRF guards, allowed/excluded paths, depth limits, and subdomain rules.',
    prerequisite: 'Deploy Playwright worker container and set PLAYWRIGHT_WORKER_URL.',
  },
  {
    id: 'playwright-browser-worker',
    name: 'Playwright Browser Worker',
    interfaceName: 'PlaywrightBrowserWorker',
    deploymentModel: 'separate_worker',
    status: 'not_configured',
    description: 'Executes browser-driven test batches across Chromium, Firefox, and WebKit viewports.',
    prerequisite: 'Deploy Playwright worker container and set PLAYWRIGHT_WORKER_URL.',
  },
  {
    id: 'functional-executor',
    name: 'Functional Test Executor',
    interfaceName: 'FunctionalTestExecutor',
    deploymentModel: 'separate_worker',
    status: 'not_configured',
    description: 'Runs step-based user journey assertions with structured pass/fail outcomes.',
    prerequisite: 'Connected PlaywrightBrowserWorker runtime.',
  },
  {
    id: 'api-executor',
    name: 'API Test Executor',
    interfaceName: 'ApiTestExecutor',
    deploymentModel: 'server_module',
    status: 'not_configured',
    description: 'Executes scoped HTTP/REST contract checks with SSRF validation and schema assertions.',
    prerequisite: 'Phase 2 API runner module and test assertion DSL.',
  },
  {
    id: 'accessibility-executor',
    name: 'Accessibility Test Executor',
    interfaceName: 'AccessibilityTestExecutor',
    deploymentModel: 'separate_worker',
    status: 'not_configured',
    description: 'Audits WCAG compliance violations inside rendered Playwright browser contexts.',
    prerequisite: 'Playwright worker with axe-core integration.',
  },
  {
    id: 'performance-executor',
    name: 'Performance Test Executor',
    interfaceName: 'PerformanceTestExecutor',
    deploymentModel: 'separate_worker',
    status: 'not_configured',
    description: 'Collects Web Vitals, resource timings, and load benchmarks.',
    prerequisite: 'Playwright worker with CDP/Lighthouse metrics collector.',
  },
  {
    id: 'security-executor',
    name: 'Security Test Executor',
    interfaceName: 'SecurityTestExecutor',
    deploymentModel: 'separate_worker',
    status: 'not_configured',
    description: 'Runs authorized passive header, TLS, and misconfiguration checks within approved scope.',
    prerequisite: 'Explicit authorization verification workflow and isolated worker sandbox.',
  },
  {
    id: 'regression-executor',
    name: 'Regression Test Executor',
    interfaceName: 'RegressionTestExecutor',
    deploymentModel: 'separate_worker',
    status: 'not_configured',
    description: 'Compares baseline captures and historical outcomes across deployments.',
    prerequisite: 'EvidenceCollectionService storage and Playwright execution engine.',
  },
  {
    id: 'evidence-collection',
    name: 'Evidence Collection Service',
    interfaceName: 'EvidenceCollectionService',
    deploymentModel: 'cloud_storage',
    status: 'not_configured',
    description: 'Stores screenshots, Playwright traces, HAR logs, and run videos outside Firestore documents.',
    prerequisite: 'Firebase Cloud Storage bucket configuration and signed upload rules.',
  },
  {
    id: 'ai-analysis',
    name: 'AI Analysis Service',
    interfaceName: 'AiAnalysisService',
    deploymentModel: 'server_module',
    status: 'not_configured',
    description: 'Uses server-side Gemini API to generate draft test cases from discovery output and triage failures.',
    prerequisite: 'GEMINI_API_KEY configured server-side and Phase 2 prompt pipelines.',
  },
  {
    id: 'report-generation',
    name: 'Report Generation Service',
    interfaceName: 'ReportGenerationService',
    deploymentModel: 'server_module',
    status: 'not_configured',
    description: 'Produces persisted execution reports once automated runs are produced by workers.',
    prerequisite: 'Completed execution records and artifact storage.',
  },
  {
    id: 'credential-vault',
    name: 'Encrypted Credential Vault',
    interfaceName: 'EncryptedCredentialVaultService',
    deploymentModel: 'server_module',
    status: 'not_configured',
    description: 'Encrypts integration and target-app auth secrets with envelope encryption; never stores plaintext.',
    prerequisite: 'KMS or server-side CREDENTIAL_VAULT_KEY provisioning.',
  },
];
