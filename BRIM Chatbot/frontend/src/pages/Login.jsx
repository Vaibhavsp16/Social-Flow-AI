import React, { useState } from 'react';
import { Link, useNavigate, useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { Button } from '../components/Button';
import { Input } from '../components/Input';
import { GoogleButton } from '../components/GoogleButton';

export const Login = () => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const { login, loginWithGoogle } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();
  const location = useLocation();

  const from = location.state?.from?.pathname || '/dashboard';

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!email.trim() || !password) {
      setError('Please fill in all fields.');
      return;
    }

    setLoading(true);
    setError('');

    try {
      await login(email.trim(), password);
      showToast('Welcome back to BRIM AI!');
      navigate(from, { replace: true });
    } catch (err) {
      setError(err.userMessage || 'Invalid email or password.');
    } finally {
      setLoading(false);
    }
  };

  const handleGoogle = async (credential) => {
    setError('');
    try {
      await loginWithGoogle(credential);
      showToast('Signed in with Google.');
      navigate(from, { replace: true });
    } catch (err) {
      setError(err.userMessage || 'Google sign-in failed. Please try again.');
    }
  };

  // Local-only shortcut. Credentials come from env instead of literals, so a production bundle
  // never contains them, and DEV is false in a build so the button never renders.
  const demoEmail = import.meta.env.DEV ? import.meta.env.VITE_DEMO_EMAIL || '' : '';
  const demoPassword = import.meta.env.DEV ? import.meta.env.VITE_DEMO_PASSWORD || '' : '';
  const showDemoCredentials = Boolean(demoEmail && demoPassword);

  const handleDemoLogin = () => {
    setEmail(demoEmail);
    setPassword(demoPassword);
  };

  return (
    <div className="auth-card">
      <h2>Welcome back</h2>
      <p className="muted">Sign in to continue to your workspace.</p>

      {error && (
        <div
          style={{
            background: '#fee2e2',
            border: '1px solid #fca5a5',
            color: '#b91c1c',
            padding: '10px 14px',
            borderRadius: '8px',
            fontSize: '13px',
            marginTop: '16px',
          }}
        >
          {error}
        </div>
      )}

      <form onSubmit={handleSubmit}>
        <Input
          label="Email"
          type="email"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="name@company.com"
          autoComplete="email"
        />

        <Input
          label="Password"
          type="password"
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder="••••••••"
          autoComplete="current-password"
        />

        <Button type="submit" variant="primary" full loading={loading}>
          Log in
        </Button>
      </form>

      <div style={{ textAlign: 'center', margin: '18px 0', color: '#7c8a96', fontSize: '11px', letterSpacing: '0.12em' }}>
        OR
      </div>

      <GoogleButton
        onCredential={handleGoogle}
        onError={(message) => setError(message)}
        disabled={loading}
      />

      {showDemoCredentials && (
        <div style={{ marginTop: '16px', textAlign: 'center' }}>
          <button
            type="button"
            onClick={handleDemoLogin}
            style={{
              background: 'none',
              border: 'none',
              // Literal hex rather than the token: this string kept reading as disabled at 12px.
              color: '#004274',
              fontWeight: 600,
              fontSize: '12.5px',
              cursor: 'pointer',
              textDecoration: 'underline',
              textUnderlineOffset: '3px'
            }}
          >
            Fill demo credentials
          </button>
        </div>
      )}

      <p style={{ textAlign: 'center', fontSize: '13px', marginTop: '22px' }}>
        Don't have an account?{' '}
        <Link to="/signup" style={{ color: 'var(--brand)', fontWeight: '700' }}>
          Sign up
        </Link>
      </p>
    </div>
  );
};
