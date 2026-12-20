import { useQuery } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import { apiClient } from '../lib/apiClient.ts';
import { formatReadableError } from '../lib/firestoreErrors.ts';
import {
  Alert,
  Button,
  formatDateTime,
  LoadingRows,
  PageHeader,
  Panel,
  semanticToneClass,
} from '../components/ui/Primitives.tsx';

export function IntegrationsPage() {
  const healthQuery = useQuery({
    queryKey: ['api-health'],
    queryFn: () => apiClient.health(),
  });

  const contractsQuery = useQuery({
    queryKey: ['architecture-contracts'],
    queryFn: () => apiClient.getContracts(),
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title="Integrations"
        description="Live backend diagnostics reporting actual configured dependencies and Phase 2+ worker boundaries."
        actions={
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              void healthQuery.refetch();
              void contractsQuery.refetch();
            }}
            disabled={healthQuery.isFetching}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${healthQuery.isFetching ? 'animate-spin' : ''}`} />
            Refresh status
          </Button>
        }
      />

      {healthQuery.isError && (
        <Alert tone="error" title="Backend health endpoint unreachable">
          {formatReadableError(healthQuery.error)}
        </Alert>
      )}

      <Panel
        title="Platform dependencies"
        description={
          healthQuery.data
            ? `Last checked ${formatDateTime(healthQuery.data.timestamp)} · Overall backend status: ${healthQuery.data.status}`
            : 'Inspecting live configuration from GET /api/health.'
        }
      >
        {healthQuery.isLoading ? (
          <LoadingRows rows={5} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 text-xs font-medium text-slate-500">
                  <th className="py-3 px-5">Service</th>
                  <th className="py-3 px-4">Category</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-5">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {healthQuery.data?.dependencies.map((dep) => (
                  <tr key={dep.id} className="hover:bg-slate-50">
                    <td className="py-3.5 px-5 font-medium text-slate-900 whitespace-nowrap">{dep.name}</td>
                    <td className="py-3.5 px-4 text-xs text-slate-600 capitalize whitespace-nowrap">{dep.category}</td>
                    <td className={`py-3.5 px-4 text-xs whitespace-nowrap capitalize ${semanticToneClass(dep.status)}`}>
                      {dep.status.replace('_', ' ')}
                    </td>
                    <td className="py-3.5 px-5 text-xs text-slate-600 max-w-lg leading-relaxed">
                      {dep.details}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      <Panel
        title="Future testing engine contracts"
        description="Typed architectural interfaces prepared in shared/workers.ts. None are active or returning simulated results."
      >
        {contractsQuery.isLoading ? (
          <LoadingRows rows={4} />
        ) : contractsQuery.isError ? (
          <div className="p-5">
            <Alert tone="error">{formatReadableError(contractsQuery.error)}</Alert>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 text-xs font-medium text-slate-500">
                  <th className="py-3 px-5">Component</th>
                  <th className="py-3 px-4">Interface</th>
                  <th className="py-3 px-4">Deployment model</th>
                  <th className="py-3 px-5">Prerequisite</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {contractsQuery.data?.contracts.map((c) => (
                  <tr key={c.id} className="hover:bg-slate-50">
                    <td className="py-3 px-5 font-medium text-slate-900 whitespace-nowrap">{c.name}</td>
                    <td className="py-3 px-4 font-mono text-xs text-slate-600 whitespace-nowrap">{c.interfaceName}</td>
                    <td className="py-3 px-4 text-xs text-slate-600 whitespace-nowrap">
                      {c.deploymentModel.replace('_', ' ')}
                    </td>
                    <td className="py-3 px-5 text-xs text-slate-600 max-w-md">{c.prerequisite}</td>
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
