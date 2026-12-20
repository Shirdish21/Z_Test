export type EnvironmentType = 'development' | 'staging' | 'production';
export type BrowserType = 'chromium' | 'firefox' | 'webkit';
export type ViewportPreset = 'desktop' | 'tablet' | 'mobile';

export type TestCategory =
  | 'Functional'
  | 'UI'
  | 'API'
  | 'Accessibility'
  | 'Performance'
  | 'Security'
  | 'Regression'
  | 'Compatibility';

export type TestPriority = 'low' | 'medium' | 'high' | 'critical';

export type TestRunStatus = 'queued' | 'running' | 'passed' | 'failed' | 'blocked' | 'cancelled' | 'completed';
export type TestResultStatus = 'passed' | 'failed' | 'skipped' | 'blocked' | 'cancelled';

export type StepActionType =
  | 'navigate'
  | 'click'
  | 'fill'
  | 'clear'
  | 'select'
  | 'check'
  | 'uncheck'
  | 'submit'
  | 'wait_for'
  | 'screenshot'
  | 'assert_visible'
  | 'assert_text'
  | 'assert_url'
  | 'assert_count'
  | 'assert_enabled'
  | 'assert_disabled';

export type LocatorStrategy = 'auto' | 'role' | 'label' | 'placeholder' | 'text' | 'test_id' | 'css';

export type DefectSeverity = 'low' | 'medium' | 'high' | 'critical';
export type DefectStatus = 'open' | 'triaged' | 'in_progress' | 'resolved' | 'closed';

export type IntegrationStatus = 'connected' | 'configured' | 'not_configured' | 'error';

export type AuditAction =
  | 'project.created'
  | 'project.updated'
  | 'project.deleted'
  | 'environment.created'
  | 'environment.updated'
  | 'environment.deleted'
  | 'discovery.saved'
  | 'discovery.started'
  | 'suite.created'
  | 'suite.updated'
  | 'suite.deleted'
  | 'test_case.created'
  | 'test_case.updated'
  | 'test_case.deleted'
  | 'execution.started'
  | 'defect.created'
  | 'defect.updated'
  | 'defect.deleted'
  | 'profile.updated';

export interface UserProfile {
  id: string;
  email: string;
  displayName: string;
  role: 'user';
  organization: string;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface ProjectRecord {
  id: string;
  ownerId: string;
  name: string;
  description: string;
  baseUrl: string;
  environmentName: string;
  environmentType: EnvironmentType;
  defaultBrowser: BrowserType;
  defaultViewport: ViewportPreset;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface ProjectEnvironment {
  id: string;
  projectId: string;
  ownerId: string;
  name: string;
  type: EnvironmentType;
  baseUrl: string;
  isDefault: boolean;
  notes: string;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface DiscoveryConfig {
  id: string;
  projectId: string;
  ownerId: string;
  targetUrl: string;
  maxPages: number;
  maxDepth: number;
  allowedPaths: string[];
  excludedPaths: string[];
  followInternalLinks: boolean;
  includeSubdomains: boolean;
  requiresAuthentication: boolean;
  authMode: 'none' | 'basic_ref' | 'session_ref' | 'oauth_ref';
  browser: BrowserType;
  viewport: ViewportPreset;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface TestSuite {
  id: string;
  projectId: string;
  ownerId: string;
  name: string;
  description: string;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface TestStep {
  order: number;
  action: string;
  expectedResult: string;
  selectorHint: string;
  actionType?: StepActionType;
  locatorStrategy?: LocatorStrategy;
  value?: string;
}

export interface TestCase {
  id: string;
  projectId: string;
  suiteId: string;
  ownerId: string;
  name: string;
  description: string;
  category: TestCategory;
  priority: TestPriority;
  preconditions: string;
  steps: TestStep[];
  expectedResults: string;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface TestRun {
  id: string;
  projectId: string;
  ownerId: string;
  suiteId: string | null;
  environmentId: string | null;
  name: string;
  status: TestRunStatus;
  browser: BrowserType;
  viewport: ViewportPreset;
  totalCases: number;
  passedCount: number;
  failedCount: number;
  skippedCount: number;
  blockedCount?: number;
  durationMs: number;
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface TestResult {
  id: string;
  projectId: string;
  runId: string;
  testCaseId: string;
  ownerId: string;
  status: TestResultStatus;
  durationMs: number;
  errorMessage: string;
  createdAt: string | null;
}

export interface PersistenceInfo {
  mode: 'worker_memory' | 'firestore';
  firestoreSynced: boolean;
  storageSynced: boolean;
  reason?: string;
}

export interface WorkerStatusSummary {
  configured: boolean;
  reachable: boolean;
  available: boolean;
  browserReady: boolean;
  supportedBrowsers: BrowserType[];
  activeJobs: number;
  maxConcurrency: number;
  reason?: string;
  persistence: PersistenceInfo;
}

export interface DiscoveredElementSummary {
  tag: string;
  role: string;
  text: string;
  selectorHint: string;
  type?: string;
  name?: string;
  disabled?: boolean;
  required?: boolean;
  href?: string;
}

export interface DiscoveryCheckFinding {
  id: string;
  kind: 'failure' | 'warning' | 'observation';
  check:
    | 'http_error'
    | 'broken_link'
    | 'broken_image'
    | 'console_error'
    | 'network_failure'
    | 'interactive_control'
    | 'form_validation'
    | 'navigation_error';
  pageUrl: string;
  targetUrl?: string;
  message: string;
  statusCode?: number;
  thirdParty?: boolean;
}

export interface DiscoveredPageReport {
  url: string;
  finalUrl: string;
  depth: number;
  title: string;
  statusCode: number;
  loadDurationMs: number;
  headings: Array<{ level: string; text: string }>;
  sections: string[];
  links: Array<{ href: string; text: string; internal: boolean }>;
  buttons: DiscoveredElementSummary[];
  forms: Array<{
    action: string;
    method: string;
    inputCount: number;
    hasRequiredFields: boolean;
    fields: DiscoveredElementSummary[];
  }>;
  images: Array<{ src: string; alt: string; naturalWidth: number; broken: boolean }>;
  consoleErrors: Array<{ text: string; location?: string }>;
  failedRequests: Array<{ url: string; method: string; statusCode?: number; failureText?: string; thirdParty: boolean }>;
  screenshotArtifactId: string | null;
  navigationError: string | null;
}

export interface DiscoveryJobView {
  jobId: string;
  projectId: string;
  targetUrl: string;
  status: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';
  browser: BrowserType;
  viewport: ViewportPreset;
  maxPages: number;
  maxDepth: number;
  pagesVisited: number;
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
  durationMs: number;
  errorMessage: string | null;
  pages: DiscoveredPageReport[];
  findings: DiscoveryCheckFinding[];
  skippedUrls: Array<{ url: string; reason: string }>;
  persistence: PersistenceInfo;
}

export interface ExecutionStepResult {
  order: number;
  action: string;
  actionType: StepActionType | null;
  selectorHint: string;
  expectedResult: string;
  actualResult: string;
  status: 'passed' | 'failed' | 'blocked' | 'skipped' | 'cancelled';
  durationMs: number;
  url: string;
  errorMessage: string | null;
  screenshotArtifactId: string | null;
}

export interface ExecutionCaseResult {
  testCaseId: string;
  testCaseName: string;
  status: TestResultStatus;
  durationMs: number;
  errorMessage: string | null;
  failedUrl: string | null;
  consoleErrors: Array<{ text: string; location?: string }>;
  failedRequests: Array<{ url: string; method: string; statusCode?: number; failureText?: string }>;
  steps: ExecutionStepResult[];
  failureScreenshotArtifactId: string | null;
}

export interface ExecutionRunView {
  runId: string;
  projectId: string;
  suiteId: string | null;
  name: string;
  baseUrl: string;
  status: TestRunStatus;
  browser: BrowserType;
  viewport: ViewportPreset;
  totalCases: number;
  passedCount: number;
  failedCount: number;
  blockedCount: number;
  skippedCount: number;
  durationMs: number;
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
  errorMessage: string | null;
  results: ExecutionCaseResult[];
  persistence: PersistenceInfo;
}

export interface DefectRecord {
  id: string;
  projectId: string;
  testCaseId: string | null;
  testRunId: string | null;
  ownerId: string;
  title: string;
  description: string;
  severity: DefectSeverity;
  status: DefectStatus;
  category: TestCategory;
  stepsToReproduce: string;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface ArtifactRecord {
  id: string;
  projectId: string;
  runId: string | null;
  ownerId: string;
  type: 'screenshot' | 'trace' | 'video' | 'har' | 'log' | 'report';
  fileName: string;
  storagePath: string;
  mimeType: string;
  sizeBytes: number;
  createdAt: string | null;
}

export interface IntegrationRecord {
  id: string;
  ownerId: string;
  provider: string;
  label: string;
  status: IntegrationStatus;
  configuredAt: string | null;
  updatedAt: string | null;
}

export interface AuditLogRecord {
  id: string;
  ownerId: string;
  projectId: string | null;
  action: AuditAction;
  entityType: string;
  entityId: string;
  summary: string;
  createdAt: string | null;
}

export interface DashboardStats {
  totalProjects: number;
  totalTestSuites: number;
  totalTestCases: number;
  totalExecutions: number;
  completedExecutions: number;
  passedResults: number;
  failedResults: number;
  passRate: number | null;
  openDefects: number;
  criticalDefects: number;
  recentProjects: ProjectRecord[];
  recentExecutions: TestRun[];
  recentDefects: DefectRecord[];
  executionTrends: Array<{
    date: string;
    passed: number;
    failed: number;
    skipped: number;
  }>;
}

export interface ServiceDependencyStatus {
  id: string;
  name: string;
  category: 'infrastructure' | 'ai' | 'execution' | 'storage' | 'security';
  status: IntegrationStatus;
  configured: boolean;
  details: string;
  requiredFor: string;
}

export interface HealthResponse {
  status: 'ok' | 'degraded';
  timestamp: string;
  service: string;
  phase: string;
  uptimeSeconds: number;
  dependencies: ServiceDependencyStatus[];
}

export interface ApiErrorResponse {
  error: {
    code: string;
    message: string;
    details?: Record<string, string[] | string>;
    requestId?: string;
  };
}
