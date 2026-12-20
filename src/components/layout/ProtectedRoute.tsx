import { useState, type ReactNode } from 'react';
import { Navigate } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext.tsx';
import { Alert, Button } from '../ui/Primitives.tsx';

export function ProtectedRoute({ children }: { children: ReactNode }) {
  const { user, authReady, firebaseConfigured, emailVerified, resendVerificationEmail, refreshAuthState, logout } =
    useAuth();
  const [busy, setBusy] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  if (!authReady) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <p className="text-sm text-slate-600">Checking authentication session…</p>
      </div>
    );
  }

  if (!firebaseConfigured) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="max-w-lg w-full bg-white border border-slate-200 rounded-lg p-6">
          <h1 className="text-lg font-semibold text-slate-900">Firebase Configuration Required</h1>
          <p className="mt-2 text-sm text-slate-600 leading-relaxed">
            Z-Test cannot authenticate users or access Cloud Firestore because{' '}
            <code className="font-mono text-xs bg-slate-100 px-1 py-0.5 rounded">firebase-applet-config.json</code>{' '}
            is missing or contains placeholder values.
          </p>
        </div>
      </div>
    );
  }

  if (!user) {
    return <Navigate to="/auth" replace />;
  }

  // Enforce verified email so all Firestore write security rules succeed transparently
  if (!emailVerified) {
    const handleResend = async () => {
      setBusy(true);
      setErrorMessage(null);
      setStatusMessage(null);
      try {
        await resendVerificationEmail();
        setStatusMessage(`Verification email sent to ${user.email}.`);
      } catch (err) {
        setErrorMessage(err instanceof Error ? err.message : 'Could not send verification email.');
      } finally {
        setBusy(false);
      }
    };

    const handleRefresh = async () => {
      setBusy(true);
      setErrorMessage(null);
      setStatusMessage(null);
      try {
        const verified = await refreshAuthState();
        if (!verified) {
          setStatusMessage('Email is not verified yet. Open the link in your inbox, then check again.');
        }
      } catch (err) {
        setErrorMessage(err instanceof Error ? err.message : 'Could not refresh verification status.');
      } finally {
        setBusy(false);
      }
    };

    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white border border-slate-200 rounded-lg p-6 space-y-4">
          <div>
            <h1 className="text-lg font-semibold text-slate-900">Verify your email address</h1>
            <p className="mt-1.5 text-sm text-slate-600 leading-relaxed">
              Z-Test requires a verified email address before creating or modifying projects, test suites, or
              configurations. We sent a verification link to <span className="font-medium text-slate-900">{user.email}</span>.
            </p>
          </div>
          {statusMessage && <Alert tone="info">{statusMessage}</Alert>}
          {errorMessage && <Alert tone="error">{errorMessage}</Alert>}
          <div className="flex flex-wrap items-center gap-2 pt-2">
            <Button onClick={handleRefresh} disabled={busy}>
              I verified my email
            </Button>
            <Button variant="secondary" onClick={handleResend} disabled={busy}>
              Resend link
            </Button>
            <Button variant="ghost" onClick={() => void logout()} disabled={busy}>
              Sign out
            </Button>
          </div>
        </div>
      </div>
    );
  }

  return <>{children}</>;
}
