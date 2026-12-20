import { useEffect, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Image, Play, Plus, Square, X } from 'lucide-react';
import {
  AUTH_MODES,
  BROWSER_TYPES,
  discoveryConfigInputSchema,
  VIEWPORT_PRESETS,
  type DiscoveryConfigInput,
} from '../../shared/schemas.ts';
import type { DiscoveredPageReport, DiscoveryJobView } from '../../shared/types.ts';
import { apiClient, ApiClientError } from '../lib/apiClient.ts';
import { formatReadableError } from '../lib/firestoreErrors.ts';
import { firestoreService } from '../services/firestoreService.ts';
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

function makeDefaultConfig(projectId: string, baseUrl = ''): DiscoveryConfigInput {
  return {
    projectId,
    targetUrl: baseUrl,
    maxPages: 25,
    maxDepth: 3,
    allowedPaths: [],
    excludedPaths: ['/logout', '/admin'],
    followInternalLinks: true,
    includeSubdomains: false,
    requiresAuthentication: false,
    authMode: 'none',
    browser: 'chromium',
    viewport: 'desktop',
  };
}

export function DiscoveryConfigPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const { notify } = useToast();

  const projectsQuery = useQuery({
    queryKey: ['projects'],
    queryFn: () => firestoreService.listProjects(),
  });

  const selectedProjectId = searchParams.get('projectId') || projectsQuery.data?.[0]?.id || '';
  const selectedProject = projectsQuery.data?.find((p) => p.id === selectedProjectId) ?? null;

  const configQuery = useQuery({
    queryKey: ['discovery', selectedProjectId],
    queryFn: () => firestoreService.getDiscoveryConfig(selectedProjectId),
    enabled: Boolean(selectedProjectId),
  });

  const workerStatusQuery = useQuery({
    queryKey: ['engine-status'],
    queryFn: () => apiClient.getEngineStatus(),
    refetchInterval: 30_000,
  });

  const workerAvailable = Boolean(workerStatusQuery.data?.available);

  const discoveryJobsQuery = useQuery({
    queryKey: ['discovery-jobs', selectedProjectId],
    queryFn: () => apiClient.listDiscoveryJobs(selectedProjectId),
    enabled: Boolean(selectedProjectId && workerAvailable),
    refetchInterval: (query) => {
      const jobs = query.state.data?.jobs ?? [];
      return jobs.some((j) => j.status === 'queued' || j.status === 'running') ? 1500 : false;
    },
  });

  const [form, setForm] = useState<DiscoveryConfigInput>(() => makeDefaultConfig(''));
  const [allowedInput, setAllowedInput] = useState('');
  const [excludedInput, setExcludedInput] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [dnsNotice, setDnsNotice] = useState<string | null>(null);
  const [authConfirmed, setAuthConfirmed] = useState(false);
  const [runBasicChecks, setRunBasicChecks] = useState(true);
  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);
  const [findingTab, setFindingTab] = useState<'failure' | 'warning' | 'observation'>('failure');
  const [previewArtifact, setPreviewArtifact] = useState<{ id: string; title: string; url: string | null; error: string | null } | null>(null);

  useEffect(() => {
    return () => {
      if (previewArtifact?.url) URL.revokeObjectURL(previewArtifact.url);
    };
  }, [previewArtifact?.url]);

  useEffect(() => {
    if (!selectedProjectId) return;
    if (configQuery.data) {
      setForm({
        projectId: configQuery.data.projectId,
        targetUrl: configQuery.data.targetUrl,
        maxPages: configQuery.data.maxPages,
        maxDepth: configQuery.data.maxDepth,
        allowedPaths: configQuery.data.allowedPaths,
        excludedPaths: configQuery.data.excludedPaths,
        followInternalLinks: configQuery.data.followInternalLinks,
        includeSubdomains: configQuery.data.includeSubdomains,
        requiresAuthentication: configQuery.data.requiresAuthentication,
        authMode: configQuery.data.authMode,
        browser: configQuery.data.browser,
        viewport: configQuery.data.viewport,
      });
    } else if (!configQuery.isLoading) {
      setForm(makeDefaultConfig(selectedProjectId, selectedProject?.baseUrl ?? ''));
    }
    setFieldErrors({});
    setFormError(null);
    setDnsNotice(null);
    setSelectedJobId(null);
  }, [selectedProjectId, selectedProject?.baseUrl, configQuery.data, configQuery.isLoading]);

  const jobs: DiscoveryJobView[] = discoveryJobsQuery.data?.jobs ?? [];
  const activeJob =
    jobs.find((j) => j.jobId === selectedJobId) ??
    jobs[0] ??
    null;

  const saveMutation = useMutation({
    mutationFn: async (values: DiscoveryConfigInput) => {
      const validated = await apiClient.validateDiscovery(values);
      const saved = await firestoreService.saveDiscoveryConfig(validated.data);
      return { saved, dnsStatus: validated.dnsStatus };
    },
    onSuccess: ({ saved, dnsStatus }) => {
      void queryClient.invalidateQueries({ queryKey: ['discovery', saved.projectId] });
      notify('success', 'Website discovery configuration saved.');
      if (dnsStatus === 'unresolved') {
        setDnsNotice(
          'Configuration saved. DNS lookup could not resolve this host right now; the Playwright worker will re-verify it against SSRF rules before crawling.'
        );
      } else {
        setDnsNotice('Target URL passed server-side scheme and private-network security checks.');
      }
      setFieldErrors({});
      setFormError(null);
    },
    onError: (err) => {
      if (err instanceof ApiClientError && err.details) {
        const next: Record<string, string> = {};
        for (const [k, v] of Object.entries(err.details)) {
          next[k] = Array.isArray(v) ? v[0] : String(v);
        }
        setFieldErrors(next);
        setFormError(err.message);
      } else {
        setFormError(formatReadableError(err));
      }
    },
  });

  const startDiscoveryMutation = useMutation({
    mutationFn: async () => {
      const parsed = discoveryConfigInputSchema.safeParse({
        ...form,
        projectId: selectedProjectId,
        authMode: form.requiresAuthentication ? (form.authMode === 'none' ? 'session_ref' : form.authMode) : 'none',
      });
      if (!parsed.success) {
        throw new Error(parsed.error.issues[0]?.message ?? 'Fix discovery parameters before launching.');
      }
      if (!authConfirmed) {
        throw new Error('Confirm authorization before launching automated discovery.');
      }
      return apiClient.startDiscovery({
        ...parsed.data,
        authorizationConfirmed: true,
        runBasicChecks,
        timeoutMs: 120_000,
      });
    },
    onSuccess: (job) => {
      setSelectedJobId(job.jobId);
      setFormError(null);
      notify('success', `Discovery job ${job.jobId} queued on Playwright worker.`);
      void queryClient.invalidateQueries({ queryKey: ['discovery-jobs', selectedProjectId] });
    },
    onError: (err) => {
      setFormError(formatReadableError(err));
    },
  });

  const cancelDiscoveryMutation = useMutation({
    mutationFn: (jobId: string) => apiClient.cancelDiscoveryJob(jobId),
    onSuccess: (job) => {
      notify('success', `Cancellation requested for job ${job.jobId}.`);
      void queryClient.invalidateQueries({ queryKey: ['discovery-jobs', selectedProjectId] });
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

  const addPath = (field: 'allowedPaths' | 'excludedPaths', raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) return;
    if (!trimmed.startsWith('/') || /\s/.test(trimmed)) {
      setFieldErrors((prev) => ({
        ...prev,
        [field]: 'Paths must start with / and contain no spaces.',
      }));
      return;
    }
    setFieldErrors((prev) => {
      const next = { ...prev };
      delete next[field];
      return next;
    });
    setForm((prev) => ({
      ...prev,
      [field]: prev[field].includes(trimmed) ? prev[field] : [...prev[field], trimmed],
    }));
    if (field === 'allowedPaths') setAllowedInput('');
    else setExcludedInput('');
  };

  const removePath = (field: 'allowedPaths' | 'excludedPaths', pathValue: string) => {
    setForm((prev) => ({
      ...prev,
      [field]: prev[field].filter((p) => p !== pathValue),
    }));
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    setFieldErrors({});
    setFormError(null);
    setDnsNotice(null);

    const parsed = discoveryConfigInputSchema.safeParse({
      ...form,
      projectId: selectedProjectId,
      authMode: form.requiresAuthentication ? (form.authMode === 'none' ? 'session_ref' : form.authMode) : 'none',
    });

    if (!parsed.success) {
      const next: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        const key = String(issue.path[0] ?? '_root');
        if (!next[key]) next[key] = issue.message;
      }
      setFieldErrors(next);
      return;
    }

    saveMutation.mutate(parsed.data);
  };

  const failureCount = activeJob?.findings.filter((f) => f.kind === 'failure').length ?? 0;
  const warningCount = activeJob?.findings.filter((f) => f.kind === 'warning').length ?? 0;
  const observationCount = activeJob?.findings.filter((f) => f.kind === 'observation').length ?? 0;
  const filteredFindings = activeJob?.findings.filter((f) => f.kind === findingTab) ?? [];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Website Discovery"
        description="Configure crawl scope, path rules, and run live Playwright Chromium website discovery against authorized targets."
      />

      {workerStatusQuery.isLoading ? (
        <Alert tone="info" title="Checking Playwright worker availability…">
          Probing backend execution engine readiness.
        </Alert>
      ) : !workerAvailable ? (
        <Alert tone="warning" title="Playwright discovery worker unavailable">
          {workerStatusQuery.data?.reason ??
            'Configure PLAYWRIGHT_WORKER_URL and PLAYWRIGHT_WORKER_SECRET on the backend server to run live browser discovery. You can still validate and save discovery configurations to Firestore.'}
        </Alert>
      ) : (
        <Alert tone="info" title="Playwright Chromium worker connected (session-memory results)">
          Active jobs: {workerStatusQuery.data?.activeJobs ?? 0}/{workerStatusQuery.data?.maxConcurrency ?? 0}.{' '}
          {workerStatusQuery.data?.persistence.reason}
        </Alert>
      )}

      {projectsQuery.isLoading ? (
        <Panel>
          <LoadingRows rows={3} />
        </Panel>
      ) : (projectsQuery.data?.length ?? 0) === 0 ? (
        <Panel>
          <EmptyState
            title="Create a project first"
            description="Website discovery settings belong to a project. Create a project to define its crawl scope and rules."
            action={
              <Link to="/projects">
                <Button>Go to Projects</Button>
              </Link>
            }
          />
        </Panel>
      ) : (
        <>
          <Panel>
            <div className="px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex-1 max-w-sm">
                <Field label="Project" htmlFor="discovery-project">
                  <Select
                    id="discovery-project"
                    value={selectedProjectId}
                    onChange={(e) => setSearchParams({ projectId: e.target.value })}
                  >
                    {projectsQuery.data?.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </Select>
                </Field>
              </div>
              {configQuery.data?.updatedAt && (
                <p className="text-xs text-slate-500 tabular-nums">
                  Last saved {formatDateTime(configQuery.data.updatedAt)}
                </p>
              )}
            </div>
          </Panel>

          <Panel
            title="Discovery parameters"
            description="Localhost, RFC1918 private subnets, link-local, and cloud metadata hosts are blocked by default."
          >
            {configQuery.isLoading ? (
              <LoadingRows rows={5} />
            ) : (
              <form onSubmit={handleSubmit} className="p-5 space-y-6" noValidate>
                {formError && <Alert tone="error">{formError}</Alert>}
                {dnsNotice && <Alert tone="success">{dnsNotice}</Alert>}

                <Field
                  label="Target website URL"
                  htmlFor="disc-url"
                  required
                  error={fieldErrors.targetUrl}
                  hint="Public http:// or https:// entry point where the discovery worker will begin."
                >
                  <Input
                    id="disc-url"
                    type="url"
                    value={form.targetUrl}
                    onChange={(e) => setForm((f) => ({ ...f, targetUrl: e.target.value }))}
                    placeholder="https://example.com"
                    className="font-mono text-xs"
                    required
                  />
                </Field>

                <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
                  <Field label="Maximum pages" htmlFor="disc-max-pages" required error={fieldErrors.maxPages} hint="1 to 100 per run">
                    <Input
                      id="disc-max-pages"
                      type="number"
                      min={1}
                      max={100}
                      value={form.maxPages}
                      onChange={(e) => setForm((f) => ({ ...f, maxPages: Number(e.target.value) }))}
                      className="tabular-nums"
                    />
                  </Field>
                  <Field label="Maximum depth" htmlFor="disc-max-depth" required error={fieldErrors.maxDepth} hint="0 to 6">
                    <Input
                      id="disc-max-depth"
                      type="number"
                      min={0}
                      max={6}
                      value={form.maxDepth}
                      onChange={(e) => setForm((f) => ({ ...f, maxDepth: Number(e.target.value) }))}
                      className="tabular-nums"
                    />
                  </Field>
                  <Field label="Browser" htmlFor="disc-browser" required error={fieldErrors.browser}>
                    <Select
                      id="disc-browser"
                      value={form.browser}
                      onChange={(e) => setForm((f) => ({ ...f, browser: e.target.value as DiscoveryConfigInput['browser'] }))}
                    >
                      {BROWSER_TYPES.map((b) => (
                        <option key={b} value={b}>
                          {b.charAt(0).toUpperCase() + b.slice(1)}
                          {b !== 'chromium' ? ' (not enabled on worker)' : ''}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field label="Viewport" htmlFor="disc-viewport" required error={fieldErrors.viewport}>
                    <Select
                      id="disc-viewport"
                      value={form.viewport}
                      onChange={(e) =>
                        setForm((f) => ({ ...f, viewport: e.target.value as DiscoveryConfigInput['viewport'] }))
                      }
                    >
                      {VIEWPORT_PRESETS.map((v) => (
                        <option key={v} value={v}>
                          {v.charAt(0).toUpperCase() + v.slice(1)}
                        </option>
                      ))}
                    </Select>
                  </Field>
                </div>

                <div className="grid md:grid-cols-2 gap-6 pt-2 border-t border-slate-100">
                  <div className="space-y-2">
                    <Field
                      label="Allowed URL paths"
                      htmlFor="disc-allowed-input"
                      error={fieldErrors.allowedPaths}
                      hint="Leave empty to allow all internal paths not excluded."
                    >
                      <div className="flex gap-2">
                        <Input
                          id="disc-allowed-input"
                          value={allowedInput}
                          onChange={(e) => setAllowedInput(e.target.value)}
                          placeholder="/app, /docs"
                          className="font-mono text-xs"
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              addPath('allowedPaths', allowedInput);
                            }
                          }}
                        />
                        <Button
                          type="button"
                          variant="secondary"
                          onClick={() => addPath('allowedPaths', allowedInput)}
                        >
                          <Plus className="h-4 w-4" />
                          Add
                        </Button>
                      </div>
                    </Field>
                    {form.allowedPaths.length > 0 && (
                      <ul className="divide-y divide-slate-100 border border-slate-200 rounded-md">
                        {form.allowedPaths.map((p) => (
                          <li key={p} className="flex items-center justify-between px-3 py-1.5 text-xs font-mono text-slate-700">
                            <span className="truncate">{p}</span>
                            <button
                              type="button"
                              aria-label={`Remove allowed path ${p}`}
                              onClick={() => removePath('allowedPaths', p)}
                              className="text-slate-400 hover:text-red-600 p-0.5 cursor-pointer"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>

                  <div className="space-y-2">
                    <Field
                      label="Excluded URL paths"
                      htmlFor="disc-excluded-input"
                      error={fieldErrors.excludedPaths}
                      hint="Skip destructive or sensitive routes during crawling."
                    >
                      <div className="flex gap-2">
                        <Input
                          id="disc-excluded-input"
                          value={excludedInput}
                          onChange={(e) => setExcludedInput(e.target.value)}
                          placeholder="/logout"
                          className="font-mono text-xs"
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              addPath('excludedPaths', excludedInput);
                            }
                          }}
                        />
                        <Button
                          type="button"
                          variant="secondary"
                          onClick={() => addPath('excludedPaths', excludedInput)}
                        >
                          <Plus className="h-4 w-4" />
                          Add
                        </Button>
                      </div>
                    </Field>
                    {form.excludedPaths.length > 0 && (
                      <ul className="divide-y divide-slate-100 border border-slate-200 rounded-md">
                        {form.excludedPaths.map((p) => (
                          <li key={p} className="flex items-center justify-between px-3 py-1.5 text-xs font-mono text-slate-700">
                            <span className="truncate">{p}</span>
                            <button
                              type="button"
                              aria-label={`Remove excluded path ${p}`}
                              onClick={() => removePath('excludedPaths', p)}
                              className="text-slate-400 hover:text-red-600 p-0.5 cursor-pointer"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>

                <div className="space-y-3 pt-2 border-t border-slate-100">
                  <p className="text-sm font-medium text-slate-900">Crawl behavior & authentication scope</p>
                  <label className="flex items-start gap-2.5 text-sm text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={form.followInternalLinks}
                      onChange={(e) => setForm((f) => ({ ...f, followInternalLinks: e.target.checked }))}
                      className="mt-0.5 rounded border-slate-300 text-indigo-600"
                    />
                    <span>
                      Follow internal links
                      <span className="block text-xs text-slate-500">Traverse anchor links sharing the target origin.</span>
                    </span>
                  </label>
                  <label className="flex items-start gap-2.5 text-sm text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={form.includeSubdomains}
                      onChange={(e) => setForm((f) => ({ ...f, includeSubdomains: e.target.checked }))}
                      className="mt-0.5 rounded border-slate-300 text-indigo-600"
                    />
                    <span>
                      Include subdomains
                      <span className="block text-xs text-slate-500">Allow discovery across subdomains of the root domain.</span>
                    </span>
                  </label>
                  <label className="flex items-start gap-2.5 text-sm text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={runBasicChecks}
                      onChange={(e) => setRunBasicChecks(e.target.checked)}
                      className="mt-0.5 rounded border-slate-300 text-indigo-600"
                    />
                    <span>
                      Run automatic objective checks
                      <span className="block text-xs text-slate-500">
                        Report HTTP errors, broken links, broken images, console errors, and failed network requests.
                      </span>
                    </span>
                  </label>
                  <label className="flex items-start gap-2.5 text-sm text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={form.requiresAuthentication}
                      onChange={(e) =>
                        setForm((f) => ({
                          ...f,
                          requiresAuthentication: e.target.checked,
                          authMode: e.target.checked ? (f.authMode === 'none' ? 'session_ref' : f.authMode) : 'none',
                        }))
                      }
                      className="mt-0.5 rounded border-slate-300 text-indigo-600"
                    />
                    <span>
                      Target requires authentication
                      <span className="block text-xs text-slate-500">
                        Only the authentication mode reference is stored now. Credentials require the encrypted vault service.
                      </span>
                    </span>
                  </label>

                  {form.requiresAuthentication && (
                    <div className="max-w-xs pt-1">
                      <Field label="Authentication strategy reference" htmlFor="disc-auth-mode">
                        <Select
                          id="disc-auth-mode"
                          value={form.authMode}
                          onChange={(e) =>
                            setForm((f) => ({ ...f, authMode: e.target.value as DiscoveryConfigInput['authMode'] }))
                          }
                        >
                          {AUTH_MODES.filter((m) => m !== 'none').map((mode) => (
                            <option key={mode} value={mode}>
                              {mode === 'basic_ref'
                                ? 'Basic Auth (vault reference)'
                                : mode === 'session_ref'
                                  ? 'Session / Cookie (vault reference)'
                                  : 'OAuth Token (vault reference)'}
                            </option>
                          ))}
                        </Select>
                      </Field>
                    </div>
                  )}
                </div>

                <div className="pt-4 border-t border-slate-100 space-y-3">
                  <label className="flex items-start gap-2.5 text-xs text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={authConfirmed}
                      onChange={(e) => setAuthConfirmed(e.target.checked)}
                      className="mt-0.5 rounded border-slate-300 text-indigo-600"
                    />
                    <span>
                      I confirm I am authorized to run automated Playwright discovery against this target website.
                    </span>
                  </label>

                  <div className="flex flex-wrap items-center justify-end gap-2">
                    <Button type="submit" variant="secondary" disabled={saveMutation.isPending}>
                      {saveMutation.isPending ? 'Validating & saving…' : 'Save configuration'}
                    </Button>
                    <Button
                      type="button"
                      onClick={() => startDiscoveryMutation.mutate()}
                      disabled={!workerAvailable || !authConfirmed || startDiscoveryMutation.isPending}
                      title={!workerAvailable ? 'Playwright worker is not connected' : undefined}
                    >
                      <Play className="h-4 w-4" />
                      {startDiscoveryMutation.isPending ? 'Launching…' : 'Start discovery'}
                    </Button>
                  </div>
                </div>
              </form>
            )}
          </Panel>

          {/* Live Discovery Jobs & Reports */}
          {workerAvailable && (
            <div className="space-y-6">
              <Panel title="Discovery runs (worker session)">
                {discoveryJobsQuery.isLoading ? (
                  <LoadingRows rows={3} />
                ) : jobs.length === 0 ? (
                  <EmptyState
                    title="No discovery runs yet"
                    description="Confirm authorization above and start a live Playwright discovery crawl to inspect discovered pages and findings."
                  />
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm text-left border-collapse">
                      <thead>
                        <tr className="border-b border-slate-200 text-xs font-medium text-slate-500">
                          <th className="py-3 px-5">Target</th>
                          <th className="py-3 px-4">Status</th>
                          <th className="py-3 px-4 text-right">Pages</th>
                          <th className="py-3 px-4 text-right">Failures</th>
                          <th className="py-3 px-4 text-right">Duration</th>
                          <th className="py-3 px-4">Started</th>
                          <th className="py-3 px-5 text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {jobs.map((job) => {
                          const fCount = job.findings.filter((f) => f.kind === 'failure').length;
                          const isActive = job.status === 'queued' || job.status === 'running';
                          return (
                            <tr
                              key={job.jobId}
                              onClick={() => setSelectedJobId(job.jobId)}
                              className={`cursor-pointer ${
                                activeJob?.jobId === job.jobId ? 'bg-indigo-50' : 'hover:bg-slate-50'
                              }`}
                            >
                              <td className="py-3 px-5 font-mono text-xs text-slate-800 max-w-xs truncate">
                                {job.targetUrl}
                              </td>
                              <td className={`py-3 px-4 text-xs capitalize ${semanticToneClass(job.status)}`}>
                                {job.status}
                              </td>
                              <td className="py-3 px-4 text-right tabular-nums text-slate-700">{job.pagesVisited}</td>
                              <td className="py-3 px-4 text-right tabular-nums text-red-700">{fCount}</td>
                              <td className="py-3 px-4 text-right tabular-nums text-slate-600">
                                {job.durationMs ? `${(job.durationMs / 1000).toFixed(1)}s` : '—'}
                              </td>
                              <td className="py-3 px-4 text-xs text-slate-500 tabular-nums">
                                {formatDateTime(job.createdAt)}
                              </td>
                              <td className="py-3 px-5 text-right">
                                {isActive && (
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="secondary"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      cancelDiscoveryMutation.mutate(job.jobId);
                                    }}
                                    disabled={cancelDiscoveryMutation.isPending}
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

              {activeJob && (
                <>
                  <Panel
                    title={`Discovery findings — ${activeJob.targetUrl}`}
                    description={`Status: ${activeJob.status} · ${activeJob.pagesVisited} page(s) visited · ${activeJob.skippedUrls.length} URL(s) skipped`}
                  >
                    {activeJob.errorMessage && (
                      <div className="px-5 pt-4">
                        <Alert tone="error">{activeJob.errorMessage}</Alert>
                      </div>
                    )}
                    <div className="px-5 pt-4 border-b border-slate-200 flex gap-6 text-xs font-medium">
                      <button
                        type="button"
                        onClick={() => setFindingTab('failure')}
                        className={`pb-3 border-b-2 cursor-pointer ${
                          findingTab === 'failure'
                            ? 'border-red-600 text-red-700'
                            : 'border-transparent text-slate-500 hover:text-slate-800'
                        }`}
                      >
                        Confirmed failures ({failureCount})
                      </button>
                      <button
                        type="button"
                        onClick={() => setFindingTab('warning')}
                        className={`pb-3 border-b-2 cursor-pointer ${
                          findingTab === 'warning'
                            ? 'border-amber-500 text-amber-700'
                            : 'border-transparent text-slate-500 hover:text-slate-800'
                        }`}
                      >
                        Warnings ({warningCount})
                      </button>
                      <button
                        type="button"
                        onClick={() => setFindingTab('observation')}
                        className={`pb-3 border-b-2 cursor-pointer ${
                          findingTab === 'observation'
                            ? 'border-indigo-600 text-indigo-700'
                            : 'border-transparent text-slate-500 hover:text-slate-800'
                        }`}
                      >
                        Observations ({observationCount})
                      </button>
                    </div>
                    {filteredFindings.length === 0 ? (
                      <div className="p-5 text-xs text-slate-500">No {findingTab} entries recorded for this discovery run.</div>
                    ) : (
                      <ul className="divide-y divide-slate-100">
                        {filteredFindings.map((f) => (
                          <li key={f.id} className="px-5 py-3 text-xs space-y-1">
                            <p className="font-medium text-slate-900">{f.message}</p>
                            <p className="text-slate-500 font-mono truncate">
                              {f.check} · {f.pageUrl}
                              {f.statusCode ? ` · HTTP ${f.statusCode}` : ''}
                              {f.thirdParty ? ' · third-party' : ''}
                            </p>
                          </li>
                        ))}
                      </ul>
                    )}
                  </Panel>

                  <Panel title="Discovered pages">
                    {activeJob.pages.length === 0 ? (
                      <div className="p-5 text-xs text-slate-500">No pages captured yet.</div>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-sm text-left border-collapse">
                          <thead>
                            <tr className="border-b border-slate-200 text-xs font-medium text-slate-500">
                              <th className="py-3 px-5">Page</th>
                              <th className="py-3 px-4 text-right">HTTP</th>
                              <th className="py-3 px-4 text-right">Depth</th>
                              <th className="py-3 px-4 text-right">Headings</th>
                              <th className="py-3 px-4 text-right">Buttons</th>
                              <th className="py-3 px-4 text-right">Forms</th>
                              <th className="py-3 px-4 text-right">Images</th>
                              <th className="py-3 px-4 text-right">Errors</th>
                              <th className="py-3 px-5 text-right">Evidence</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {activeJob.pages.map((p: DiscoveredPageReport) => (
                              <tr key={p.url} className="hover:bg-slate-50">
                                <td className="py-3 px-5 max-w-xs">
                                  <p className="font-medium text-slate-900 text-xs truncate">{p.title || '(Untitled)'}</p>
                                  <p className="font-mono text-xs text-slate-500 truncate">{p.url}</p>
                                </td>
                                <td
                                  className={`py-3 px-4 text-right tabular-nums text-xs ${
                                    p.statusCode >= 400 ? 'text-red-700 font-medium' : 'text-slate-700'
                                  }`}
                                >
                                  {p.statusCode || 'ERR'}
                                </td>
                                <td className="py-3 px-4 text-right tabular-nums text-xs text-slate-600">{p.depth}</td>
                                <td className="py-3 px-4 text-right tabular-nums text-xs text-slate-600">{p.headings.length}</td>
                                <td className="py-3 px-4 text-right tabular-nums text-xs text-slate-600">{p.buttons.length}</td>
                                <td className="py-3 px-4 text-right tabular-nums text-xs text-slate-600">{p.forms.length}</td>
                                <td className="py-3 px-4 text-right tabular-nums text-xs text-slate-600">
                                  {p.images.length}
                                  {p.images.some((i) => i.broken) ? ' (broken)' : ''}
                                </td>
                                <td className="py-3 px-4 text-right tabular-nums text-xs text-red-700">
                                  {p.consoleErrors.length + p.failedRequests.filter((r) => !r.thirdParty).length}
                                </td>
                                <td className="py-3 px-5 text-right">
                                  {p.screenshotArtifactId ? (
                                    <Button
                                      type="button"
                                      size="sm"
                                      variant="secondary"
                                      onClick={() => openScreenshot(p.screenshotArtifactId!, p.title || p.url)}
                                    >
                                      <Image className="h-3.5 w-3.5" />
                                      View
                                    </Button>
                                  ) : (
                                    <span className="text-xs text-slate-400">—</span>
                                  )}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </Panel>
                </>
              )}
            </div>
          )}
        </>
      )}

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
