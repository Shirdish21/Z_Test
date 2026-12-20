import { serverConfig } from '../config.ts';
import type {
  BrowserType,
  DiscoveryJobView,
  ExecutionRunView,
  PersistenceInfo,
  WorkerStatusSummary,
} from '../../shared/types.ts';

export const WORKER_PERSISTENCE_INFO: PersistenceInfo = {
  mode: 'worker_memory',
  firestoreSynced: false,
  storageSynced: false,
  reason:
    'Execution results and screenshots are stored in worker session memory because this Starter Tier Firebase project does not grant server-side Admin Firestore/Storage IAM roles (roles/datastore.user, roles/storage.objectAdmin). firestore.rules keep testRuns/testResults/artifacts read-only to clients.',
};

export class WorkerUnavailableError extends Error {
  statusCode: number;
  code: string;

  constructor(code: string, message: string, statusCode = 503) {
    super(message);
    this.name = 'WorkerUnavailableError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

function assertWorkerConfigured(): { baseUrl: string; secret: string } {
  if (!serverConfig.playwrightWorkerUrlConfigured) {
    throw new WorkerUnavailableError(
      'PLAYWRIGHT_WORKER_NOT_CONFIGURED',
      'PLAYWRIGHT_WORKER_URL is not configured. Deploy workers/browser-worker and set PLAYWRIGHT_WORKER_URL and PLAYWRIGHT_WORKER_SECRET on the backend.',
      503
    );
  }
  if (!serverConfig.playwrightWorkerSecretConfigured) {
    throw new WorkerUnavailableError(
      'PLAYWRIGHT_WORKER_SECRET_MISSING',
      'PLAYWRIGHT_WORKER_SECRET is not configured on the backend server. Refusing unauthenticated worker calls.',
      503
    );
  }
  return {
    baseUrl: serverConfig.playwrightWorkerUrl,
    secret: serverConfig.playwrightWorkerSecret,
  };
}

async function fetchWorkerWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = 8_000
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    throw new WorkerUnavailableError(
      isAbort ? 'PLAYWRIGHT_WORKER_TIMEOUT' : 'PLAYWRIGHT_WORKER_UNREACHABLE',
      isAbort
        ? 'Timed out communicating with the Playwright browser worker.'
        : 'Unable to reach the configured Playwright browser worker.',
      503
    );
  } finally {
    clearTimeout(timer);
  }
}

export async function probeWorkerStatus(): Promise<WorkerStatusSummary> {
  const configured = serverConfig.playwrightWorkerUrlConfigured && serverConfig.playwrightWorkerSecretConfigured;
  if (!configured) {
    return {
      configured: false,
      reachable: false,
      available: false,
      browserReady: false,
      supportedBrowsers: [],
      activeJobs: 0,
      maxConcurrency: 0,
      reason: !serverConfig.playwrightWorkerUrlConfigured
        ? 'PLAYWRIGHT_WORKER_URL is not set. Automated discovery and browser execution are unavailable until a worker is deployed.'
        : 'PLAYWRIGHT_WORKER_SECRET is missing on the server environment.',
      persistence: WORKER_PERSISTENCE_INFO,
    };
  }

  try {
    const res = await fetchWorkerWithTimeout(`${serverConfig.playwrightWorkerUrl}/health`, { method: 'GET' }, 3_500);
    if (!res.ok) {
      return {
        configured: true,
        reachable: false,
        available: false,
        browserReady: false,
        supportedBrowsers: [],
        activeJobs: 0,
        maxConcurrency: 0,
        reason: `Playwright worker health endpoint returned HTTP ${res.status}.`,
        persistence: WORKER_PERSISTENCE_INFO,
      };
    }

    const body = (await res.json()) as {
      status?: string;
      browserReady?: boolean;
      secretConfigured?: boolean;
      supportedBrowsers?: BrowserType[];
      activeJobs?: number;
      maxConcurrency?: number;
    };
    const browserReady = Boolean(body.browserReady);
    const secretConfigured = Boolean(body.secretConfigured);
    const available = browserReady && secretConfigured;

    return {
      configured: true,
      reachable: true,
      available,
      browserReady,
      supportedBrowsers: Array.isArray(body.supportedBrowsers) ? body.supportedBrowsers : [],
      activeJobs: typeof body.activeJobs === 'number' ? body.activeJobs : 0,
      maxConcurrency: typeof body.maxConcurrency === 'number' ? body.maxConcurrency : 0,
      reason: available
        ? undefined
        : !secretConfigured
          ? 'Worker is reachable but PLAYWRIGHT_WORKER_SECRET is not set on the worker process.'
          : 'Worker is reachable but Chromium executable is not available.',
      persistence: WORKER_PERSISTENCE_INFO,
    };
  } catch (err) {
    return {
      configured: true,
      reachable: false,
      available: false,
      browserReady: false,
      supportedBrowsers: [],
      activeJobs: 0,
      maxConcurrency: 0,
      reason: err instanceof Error ? err.message : 'Unable to reach Playwright worker.',
      persistence: WORKER_PERSISTENCE_INFO,
    };
  }
}

async function parseWorkerResponse<T>(res: Response): Promise<T> {
  if (res.ok) {
    return (await res.json()) as T;
  }
  let code = 'WORKER_REQUEST_FAILED';
  let message = `Playwright worker returned HTTP ${res.status}.`;
  try {
    const errBody = (await res.json()) as { error?: { code?: string; message?: string } };
    if (errBody?.error?.code) code = errBody.error.code;
    if (errBody?.error?.message) message = errBody.error.message;
  } catch {
    // Use default message
  }
  throw new WorkerUnavailableError(code, message, res.status >= 400 && res.status < 600 ? res.status : 502);
}

function attachPersistence<T extends object>(record: T): T & { persistence: PersistenceInfo } {
  return { ...record, persistence: WORKER_PERSISTENCE_INFO };
}

export async function workerStartDiscovery(ownerId: string, payload: Record<string, unknown>): Promise<DiscoveryJobView> {
  const { baseUrl, secret } = assertWorkerConfigured();
  const res = await fetchWorkerWithTimeout(`${baseUrl}/v1/discovery`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Worker-Secret': secret,
      'X-Owner-Id': ownerId,
    },
    body: JSON.stringify({ ...payload, ownerId }),
  });
  const data = await parseWorkerResponse<Omit<DiscoveryJobView, 'persistence'>>(res);
  return attachPersistence(data);
}

export async function workerListDiscovery(ownerId: string, projectId?: string): Promise<DiscoveryJobView[]> {
  const { baseUrl, secret } = assertWorkerConfigured();
  const qs = projectId ? `?projectId=${encodeURIComponent(projectId)}` : '';
  const res = await fetchWorkerWithTimeout(`${baseUrl}/v1/discovery${qs}`, {
    method: 'GET',
    headers: {
      'X-Worker-Secret': secret,
      'X-Owner-Id': ownerId,
    },
  });
  const data = await parseWorkerResponse<{ jobs: Array<Omit<DiscoveryJobView, 'persistence'>> }>(res);
  return (data.jobs ?? []).map(attachPersistence);
}

export async function workerGetDiscovery(ownerId: string, jobId: string): Promise<DiscoveryJobView> {
  const { baseUrl, secret } = assertWorkerConfigured();
  const res = await fetchWorkerWithTimeout(`${baseUrl}/v1/discovery/${encodeURIComponent(jobId)}`, {
    method: 'GET',
    headers: {
      'X-Worker-Secret': secret,
      'X-Owner-Id': ownerId,
    },
  });
  const data = await parseWorkerResponse<Omit<DiscoveryJobView, 'persistence'>>(res);
  return attachPersistence(data);
}

export async function workerCancelDiscovery(ownerId: string, jobId: string): Promise<DiscoveryJobView> {
  const { baseUrl, secret } = assertWorkerConfigured();
  const res = await fetchWorkerWithTimeout(`${baseUrl}/v1/discovery/${encodeURIComponent(jobId)}/cancel`, {
    method: 'POST',
    headers: {
      'X-Worker-Secret': secret,
      'X-Owner-Id': ownerId,
    },
  });
  const data = await parseWorkerResponse<Omit<DiscoveryJobView, 'persistence'>>(res);
  return attachPersistence(data);
}

export async function workerStartRun(ownerId: string, payload: Record<string, unknown>): Promise<ExecutionRunView> {
  const { baseUrl, secret } = assertWorkerConfigured();
  const res = await fetchWorkerWithTimeout(`${baseUrl}/v1/runs`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Worker-Secret': secret,
      'X-Owner-Id': ownerId,
    },
    body: JSON.stringify({ ...payload, ownerId }),
  });
  const data = await parseWorkerResponse<Omit<ExecutionRunView, 'persistence'>>(res);
  return attachPersistence(data);
}

export async function workerListRuns(ownerId: string, projectId?: string): Promise<ExecutionRunView[]> {
  const { baseUrl, secret } = assertWorkerConfigured();
  const qs = projectId ? `?projectId=${encodeURIComponent(projectId)}` : '';
  const res = await fetchWorkerWithTimeout(`${baseUrl}/v1/runs${qs}`, {
    method: 'GET',
    headers: {
      'X-Worker-Secret': secret,
      'X-Owner-Id': ownerId,
    },
  });
  const data = await parseWorkerResponse<{ runs: Array<Omit<ExecutionRunView, 'persistence'>> }>(res);
  return (data.runs ?? []).map(attachPersistence);
}

export async function workerGetRun(ownerId: string, runId: string): Promise<ExecutionRunView> {
  const { baseUrl, secret } = assertWorkerConfigured();
  const res = await fetchWorkerWithTimeout(`${baseUrl}/v1/runs/${encodeURIComponent(runId)}`, {
    method: 'GET',
    headers: {
      'X-Worker-Secret': secret,
      'X-Owner-Id': ownerId,
    },
  });
  const data = await parseWorkerResponse<Omit<ExecutionRunView, 'persistence'>>(res);
  return attachPersistence(data);
}

export async function workerCancelRun(ownerId: string, runId: string): Promise<ExecutionRunView> {
  const { baseUrl, secret } = assertWorkerConfigured();
  const res = await fetchWorkerWithTimeout(`${baseUrl}/v1/runs/${encodeURIComponent(runId)}/cancel`, {
    method: 'POST',
    headers: {
      'X-Worker-Secret': secret,
      'X-Owner-Id': ownerId,
    },
  });
  const data = await parseWorkerResponse<Omit<ExecutionRunView, 'persistence'>>(res);
  return attachPersistence(data);
}

export async function workerFetchArtifact(
  ownerId: string,
  artifactId: string
): Promise<{ buffer: Buffer; mimeType: string }> {
  const { baseUrl, secret } = assertWorkerConfigured();
  const res = await fetchWorkerWithTimeout(`${baseUrl}/v1/artifacts/${encodeURIComponent(artifactId)}`, {
    method: 'GET',
    headers: {
      'X-Worker-Secret': secret,
      'X-Owner-Id': ownerId,
    },
  });
  if (!res.ok) {
    await parseWorkerResponse(res);
  }
  const arrayBuf = await res.arrayBuffer();
  return {
    buffer: Buffer.from(arrayBuf),
    mimeType: res.headers.get('content-type') || 'image/png',
  };
}
