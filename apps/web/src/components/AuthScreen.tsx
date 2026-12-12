import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { authClient } from '@/lib/auth-client';

export function AuthScreen({
  onAuthenticated,
  theme,
  onToggleTheme,
}: {
  onAuthenticated: () => void;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
}) {
  const [mode, setMode] = useState<'signin' | 'signup'>('signin');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      if (mode === 'signup') {
        const result = await authClient.signUp.email({
          name: name.trim(),
          email: email.trim(),
          password,
        });
        if (result.error) {
          setError(result.error.message ?? 'Registration failed');
          return;
        }
      } else {
        const result = await authClient.signIn.email({
          email: email.trim(),
          password,
        });
        if (result.error) {
          setError(result.error.message ?? 'Invalid email or password');
          return;
        }
      }
      onAuthenticated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication request failed');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="flex min-h-dvh flex-col bg-background text-foreground">
      <header className="flex items-center justify-between border-b border-border bg-card px-6 py-3">
        <span className="text-base font-semibold tracking-tight">CloudPilot</span>
        <Button variant="outline" size="sm" onClick={onToggleTheme}>
          {theme === 'dark' ? 'Light theme' : 'Dark theme'}
        </Button>
      </header>

      <main className="flex flex-1 items-center justify-center p-4">
        <section className="w-full max-w-md rounded-md border border-border bg-card p-6">
          <h1 className="text-xl font-semibold text-foreground">
            {mode === 'signin' ? 'Sign in to CloudPilot' : 'Create your CloudPilot account'}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Workspace-isolated multi-cloud infrastructure control plane.
          </p>

          <form onSubmit={(e) => void handleSubmit(e)} className="mt-5 space-y-4">
            {mode === 'signup' && (
              <div className="space-y-1.5">
                <Label htmlFor="auth-name">Full name</Label>
                <Input
                  id="auth-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Your Name"
                  required
                  minLength={2}
                />
              </div>
            )}

            <div className="space-y-1.5">
              <Label htmlFor="auth-email">Work email</Label>
              <Input
                id="auth-email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="email@example.com"
                autoComplete="email"
                required
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="auth-password">Password</Label>
              <Input
                id="auth-password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Minimum 8 characters"
                autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
                required
                minLength={8}
              />
            </div>

            {error && (
              <p
                role="alert"
                className="rounded-md border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-3 py-2 text-sm text-[var(--status-danger-fg)]"
              >
                {error}
              </p>
            )}

            <Button type="submit" className="w-full" disabled={submitting}>
              {submitting
                ? mode === 'signin'
                  ? 'Signing in...'
                  : 'Creating account...'
                : mode === 'signin'
                  ? 'Sign in'
                  : 'Create account'}
            </Button>
          </form>

          <div className="mt-4 border-t border-border pt-4 text-sm text-muted-foreground">
            {mode === 'signin' ? (
              <button
                type="button"
                className="underline hover:text-foreground"
                onClick={() => {
                  setError(null);
                  setMode('signup');
                }}
              >
                Need an account? Register
              </button>
            ) : (
              <button
                type="button"
                className="underline hover:text-foreground"
                onClick={() => {
                  setError(null);
                  setMode('signin');
                }}
              >
                Already registered? Sign in
              </button>
            )}
          </div>
        </section>
      </main>
    </div>
  );
}
