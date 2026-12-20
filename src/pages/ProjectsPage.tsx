import { useMemo, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ExternalLink, Pencil, Plus, Search, Trash2 } from 'lucide-react';
import {
  BROWSER_TYPES,
  ENVIRONMENT_TYPES,
  projectInputSchema,
  VIEWPORT_PRESETS,
  type ProjectInput,
} from '../../shared/schemas.ts';
import type { ProjectRecord } from '../../shared/types.ts';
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
  formatShortDate,
  Input,
  LoadingRows,
  PageHeader,
  Panel,
  Select,
  semanticToneClass,
  Textarea,
} from '../components/ui/Primitives.tsx';

const DEFAULT_FORM: ProjectInput = {
  name: '',
  description: '',
  baseUrl: '',
  environmentName: 'Staging',
  environmentType: 'staging',
  defaultBrowser: 'chromium',
  defaultViewport: 'desktop',
};

export function ProjectsPage() {
  const queryClient = useQueryClient();
  const { notify } = useToast();

  const [searchTerm, setSearchTerm] = useState('');
  const [envFilter, setEnvFilter] = useState<'all' | 'development' | 'staging' | 'production'>('all');
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<ProjectRecord | null>(null);
  const [deleting, setDeleting] = useState<ProjectRecord | null>(null);

  const [form, setForm] = useState<ProjectInput>(DEFAULT_FORM);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);

  const projectsQuery = useQuery({
    queryKey: ['projects'],
    queryFn: () => firestoreService.listProjects(),
  });

  const saveMutation = useMutation({
    mutationFn: async (values: ProjectInput) => {
      // Server-side Zod + SSRF validation before persisting
      const validated = await apiClient.validateProject(values);
      if (editing) {
        return firestoreService.updateProject(editing.id, validated.data);
      }
      return firestoreService.createProject(validated.data);
    },
    onSuccess: (saved) => {
      void queryClient.invalidateQueries({ queryKey: ['projects'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard-stats'] });
      notify('success', editing ? `Updated project "${saved.name}".` : `Created project "${saved.name}".`);
      setDialogOpen(false);
      setEditing(null);
      setForm(DEFAULT_FORM);
      setFieldErrors({});
      setFormError(null);
    },
    onError: (err) => {
      if (err instanceof ApiClientError && err.details) {
        const nextErrors: Record<string, string> = {};
        for (const [k, v] of Object.entries(err.details)) {
          nextErrors[k] = Array.isArray(v) ? v[0] : String(v);
        }
        setFieldErrors(nextErrors);
        setFormError(err.message);
      } else {
        setFormError(formatReadableError(err));
      }
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (project: ProjectRecord) => firestoreService.deleteProjectCascade(project.id, project.name),
    onSuccess: (_data, project) => {
      void queryClient.invalidateQueries({ queryKey: ['projects'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard-stats'] });
      void queryClient.invalidateQueries({ queryKey: ['test-suites'] });
      void queryClient.invalidateQueries({ queryKey: ['test-cases'] });
      void queryClient.invalidateQueries({ queryKey: ['defects'] });
      notify('success', `Deleted project "${project.name}" and related records.`);
      setDeleting(null);
    },
    onError: (err) => {
      notify('error', formatReadableError(err));
    },
  });

  const filteredProjects = useMemo(() => {
    const items = projectsQuery.data ?? [];
    const term = searchTerm.trim().toLowerCase();
    return items.filter((p) => {
      if (envFilter !== 'all' && p.environmentType !== envFilter) return false;
      if (!term) return true;
      return (
        p.name.toLowerCase().includes(term) ||
        p.baseUrl.toLowerCase().includes(term) ||
        p.environmentName.toLowerCase().includes(term) ||
        p.description.toLowerCase().includes(term)
      );
    });
  }, [projectsQuery.data, searchTerm, envFilter]);

  const openCreate = () => {
    setEditing(null);
    setForm(DEFAULT_FORM);
    setFieldErrors({});
    setFormError(null);
    setDialogOpen(true);
  };

  const openEdit = (project: ProjectRecord) => {
    setEditing(project);
    setForm({
      name: project.name,
      description: project.description,
      baseUrl: project.baseUrl,
      environmentName: project.environmentName,
      environmentType: project.environmentType,
      defaultBrowser: project.defaultBrowser,
      defaultViewport: project.defaultViewport,
    });
    setFieldErrors({});
    setFormError(null);
    setDialogOpen(true);
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    setFieldErrors({});
    setFormError(null);

    const parsed = projectInputSchema.safeParse(form);
    if (!parsed.success) {
      const nextErrors: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        const key = String(issue.path[0] ?? '_root');
        if (!nextErrors[key]) nextErrors[key] = issue.message;
      }
      setFieldErrors(nextErrors);
      return;
    }

    saveMutation.mutate(parsed.data);
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Projects"
        description="Manage target applications, base URLs, default environments, and browser profiles."
        actions={
          <Button onClick={openCreate}>
            <Plus className="h-4 w-4" />
            New project
          </Button>
        }
      />

      {projectsQuery.isError && (
        <Alert tone="error" title="Could not load projects">
          {formatReadableError(projectsQuery.error)}
        </Alert>
      )}

      <Panel>
        <div className="px-5 py-3.5 border-b border-slate-100 flex flex-col sm:flex-row gap-3 sm:items-center sm:justify-between">
          <div className="relative flex-1 max-w-sm">
            <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <Input
              aria-label="Search projects"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Search by name, URL, or environment"
              className="pl-9"
            />
          </div>

          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md self-start sm:self-auto" role="group" aria-label="Filter by environment type">
            {(['all', 'development', 'staging', 'production'] as const).map((type) => (
              <button
                key={type}
                type="button"
                onClick={() => setEnvFilter(type)}
                className={`px-3 py-1 text-xs font-medium rounded transition-colors capitalize whitespace-nowrap cursor-pointer ${
                  envFilter === type ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {type}
              </button>
            ))}
          </div>
        </div>

        {projectsQuery.isLoading ? (
          <LoadingRows rows={4} />
        ) : filteredProjects.length === 0 ? (
          <EmptyState
            title={projectsQuery.data?.length ? 'No matching projects' : 'No projects yet'}
            description={
              projectsQuery.data?.length
                ? 'Adjust your search query or environment filter to view saved projects.'
                : 'Create your first testing project to configure environments, discovery scopes, and structured test suites.'
            }
            action={
              !projectsQuery.data?.length ? (
                <Button onClick={openCreate}>Create first project</Button>
              ) : undefined
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 text-xs font-medium text-slate-500">
                  <th className="py-3 px-5">Project</th>
                  <th className="py-3 px-4">Base URL</th>
                  <th className="py-3 px-4">Environment</th>
                  <th className="py-3 px-4">Defaults</th>
                  <th className="py-3 px-4">Updated</th>
                  <th className="py-3 px-5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredProjects.map((project) => (
                  <tr key={project.id} className="hover:bg-slate-50 transition-colors">
                    <td className="py-3.5 px-5 min-w-[200px]">
                      <Link
                        to={`/projects/${project.id}`}
                        className="font-medium text-slate-900 hover:text-indigo-600 transition-colors"
                      >
                        {project.name}
                      </Link>
                      {project.description && (
                        <p className="text-xs text-slate-500 mt-0.5 truncate max-w-xs">{project.description}</p>
                      )}
                    </td>
                    <td className="py-3.5 px-4 font-mono text-xs text-slate-600 max-w-[260px] truncate">
                      {project.baseUrl}
                    </td>
                    <td className="py-3.5 px-4 text-xs whitespace-nowrap">
                      <span className="text-slate-900 font-medium">{project.environmentName}</span>
                      <span className="text-slate-300 mx-1.5">·</span>
                      <span className={`capitalize ${semanticToneClass(project.environmentType)}`}>
                        {project.environmentType}
                      </span>
                    </td>
                    <td className="py-3.5 px-4 text-xs text-slate-600 whitespace-nowrap capitalize">
                      {project.defaultBrowser}
                      <span className="text-slate-300 mx-1.5">/</span>
                      {project.defaultViewport}
                    </td>
                    <td className="py-3.5 px-4 text-xs text-slate-500 tabular-nums whitespace-nowrap">
                      {formatShortDate(project.updatedAt)}
                    </td>
                    <td className="py-3.5 px-5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <Link
                          to={`/projects/${project.id}`}
                          aria-label={`Open ${project.name}`}
                          className="p-1.5 text-slate-500 hover:text-indigo-600 rounded hover:bg-slate-100"
                        >
                          <ExternalLink className="h-4 w-4" />
                        </Link>
                        <button
                          type="button"
                          aria-label={`Edit ${project.name}`}
                          onClick={() => openEdit(project)}
                          className="p-1.5 text-slate-500 hover:text-slate-900 rounded hover:bg-slate-100 cursor-pointer"
                        >
                          <Pencil className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          aria-label={`Delete ${project.name}`}
                          onClick={() => setDeleting(project)}
                          className="p-1.5 text-slate-500 hover:text-red-600 rounded hover:bg-red-50 cursor-pointer"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      <Dialog
        open={dialogOpen}
        title={editing ? 'Edit project' : 'Create project'}
        description="URLs are validated on the server to enforce http/https schemes and block private network addresses."
        onClose={() => setDialogOpen(false)}
        size="lg"
      >
        <form onSubmit={handleSubmit} className="space-y-4" noValidate>
          {formError && <Alert tone="error">{formError}</Alert>}

          <Field label="Project name" htmlFor="proj-name" required error={fieldErrors.name}>
            <Input
              id="proj-name"
              value={form.name}
              onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
              placeholder="Customer Portal Web"
              maxLength={120}
              required
            />
          </Field>

          <Field label="Description" htmlFor="proj-desc" error={fieldErrors.description}>
            <Textarea
              id="proj-desc"
              rows={3}
              value={form.description}
              onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
              placeholder="Scope, key user flows, or ownership notes."
              maxLength={2000}
            />
          </Field>

          <Field
            label="Website base URL"
            htmlFor="proj-url"
            required
            error={fieldErrors.baseUrl}
            hint="Only public http:// or https:// URLs without embedded credentials are accepted."
          >
            <Input
              id="proj-url"
              type="url"
              value={form.baseUrl}
              onChange={(e) => setForm((f) => ({ ...f, baseUrl: e.target.value }))}
              placeholder="https://staging.example.com"
              className="font-mono text-xs"
              required
            />
          </Field>

          <div className="grid sm:grid-cols-2 gap-4">
            <Field label="Environment name" htmlFor="proj-env-name" required error={fieldErrors.environmentName}>
              <Input
                id="proj-env-name"
                value={form.environmentName}
                onChange={(e) => setForm((f) => ({ ...f, environmentName: e.target.value }))}
                placeholder="Staging"
                maxLength={60}
                required
              />
            </Field>
            <Field label="Environment type" htmlFor="proj-env-type" required error={fieldErrors.environmentType}>
              <Select
                id="proj-env-type"
                value={form.environmentType}
                onChange={(e) =>
                  setForm((f) => ({ ...f, environmentType: e.target.value as ProjectInput['environmentType'] }))
                }
              >
                {ENVIRONMENT_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t.charAt(0).toUpperCase() + t.slice(1)}
                  </option>
                ))}
              </Select>
            </Field>
          </div>

          <div className="grid sm:grid-cols-2 gap-4">
            <Field label="Default browser" htmlFor="proj-browser" required error={fieldErrors.defaultBrowser}>
              <Select
                id="proj-browser"
                value={form.defaultBrowser}
                onChange={(e) =>
                  setForm((f) => ({ ...f, defaultBrowser: e.target.value as ProjectInput['defaultBrowser'] }))
                }
              >
                {BROWSER_TYPES.map((b) => (
                  <option key={b} value={b}>
                    {b.charAt(0).toUpperCase() + b.slice(1)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Default viewport" htmlFor="proj-viewport" required error={fieldErrors.defaultViewport}>
              <Select
                id="proj-viewport"
                value={form.defaultViewport}
                onChange={(e) =>
                  setForm((f) => ({ ...f, defaultViewport: e.target.value as ProjectInput['defaultViewport'] }))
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

          <div className="pt-3 flex items-center justify-end gap-2 border-t border-slate-100">
            <Button variant="secondary" type="button" onClick={() => setDialogOpen(false)} disabled={saveMutation.isPending}>
              Cancel
            </Button>
            <Button type="submit" disabled={saveMutation.isPending}>
              {saveMutation.isPending ? 'Validating & saving…' : editing ? 'Save changes' : 'Create project'}
            </Button>
          </div>
        </form>
      </Dialog>

      <ConfirmDialog
        open={Boolean(deleting)}
        title="Delete project"
        message={
          deleting
            ? `Delete "${deleting.name}" along with its saved environments, discovery configuration, test suites, test cases, and defects? This action cannot be undone.`
            : ''
        }
        confirmLabel="Delete project"
        busy={deleteMutation.isPending}
        onClose={() => setDeleting(null)}
        onConfirm={() => deleting && deleteMutation.mutate(deleting)}
      />
    </div>
  );
}
