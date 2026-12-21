import React, { useEffect, useState } from 'react';
import { ArrowRight, Lock, Eye, EyeOff } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { isConfigured, supabase } from '../services/supabase.js';

export default function PasswordReset() {
  const navigate = useNavigate();
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [authReady, setAuthReady] = useState(false);
  const [hasSession, setHasSession] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    if (!supabase) {
      setError('Login service is temporarily unavailable. Please try again later.');
      setAuthReady(true);
      return () => { active = false; };
    }
    supabase.auth.getSession()
      .then(({ data, error: sessionError }) => {
        if (!active) return;
        if (sessionError || !data?.session) {
          setError('This reset link is invalid or has expired. Request a new link and try again.');
        }
        setHasSession(Boolean(data?.session));
        setAuthReady(true);
      })
      .catch(() => {
        if (!active) return;
        setError('Could not verify this reset link. Request a new link and try again.');
        setAuthReady(true);
      });
    return () => { active = false; };
  }, []);

  async function handleSubmit(event) {
    event.preventDefault();
    setError('');
    setMessage('');

    if (password.length < 8) {
      setError('Use a password with at least 8 characters.');
      return;
    }
    if (password !== confirmPassword) {
      setError('The passwords do not match.');
      return;
    }
    if (!isConfigured || !supabase) {
      setError('Login service is temporarily unavailable. Please try again later.');
      return;
    }

    setLoading(true);
    const { error: updateError } = await supabase.auth.updateUser({ password });
    setLoading(false);
    if (updateError) {
      setError('This reset link is invalid or has expired. Request a new link and try again.');
      return;
    }

    setMessage('Your password has been updated. Return to login to continue.');
    await supabase.auth.signOut();
  }

  return (
    <div className="auth-wrapper">
      <div className="auth-card">
        <div className="auth-brand">
          <img className="auth-logo-icon" src="/magic-meat-logo.png" alt="MAGIC MEAT logo" />
          <h1>Set a new password</h1>
        </div>
        <form onSubmit={handleSubmit} className="auth-form">
          <div className="input-field">
            <label htmlFor="reset-password">New password</label>
            <div className="input-wrap password-input-wrap">
              <Lock size={16} className="field-icon" />
              <input
                id="reset-password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="new-password"
                minLength={8}
                required
                value={password}
                onChange={event => setPassword(event.target.value)}
              />
              <button
                type="button"
                className="password-toggle"
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                onClick={() => setShowPassword(visible => !visible)}
              >
                {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </div>
          </div>
          <div className="input-field">
            <label htmlFor="reset-password-confirm">Confirm new password</label>
            <div className="input-wrap">
              <Lock size={16} className="field-icon" />
              <input
                id="reset-password-confirm"
                type={showPassword ? 'text' : 'password'}
                autoComplete="new-password"
                minLength={8}
                required
                value={confirmPassword}
                onChange={event => setConfirmPassword(event.target.value)}
              />
            </div>
          </div>
          {error && <p className="auth-alert error-alert" role="alert">{error}</p>}
          {message && <p className="auth-alert success-alert" role="status">{message}</p>}
          {!message ? (
            <button type="submit" className="auth-submit-btn" disabled={loading || !authReady || !hasSession}>
              {loading ? 'Updating password...' : 'Update password'}
              <ArrowRight size={16} />
            </button>
          ) : (
            <button type="button" className="auth-submit-btn" onClick={() => navigate('/')}>
              Return to login
            </button>
          )}
        </form>
      </div>
    </div>
  );
}
