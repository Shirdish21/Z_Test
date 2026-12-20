import { useMemo, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus, Search, Trash2 } from 'lucide-react';
import {
  DEFECT_SEVERITIES,
  DEFECT_STATUSES,
  defectInputSchema,
  TEST_CATEGORIES,
  type DefectInput,
} from '../../shared/schemas.ts';
import type { DefectRecord } from '../../shared/types.ts';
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

export function DefectsPage() {
  const queryClient = useQueryClient();
  const { notify } = useToast();

  const [searchTerm, setSearchTerm] = useState('');
  const [projectFilter, setProjectFilter] = useState('all');
  const [severityFilter, setSeverityFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<DefectRecord | null>(null);
  const [deleting, setDeleting] = useState<DefectRecord | null>(null);

  const [form, setForm] = useState<DefectInput>({
    projectId: '',
    testCaseId: null,
    testRunId: null,
    title: '',
    description: '',
    severity: 'medium',
    status: 'open',
    category: 'Functional',
    stepsToReproduce: '',
  });
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);

  const projectsQuery = useQuery({
    queryKey: ['projects'],
    queryFn: () => firestoreService.listProjects(),
  });

  const casesQuery = useQuery({
    queryKey: ['test-cases', form.projectId],
    queryFn: () => firestoreService.listTestCases(form.projectId),
    enabled: dialogOpen && Boolean(form.projectId),
  });

  const defectsQuery = useQuery({
    queryKey: ['defects'],
    queryFn: () => firestoreService.listDefects(),
  });

  const projectMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of projectsQuery.data ?? []) map.set(p.id, p.name);
    return map;
  }, [projectsQuery.data]);

  const saveMutation = useMutation({
    mutationFn: async (input: DefectInput) => {
      const validated = await apiClient.validateDefect(input);
      if (editing) {
        return firestoreService.updateDefect(editing.id, validated.data);
      }
      return firestoreService.createDefect(validated.data);
    },
    onSuccess: (saved) => {
      void queryClient.invalidateQueries({ queryKey: ['defects'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard-stats'] });
      notify('success', editing ? `Updated defect "${saved.title}".` : `Logged defect "${saved.title}".`);
      setDialogOpen(false);
      setEditing(null);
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

  const deleteMutation = useMutation({
    mutationFn: (d: DefectRecord) => firestoreService.deleteDefect(d.id, d.projectId, d.title),
    onSuccess: (_res, d) => {
      void queryClient.invalidateQueries({ queryKey: ['defects'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard-stats'] });
      notify('success', `Deleted defect "${d.title}".`);
      setDeleting(null);
    },
    onError: (err) => notify('error', formatReadableError(err)),
  });

  const filtered = useMemo(() => {
    const term = searchTerm.trim().toLowerCase();
    return (defectsQuery.data ?? []).filter((d) => {
      if (projectFilter !== 'all' && d.projectId !== projectFilter) return false;
      if (severityFilter !== 'all' && d.severity !== severityFilter) return false;
      if (statusFilter !== 'all' && d.status !== statusFilter) return false;
      if (!term) return true;
      return (
        d.title.toLowerCase().includes(term) ||
        d.description.toLowerCase().includes(term) ||
        d.stepsToReproduce.toLowerCase().includes(term)
      );
    });
  }, [defectsQuery.data, searchTerm, projectFilter, severityFilter, statusFilter]);

  const openCreate = () => {
    const firstProjectId = projectsQuery.data?.[0]?.id ?? '';
    setEditing(null);
    setForm({
      projectId: firstProjectId,
      testCaseId: null,
      testRunId: null,
      title: '',
      description: '',
      severity: 'medium',
      status: 'open',
      category: 'Functional',
      stepsToReproduce: '',
    });
    setFieldErrors({});
    setFormError(null);
    setDialogOpen(true);
  };

  const openEdit = (d: DefectRecord) => {
    setEditing(d);
    setForm({
      projectId: d.projectId,
      testCaseId: d.testCaseId,
      testRunId: d.testRunId,
      title: d.title,
      description: d.description,
      severity: d.severity,
      status: d.status,
      category: d.category,
      stepsToReproduce: d.stepsToReproduce,
    });
    setFieldErrors({});
    setFormError(null);
    setDialogOpen(true);
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    setFieldErrors({});
    setFormError(null);
    const parsed = defectInputSchema.safeParse({
      ...form,
      testCaseId: form.testCaseId || null,
      testRunId: form.testRunId || null,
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

  return (
    <div className="space-y-6">
      <PageHeader
        title="Defects"
        description="Log, triage, and track verified defects linked to your testing projects and test cases."
        actions={
          (projectsQuery.data?.length ?? 0) > 0 ? (
            <Button onClick={openCreate}>
              <Plus className="h-4 w-4" />
              Log defect
            </Button>
          ) : undefined
        }
      />

      {defectsQuery.isError && <Alert tone="error">{formatReadableError(defectsQuery.error)}</Alert>}

      {(projectsQuery.data?.length ?? 0) === 0 && !projectsQuery.isLoading ? (
        <Panel>
          <EmptyState
            title="Create a project first"
            description="Every defect must be linked to an existing testing project."
            action={
              <Link to="/projects">
                <Button>Go to Projects</Button>
              </Link>
            }
          />
        </Panel>
      ) : (
        <Panel>
          <div className="px-5 py-3.5 border-b border-slate-100 grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="relative">
              <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <Input
                aria-label="Search defects"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search defects"
                className="pl-9"
              />
            </div>
            <Select aria-label="Filter by project" value={projectFilter} onChange={(e) => setProjectFilter(e.target.value)}>
              <option value="all">All projects</option>
              {projectsQuery.data?.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </Select>
            <Select aria-label="Filter by severity" value={severityFilter} onChange={(e) => setSeverityFilter(e.target.value)}>
              <option value="all">All severities</option>
              {DEFECT_SEVERITIES.map((s) => (
                <option key={s} value={s}>
                  {s.charAt(0).toUpperCase() + s.slice(1)}
                </option>
              ))}
            </Select>
            <Select aria-label="Filter by status" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
              <option value="all">All statuses</option>
              {DEFECT_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {s.replace('_', ' ').replace(/\b\w/g, (c) => c.toUpperCase())}
                </option>
              ))}
            </Select>
          </div>

          {defectsQuery.isLoading ? (
            <LoadingRows rows={4} />
          ) : filtered.length === 0 ? (
            <EmptyState
              title={(defectsQuery.data?.length ?? 0) === 0 ? 'No defects logged yet' : 'No matching defects'}
              description="Defects saved here persist to Cloud Firestore and feed directly into the Overview and Reports summaries."
              action={
                (defectsQuery.data?.length ?? 0) === 0 && (projectsQuery.data?.length ?? 0) > 0 ? (
                  <Button onClick={openCreate}>Log first defect</Button>
                ) : undefined
              }
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 text-xs font-medium text-slate-500">
                    <th className="py-3 px-5">Defect</th>
                    <th className="py-3 px-4">Project</th>
                    <th className="py-3 px-4">Category</th>
                    <th className="py-3 px-4">Severity</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4">Updated</th>
                    <th className="py-3 px-5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filtered.map((defect) => (
                    <tr key={defect.id} className="hover:bg-slate-50">
                      <td className="py-3.5 px-5 min-w-[220px]">
                        <button
                          type="button"
                          onClick={() => openEdit(defect)}
                          className="font-medium text-slate-900 hover:text-indigo-600 text-left cursor-pointer"
                        >
                          {defect.title}
                        </button>
                        {defect.description && (
                          <p className="text-xs text-slate-500 truncate max-w-xs mt-0.5">{defect.description}</p>
                        )}
                      </td>
                      <td className="py-3.5 px-4 text-xs text-slate-600 whitespace-nowrap">
                        {projectMap.get(defect.projectId) ?? '—'}
                      </td>
                      <td className="py-3.5 px-4 text-xs text-slate-700 whitespace-nowrap">{defect.category}</td>
                      <td className={`py-3.5 px-4 text-xs capitalize whitespace-nowrap ${semanticToneClass(defect.severity)}`}>
                        {defect.severity}
                      </td>
                      <td className={`py-3.5 px-4 text-xs capitalize whitespace-nowrap ${semanticToneClass(defect.status)}`}>
                        {defect.status.replace('_', ' ')}
                      </td>
                      <td className="py-3.5 px-4 text-xs text-slate-500 tabular-nums whitespace-nowrap">
                        {formatShortDate(defect.updatedAt)}
                      </td>
                      <td className="py-3.5 px-5 text-right whitespace-nowrap">
                        <button
                          type="button"
                          aria-label={`Edit defect ${defect.title}`}
                          onClick={() => openEdit(defect)}
                          className="p-1.5 text-slate-500 hover:text-slate-900 rounded hover:bg-slate-100 cursor-pointer"
                        >
                          <Pencil className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          aria-label={`Delete defect ${defect.title}`}
                          onClick={() => setDeleting(defect)}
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
      )}

      <Dialog
        open={dialogOpen}
        title={editing ? 'Edit defect' : 'Log defect'}
        onClose={() => setDialogOpen(false)}
        size="lg"
      >
        <form onSubmit={handleSubmit} className="space-y-4" noValidate>
          {formError && <Alert tone="error">{formError}</Alert>}

          <div className="grid sm:grid-cols-2 gap-4">
            <Field label="Project" htmlFor="def-project" required error={fieldErrors.projectId}>
              <Select
                id="def-project"
                value={form.projectId}
                disabled={Boolean(editing)}
                onChange={(e) => setForm((f) => ({ ...f, projectId: e.target.value, testCaseId: null }))}
              >
                {projectsQuery.data?.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Linked test case (optional)" htmlFor="def-case">
              <Select
                id="def-case"
                value={form.testCaseId ?? ''}
                onChange={(e) => setForm((f) => ({ ...f, testCaseId: e.target.value || null }))}
              >
                <option value="">None</option>
                {casesQuery.data?.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
            </Field>
          </div>

          <Field label="Title" htmlFor="def-title" required error={fieldErrors.title}>
            <Input
              id="def-title"
              value={form.title}
              onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))}
              placeholder="Checkout form rejects valid postal codes"
              required
            />
          </Field>

          <div className="grid sm:grid-cols-3 gap-4">
            <Field label="Category" htmlFor="def-category" required>
              <Select
                id="def-category"
                value={form.category}
                onChange={(e) => setForm((f) => ({ ...f, category: e.target.value as DefectInput['category'] }))}
              >
                {TEST_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Severity" htmlFor="def-severity" required>
              <Select
                id="def-severity"
                value={form.severity}
                onChange={(e) => setForm((f) => ({ ...f, severity: e.target.value as DefectInput['severity'] }))}
              >
                {DEFECT_SEVERITIES.map((s) => (
                  <option key={s} value={s}>
                    {s.charAt(0).toUpperCase() + s.slice(1)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Status" htmlFor="def-status" required>
              <Select
                id="def-status"
                value={form.status}
                onChange={(e) => setForm((f) => ({ ...f, status: e.target.value as DefectInput['status'] }))}
              >
                {DEFECT_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {s.replace('_', ' ').replace(/\b\w/g, (c) => c.toUpperCase())}
                  </option>
                ))}
              </Select>
            </Field>
          </div>

          <Field label="Description" htmlFor="def-desc" error={fieldErrors.description}>
            <Textarea
              id="def-desc"
              rows={2}
              value={form.description}
              onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
              placeholder="Observed behavior versus expected behavior."
            />
          </Field>

          <Field label="Steps to reproduce" htmlFor="def-steps" error={fieldErrors.stepsToReproduce}>
            <Textarea
              id="def-steps"
              rows={3}
              value={form.stepsToReproduce}
              onChange={(e) => setForm((f) => ({ ...f, stepsToReproduce: e.target.value }))}
              placeholder="1. Navigate to /checkout&#10;2. Enter postal code&#10;3. Observe validation error"
            />
          </Field>

          <div className="pt-3 border-t border-slate-100 flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setDialogOpen(false)} disabled={saveMutation.isPending}>
              Cancel
            </Button>
            <Button type="submit" disabled={saveMutation.isPending}>
              {saveMutation.isPending ? 'Saving…' : editing ? 'Save changes' : 'Log defect'}
            </Button>
          </div>
        </form>
      </Dialog>

      <ConfirmDialog
        open={Boolean(deleting)}
        title="Delete defect"
        message={deleting ? `Delete defect "${deleting.title}"? This cannot be undone.` : ''}
        busy={deleteMutation.isPending}
        onClose={() => setDeleting(null)}
        onConfirm={() => deleting && deleteMutation.mutate(deleting)}
      />
    </div>
  );
}
