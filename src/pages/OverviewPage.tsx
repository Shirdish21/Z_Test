import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { firestoreService } from '../services/firestoreService.ts';
import { formatReadableError } from '../lib/firestoreErrors.ts';
import {
  Alert,
  Button,
  EmptyState,
  formatShortDate,
  LoadingRows,
  PageHeader,
  Panel,
  semanticToneClass,
} from '../components/ui/Primitives.tsx';

export function OverviewPage() {
  const statsQuery = useQuery({
    queryKey: ['dashboard-stats'],
    queryFn: () => firestoreService.getDashboardStats(),
  });

  const stats = statsQuery.data;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Overview"
        description="Live summary computed directly from your authenticated Cloud Firestore records."
        actions={
          <Link to="/projects">
            <Button>Manage projects</Button>
          </Link>
        }
      />

      {statsQuery.isError && (
        <Alert tone="error" title="Unable to load dashboard metrics">
          {formatReadableError(statsQuery.error)}
        </Alert>
      )}

      {/* Primary KPI row (strictly real database aggregations) */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <p className="text-xs font-medium text-slate-500">Total projects</p>
          <p className="mt-2 text-2xl font-semibold text-slate-900 tabular-nums">
            {statsQuery.isLoading ? '—' : stats?.totalProjects ?? 0}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <p className="text-xs font-medium text-slate-500">Saved test cases</p>
          <p className="mt-2 text-2xl font-semibold text-slate-900 tabular-nums">
            {statsQuery.isLoading ? '—' : stats?.totalTestCases ?? 0}
          </p>
          <p className="mt-1 text-xs text-slate-500 tabular-nums">
            {stats ? `${stats.totalTestSuites} suites` : ''}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <p className="text-xs font-medium text-slate-500">Test executions</p>
          <p className="mt-2 text-2xl font-semibold text-slate-900 tabular-nums">
            {statsQuery.isLoading ? '—' : stats?.totalExecutions ?? 0}
          </p>
          <p className="mt-1 text-xs text-slate-500 tabular-nums">
            {stats ? `${stats.completedExecutions} completed` : ''}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <p className="text-xs font-medium text-slate-500">Pass rate</p>
          <p className="mt-2 text-2xl font-semibold text-slate-900 tabular-nums">
            {statsQuery.isLoading
              ? '—'
              : stats?.passRate === null || stats?.passRate === undefined
                ? 'No runs'
                : `${stats.passRate.toFixed(1)}%`}
          </p>
          <p className="mt-1 text-xs text-slate-500 tabular-nums">
            {stats && stats.passRate !== null
              ? `${stats.passedResults} passed · ${stats.failedResults} failed`
              : 'Awaiting completed results'}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4 col-span-2 lg:col-span-1">
          <p className="text-xs font-medium text-slate-500">Open defects</p>
          <p className="mt-2 text-2xl font-semibold text-slate-900 tabular-nums">
            {statsQuery.isLoading ? '—' : stats?.openDefects ?? 0}
          </p>
          <p className="mt-1 text-xs text-slate-500 tabular-nums">
            {stats ? `${stats.criticalDefects} critical open` : ''}
          </p>
        </div>
      </div>

      {/* Execution trends chart — only rendered when real completed run data exists */}
      <Panel
        title="Execution trend"
        description="Daily passed, failed, and skipped results aggregated from completed test runs."
      >
        {statsQuery.isLoading ? (
          <LoadingRows rows={3} />
        ) : !stats || stats.executionTrends.length === 0 ? (
          <EmptyState
            title="No execution trend data yet"
            description="Charts render strictly from real completed test runs. Once the Playwright testing worker is connected and runs complete, daily trends will appear here."
          />
        ) : (
          <div className="p-5 h-72">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={stats.executionTrends} margin={{ top: 8, right: 16, left: -12, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                <XAxis dataKey="date" tick={{ fontSize: 12, fill: '#64748b' }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 12, fill: '#64748b' }} />
                <Tooltip />
                <Bar dataKey="passed" name="Passed" fill="#16a34a" radius={[3, 3, 0, 0]} />
                <Bar dataKey="failed" name="Failed" fill="#dc2626" radius={[3, 3, 0, 0]} />
                <Bar dataKey="skipped" name="Skipped" fill="#94a3b8" radius={[3, 3, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </Panel>

      {/* Recent activity split */}
      <div className="grid lg:grid-cols-2 gap-6">
        <Panel
          title="Recent projects"
          actions={
            <Link to="/projects" className="text-xs font-medium text-indigo-600 hover:text-indigo-700">
              View all
            </Link>
          }
        >
          {statsQuery.isLoading ? (
            <LoadingRows rows={3} />
          ) : !stats || stats.recentProjects.length === 0 ? (
            <EmptyState
              title="No projects created yet"
              description="Create your first project to organize environments, discovery settings, and test suites."
              action={
                <Link to="/projects">
                  <Button size="sm">Create project</Button>
                </Link>
              }
            />
          ) : (
            <ul className="divide-y divide-slate-100">
              {stats.recentProjects.map((project) => (
                <li key={project.id} className="px-5 py-3.5 flex items-center justify-between gap-4 hover:bg-slate-50">
                  <div className="min-w-0">
                    <Link
                      to={`/projects/${project.id}`}
                      className="text-sm font-medium text-slate-900 hover:text-indigo-600 truncate block"
                    >
                      {project.name}
                    </Link>
                    <p className="text-xs text-slate-500 font-mono truncate">{project.baseUrl}</p>
                  </div>
                  <div className="text-right text-xs shrink-0">
                    <span className={`capitalize ${semanticToneClass(project.environmentType)}`}>
                      {project.environmentType}
                    </span>
                    <p className="text-slate-400 tabular-nums mt-0.5">{formatShortDate(project.updatedAt)}</p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel
          title="Recent defects"
          actions={
            <Link to="/defects" className="text-xs font-medium text-indigo-600 hover:text-indigo-700">
              View all
            </Link>
          }
        >
          {statsQuery.isLoading ? (
            <LoadingRows rows={3} />
          ) : !stats || stats.recentDefects.length === 0 ? (
            <EmptyState
              title="No defects logged"
              description="Track verified bugs and link them to projects and test cases from the Defects view."
              action={
                <Link to="/defects">
                  <Button size="sm" variant="secondary">
                    Open defects
                  </Button>
                </Link>
              }
            />
          ) : (
            <ul className="divide-y divide-slate-100">
              {stats.recentDefects.map((defect) => (
                <li key={defect.id} className="px-5 py-3.5 flex items-center justify-between gap-4 hover:bg-slate-50">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-slate-900 truncate">{defect.title}</p>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {defect.category}
                      <span className="text-slate-300 mx-1.5">·</span>
                      <span className={`capitalize ${semanticToneClass(defect.severity)}`}>{defect.severity}</span>
                    </p>
                  </div>
                  <div className="text-right text-xs shrink-0">
                    <span className={`capitalize ${semanticToneClass(defect.status)}`}>
                      {defect.status.replace('_', ' ')}
                    </span>
                    <p className="text-slate-400 tabular-nums mt-0.5">{formatShortDate(defect.updatedAt)}</p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>

      {/* Recent executions */}
      <Panel
        title="Recent test executions"
        actions={
          <Link to="/executions" className="text-xs font-medium text-indigo-600 hover:text-indigo-700">
            Execution history
          </Link>
        }
      >
        {statsQuery.isLoading ? (
          <LoadingRows rows={2} />
        ) : !stats || stats.recentExecutions.length === 0 ? (
          <EmptyState
            title="No test executions recorded"
            description="No automated test runs exist in Firestore yet. Execution history populates once the external Playwright worker runs tests."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 text-xs font-medium text-slate-500">
                  <th className="py-3 px-5">Run name</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Passed</th>
                  <th className="py-3 px-4 text-right">Failed</th>
                  <th className="py-3 px-5">Date</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {stats.recentExecutions.map((run) => (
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
    </div>
  );
}
