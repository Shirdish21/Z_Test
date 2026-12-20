import { useMemo, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, Pencil, Play, Plus, Search, Trash2 } from 'lucide-react';
import {
  LOCATOR_STRATEGIES,
  STEP_ACTION_TYPES,
  TEST_CATEGORIES,
  TEST_PRIORITIES,
  testCaseInputSchema,
  testSuiteInputSchema,
  type TestCaseInput,
  type TestSuiteInput,
} from '../../shared/schemas.ts';
import type { LocatorStrategy, StepActionType, TestCase, TestStep, TestSuite } from '../../shared/types.ts';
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

function emptyStep(order: number): TestStep {
  return { order, action: '', expectedResult: '', selectorHint: '' };
}

export function TestLaboratoryPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const { notify } = useToast();

  const projectsQuery = useQuery({
    queryKey: ['projects'],
    queryFn: () => firestoreService.listProjects(),
  });

  const selectedProjectId = searchParams.get('projectId') || projectsQuery.data?.[0]?.id || '';

  const suitesQuery = useQuery({
    queryKey: ['test-suites', selectedProjectId],
    queryFn: () => firestoreService.listTestSuites(selectedProjectId),
    enabled: Boolean(selectedProjectId),
  });

  const casesQuery = useQuery({
    queryKey: ['test-cases', selectedProjectId],
    queryFn: () => firestoreService.listTestCases(selectedProjectId),
    enabled: Boolean(selectedProjectId),
  });

  const [selectedSuiteId, setSelectedSuiteId] = useState<string>('all');
  const [searchTerm, setSearchTerm] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [priorityFilter, setPriorityFilter] = useState('all');

  // Suite modal state
  const [suiteDialogOpen, setSuiteDialogOpen] = useState(false);
  const [editingSuite, setEditingSuite] = useState<TestSuite | null>(null);
  const [deletingSuite, setDeletingSuite] = useState<TestSuite | null>(null);
  const [suiteForm, setSuiteForm] = useState({ name: '', description: '' });
  const [suiteError, setSuiteError] = useState<string | null>(null);

  // Test case modal state
  const [caseDialogOpen, setCaseDialogOpen] = useState(false);
  const [editingCase, setEditingCase] = useState<TestCase | null>(null);
  const [deletingCase, setDeletingCase] = useState<TestCase | null>(null);
  const [caseForm, setCaseForm] = useState<TestCaseInput>({
    projectId: '',
    suiteId: '',
    name: '',
    description: '',
    category: 'Functional',
    priority: 'medium',
    preconditions: '',
    steps: [emptyStep(1)],
    expectedResults: '',
  });
  const [caseErrors, setCaseErrors] = useState<Record<string, string>>({});
  const [caseFormError, setCaseFormError] = useState<string | null>(null);

  const saveSuiteMutation = useMutation({
    mutationFn: async (input: TestSuiteInput) => {
      const validated = await apiClient.validateTestSuite(input);
      if (editingSuite) {
        return firestoreService.updateTestSuite(editingSuite.id, selectedProjectId, validated.data);
      }
      return firestoreService.createTestSuite(validated.data);
    },
    onSuccess: (saved) => {
      void queryClient.invalidateQueries({ queryKey: ['test-suites', selectedProjectId] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard-stats'] });
      notify('success', editingSuite ? `Updated suite "${saved.name}".` : `Created suite "${saved.name}".`);
      setSuiteDialogOpen(false);
      setEditingSuite(null);
      setSuiteError(null);
    },
    onError: (err) => setSuiteError(formatReadableError(err)),
  });

  const deleteSuiteMutation = useMutation({
    mutationFn: (suite: TestSuite) =>
      firestoreService.deleteTestSuiteCascade(suite.id, selectedProjectId, suite.name),
    onSuccess: (_d, suite) => {
      void queryClient.invalidateQueries({ queryKey: ['test-suites', selectedProjectId] });
      void queryClient.invalidateQueries({ queryKey: ['test-cases', selectedProjectId] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard-stats'] });
      if (selectedSuiteId === suite.id) setSelectedSuiteId('all');
      notify('success', `Deleted suite "${suite.name}".`);
      setDeletingSuite(null);
    },
    onError: (err) => notify('error', formatReadableError(err)),
  });

  const saveCaseMutation = useMutation({
    mutationFn: async (input: TestCaseInput) => {
      const validated = await apiClient.validateTestCase(input);
      if (editingCase) {
        return firestoreService.updateTestCase(editingCase.id, validated.data);
      }
      return firestoreService.createTestCase(validated.data);
    },
    onSuccess: (saved) => {
      void queryClient.invalidateQueries({ queryKey: ['test-cases', selectedProjectId] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard-stats'] });
      notify('success', editingCase ? `Updated test case "${saved.name}".` : `Created test case "${saved.name}".`);
      setCaseDialogOpen(false);
      setEditingCase(null);
      setCaseErrors({});
      setCaseFormError(null);
    },
    onError: (err) => {
      if (err instanceof ApiClientError && err.details) {
        const next: Record<string, string> = {};
        for (const [k, v] of Object.entries(err.details)) {
          next[k] = Array.isArray(v) ? v[0] : String(v);
        }
        setCaseErrors(next);
        setCaseFormError(err.message);
      } else {
        setCaseFormError(formatReadableError(err));
      }
    },
  });

  const deleteCaseMutation = useMutation({
    mutationFn: (tc: TestCase) => firestoreService.deleteTestCase(tc.id, selectedProjectId, tc.name),
    onSuccess: (_d, tc) => {
      void queryClient.invalidateQueries({ queryKey: ['test-cases', selectedProjectId] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard-stats'] });
      notify('success', `Deleted test case "${tc.name}".`);
      setDeletingCase(null);
    },
    onError: (err) => notify('error', formatReadableError(err)),
  });

  const suiteMap = useMemo(() => {
    const map = new Map<string, TestSuite>();
    for (const s of suitesQuery.data ?? []) map.set(s.id, s);
    return map;
  }, [suitesQuery.data]);

  const caseCountsBySuite = useMemo(() => {
    const map = new Map<string, number>();
    for (const tc of casesQuery.data ?? []) {
      map.set(tc.suiteId, (map.get(tc.suiteId) ?? 0) + 1);
    }
    return map;
  }, [casesQuery.data]);

  const filteredCases = useMemo(() => {
    const term = searchTerm.trim().toLowerCase();
    return (casesQuery.data ?? []).filter((tc) => {
      if (selectedSuiteId !== 'all' && tc.suiteId !== selectedSuiteId) return false;
      if (categoryFilter !== 'all' && tc.category !== categoryFilter) return false;
      if (priorityFilter !== 'all' && tc.priority !== priorityFilter) return false;
      if (!term) return true;
      return (
        tc.name.toLowerCase().includes(term) ||
        tc.description.toLowerCase().includes(term) ||
        tc.expectedResults.toLowerCase().includes(term)
      );
    });
  }, [casesQuery.data, selectedSuiteId, categoryFilter, priorityFilter, searchTerm]);

  const openCreateSuite = () => {
    setEditingSuite(null);
    setSuiteForm({ name: '', description: '' });
    setSuiteError(null);
    setSuiteDialogOpen(true);
  };

  const openEditSuite = (suite: TestSuite) => {
    setEditingSuite(suite);
    setSuiteForm({ name: suite.name, description: suite.description });
    setSuiteError(null);
    setSuiteDialogOpen(true);
  };

  const openCreateCase = () => {
    const defaultSuiteId =
      selectedSuiteId !== 'all' ? selectedSuiteId : suitesQuery.data?.[0]?.id ?? '';
    setEditingCase(null);
    setCaseForm({
      projectId: selectedProjectId,
      suiteId: defaultSuiteId,
      name: '',
      description: '',
      category: 'Functional',
      priority: 'medium',
      preconditions: '',
      steps: [emptyStep(1)],
      expectedResults: '',
    });
    setCaseErrors({});
    setCaseFormError(null);
    setCaseDialogOpen(true);
  };

  const openEditCase = (tc: TestCase) => {
    setEditingCase(tc);
    setCaseForm({
      projectId: tc.projectId,
      suiteId: tc.suiteId,
      name: tc.name,
      description: tc.description,
      category: tc.category,
      priority: tc.priority,
      preconditions: tc.preconditions,
      steps: tc.steps.length > 0 ? tc.steps : [emptyStep(1)],
      expectedResults: tc.expectedResults,
    });
    setCaseErrors({});
    setCaseFormError(null);
    setCaseDialogOpen(true);
  };

  const handleSuiteSubmit = (e: FormEvent) => {
    e.preventDefault();
    setSuiteError(null);
    const parsed = testSuiteInputSchema.safeParse({
      projectId: selectedProjectId,
      name: suiteForm.name,
      description: suiteForm.description,
    });
    if (!parsed.success) {
      setSuiteError(parsed.error.issues[0]?.message ?? 'Invalid suite fields.');
      return;
    }
    saveSuiteMutation.mutate(parsed.data);
  };

  const handleCaseSubmit = (e: FormEvent) => {
    e.preventDefault();
    setCaseErrors({});
    setCaseFormError(null);
    const normalizedSteps = caseForm.steps.map((s, idx) => ({
      order: idx + 1,
      action: s.action,
      expectedResult: s.expectedResult,
      selectorHint: s.selectorHint ?? '',
      ...(s.actionType ? { actionType: s.actionType } : {}),
      ...(s.locatorStrategy ? { locatorStrategy: s.locatorStrategy } : {}),
      ...(s.value !== undefined && s.value !== '' ? { value: s.value } : {}),
    }));
    const parsed = testCaseInputSchema.safeParse({
      ...caseForm,
      projectId: selectedProjectId,
      steps: normalizedSteps,
    });
    if (!parsed.success) {
      const next: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        const key = issue.path.join('.');
        if (!next[key]) next[key] = issue.message;
      }
      setCaseErrors(next);
      setCaseFormError(parsed.error.issues[0]?.message ?? 'Review highlighted fields.');
      return;
    }
    saveCaseMutation.mutate(parsed.data);
  };

  const moveStep = (index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (target < 0 || target >= caseForm.steps.length) return;
    setCaseForm((prev) => {
      const copy = [...prev.steps];
      const temp = copy[index];
      copy[index] = copy[target];
      copy[target] = temp;
      return { ...prev, steps: copy.map((s, i) => ({ ...s, order: i + 1 })) };
    });
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Test Laboratory"
        description="Organize persistent test suites and structured manual test cases with ordered steps."
        actions={
          selectedProjectId ? (
            <div className="flex items-center gap-2">
              <Button variant="secondary" onClick={openCreateSuite}>
                <Plus className="h-4 w-4" />
                New suite
              </Button>
              <Button onClick={openCreateCase} disabled={(suitesQuery.data?.length ?? 0) === 0}>
                <Plus className="h-4 w-4" />
                New test case
              </Button>
            </div>
          ) : undefined
        }
      />

      {projectsQuery.isLoading ? (
        <Panel>
          <LoadingRows rows={4} />
        </Panel>
      ) : (projectsQuery.data?.length ?? 0) === 0 ? (
        <Panel>
          <EmptyState
            title="Create a project first"
            description="Test suites and test cases belong to a project. Create your first project to begin authoring structured tests."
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
            <div className="px-5 py-4 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
              <div className="flex-1 max-w-sm">
                <Field label="Project" htmlFor="lab-project">
                  <Select
                    id="lab-project"
                    value={selectedProjectId}
                    onChange={(e) => {
                      setSelectedSuiteId('all');
                      setSearchParams({ projectId: e.target.value });
                    }}
                  >
                    {projectsQuery.data?.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </Select>
                </Field>
              </div>
              <Link
                to={`/executions?projectId=${encodeURIComponent(selectedProjectId)}`}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-indigo-600 hover:text-indigo-700"
              >
                <Play className="h-3.5 w-3.5" />
                Run saved tests in Executions
              </Link>
            </div>
          </Panel>

          <div className="grid lg:grid-cols-12 gap-6 items-start">
            {/* Suites sidebar */}
            <Panel
              title="Test suites"
              className="lg:col-span-4 xl:col-span-3"
              actions={
                <button
                  type="button"
                  onClick={openCreateSuite}
                  aria-label="Create test suite"
                  className="text-xs font-medium text-indigo-600 hover:text-indigo-700 cursor-pointer"
                >
                  Add suite
                </button>
              }
            >
              {suitesQuery.isLoading ? (
                <LoadingRows rows={3} />
              ) : (suitesQuery.data?.length ?? 0) === 0 ? (
                <EmptyState
                  title="No test suites"
                  description="Create a suite to group related test cases."
                  action={
                    <Button size="sm" onClick={openCreateSuite}>
                      Create suite
                    </Button>
                  }
                />
              ) : (
                <ul className="divide-y divide-slate-100">
                  <li>
                    <button
                      type="button"
                      onClick={() => setSelectedSuiteId('all')}
                      className={`w-full px-4 py-3 text-left flex items-center justify-between text-sm transition-colors cursor-pointer ${
                        selectedSuiteId === 'all' ? 'bg-indigo-50 text-indigo-900 font-medium' : 'hover:bg-slate-50 text-slate-700'
                      }`}
                    >
                      <span>All test cases</span>
                      <span className="text-xs tabular-nums text-slate-500">{casesQuery.data?.length ?? 0}</span>
                    </button>
                  </li>
                  {suitesQuery.data?.map((suite) => (
                    <li
                      key={suite.id}
                      className={`flex items-center justify-between gap-2 px-4 py-3 transition-colors ${
                        selectedSuiteId === suite.id ? 'bg-indigo-50' : 'hover:bg-slate-50'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => setSelectedSuiteId(suite.id)}
                        className="flex-1 min-w-0 text-left cursor-pointer"
                      >
                        <p
                          className={`text-sm truncate ${
                            selectedSuiteId === suite.id ? 'font-medium text-indigo-900' : 'text-slate-800'
                          }`}
                        >
                          {suite.name}
                        </p>
                        <p className="text-xs text-slate-500 tabular-nums">
                          {caseCountsBySuite.get(suite.id) ?? 0} cases
                        </p>
                      </button>
                      <div className="flex items-center gap-0.5 shrink-0">
                        <button
                          type="button"
                          aria-label={`Edit suite ${suite.name}`}
                          onClick={() => openEditSuite(suite)}
                          className="p-1 text-slate-400 hover:text-slate-800 cursor-pointer"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          aria-label={`Delete suite ${suite.name}`}
                          onClick={() => setDeletingSuite(suite)}
                          className="p-1 text-slate-400 hover:text-red-600 cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>

            {/* Test cases table */}
            <Panel title="Test cases" className="lg:col-span-8 xl:col-span-9">
              <div className="px-5 py-3.5 border-b border-slate-100 flex flex-col md:flex-row gap-3">
                <div className="relative flex-1">
                  <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <Input
                    aria-label="Search test cases"
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    placeholder="Search test cases by name or expected result"
                    className="pl-9"
                  />
                </div>
                <Select
                  aria-label="Filter by category"
                  value={categoryFilter}
                  onChange={(e) => setCategoryFilter(e.target.value)}
                  className="md:w-44"
                >
                  <option value="all">All categories</option>
                  {TEST_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </Select>
                <Select
                  aria-label="Filter by priority"
                  value={priorityFilter}
                  onChange={(e) => setPriorityFilter(e.target.value)}
                  className="md:w-36"
                >
                  <option value="all">All priorities</option>
                  {TEST_PRIORITIES.map((p) => (
                    <option key={p} value={p} className="capitalize">
                      {p.charAt(0).toUpperCase() + p.slice(1)}
                    </option>
                  ))}
                </Select>
              </div>

              {casesQuery.isLoading ? (
                <LoadingRows rows={4} />
              ) : filteredCases.length === 0 ? (
                <EmptyState
                  title={(suitesQuery.data?.length ?? 0) === 0 ? 'Create a suite to add test cases' : 'No test cases found'}
                  description={
                    (suitesQuery.data?.length ?? 0) === 0
                      ? 'Every structured test case belongs to a test suite inside your project.'
                      : 'Adjust your filters or author a new structured test case with ordered steps.'
                  }
                  action={
                    (suitesQuery.data?.length ?? 0) > 0 && (casesQuery.data?.length ?? 0) === 0 ? (
                      <Button onClick={openCreateCase}>Create first test case</Button>
                    ) : undefined
                  }
                />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 text-xs font-medium text-slate-500">
                        <th className="py-3 px-5">Test case</th>
                        <th className="py-3 px-4">Suite</th>
                        <th className="py-3 px-4">Category</th>
                        <th className="py-3 px-4">Priority</th>
                        <th className="py-3 px-4 text-right">Steps</th>
                        <th className="py-3 px-4">Updated</th>
                        <th className="py-3 px-5 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredCases.map((tc) => (
                        <tr key={tc.id} className="hover:bg-slate-50">
                          <td className="py-3.5 px-5 min-w-[200px]">
                            <button
                              type="button"
                              onClick={() => openEditCase(tc)}
                              className="font-medium text-slate-900 hover:text-indigo-600 text-left cursor-pointer"
                            >
                              {tc.name}
                            </button>
                            {tc.description && (
                              <p className="text-xs text-slate-500 truncate max-w-xs mt-0.5">{tc.description}</p>
                            )}
                          </td>
                          <td className="py-3.5 px-4 text-xs text-slate-600 whitespace-nowrap">
                            {suiteMap.get(tc.suiteId)?.name ?? '—'}
                          </td>
                          <td className="py-3.5 px-4 text-xs text-slate-700 whitespace-nowrap">{tc.category}</td>
                          <td className={`py-3.5 px-4 text-xs capitalize whitespace-nowrap ${semanticToneClass(tc.priority)}`}>
                            {tc.priority}
                          </td>
                          <td className="py-3.5 px-4 text-xs text-slate-700 text-right tabular-nums">
                            {tc.steps.length}
                          </td>
                          <td className="py-3.5 px-4 text-xs text-slate-500 tabular-nums whitespace-nowrap">
                            {formatShortDate(tc.updatedAt)}
                          </td>
                          <td className="py-3.5 px-5 text-right whitespace-nowrap">
                            <button
                              type="button"
                              aria-label={`Edit ${tc.name}`}
                              onClick={() => openEditCase(tc)}
                              className="p-1.5 text-slate-500 hover:text-slate-900 rounded hover:bg-slate-100 cursor-pointer"
                            >
                              <Pencil className="h-4 w-4" />
                            </button>
                            <button
                              type="button"
                              aria-label={`Delete ${tc.name}`}
                              onClick={() => setDeletingCase(tc)}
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
          </div>
        </>
      )}

      {/* Suite create/edit dialog */}
      <Dialog
        open={suiteDialogOpen}
        title={editingSuite ? 'Edit test suite' : 'Create test suite'}
        onClose={() => setSuiteDialogOpen(false)}
      >
        <form onSubmit={handleSuiteSubmit} className="space-y-4" noValidate>
          {suiteError && <Alert tone="error">{suiteError}</Alert>}
          <Field label="Suite name" htmlFor="suite-name" required>
            <Input
              id="suite-name"
              value={suiteForm.name}
              onChange={(e) => setSuiteForm((f) => ({ ...f, name: e.target.value }))}
              placeholder="Authentication & Onboarding"
              required
            />
          </Field>
          <Field label="Description" htmlFor="suite-desc">
            <Textarea
              id="suite-desc"
              rows={3}
              value={suiteForm.description}
              onChange={(e) => setSuiteForm((f) => ({ ...f, description: e.target.value }))}
              placeholder="Scope of test cases grouped inside this suite."
            />
          </Field>
          <div className="pt-3 border-t border-slate-100 flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setSuiteDialogOpen(false)} disabled={saveSuiteMutation.isPending}>
              Cancel
            </Button>
            <Button type="submit" disabled={saveSuiteMutation.isPending}>
              {saveSuiteMutation.isPending ? 'Saving…' : editingSuite ? 'Save suite' : 'Create suite'}
            </Button>
          </div>
        </form>
      </Dialog>

      {/* Structured test case create/edit dialog */}
      <Dialog
        open={caseDialogOpen}
        title={editingCase ? 'Edit test case' : 'Create structured test case'}
        description="Define preconditions, ordered steps, and overall expected outcomes."
        onClose={() => setCaseDialogOpen(false)}
        size="xl"
      >
        <form onSubmit={handleCaseSubmit} className="space-y-5" noValidate>
          {caseFormError && <Alert tone="error">{caseFormError}</Alert>}

          <div className="grid sm:grid-cols-2 gap-4">
            <Field label="Test case name" htmlFor="tc-name" required error={caseErrors.name}>
              <Input
                id="tc-name"
                value={caseForm.name}
                onChange={(e) => setCaseForm((f) => ({ ...f, name: e.target.value }))}
                placeholder="Valid user login redirects to dashboard"
                required
              />
            </Field>
            <Field label="Suite" htmlFor="tc-suite" required error={caseErrors.suiteId}>
              <Select
                id="tc-suite"
                value={caseForm.suiteId}
                onChange={(e) => setCaseForm((f) => ({ ...f, suiteId: e.target.value }))}
              >
                {suitesQuery.data?.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </Select>
            </Field>
          </div>

          <div className="grid sm:grid-cols-2 gap-4">
            <Field label="Category" htmlFor="tc-category" required error={caseErrors.category}>
              <Select
                id="tc-category"
                value={caseForm.category}
                onChange={(e) =>
                  setCaseForm((f) => ({ ...f, category: e.target.value as TestCaseInput['category'] }))
                }
              >
                {TEST_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Priority" htmlFor="tc-priority" required error={caseErrors.priority}>
              <Select
                id="tc-priority"
                value={caseForm.priority}
                onChange={(e) =>
                  setCaseForm((f) => ({ ...f, priority: e.target.value as TestCaseInput['priority'] }))
                }
              >
                {TEST_PRIORITIES.map((p) => (
                  <option key={p} value={p}>
                    {p.charAt(0).toUpperCase() + p.slice(1)}
                  </option>
                ))}
              </Select>
            </Field>
          </div>

          <Field label="Description" htmlFor="tc-desc" error={caseErrors.description}>
            <Textarea
              id="tc-desc"
              rows={2}
              value={caseForm.description}
              onChange={(e) => setCaseForm((f) => ({ ...f, description: e.target.value }))}
              placeholder="Summary of what this test verifies."
            />
          </Field>

          <Field label="Preconditions" htmlFor="tc-pre" error={caseErrors.preconditions}>
            <Textarea
              id="tc-pre"
              rows={2}
              value={caseForm.preconditions}
              onChange={(e) => setCaseForm((f) => ({ ...f, preconditions: e.target.value }))}
              placeholder="Required account state, seed records, or browser conditions."
            />
          </Field>

          {/* Ordered steps editor */}
          <div className="space-y-3 pt-2 border-t border-slate-100">
            <div className="flex items-center justify-between">
              <span className="text-sm font-medium text-slate-900">
                Ordered steps <span className="text-red-600">*</span>
              </span>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() =>
                  setCaseForm((f) => ({ ...f, steps: [...f.steps, emptyStep(f.steps.length + 1)] }))
                }
                disabled={caseForm.steps.length >= 50}
              >
                <Plus className="h-3.5 w-3.5" />
                Add step
              </Button>
            </div>

            <div className="space-y-3">
              {caseForm.steps.map((step, idx) => (
                <div key={idx} className="border border-slate-200 rounded-md p-3.5 bg-slate-50/50 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-700 tabular-nums">Step {idx + 1}</span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        aria-label={`Move step ${idx + 1} up`}
                        disabled={idx === 0}
                        onClick={() => moveStep(idx, -1)}
                        className="p-1 text-slate-500 hover:text-slate-900 disabled:opacity-30 cursor-pointer"
                      >
                        <ArrowUp className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        aria-label={`Move step ${idx + 1} down`}
                        disabled={idx === caseForm.steps.length - 1}
                        onClick={() => moveStep(idx, 1)}
                        className="p-1 text-slate-500 hover:text-slate-900 disabled:opacity-30 cursor-pointer"
                      >
                        <ArrowDown className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        aria-label={`Remove step ${idx + 1}`}
                        disabled={caseForm.steps.length === 1}
                        onClick={() =>
                          setCaseForm((f) => ({
                            ...f,
                            steps: f.steps
                              .filter((_, i) => i !== idx)
                              .map((s, i) => ({ ...s, order: i + 1 })),
                          }))
                        }
                        className="p-1 text-slate-500 hover:text-red-600 disabled:opacity-30 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                  <div className="grid sm:grid-cols-2 gap-3">
                    <Field
                      label="Action"
                      htmlFor={`step-action-${idx}`}
                      required
                      error={caseErrors[`steps.${idx}.action`]}
                    >
                      <Input
                        id={`step-action-${idx}`}
                        value={step.action}
                        onChange={(e) =>
                          setCaseForm((f) => ({
                            ...f,
                            steps: f.steps.map((s, i) => (i === idx ? { ...s, action: e.target.value } : s)),
                          }))
                        }
                        placeholder="Navigate to /login and submit credentials"
                      />
                    </Field>
                    <Field
                      label="Expected result"
                      htmlFor={`step-expected-${idx}`}
                      required
                      error={caseErrors[`steps.${idx}.expectedResult`]}
                    >
                      <Input
                        id={`step-expected-${idx}`}
                        value={step.expectedResult}
                        onChange={(e) =>
                          setCaseForm((f) => ({
                            ...f,
                            steps: f.steps.map((s, i) =>
                              i === idx ? { ...s, expectedResult: e.target.value } : s
                            ),
                          }))
                        }
                        placeholder="User session is established"
                      />
                    </Field>
                  </div>
                  <div className="grid sm:grid-cols-3 gap-3">
                    <Field label="Automation action (optional)" htmlFor={`step-action-type-${idx}`}>
                      <Select
                        id={`step-action-type-${idx}`}
                        value={step.actionType ?? ''}
                        onChange={(e) => {
                          const nextVal = e.target.value as StepActionType | '';
                          setCaseForm((f) => ({
                            ...f,
                            steps: f.steps.map((s, i) =>
                              i === idx ? { ...s, actionType: nextVal || undefined } : s
                            ),
                          }));
                        }}
                      >
                        <option value="">Manual only (no auto-run)</option>
                        {STEP_ACTION_TYPES.map((t) => (
                          <option key={t} value={t}>
                            {t}
                          </option>
                        ))}
                      </Select>
                    </Field>
                    <Field label="Locator strategy (optional)" htmlFor={`step-locator-strategy-${idx}`}>
                      <Select
                        id={`step-locator-strategy-${idx}`}
                        value={step.locatorStrategy ?? 'auto'}
                        onChange={(e) => {
                          const nextVal = e.target.value as LocatorStrategy;
                          setCaseForm((f) => ({
                            ...f,
                            steps: f.steps.map((s, i) =>
                              i === idx ? { ...s, locatorStrategy: nextVal } : s
                            ),
                          }));
                        }}
                      >
                        {LOCATOR_STRATEGIES.map((st) => (
                          <option key={st} value={st}>
                            {st}
                          </option>
                        ))}
                      </Select>
                    </Field>
                    <Field label="Step value / expected (optional)" htmlFor={`step-value-${idx}`}>
                      <Input
                        id={`step-value-${idx}`}
                        value={step.value ?? ''}
                        onChange={(e) =>
                          setCaseForm((f) => ({
                            ...f,
                            steps: f.steps.map((s, i) =>
                              i === idx ? { ...s, value: e.target.value } : s
                            ),
                          }))
                        }
                        placeholder="URL, text, option, or count"
                        className="font-mono text-xs"
                      />
                    </Field>
                  </div>
                  <Field label="Locator / selector hint (optional)" htmlFor={`step-selector-${idx}`}>
                    <Input
                      id={`step-selector-${idx}`}
                      value={step.selectorHint ?? ''}
                      onChange={(e) =>
                        setCaseForm((f) => ({
                          ...f,
                          steps: f.steps.map((s, i) =>
                            i === idx ? { ...s, selectorHint: e.target.value } : s
                          ),
                        }))
                      }
                      placeholder="label=Email, testid=submit-btn, or #login"
                      className="font-mono text-xs"
                    />
                  </Field>
                </div>
              ))}
            </div>
          </div>

          <Field
            label="Overall expected results"
            htmlFor="tc-overall"
            required
            error={caseErrors.expectedResults}
          >
            <Textarea
              id="tc-overall"
              rows={2}
              value={caseForm.expectedResults}
              onChange={(e) => setCaseForm((f) => ({ ...f, expectedResults: e.target.value }))}
              placeholder="Expected system state after all steps complete."
              required
            />
          </Field>

          <div className="pt-3 border-t border-slate-100 flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setCaseDialogOpen(false)} disabled={saveCaseMutation.isPending}>
              Cancel
            </Button>
            <Button type="submit" disabled={saveCaseMutation.isPending}>
              {saveCaseMutation.isPending ? 'Saving…' : editingCase ? 'Save test case' : 'Create test case'}
            </Button>
          </div>
        </form>
      </Dialog>

      <ConfirmDialog
        open={Boolean(deletingSuite)}
        title="Delete test suite"
        message={
          deletingSuite
            ? `Delete suite "${deletingSuite.name}" and all test cases inside it? This cannot be undone.`
            : ''
        }
        busy={deleteSuiteMutation.isPending}
        onClose={() => setDeletingSuite(null)}
        onConfirm={() => deletingSuite && deleteSuiteMutation.mutate(deletingSuite)}
      />

      <ConfirmDialog
        open={Boolean(deletingCase)}
        title="Delete test case"
        message={deletingCase ? `Delete test case "${deletingCase.name}"? This cannot be undone.` : ''}
        busy={deleteCaseMutation.isPending}
        onClose={() => setDeletingCase(null)}
        onConfirm={() => deletingCase && deleteCaseMutation.mutate(deletingCase)}
      />
    </div>
  );
}
