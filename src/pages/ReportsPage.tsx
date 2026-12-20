import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { DEFECT_SEVERITIES, TEST_CATEGORIES, TEST_PRIORITIES } from '../../shared/schemas.ts';
import { firestoreService } from '../services/firestoreService.ts';
import { formatReadableError } from '../lib/firestoreErrors.ts';
import { Alert, Button, EmptyState, LoadingRows, PageHeader, Panel } from '../components/ui/Primitives.tsx';

function triggerDownload(content: string, fileName: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  anchor.click();
  URL.revokeObjectURL(url);
}

function escapeCsvCell(value: unknown): string {
  const str = String(value ?? '');
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function ReportsPage() {
  const projectsQuery = useQuery({
    queryKey: ['projects'],
    queryFn: () => firestoreService.listProjects(),
  });
  const suitesQuery = useQuery({
    queryKey: ['test-suites'],
    queryFn: () => firestoreService.listTestSuites(),
  });
  const casesQuery = useQuery({
    queryKey: ['test-cases'],
    queryFn: () => firestoreService.listTestCases(),
  });
  const defectsQuery = useQuery({
    queryKey: ['defects'],
    queryFn: () => firestoreService.listDefects(),
  });

  const loading =
    projectsQuery.isLoading || suitesQuery.isLoading || casesQuery.isLoading || defectsQuery.isLoading;
  const error = projectsQuery.error || suitesQuery.error || casesQuery.error || defectsQuery.error;

  const categoryBreakdown = useMemo(() => {
    const counts = new Map<string, number>();
    for (const c of TEST_CATEGORIES) counts.set(c, 0);
    for (const tc of casesQuery.data ?? []) {
      counts.set(tc.category, (counts.get(tc.category) ?? 0) + 1);
    }
    return TEST_CATEGORIES.map((category) => ({
      category,
      count: counts.get(category) ?? 0,
    }));
  }, [casesQuery.data]);

  const priorityBreakdown = useMemo(() => {
    const counts = new Map<string, number>();
    for (const p of TEST_PRIORITIES) counts.set(p, 0);
    for (const tc of casesQuery.data ?? []) {
      counts.set(tc.priority, (counts.get(tc.priority) ?? 0) + 1);
    }
    return TEST_PRIORITIES.map((priority) => ({
      priority: priority.charAt(0).toUpperCase() + priority.slice(1),
      count: counts.get(priority) ?? 0,
    }));
  }, [casesQuery.data]);

  const severityBreakdown = useMemo(() => {
    const counts = new Map<string, number>();
    for (const s of DEFECT_SEVERITIES) counts.set(s, 0);
    for (const d of defectsQuery.data ?? []) {
      counts.set(d.severity, (counts.get(d.severity) ?? 0) + 1);
    }
    return DEFECT_SEVERITIES.map((severity) => ({
      severity: severity.charAt(0).toUpperCase() + severity.slice(1),
      count: counts.get(severity) ?? 0,
    }));
  }, [defectsQuery.data]);

  const handleExportJson = () => {
    const snapshot = {
      exportedAt: new Date().toISOString(),
      projects: projectsQuery.data ?? [],
      testSuites: suitesQuery.data ?? [],
      testCases: casesQuery.data ?? [],
      defects: defectsQuery.data ?? [],
    };
    triggerDownload(JSON.stringify(snapshot, null, 2), 'z-test-workspace-report.json', 'application/json');
  };

  const handleExportCasesCsv = () => {
    const header = ['ID', 'Project ID', 'Suite ID', 'Name', 'Category', 'Priority', 'Steps', 'Expected Results'];
    const rows = (casesQuery.data ?? []).map((tc) => [
      tc.id,
      tc.projectId,
      tc.suiteId,
      tc.name,
      tc.category,
      tc.priority,
      tc.steps.length,
      tc.expectedResults,
    ]);
    const csv = [header, ...rows].map((r) => r.map(escapeCsvCell).join(',')).join('\n');
    triggerDownload(csv, 'z-test-cases.csv', 'text/csv;charset=utf-8');
  };

  const totalCases = casesQuery.data?.length ?? 0;
  const totalDefects = defectsQuery.data?.length ?? 0;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Reports"
        description="Coverage breakdowns and real workspace exports generated from your saved Firestore records."
        actions={
          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              disabled={totalCases === 0}
              onClick={handleExportCasesCsv}
            >
              <Download className="h-3.5 w-3.5" />
              Export cases CSV
            </Button>
            <Button
              size="sm"
              disabled={loading || (projectsQuery.data?.length ?? 0) === 0}
              onClick={handleExportJson}
            >
              <Download className="h-3.5 w-3.5" />
              Export JSON
            </Button>
          </div>
        }
      />

      {error && <Alert tone="error">{formatReadableError(error)}</Alert>}

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <p className="text-xs text-slate-500">Projects included</p>
          <p className="mt-1 text-2xl font-semibold text-slate-900 tabular-nums">
            {loading ? '—' : projectsQuery.data?.length ?? 0}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <p className="text-xs text-slate-500">Test suites</p>
          <p className="mt-1 text-2xl font-semibold text-slate-900 tabular-nums">
            {loading ? '—' : suitesQuery.data?.length ?? 0}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <p className="text-xs text-slate-500">Structured test cases</p>
          <p className="mt-1 text-2xl font-semibold text-slate-900 tabular-nums">
            {loading ? '—' : totalCases}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <p className="text-xs text-slate-500">Tracked defects</p>
          <p className="mt-1 text-2xl font-semibold text-slate-900 tabular-nums">
            {loading ? '—' : totalDefects}
          </p>
        </div>
      </div>

      <Panel title="Test cases by category" description="Distribution across the 8 supported Z-Test categories.">
        {loading ? (
          <LoadingRows rows={3} />
        ) : totalCases === 0 ? (
          <EmptyState
            title="No test cases to summarize"
            description="Author structured test cases in the Test Laboratory to view category coverage distributions."
          />
        ) : (
          <div className="p-5 h-72">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={categoryBreakdown} margin={{ top: 8, right: 16, left: -12, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                <XAxis dataKey="category" tick={{ fontSize: 12, fill: '#475569' }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 12, fill: '#64748b' }} />
                <Tooltip />
                <Bar dataKey="count" name="Test cases" fill="#4f46e5" radius={[3, 3, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </Panel>

      <div className="grid lg:grid-cols-2 gap-6">
        <Panel title="Test cases by priority">
          {loading ? (
            <LoadingRows rows={3} />
          ) : (
            <ul className="divide-y divide-slate-100">
              {priorityBreakdown.map((item) => (
                <li key={item.priority} className="px-5 py-3 flex items-center justify-between text-sm">
                  <span className="text-slate-700">{item.priority}</span>
                  <span className="font-mono text-slate-900 tabular-nums">{item.count}</span>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel title="Defects by severity">
          {loading ? (
            <LoadingRows rows={3} />
          ) : (
            <ul className="divide-y divide-slate-100">
              {severityBreakdown.map((item) => (
                <li key={item.severity} className="px-5 py-3 flex items-center justify-between text-sm">
                  <span className="text-slate-700">{item.severity}</span>
                  <span className="font-mono text-slate-900 tabular-nums">{item.count}</span>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
    </div>
  );
}
