import { auth } from './firebase.ts';
import type {
  ApiErrorResponse,
  DiscoveryJobView,
  ExecutionRunView,
  HealthResponse,
  WorkerStatusSummary,
} from '../../shared/types.ts';
import type { ArchitectureContractSummary } from '../../shared/workers.ts';
import type {
  DefectInput,
  DiscoveryConfigInput,
  EnvironmentInput,
  ProjectInput,
  StartDiscoveryRequest,
  StartExecutionRequest,
  TestCaseInput,
  TestSuiteInput,
} from '../../shared/schemas.ts';

export class ApiClientError extends Error {
  code: string;
  status: number;
  details?: Record<string, string[] | string>;

  constructor(status: number, code: string, message: string, details?: Record<string, string[] | string>) {
    super(message);
    this.name = 'ApiClientError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

async function getIdTokenOrThrow(): Promise<string> {
  const user = auth?.currentUser;
  if (!user) {
    throw new ApiClientError(401, 'UNAUTHENTICATED', 'You must be signed in to perform this action.');
  }
  return user.getIdToken();
}

async function apiRequest<T>(
  path: string,
  options: { method?: string; body?: unknown; requireAuth?: boolean } = {}
): Promise<T> {
  const { method = 'GET', body, requireAuth = true } = options;
  const headers: Record<string, string> = {
    Accept: 'application/json',
  };

  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  if (requireAuth) {
    const token = await getIdTokenOrThrow();
    headers.Authorization = `Bearer ${token}`;
  }

  const response = await fetch(path, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  const contentType = response.headers.get('content-type') ?? '';
  const isJson = contentType.includes('application/json');
  const data = isJson ? ((await response.json()) as unknown) : null;

  if (!response.ok) {
    const errPayload = data as ApiErrorResponse | null;
    throw new ApiClientError(
      response.status,
      errPayload?.error?.code ?? 'API_ERROR',
      errPayload?.error?.message ?? `Request failed with status ${response.status}`,
      errPayload?.error?.details
    );
  }

  return data as T;
}

export const apiClient = {
  health: () => apiRequest<HealthResponse>('/api/health', { requireAuth: false }),

  verifyToken: () =>
    apiRequest<{
      verified: boolean;
      user: { uid: string; email: string | null; emailVerified: boolean; name: string | null };
      verifiedAt: string;
    }>('/api/auth/verify', { method: 'POST' }),

  validateUrl: (url: string) =>
    apiRequest<{ valid: boolean; normalizedUrl: string; hostname: string; dnsStatus: string }>(
      '/api/validate/url',
      { method: 'POST', body: { url } }
    ),

  validateProject: (input: ProjectInput) =>
    apiRequest<{ valid: boolean; data: ProjectInput; dnsStatus: string }>('/api/validate/project', {
      method: 'POST',
      body: input,
    }),

  validateEnvironment: (input: EnvironmentInput) =>
    apiRequest<{ valid: boolean; data: EnvironmentInput; dnsStatus: string }>('/api/validate/environment', {
      method: 'POST',
      body: input,
    }),

  validateDiscovery: (input: DiscoveryConfigInput) =>
    apiRequest<{ valid: boolean; data: DiscoveryConfigInput; dnsStatus: string; ssrfPolicyApplied: boolean }>(
      '/api/validate/discovery',
      { method: 'POST', body: input }
    ),

  validateTestSuite: (input: TestSuiteInput) =>
    apiRequest<{ valid: boolean; data: TestSuiteInput }>('/api/validate/test-suite', {
      method: 'POST',
      body: input,
    }),

  validateTestCase: (input: TestCaseInput) =>
    apiRequest<{ valid: boolean; data: TestCaseInput }>('/api/validate/test-case', {
      method: 'POST',
      body: input,
    }),

  validateDefect: (input: DefectInput) =>
    apiRequest<{ valid: boolean; data: DefectInput }>('/api/validate/defect', {
      method: 'POST',
      body: input,
    }),

  getContracts: () =>
    apiRequest<{ contracts: ArchitectureContractSummary[] }>('/api/capabilities/contracts'),

  // Phase 2 Playwright engine orchestration (worker secret never leaves the server)
  getEngineStatus: () => apiRequest<WorkerStatusSummary>('/api/engine/status'),

  startDiscovery: (input: StartDiscoveryRequest) =>
    apiRequest<DiscoveryJobView>('/api/engine/discovery', { method: 'POST', body: input }),

  listDiscoveryJobs: (projectId?: string) =>
    apiRequest<{ jobs: DiscoveryJobView[] }>(
      projectId ? `/api/engine/discovery?projectId=${encodeURIComponent(projectId)}` : '/api/engine/discovery'
    ),

  getDiscoveryJob: (jobId: string) =>
    apiRequest<DiscoveryJobView>(`/api/engine/discovery/${encodeURIComponent(jobId)}`),

  cancelDiscoveryJob: (jobId: string) =>
    apiRequest<DiscoveryJobView>(`/api/engine/discovery/${encodeURIComponent(jobId)}/cancel`, {
      method: 'POST',
    }),

  startExecution: (input: StartExecutionRequest) =>
    apiRequest<ExecutionRunView>('/api/engine/runs', { method: 'POST', body: input }),

  listExecutionRuns: (projectId?: string) =>
    apiRequest<{ runs: ExecutionRunView[] }>(
      projectId ? `/api/engine/runs?projectId=${encodeURIComponent(projectId)}` : '/api/engine/runs'
    ),

  getExecutionRun: (runId: string) =>
    apiRequest<ExecutionRunView>(`/api/engine/runs/${encodeURIComponent(runId)}`),

  cancelExecutionRun: (runId: string) =>
    apiRequest<ExecutionRunView>(`/api/engine/runs/${encodeURIComponent(runId)}/cancel`, {
      method: 'POST',
    }),

  fetchArtifactBlobUrl: async (artifactId: string): Promise<string> => {
    const token = await getIdTokenOrThrow();
    const response = await fetch(`/api/engine/artifacts/${encodeURIComponent(artifactId)}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!response.ok) {
      throw new ApiClientError(response.status, 'ARTIFACT_FETCH_FAILED', `Could not load screenshot (HTTP ${response.status}).`);
    }
    const blob = await response.blob();
    return URL.createObjectURL(blob);
  },
};
