import { useState, type FormEvent } from 'react';
import { Navigate } from 'react-router-dom';
import { mapAuthErrorMessage, useAuth } from '../contexts/AuthContext.tsx';
import { Alert, Button, Field, Input } from '../components/ui/Primitives.tsx';
import { BrandMark } from '../components/layout/AppShell.tsx';

type AuthMode = 'login' | 'register' | 'reset';

export function AuthPage() {
  const {
    user,
    authReady,
    firebaseConfigured,
    signInWithEmail,
    registerWithEmail,
    signInWithGoogle,
    requestPasswordReset,
  } = useAuth();

  const [mode, setMode] = useState<AuthMode>('login');
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  if (!authReady) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <p className="text-sm text-slate-600">Loading authentication…</p>
      </div>
    );
  }

  if (user) {
    return <Navigate to="/" replace />;
  }

  const switchMode = (next: AuthMode) => {
    setMode(next);
    setError(null);
    setNotice(null);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);

    if (!email.trim() || !email.includes('@')) {
      setError('Enter a valid email address.');
      return;
    }

    if (mode === 'reset') {
      setBusy(true);
      try {
        await requestPasswordReset(email);
        setNotice(`Password reset instructions were sent to ${email.trim()}.`);
      } catch (err) {
        setError(mapAuthErrorMessage(err));
      } finally {
        setBusy(false);
      }
      return;
    }

    if (password.length < 6) {
      setError('Password must be at least 6 characters.');
      return;
    }

    if (mode === 'register') {
      if (!displayName.trim()) {
        setError('Enter your full name.');
        return;
      }
      if (password !== confirmPassword) {
        setError('Passwords do not match.');
        return;
      }
    }

    setBusy(true);
    try {
      if (mode === 'login') {
        await signInWithEmail(email, password);
      } else {
        await registerWithEmail(email, password, displayName);
      }
    } catch (err) {
      setError(mapAuthErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      await signInWithGoogle();
    } catch (err) {
      setError(mapAuthErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen grid lg:grid-cols-12 bg-slate-50">
      {/* Brand / architecture context column */}
      <div className="hidden lg:flex lg:col-span-5 bg-slate-900 text-slate-200 flex-col justify-between p-10">
        <BrandMark />
        <div className="space-y-4 max-w-md">
          <h1 className="text-3xl font-semibold tracking-tight text-white leading-tight [text-wrap:balance]">
            Structured software quality assurance built for real test engineering.
          </h1>
          <p className="text-sm text-slate-400 leading-relaxed">
            Organize target projects, validate discovery scopes against network security policies,
            author structured step-by-step test suites, and track defects against real database
            records.
          </p>
        </div>
        <div className="text-xs text-slate-500">
          Z-Test Phase 1 · Authenticated Workspace
        </div>
      </div>

      {/* Form column */}
      <div className="lg:col-span-7 flex items-center justify-center p-6 sm:p-10">
        <div className="w-full max-w-md">
          <div className="lg:hidden mb-6 inline-block bg-slate-900 px-3 py-2 rounded-md">
            <BrandMark />
          </div>

          <div className="bg-white border border-slate-200 rounded-lg p-6 sm:p-8">
            <h2 className="text-xl font-semibold text-slate-900">
              {mode === 'login'
                ? 'Sign in to Z-Test'
                : mode === 'register'
                  ? 'Create your account'
                  : 'Reset password'}
            </h2>
            <p className="mt-1 text-sm text-slate-500">
              {mode === 'login'
                ? 'Access your testing projects, suites, and defect records.'
                : mode === 'register'
                  ? 'Register with Firebase Authentication to create your isolated workspace.'
                  : 'Receive a password reset email via Firebase Authentication.'}
            </p>

            {!firebaseConfigured && (
              <Alert tone="error" title="Firebase not configured" className="mt-4">
                Check <code className="font-mono text-xs">firebase-applet-config.json</code> before signing in.
              </Alert>
            )}

            {error && (
              <Alert tone="error" className="mt-4">
                {error}
              </Alert>
            )}

            {notice && (
              <Alert tone="success" className="mt-4">
                {notice}
              </Alert>
            )}

            {mode !== 'reset' && (
              <div className="mt-5">
                <Button
                  type="button"
                  variant="secondary"
                  className="w-full"
                  onClick={handleGoogleSignIn}
                  disabled={busy || !firebaseConfigured}
                >
                  Continue with Google
                </Button>
                <div className="relative my-5">
                  <div className="absolute inset-0 flex items-center">
                    <div className="w-full border-t border-slate-200" />
                  </div>
                  <div className="relative flex justify-center text-xs">
                    <span className="bg-white px-2 text-slate-500">or use email and password</span>
                  </div>
                </div>
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4 mt-4" noValidate>
              {mode === 'register' && (
                <Field label="Full name" htmlFor="auth-name" required>
                  <Input
                    id="auth-name"
                    type="text"
                    autoComplete="name"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="Alex Morgan"
                    required
                  />
                </Field>
              )}

              <Field label="Email address" htmlFor="auth-email" required>
                <Input
                  id="auth-email"
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@company.com"
                  required
                />
              </Field>

              {mode !== 'reset' && (
                <Field label="Password" htmlFor="auth-password" required>
                  <Input
                    id="auth-password"
                    type="password"
                    autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Minimum 6 characters"
                    required
                  />
                </Field>
              )}

              {mode === 'register' && (
                <Field label="Confirm password" htmlFor="auth-confirm" required>
                  <Input
                    id="auth-confirm"
                    type="password"
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Re-enter password"
                    required
                  />
                </Field>
              )}

              <Button type="submit" className="w-full" disabled={busy || !firebaseConfigured}>
                {busy
                  ? 'Processing…'
                  : mode === 'login'
                    ? 'Sign in'
                    : mode === 'register'
                      ? 'Create account'
                      : 'Send reset link'}
              </Button>
            </form>

            <div className="mt-5 pt-4 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs">
              {mode === 'login' ? (
                <>
                  <button
                    type="button"
                    onClick={() => switchMode('reset')}
                    className="text-slate-600 hover:text-indigo-600 cursor-pointer"
                  >
                    Forgot password?
                  </button>
                  <button
                    type="button"
                    onClick={() => switchMode('register')}
                    className="font-medium text-indigo-600 hover:text-indigo-700 cursor-pointer"
                  >
                    Create an account
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => switchMode('login')}
                  className="font-medium text-indigo-600 hover:text-indigo-700 cursor-pointer"
                >
                  Back to sign in
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
