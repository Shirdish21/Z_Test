import { useEffect, useState, type FormEvent } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { userProfileUpdateSchema } from '../../shared/schemas.ts';
import { useAuth } from '../contexts/AuthContext.tsx';
import { useToast } from '../contexts/ToastContext.tsx';
import { apiClient } from '../lib/apiClient.ts';
import { formatReadableError } from '../lib/firestoreErrors.ts';
import { firestoreService } from '../services/firestoreService.ts';
import {
  Alert,
  Button,
  EmptyState,
  Field,
  formatDateTime,
  Input,
  LoadingRows,
  PageHeader,
  Panel,
} from '../components/ui/Primitives.tsx';

export function SettingsPage() {
  const { user, profile, updateAccountProfile, requestPasswordReset } = useAuth();
  const { notify } = useToast();

  const [displayName, setDisplayName] = useState(profile?.displayName ?? user?.displayName ?? '');
  const [organization, setOrganization] = useState(profile?.organization ?? '');
  const [formError, setFormError] = useState<string | null>(null);
  const [verifyMessage, setVerifyMessage] = useState<string | null>(null);
  const [verifyError, setVerifyError] = useState<string | null>(null);

  useEffect(() => {
    setDisplayName(profile?.displayName ?? user?.displayName ?? '');
    setOrganization(profile?.organization ?? '');
  }, [profile?.displayName, profile?.organization, user?.displayName]);

  const auditLogsQuery = useQuery({
    queryKey: ['audit-logs'],
    queryFn: () => firestoreService.listAuditLogs(),
  });

  const saveProfileMutation = useMutation({
    mutationFn: () => updateAccountProfile(displayName, organization),
    onSuccess: () => {
      void auditLogsQuery.refetch();
      notify('success', 'Account profile updated.');
    },
    onError: (err) => setFormError(formatReadableError(err)),
  });

  const resetMutation = useMutation({
    mutationFn: async () => {
      if (!user?.email) throw new Error('No email address associated with this account.');
      await requestPasswordReset(user.email);
    },
    onSuccess: () => notify('success', `Password reset email sent to ${user?.email}.`),
    onError: (err) => notify('error', formatReadableError(err)),
  });

  const verifyTokenMutation = useMutation({
    mutationFn: () => apiClient.verifyToken(),
    onSuccess: (res) => {
      setVerifyError(null);
      setVerifyMessage(
        `Backend verified Firebase ID token for ${res.user.email ?? res.user.uid} at ${formatDateTime(res.verifiedAt)}.`
      );
    },
    onError: (err) => {
      setVerifyMessage(null);
      setVerifyError(formatReadableError(err));
    },
  });

  const handleSaveProfile = (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const parsed = userProfileUpdateSchema.safeParse({ displayName, organization });
    if (!parsed.success) {
      setFormError(parsed.error.issues[0]?.message ?? 'Invalid profile values.');
      return;
    }
    saveProfileMutation.mutate();
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Settings"
        description="Manage your account profile, verify server authentication, and review your append-only audit trail."
      />

      <div className="grid lg:grid-cols-2 gap-6 items-start">
        <Panel title="Account profile" description="Changes persist to Firebase Auth and Cloud Firestore.">
          <form onSubmit={handleSaveProfile} className="p-5 space-y-4" noValidate>
            {formError && <Alert tone="error">{formError}</Alert>}
            <Field label="Email address" htmlFor="settings-email">
              <Input id="settings-email" value={user?.email ?? ''} disabled />
            </Field>
            <Field label="Display name" htmlFor="settings-name" required>
              <Input
                id="settings-name"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                required
              />
            </Field>
            <Field label="Organization" htmlFor="settings-org">
              <Input
                id="settings-org"
                value={organization}
                onChange={(e) => setOrganization(e.target.value)}
                placeholder="Engineering QA"
              />
            </Field>
            <div className="pt-2 flex justify-end">
              <Button type="submit" disabled={saveProfileMutation.isPending}>
                {saveProfileMutation.isPending ? 'Saving…' : 'Save profile'}
              </Button>
            </div>
          </form>
        </Panel>

        <Panel title="Security & session" description="Authentication and server-side token verification checks.">
          <div className="p-5 space-y-4 text-sm">
            <dl className="space-y-2.5">
              <div className="flex justify-between gap-4">
                <dt className="text-slate-500">Email verification</dt>
                <dd className={user?.emailVerified ? 'text-emerald-700 font-medium' : 'text-amber-700 font-medium'}>
                  {user?.emailVerified ? 'Verified' : 'Unverified'}
                </dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-slate-500">Account UID</dt>
                <dd className="font-mono text-xs text-slate-700 truncate max-w-[220px]">{user?.uid}</dd>
              </div>
            </dl>

            {verifyMessage && <Alert tone="success">{verifyMessage}</Alert>}
            {verifyError && <Alert tone="error">{verifyError}</Alert>}

            <div className="pt-3 border-t border-slate-100 flex flex-wrap gap-2">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => verifyTokenMutation.mutate()}
                disabled={verifyTokenMutation.isPending}
              >
                Verify backend token
              </Button>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => resetMutation.mutate()}
                disabled={resetMutation.isPending}
              >
                Send password reset email
              </Button>
            </div>
          </div>
        </Panel>
      </div>

      <Panel
        title="Audit log"
        description="Append-only record of mutations performed by your account (updates and deletes are denied by security rules)."
      >
        {auditLogsQuery.isLoading ? (
          <LoadingRows rows={4} />
        ) : auditLogsQuery.isError ? (
          <div className="p-5">
            <Alert tone="error">{formatReadableError(auditLogsQuery.error)}</Alert>
          </div>
        ) : (auditLogsQuery.data?.length ?? 0) === 0 ? (
          <EmptyState
            title="No audit events yet"
            description="Create or modify a project, discovery configuration, test suite, test case, or defect to generate audit entries."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 text-xs font-medium text-slate-500">
                  <th className="py-3 px-5">Action</th>
                  <th className="py-3 px-4">Summary</th>
                  <th className="py-3 px-5">Timestamp</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {auditLogsQuery.data?.map((log) => (
                  <tr key={log.id} className="hover:bg-slate-50">
                    <td className="py-3 px-5 font-mono text-xs text-slate-700 whitespace-nowrap">{log.action}</td>
                    <td className="py-3 px-4 text-xs text-slate-800">{log.summary}</td>
                    <td className="py-3 px-5 text-xs text-slate-500 tabular-nums whitespace-nowrap">
                      {formatDateTime(log.createdAt)}
                    </td>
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
