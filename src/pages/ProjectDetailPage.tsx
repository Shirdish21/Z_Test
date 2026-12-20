import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Pencil, Plus, Trash2 } from 'lucide-react';
import { ENVIRONMENT_TYPES, environmentInputSchema, type EnvironmentInput } from '../../shared/schemas.ts';
import type { ProjectEnvironment } from '../../shared/types.ts';
import { apiClient, ApiClientError } from '../lib/apiClient.ts';
import { formatReadableError } from '../lib/firestoreErrors.ts';
import { firestoreService } from '../services/firestoreService.ts';
import { useToast } from '../contexts/ToastContext.tsx';
import {
  Alert,
  Button,
  ConfirmDialog,
  Dialog,
  EmptyState,
  Field,
  formatDateTime,
  formatShortDate,
  Input,
  LoadingRows,
  PageHeader,
  Panel,
  Select,
  semanticToneClass,
  Textarea,
} from '../components/ui/Primitives.tsx';

const DEFAULT_ENV_FORM: EnvironmentInput = {
  name: '',
  type: 'staging',
  baseUrl: '',
  isDefault: false,
  notes: '',
};

export function ProjectDetailPage() {
  const { projectId = '' } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { notify } = useToast();

  const [envDialogOpen, setEnvDialogOpen] = useState(false);
  const [editingEnv, setEditingEnv] = useState<ProjectEnvironment | null>(null);
  const [deletingEnv, setDeletingEnv] = useState<ProjectEnvironment | null>(null);
  const [deletingProject, setDeletingProject] = useState(false);
  const [envForm, setEnvForm] = useState<EnvironmentInput>(DEFAULT_ENV_FORM);
  const [envErrors, setEnvErrors] = useState<Record<string, string>>({});
  const [envFormError, setEnvFormError] = useState<string | null>(null);

  const projectQuery = useQuery({
    queryKey: ['project', projectId],
    queryFn: () => firestoreService.getProject(projectId),
    enabled: Boolean(projectId),
  });

  const environmentsQuery = useQuery({
    queryKey: ['environments', projectId],
    queryFn: () => firestoreService.listEnvironments(projectId),
    enabled: Boolean(projectId),
  });

  const discoveryQuery = useQuery({
    queryKey: ['discovery', projectId],
    queryFn: () => firestoreService.getDiscoveryConfig(projectId),
    enabled: Boolean(projectId),
  });

  const suitesQuery = useQuery({
    queryKey: ['test-suites', projectId],
    queryFn: () => firestoreService.listTestSuites(projectId),
    enabled: Boolean(projectId),
  });

  const casesQuery = useQuery({
    queryKey: ['test-cases', projectId],
    queryFn: () => firestoreService.listTestCases(projectId),
    enabled: Boolean(projectId),
  });

  const runsQuery = useQuery({
    queryKey: ['test-runs', projectId],
    queryFn: () => firestoreService.listTestRuns(projectId),
    enabled: Boolean(projectId),
  });

  const saveEnvMutation = useMutation({
    mutationFn: async (values: EnvironmentInput) => {
      const validated = await apiClient.validateEnvironment(values);
      if (editingEnv) {
        return firestoreService.updateEnvironment(editingEnv.id, projectId, validated.data);
      }
      return firestoreService.createEnvironment(projectId, validated.data);
    },
    onSuccess: (saved) => {
      void queryClient.invalidateQueries({ queryKey: ['environments', projectId] });
      notify('success', editingEnv ? `Updated environment "${saved.name}".` : `Added environment "${saved.name}".`);
      setEnvDialogOpen(false);
      setEditingEnv(null);
      setEnvForm(DEFAULT_ENV_FORM);
      setEnvErrors({});
      setEnvFormError(null);
    },
    onError: (err) => {
      if (err instanceof ApiClientError && err.details) {
        const next: Record<string, string> = {};
        for (const [k, v] of Object.entries(err.details)) {
          next[k] = Array.isArray(v) ? v[0] : String(v);
        }
        setEnvErrors(next);
        setEnvFormError(err.message);
      } else {
        setEnvFormError(formatReadableError(err));
      }
    },
  });

  const deleteEnvMutation = useMutation({
    mutationFn: (env: ProjectEnvironment) => firestoreService.deleteEnvironment(env.id, projectId, env.name),
    onSuccess: (_d, env) => {
      void queryClient.invalidateQueries({ queryKey: ['environments', projectId] });
      notify('success', `Removed environment "${env.name}".`);
      setDeletingEnv(null);
    },
    onError: (err) => notify('error', formatReadableError(err)),
  });

  const deleteProjectMutation = useMutation({
    mutationFn: async () => {
      if (!projectQuery.data) return;
      await firestoreService.deleteProjectCascade(projectQuery.data.id, projectQuery.data.name);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['projects'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard-stats'] });
      notify('success', 'Project deleted.');
      navigate('/projects', { replace: true });
    },
    onError: (err) => notify('error', formatReadableError(err)),
  });

  if (projectQuery.isLoading) {
    return (
      <Panel>
        <LoadingRows rows={5} />
      </Panel>
    );
  }

  if (projectQuery.isError) {
    return <Alert tone="error">{formatReadableError(projectQuery.error)}</Alert>;
  }

  const project = projectQuery.data;
  if (!project) {
    return (
      <Panel>
        <EmptyState
          title="Project not found"
          description="This project does not exist or belongs to another account."
          action={
            <Link to="/projects">
              <Button variant="secondary">Back to projects</Button>
            </Link>
          }
        />
      </Panel>
    );
  }

  const openCreateEnv = () => {
    setEditingEnv(null);
    setEnvForm({ ...DEFAULT_ENV_FORM, baseUrl: project.baseUrl });
    setEnvErrors({});
    setEnvFormError(null);
    setEnvDialogOpen(true);
  };

  const openEditEnv = (env: ProjectEnvironment) => {
    setEditingEnv(env);
    setEnvForm({
      name: env.name,
      type: env.type,
      baseUrl: env.baseUrl,
      isDefault: env.isDefault,
      notes: env.notes,
    });
    setEnvErrors({});
    setEnvFormError(null);
    setEnvDialogOpen(true);
  };

  const handleSaveEnv = (e: FormEvent) => {
    e.preventDefault();
    setEnvErrors({});
    setEnvFormError(null);
    const parsed = environmentInputSchema.safeParse(envForm);
    if (!parsed.success) {
      const next: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        const key = String(issue.path[0] ?? '_root');
        if (!next[key]) next[key] = issue.message;
      }
      setEnvErrors(next);
      return;
    }
    saveEnvMutation.mutate(parsed.data);
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-2 text-xs text-slate-500">
        <Link to="/projects" className="inline-flex items-center gap-1 hover:text-indigo-600">
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to projects
        </Link>
      </div>

      <PageHeader
        title={project.name}
        description={project.description || 'No description provided.'}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Link to={`/discovery?projectId=${project.id}`}>
              <Button variant="secondary" size="sm">
                Discovery settings
              </Button>
            </Link>
            <Link to={`/lab?projectId=${project.id}`}>
              <Button variant="secondary" size="sm">
                Open test lab
              </Button>
            </Link>
            <Button variant="danger" size="sm" onClick={() => setDeletingProject(true)}>
              Delete
            </Button>
          </div>
        }
      />

      {/* Project summary strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <p className="text-xs text-slate-500">Test suites</p>
          <p className="mt-1 text-2xl font-semibold text-slate-900 tabular-nums">
            {suitesQuery.data?.length ?? '—'}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <p className="text-xs text-slate-500">Saved test cases</p>
          <p className="mt-1 text-2xl font-semibold text-slate-900 tabular-nums">
            {casesQuery.data?.length ?? '—'}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <p className="text-xs text-slate-500">Recorded executions</p>
          <p className="mt-1 text-2xl font-semibold text-slate-900 tabular-nums">
            {runsQuery.data?.length ?? '—'}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <p className="text-xs text-slate-500">Discovery config</p>
          <p className="mt-1 text-base font-semibold text-slate-900">
            {discoveryQuery.data ? 'Configured' : 'Not configured'}
          </p>
        </div>
      </div>

      {/* Metadata panel */}
      <Panel title="Project configuration">
        <dl className="grid sm:grid-cols-2 lg:grid-cols-3 gap-x-6 gap-y-4 p-5 text-sm">
          <div>
            <dt className="text-xs text-slate-500">Base URL</dt>
            <dd className="mt-0.5 font-mono text-xs text-slate-900 break-all">{project.baseUrl}</dd>
          </div>
          <div>
            <dt className="text-xs text-slate-500">Primary environment</dt>
            <dd className="mt-0.5 text-slate-900">
              {project.environmentName}{' '}
              <span className="text-slate-300 mx-1">·</span>
              <span className={`capitalize ${semanticToneClass(project.environmentType)}`}>
                {project.environmentType}
              </span>
            </dd>
          </div>
          <div>
            <dt className="text-xs text-slate-500">Default browser / viewport</dt>
            <dd className="mt-0.5 text-slate-900 capitalize">
              {project.defaultBrowser} / {project.defaultViewport}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-slate-500">Created</dt>
            <dd className="mt-0.5 text-slate-700 tabular-nums">{formatDateTime(project.createdAt)}</dd>
          </div>
          <div>
            <dt className="text-xs text-slate-500">Last updated</dt>
            <dd className="mt-0.5 text-slate-700 tabular-nums">{formatDateTime(project.updatedAt)}</dd>
          </div>
          <div>
            <dt className="text-xs text-slate-500">Project ID</dt>
            <dd className="mt-0.5 font-mono text-xs text-slate-600 break-all">{project.id}</dd>
          </div>
        </dl>
      </Panel>

      {/* Environments CRUD */}
      <Panel
        title="Environments"
        description="Configure development, staging, and production target URLs for this project."
        actions={
          <Button size="sm" onClick={openCreateEnv}>
            <Plus className="h-3.5 w-3.5" />
            Add environment
          </Button>
        }
      >
        {environmentsQuery.isLoading ? (
          <LoadingRows rows={3} />
        ) : environmentsQuery.isError ? (
          <div className="p-5">
            <Alert tone="error">{formatReadableError(environmentsQuery.error)}</Alert>
          </div>
        ) : (environmentsQuery.data?.length ?? 0) === 0 ? (
          <EmptyState
            title="No environments configured"
            description="Add target deployment environments such as development, staging, or production."
            action={
              <Button size="sm" onClick={openCreateEnv}>
                Add environment
              </Button>
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 text-xs font-medium text-slate-500">
                  <th className="py-3 px-5">Name</th>
                  <th className="py-3 px-4">Type</th>
                  <th className="py-3 px-4">Base URL</th>
                  <th className="py-3 px-4">Notes</th>
                  <th className="py-3 px-5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {environmentsQuery.data?.map((env) => (
                  <tr key={env.id} className="hover:bg-slate-50">
                    <td className="py-3 px-5 font-medium text-slate-900">
                      {env.name}
                      {env.isDefault && <span className="ml-2 text-xs text-indigo-700 font-medium">Default</span>}
                    </td>
                    <td className={`py-3 px-4 text-xs capitalize ${semanticToneClass(env.type)}`}>{env.type}</td>
                    <td className="py-3 px-4 font-mono text-xs text-slate-600">{env.baseUrl}</td>
                    <td className="py-3 px-4 text-xs text-slate-500 max-w-xs truncate">{env.notes || '—'}</td>
                    <td className="py-3 px-5 text-right whitespace-nowrap">
                      <button
                        type="button"
                        aria-label={`Edit ${env.name}`}
                        onClick={() => openEditEnv(env)}
                        className="p-1.5 text-slate-500 hover:text-slate-900 rounded hover:bg-slate-100 cursor-pointer"
                      >
                        <Pencil className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        aria-label={`Delete ${env.name}`}
                        onClick={() => setDeletingEnv(env)}
                        className="p-1.5 text-slate-500 hover:text-red-600 rounded hover:bg-red-50 cursor-pointer"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      {/* Project testing history */}
      <Panel
        title="Testing history"
        description="Automated test runs recorded for this project."
      >
        {runsQuery.isLoading ? (
          <LoadingRows rows={2} />
        ) : (runsQuery.data?.length ?? 0) === 0 ? (
          <EmptyState
            title="No test executions recorded"
            description="Execution records will appear here once the Playwright testing worker service is connected and runs tests against this project."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 text-xs font-medium text-slate-500">
                  <th className="py-3 px-5">Run</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Passed</th>
                  <th className="py-3 px-4 text-right">Failed</th>
                  <th className="py-3 px-5">Date</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {runsQuery.data?.map((run) => (
                  <tr key={run.id}>
                    <td className="py-3 px-5 font-medium text-slate-900">{run.name}</td>
                    <td className={`py-3 px-4 text-xs capitalize ${semanticToneClass(run.status)}`}>{run.status}</td>
                    <td className="py-3 px-4 text-right tabular-nums text-emerald-700">{run.passedCount}</td>
                    <td className="py-3 px-4 text-right tabular-nums text-red-700">{run.failedCount}</td>
                    <td className="py-3 px-5 text-xs text-slate-500 tabular-nums">{formatShortDate(run.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      <Dialog
        open={envDialogOpen}
        title={editingEnv ? 'Edit environment' : 'Add environment'}
        onClose={() => setEnvDialogOpen(false)}
      >
        <form onSubmit={handleSaveEnv} className="space-y-4" noValidate>
          {envFormError && <Alert tone="error">{envFormError}</Alert>}
          <div className="grid sm:grid-cols-2 gap-4">
            <Field label="Environment name" htmlFor="env-name" required error={envErrors.name}>
              <Input
                id="env-name"
                value={envForm.name}
                onChange={(e) => setEnvForm((f) => ({ ...f, name: e.target.value }))}
                placeholder="Production"
                required
              />
            </Field>
            <Field label="Type" htmlFor="env-type" required error={envErrors.type}>
              <Select
                id="env-type"
                value={envForm.type}
                onChange={(e) => setEnvForm((f) => ({ ...f, type: e.target.value as EnvironmentInput['type'] }))}
              >
                {ENVIRONMENT_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t.charAt(0).toUpperCase() + t.slice(1)}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <Field label="Base URL" htmlFor="env-url" required error={envErrors.baseUrl}>
            <Input
              id="env-url"
              type="url"
              value={envForm.baseUrl}
              onChange={(e) => setEnvForm((f) => ({ ...f, baseUrl: e.target.value }))}
              placeholder="https://app.example.com"
              className="font-mono text-xs"
              required
            />
          </Field>
          <Field label="Notes" htmlFor="env-notes" error={envErrors.notes}>
            <Textarea
              id="env-notes"
              rows={2}
              value={envForm.notes}
              onChange={(e) => setEnvForm((f) => ({ ...f, notes: e.target.value }))}
              placeholder="Optional scope notes (never store passwords or API tokens here)."
            />
          </Field>
          <label className="flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={envForm.isDefault}
              onChange={(e) => setEnvForm((f) => ({ ...f, isDefault: e.target.checked }))}
              className="rounded border-slate-300 text-indigo-600"
            />
            Mark as default environment
          </label>
          <div className="pt-3 flex justify-end gap-2 border-t border-slate-100">
            <Button type="button" variant="secondary" onClick={() => setEnvDialogOpen(false)} disabled={saveEnvMutation.isPending}>
              Cancel
            </Button>
            <Button type="submit" disabled={saveEnvMutation.isPending}>
              {saveEnvMutation.isPending ? 'Saving…' : editingEnv ? 'Save changes' : 'Add environment'}
            </Button>
          </div>
        </form>
      </Dialog>

      <ConfirmDialog
        open={Boolean(deletingEnv)}
        title="Remove environment"
        message={deletingEnv ? `Remove environment "${deletingEnv.name}" from this project?` : ''}
        busy={deleteEnvMutation.isPending}
        onClose={() => setDeletingEnv(null)}
        onConfirm={() => deletingEnv && deleteEnvMutation.mutate(deletingEnv)}
      />

      <ConfirmDialog
        open={deletingProject}
        title="Delete project"
        message={`Delete "${project.name}" and all related environments, discovery settings, test suites, test cases, and defects?`}
        confirmLabel="Delete project"
        busy={deleteProjectMutation.isPending}
        onClose={() => setDeletingProject(false)}
        onConfirm={() => deleteProjectMutation.mutate()}
      />
    </div>
  );
}
