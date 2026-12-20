import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Image, Play, Square } from 'lucide-react';
import { BROWSER_TYPES, VIEWPORT_PRESETS } from '../../shared/schemas.ts';
import type { BrowserType, ExecutionCaseResult, ExecutionRunView, ViewportPreset } from '../../shared/types.ts';
import { apiClient } from '../lib/apiClient.ts';
import { firestoreService } from '../services/firestoreService.ts';
import { formatReadableError } from '../lib/firestoreErrors.ts';
import { useToast } from '../contexts/ToastContext.tsx';
import {
  Alert,
  Button,
  Dialog,
  EmptyState,
  Field,
  formatDateTime,
  Input,
  LoadingRows,
  PageHeader,
  Panel,
  Select,
  semanticToneClass,
} from '../components/ui/Primitives.tsx';

export function ExecutionsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const { notify } = useToast();

  const initialProjectId = searchParams.get('projectId') || 'all';
  const [selectedProjectId, setSelectedProjectId] = useState(initialProjectId);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [selectedWorkerRunId, setSelectedWorkerRunId] = useState<string | null>(null);
  const [runDialogOpen, setRunDialogOpen] = useState(false);

  // Launch dialog state
  const [launchProjectId, setLaunchProjectId] = useState('');
  const [launchSuiteId, setLaunchSuiteId] = useState('all');
  const [selectedCaseIds, setSelectedCaseIds] = useState<string[]>([]);
  const [runName, setRunName] = useState('');
  const [baseUrl, setBaseUrl] = useState('');
  const [browser, setBrowser] = useState<BrowserType>('chromium');
  const [viewport, setViewport] = useState<ViewportPreset>('desktop');
  const [authConfirmed, setAuthConfirmed] = useState(false);
  const [launchError, setLaunchError] = useState<string | null>(null);

  const [previewArtifact, setPreviewArtifact] = useState<{ id: string; title: string; url: string | null; error: string | null } | null>(null);

  useEffect(() => {
    return () => {
      if (previewArtifact?.url) URL.revokeObjectURL(previewArtifact.url);
    };
  }, [previewArtifact?.url]);

  const projectsQuery = useQuery({
    queryKey: ['projects'],
    queryFn: () => firestoreService.listProjects(),
  });

  const workerStatusQuery = useQuery({
    queryKey: ['engine-status'],
    queryFn: () => apiClient.getEngineStatus(),
    refetchInterval: 30_000,
  });

  const workerAvailable = Boolean(workerStatusQuery.data?.available);

  const workerRunsQuery = useQuery({
    queryKey: ['worker-runs', selectedProjectId],
    queryFn: () => apiClient.listExecutionRuns(selectedProjectId === 'all' ? undefined : selectedProjectId),
    enabled: workerAvailable,
    refetchInterval: (query) => {
      const runs = query.state.data?.runs ?? [];
      return runs.some((r) => r.status === 'queued' || r.status === 'running') ? 1500 : false;
    },
  });

  const runsQuery = useQuery({
    queryKey: ['test-runs', selectedProjectId],
    queryFn: () =>
      firestoreService.listTestRuns(selectedProjectId === 'all' ? undefined : selectedProjectId),
  });

  const resultsQuery = useQuery({
    queryKey: ['test-results', selectedRunId],
    queryFn: () => (selectedRunId ? firestoreService.listTestResults(selectedRunId) : Promise.resolve([])),
    enabled: Boolean(selectedRunId),
  });

  // Launch dialog data queries
  const launchSuitesQuery = useQuery({
    queryKey: ['test-suites', launchProjectId],
    queryFn: () => firestoreService.listTestSuites(launchProjectId),
    enabled: runDialogOpen && Boolean(launchProjectId),
  });

  const launchCasesQuery = useQuery({
    queryKey: ['test-cases', launchProjectId],
    queryFn: () => firestoreService.listTestCases(launchProjectId),
    enabled: runDialogOpen && Boolean(launchProjectId),
  });

  const filteredLaunchCases = useMemo(() => {
    return (launchCasesQuery.data ?? []).filter(
      (tc) => launchSuiteId === 'all' || tc.suiteId === launchSuiteId
    );
  }, [launchCasesQuery.data, launchSuiteId]);

  const openRunDialog = () => {
    const defaultProj =
      selectedProjectId !== 'all'
        ? projectsQuery.data?.find((p) => p.id === selectedProjectId) ?? projectsQuery.data?.[0]
        : projectsQuery.data?.[0];
    setLaunchProjectId(defaultProj?.id ?? '');
    setLaunchSuiteId('all');
    setSelectedCaseIds([]);
    setRunName(defaultProj ? `${defaultProj.name} Browser Run` : 'Browser Test Run');
    setBaseUrl(defaultProj?.baseUrl ?? '');
    setBrowser('chromium');
    setViewport(defaultProj?.defaultViewport ?? 'desktop');
    setAuthConfirmed(false);
    setLaunchError(null);
    setRunDialogOpen(true);
  };

  const startRunMutation = useMutation({
    mutationFn: async () => {
      if (!launchProjectId) throw new Error('Select a project.');
      if (!runName.trim()) throw new Error('Enter a name for this execution run.');
      if (!baseUrl.trim()) throw new Error('Enter the target base URL.');
      if (!authConfirmed) throw new Error('Confirm authorization before executing automated browser tests.');
      const chosen = (launchCasesQuery.data ?? []).filter((tc) => selectedCaseIds.includes(tc.id));
      if (chosen.length === 0) throw new Error('Select at least one test case to execute.');

      return apiClient.startExecution({
        projectId: launchProjectId,
        suiteId: launchSuiteId === 'all' ? null : launchSuiteId,
        name: runName.trim(),
        baseUrl: baseUrl.trim(),
        browser,
        viewport,
        authorizationConfirmed: true,
        timeoutMs: 120_000,
        testCases: chosen.map((tc) => ({
          id: tc.id,
          name: tc.name,
          steps: tc.steps.map((s) => ({
            order: s.order,
            action: s.action,
            expectedResult: s.expectedResult,
            selectorHint: s.selectorHint ?? '',
            actionType: s.actionType,
            locatorStrategy: s.locatorStrategy,
            value: s.value,
          })),
        })),
      });
    },
    onSuccess: (run) => {
      setRunDialogOpen(false);
      setSelectedWorkerRunId(run.runId);
      setSelectedRunId(null);
      notify('success', `Execution "${run.name}" queued on Playwright worker.`);
      void queryClient.invalidateQueries({ queryKey: ['worker-runs', selectedProjectId] });
    },
    onError: (err) => setLaunchError(formatReadableError(err)),
  });

  const cancelRunMutation = useMutation({
    mutationFn: (runId: string) => apiClient.cancelExecutionRun(runId),
    onSuccess: (run) => {
      notify('success', `Cancellation requested for "${run.name}".`);
      void queryClient.invalidateQueries({ queryKey: ['worker-runs', selectedProjectId] });
    },
    onError: (err) => notify('error', formatReadableError(err)),
  });

  const openScreenshot = async (artifactId: string, title: string) => {
    setPreviewArtifact({ id: artifactId, title, url: null, error: null });
    try {
      const url = await apiClient.fetchArtifactBlobUrl(artifactId);
      setPreviewArtifact({ id: artifactId, title, url, error: null });
    } catch (err) {
      setPreviewArtifact({ id: artifactId, title, url: null, error: formatReadableError(err) });
    }
  };

  const closePreview = () => {
    if (previewArtifact?.url) URL.revokeObjectURL(previewArtifact.url);
    setPreviewArtifact(null);
  };

  const workerRuns: ExecutionRunView[] = workerRunsQuery.data?.runs ?? [];
  const activeWorkerRun =
    workerRuns.find((r) => r.runId === selectedWorkerRunId) ??
    workerRuns[0] ??
    null;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Test Executions"
        description="Launch real Playwright Chromium test runs and inspect step-by-step outcomes, evidence screenshots, and persisted execution records."
        actions={
          <Button
            onClick={openRunDialog}
            disabled={!workerAvailable || (projectsQuery.data?.length ?? 0) === 0}
            title={!workerAvailable ? 'Playwright worker is not connected' : undefined}
          >
            <Play className="h-4 w-4" />
            Run tests
          </Button>
        }
      />

      {workerStatusQuery.isLoading ? (
        <Alert tone="info" title="Checking Playwright worker availability…">
          Probing backend execution engine readiness.
        </Alert>
      ) : !workerAvailable ? (
        <Alert tone="warning" title="Playwright execution worker unavailable">
          {workerStatusQuery.data?.reason ??
            'Deploy workers/browser-worker and configure PLAYWRIGHT_WORKER_URL and PLAYWRIGHT_WORKER_SECRET on the backend server to trigger live browser test runs.'}
        </Alert>
      ) : (
        <Alert tone="info" title="Playwright Chromium worker connected (session-memory results)">
          Active jobs: {workerStatusQuery.data?.activeJobs ?? 0}/{workerStatusQuery.data?.maxConcurrency ?? 0}.{' '}
          {workerStatusQuery.data?.persistence.reason}
        </Alert>
      )}

      <Panel>
        <div className="px-5 py-4 max-w-xs">
          <Field label="Filter by project" htmlFor="exec-project-filter">
            <Select
              id="exec-project-filter"
              value={selectedProjectId}
              onChange={(e) => {
                const next = e.target.value;
                setSelectedProjectId(next);
                setSelectedRunId(null);
                setSelectedWorkerRunId(null);
                setSearchParams(next === 'all' ? {} : { projectId: next });
              }}
            >
              <option value="all">All projects</option>
              {projectsQuery.data?.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </Select>
          </Field>
        </div>
      </Panel>

      {/* Live Worker Runs */}
      {workerAvailable && (
        <div className="space-y-6">
          <Panel title="Live Playwright runs (worker session)">
            {workerRunsQuery.isError && (
              <div className="p-4">
                <Alert tone="error">{formatReadableError(workerRunsQuery.error)}</Alert>
              </div>
            )}
            {workerRunsQuery.isLoading ? (
              <LoadingRows rows={3} />
            ) : workerRuns.length === 0 ? (
              <EmptyState
                title="No worker runs in this session"
                description="Click Run tests to execute saved test cases inside an isolated Chromium browser."
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 text-xs font-medium text-slate-500">
                      <th className="py-3 px-5">Run</th>
                      <th className="py-3 px-4">Status</th>
                      <th className="py-3 px-4">Browser / Viewport</th>
                      <th className="py-3 px-4 text-right">Passed</th>
                      <th className="py-3 px-4 text-right">Failed</th>
                      <th className="py-3 px-4 text-right">Blocked</th>
                      <th className="py-3 px-4 text-right">Duration</th>
                      <th className="py-3 px-5 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {workerRuns.map((run) => {
                      const isActive = run.status === 'queued' || run.status === 'running';
                      return (
                        <tr
                          key={run.runId}
                          onClick={() => {
                            setSelectedWorkerRunId(run.runId);
                            setSelectedRunId(null);
                          }}
                          className={`cursor-pointer transition-colors ${
                            activeWorkerRun?.runId === run.runId ? 'bg-indigo-50' : 'hover:bg-slate-50'
                          }`}
                        >
                          <td className="py-3 px-5">
                            <p className="font-medium text-slate-900">{run.name}</p>
                            <p className="font-mono text-xs text-slate-500 truncate max-w-xs">{run.baseUrl}</p>
                          </td>
                          <td className={`py-3 px-4 text-xs capitalize ${semanticToneClass(run.status)}`}>
                            {run.status}
                          </td>
                          <td className="py-3 px-4 text-xs text-slate-600 capitalize">
                            {run.browser} / {run.viewport}
                          </td>
                          <td className="py-3 px-4 text-right tabular-nums text-emerald-700">{run.passedCount}</td>
                          <td className="py-3 px-4 text-right tabular-nums text-red-700">{run.failedCount}</td>
                          <td className="py-3 px-4 text-right tabular-nums text-amber-700">{run.blockedCount}</td>
                          <td className="py-3 px-4 text-right tabular-nums text-xs text-slate-600">
                            {run.durationMs ? `${(run.durationMs / 1000).toFixed(1)}s` : '—'}
                          </td>
                          <td className="py-3 px-5 text-right">
                            {isActive && (
                              <Button
                                type="button"
                                size="sm"
                                variant="secondary"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  cancelRunMutation.mutate(run.runId);
                                }}
                                disabled={cancelRunMutation.isPending}
                              >
                                <Square className="h-3.5 w-3.5" />
                                Cancel
                              </Button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>

          {activeWorkerRun && (
            <Panel
              title={`Step-by-step results — ${activeWorkerRun.name}`}
              description={`Status: ${activeWorkerRun.status} · Started ${formatDateTime(activeWorkerRun.createdAt)}`}
            >
              {activeWorkerRun.errorMessage && (
                <div className="px-5 pt-4">
                  <Alert tone="error">{activeWorkerRun.errorMessage}</Alert>
                </div>
              )}
              {activeWorkerRun.results.length === 0 ? (
                <div className="p-5 text-xs text-slate-500">Waiting for test case execution results…</div>
              ) : (
                <div className="divide-y divide-slate-200">
                  {activeWorkerRun.results.map((tcRes: ExecutionCaseResult) => (
                    <div key={tcRes.testCaseId} className="p-5 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <p className="text-sm font-medium text-slate-900">{tcRes.testCaseName}</p>
                          <p className="text-xs text-slate-500 tabular-nums">
                            <span className={`capitalize font-medium ${semanticToneClass(tcRes.status)}`}>
                              {tcRes.status}
                            </span>{' '}
                            · {(tcRes.durationMs / 1000).toFixed(2)}s
                            {tcRes.failedUrl ? ` · ${tcRes.failedUrl}` : ''}
                          </p>
                        </div>
                        {tcRes.failureScreenshotArtifactId && (
                          <Button
                            type="button"
                            size="sm"
                            variant="secondary"
                            onClick={() =>
                              openScreenshot(tcRes.failureScreenshotArtifactId!, `${tcRes.testCaseName} (failure)`)
                            }
                          >
                            <Image className="h-3.5 w-3.5" />
                            Failure screenshot
                          </Button>
                        )}
                      </div>

                      {tcRes.errorMessage && <Alert tone="error">{tcRes.errorMessage}</Alert>}

                      <div className="overflow-x-auto border border-slate-200 rounded-md">
                        <table className="w-full text-xs text-left border-collapse">
                          <thead>
                            <tr className="border-b border-slate-200 bg-slate-50 text-slate-500 font-medium">
                              <th className="py-2 px-3">#</th>
                              <th className="py-2 px-3">Step / Action</th>
                              <th className="py-2 px-3">Status</th>
                              <th className="py-2 px-3">Actual result</th>
                              <th className="py-2 px-3 text-right">Time</th>
                              <th className="py-2 px-3 text-right">Screenshot</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {tcRes.steps.map((step) => (
                              <tr key={step.order}>
                                <td className="py-2 px-3 tabular-nums text-slate-500">{step.order}</td>
                                <td className="py-2 px-3 text-slate-800">
                                  <span className="font-medium">{step.action}</span>
                                  {step.actionType && (
                                    <span className="ml-1.5 font-mono text-slate-500">[{step.actionType}]</span>
                                  )}
                                </td>
                                <td className={`py-2 px-3 capitalize font-medium ${semanticToneClass(step.status)}`}>
                                  {step.status}
                                </td>
                                <td className="py-2 px-3 text-slate-600">{step.actualResult || step.errorMessage || '—'}</td>
                                <td className="py-2 px-3 text-right tabular-nums text-slate-500">{step.durationMs}ms</td>
                                <td className="py-2 px-3 text-right">
                                  {step.screenshotArtifactId ? (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        openScreenshot(
                                          step.screenshotArtifactId!,
                                          `${tcRes.testCaseName} — Step ${step.order}`
                                        )
                                      }
                                      className="text-indigo-600 hover:underline cursor-pointer"
                                    >
                                      View
                                    </button>
                                  ) : (
                                    <span className="text-slate-300">—</span>
                                  )}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>

                      {(tcRes.consoleErrors.length > 0 || tcRes.failedRequests.length > 0) && (
                        <div className="grid md:grid-cols-2 gap-3 text-xs">
                          {tcRes.consoleErrors.length > 0 && (
                            <div className="border border-slate-200 rounded p-3 bg-slate-50 space-y-1">
                              <p className="font-medium text-slate-800">Console errors ({tcRes.consoleErrors.length})</p>
                              {tcRes.consoleErrors.slice(0, 5).map((e, i) => (
                                <p key={i} className="font-mono text-red-700 break-all">{e.text}</p>
                              ))}
                            </div>
                          )}
                          {tcRes.failedRequests.length > 0 && (
                            <div className="border border-slate-200 rounded p-3 bg-slate-50 space-y-1">
                              <p className="font-medium text-slate-800">Failed network requests ({tcRes.failedRequests.length})</p>
                              {tcRes.failedRequests.slice(0, 5).map((r, i) => (
                                <p key={i} className="font-mono text-red-700 break-all">
                                  {r.method} {r.url} ({r.statusCode ? `HTTP ${r.statusCode}` : r.failureText})
                                </p>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </Panel>
          )}
        </div>
      )}

      {/* Existing Persisted Firestore Records (read-only on Starter Tier) */}
      <Panel title="Persisted Firestore execution history">
        {runsQuery.isError && (
          <div className="p-4">
            <Alert tone="error">{formatReadableError(runsQuery.error)}</Alert>
          </div>
        )}
        {runsQuery.isLoading ? (
          <LoadingRows rows={3} />
        ) : (runsQuery.data?.length ?? 0) === 0 ? (
          <EmptyState
            title="No Firestore execution records"
            description="Durable Firestore writes require server-side Admin IAM roles (roles/datastore.user) on a user-owned Cloud project. Live worker runs appear above."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 text-xs font-medium text-slate-500">
                  <th className="py-3 px-5">Run</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4">Browser / Viewport</th>
                  <th className="py-3 px-4 text-right">Passed</th>
                  <th className="py-3 px-4 text-right">Failed</th>
                  <th className="py-3 px-4 text-right">Skipped</th>
                  <th className="py-3 px-5">Recorded</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {runsQuery.data?.map((run) => (
                  <tr
                    key={run.id}
                    onClick={() => setSelectedRunId(run.id)}
                    className={`cursor-pointer transition-colors ${
                      selectedRunId === run.id ? 'bg-indigo-50' : 'hover:bg-slate-50'
                    }`}
                  >
                    <td className="py-3 px-5 font-medium text-slate-900">{run.name}</td>
                    <td className={`py-3 px-4 text-xs capitalize ${semanticToneClass(run.status)}`}>{run.status}</td>
                    <td className="py-3 px-4 text-xs text-slate-600 capitalize">
                      {run.browser} / {run.viewport}
                    </td>
                    <td className="py-3 px-4 text-right tabular-nums text-emerald-700">{run.passedCount}</td>
                    <td className="py-3 px-4 text-right tabular-nums text-red-700">{run.failedCount}</td>
                    <td className="py-3 px-4 text-right tabular-nums text-slate-500">{run.skippedCount}</td>
                    <td className="py-3 px-5 text-xs text-slate-500 tabular-nums">{formatDateTime(run.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      {selectedRunId && (
        <Panel title="Firestore run results">
          {resultsQuery.isLoading ? (
            <LoadingRows rows={3} />
          ) : (resultsQuery.data?.length ?? 0) === 0 ? (
            <EmptyState
              title="No detailed result records"
              description="No individual test case results are linked to this run."
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 text-xs font-medium text-slate-500">
                    <th className="py-3 px-5">Test case ID</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4 text-right">Duration (ms)</th>
                    <th className="py-3 px-5">Error message</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {resultsQuery.data?.map((res) => (
                    <tr key={res.id}>
                      <td className="py-3 px-5 font-mono text-xs text-slate-700">{res.testCaseId}</td>
                      <td className={`py-3 px-4 text-xs capitalize ${semanticToneClass(res.status)}`}>{res.status}</td>
                      <td className="py-3 px-4 text-right tabular-nums text-slate-600">{res.durationMs}</td>
                      <td className="py-3 px-5 text-xs text-slate-600">{res.errorMessage || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      )}

      {/* Run tests launch modal */}
      <Dialog
        open={runDialogOpen}
        title="Launch Playwright browser test run"
        description="Execute selected saved test cases in an isolated Chromium context."
        onClose={() => setRunDialogOpen(false)}
        size="lg"
      >
        <div className="space-y-4">
          {launchError && <Alert tone="error">{launchError}</Alert>}

          <div className="grid sm:grid-cols-2 gap-4">
            <Field label="Project" htmlFor="launch-project" required>
              <Select
                id="launch-project"
                value={launchProjectId}
                onChange={(e) => {
                  const id = e.target.value;
                  setLaunchProjectId(id);
                  setLaunchSuiteId('all');
                  setSelectedCaseIds([]);
                  const proj = projectsQuery.data?.find((p) => p.id === id);
                  if (proj) {
                    setBaseUrl(proj.baseUrl);
                    setRunName(`${proj.name} Browser Run`);
                  }
                }}
              >
                {projectsQuery.data?.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Suite filter" htmlFor="launch-suite">
              <Select
                id="launch-suite"
                value={launchSuiteId}
                onChange={(e) => {
                  setLaunchSuiteId(e.target.value);
                  setSelectedCaseIds([]);
                }}
              >
                <option value="all">All suites</option>
                {launchSuitesQuery.data?.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </Select>
            </Field>
          </div>

          <Field label="Run name" htmlFor="launch-name" required>
            <Input id="launch-name" value={runName} onChange={(e) => setRunName(e.target.value)} />
          </Field>

          <Field label="Target base URL" htmlFor="launch-url" required>
            <Input
              id="launch-url"
              type="url"
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
              placeholder="https://example.com"
              className="font-mono text-xs"
            />
          </Field>

          <div className="grid sm:grid-cols-2 gap-4">
            <Field label="Browser" htmlFor="launch-browser">
              <Select
                id="launch-browser"
                value={browser}
                onChange={(e) => setBrowser(e.target.value as BrowserType)}
              >
                {BROWSER_TYPES.map((b) => (
                  <option key={b} value={b}>
                    {b.charAt(0).toUpperCase() + b.slice(1)}
                    {b !== 'chromium' ? ' (not enabled on worker)' : ''}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Viewport" htmlFor="launch-viewport">
              <Select
                id="launch-viewport"
                value={viewport}
                onChange={(e) => setViewport(e.target.value as ViewportPreset)}
              >
                {VIEWPORT_PRESETS.map((v) => (
                  <option key={v} value={v}>
                    {v.charAt(0).toUpperCase() + v.slice(1)}
                  </option>
                ))}
              </Select>
            </Field>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-sm font-medium text-slate-900">
                Select test cases ({selectedCaseIds.length}/{filteredLaunchCases.length})
              </span>
              {filteredLaunchCases.length > 0 && (
                <button
                  type="button"
                  onClick={() =>
                    setSelectedCaseIds(
                      selectedCaseIds.length === filteredLaunchCases.length
                        ? []
                        : filteredLaunchCases.map((tc) => tc.id)
                    )
                  }
                  className="text-xs font-medium text-indigo-600 hover:underline cursor-pointer"
                >
                  {selectedCaseIds.length === filteredLaunchCases.length ? 'Clear all' : 'Select all'}
                </button>
              )}
            </div>
            {launchCasesQuery.isLoading ? (
              <LoadingRows rows={2} />
            ) : filteredLaunchCases.length === 0 ? (
              <p className="text-xs text-slate-500 border border-slate-200 rounded p-3">
                No test cases found for this project/suite. Create structured test cases in Test Laboratory first.
              </p>
            ) : (
              <ul className="max-h-56 overflow-y-auto divide-y divide-slate-100 border border-slate-200 rounded-md">
                {filteredLaunchCases.map((tc) => {
                  const automatedSteps = tc.steps.filter((s) => Boolean(s.actionType)).length;
                  return (
                    <li key={tc.id} className="px-3 py-2 flex items-center gap-2.5 text-xs">
                      <input
                        type="checkbox"
                        checked={selectedCaseIds.includes(tc.id)}
                        onChange={(e) =>
                          setSelectedCaseIds((prev) =>
                            e.target.checked ? [...prev, tc.id] : prev.filter((id) => id !== tc.id)
                          )
                        }
                        className="rounded border-slate-300 text-indigo-600"
                      />
                      <span className="flex-1 min-w-0">
                        <span className="font-medium text-slate-900 block truncate">{tc.name}</span>
                        <span className="text-slate-500 tabular-nums">
                          {automatedSteps}/{tc.steps.length} automated step(s)
                          {automatedSteps < tc.steps.length ? ' · unassigned steps will be marked blocked' : ''}
                        </span>
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          <label className="flex items-start gap-2.5 text-xs text-slate-700 cursor-pointer pt-2 border-t border-slate-100">
            <input
              type="checkbox"
              checked={authConfirmed}
              onChange={(e) => setAuthConfirmed(e.target.checked)}
              className="mt-0.5 rounded border-slate-300 text-indigo-600"
            />
            <span>I confirm I am authorized to execute automated browser tests against this target URL.</span>
          </label>

          <div className="pt-3 border-t border-slate-100 flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setRunDialogOpen(false)}>
              Cancel
            </Button>
            <Button
              type="button"
              onClick={() => startRunMutation.mutate()}
              disabled={startRunMutation.isPending || !authConfirmed || selectedCaseIds.length === 0}
            >
              <Play className="h-4 w-4" />
              {startRunMutation.isPending ? 'Starting…' : 'Start execution'}
            </Button>
          </div>
        </div>
      </Dialog>

      <Dialog
        open={Boolean(previewArtifact)}
        title={previewArtifact ? `Screenshot — ${previewArtifact.title}` : 'Screenshot'}
        onClose={closePreview}
        size="xl"
      >
        {previewArtifact?.error ? (
          <Alert tone="error">{previewArtifact.error}</Alert>
        ) : previewArtifact?.url ? (
          <img
            src={previewArtifact.url}
            alt={previewArtifact.title}
            className="w-full h-auto rounded border border-slate-200 bg-slate-50"
          />
        ) : (
          <LoadingRows rows={3} />
        )}
      </Dialog>
    </div>
  );
}
