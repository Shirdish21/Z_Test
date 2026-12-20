export type BrowserType = 'chromium' | 'firefox' | 'webkit';
export type ViewportPreset = 'desktop' | 'tablet' | 'mobile';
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

export interface DiscoveryJob {
  jobId: string;
  ownerId: string;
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
  status: 'passed' | 'failed' | 'blocked' | 'skipped' | 'cancelled';
  durationMs: number;
  errorMessage: string | null;
  failedUrl: string | null;
  consoleErrors: Array<{ text: string; location?: string }>;
  failedRequests: Array<{ url: string; method: string; statusCode?: number; failureText?: string }>;
  steps: ExecutionStepResult[];
  failureScreenshotArtifactId: string | null;
}

export interface ExecutionRunJob {
  runId: string;
  ownerId: string;
  projectId: string;
  suiteId: string | null;
  name: string;
  baseUrl: string;
  status: 'queued' | 'running' | 'passed' | 'failed' | 'blocked' | 'cancelled';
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
}
