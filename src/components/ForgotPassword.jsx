import React, { useState } from 'react';
import { ArrowLeft, ArrowRight, Mail } from 'lucide-react';
import { Link } from 'react-router-dom';
import { isConfigured, supabase, fetchAdminLoginEmail } from '../services/supabase.js';

export default function ForgotPassword() {
  const [email, setEmail] = useState('');
  const [loading, setLoading] = useState(false);
  const [sent, setSent] = useState(false);
  const [sentTo, setSentTo] = useState('');
  const [error, setError] = useState('');

  async function handleSubmit(event) {
    event.preventDefault();
    setError('');
    setSent(false);

    if (!isConfigured || !supabase) {
      setError('Login service is temporarily unavailable. Please try again later.');
      return;
    }

    setLoading(true);
    try {
      const adminResult = await fetchAdminLoginEmail();
      if (!adminResult.email) {
        setError('Could not load the Admin email from Supabase. Please try again later.');
        return;
      }
      if (email.trim().toLowerCase() !== adminResult.email.toLowerCase()) {
        setError('The admin mail is wrong.');
        return;
      }

      const { error: resetError } = await supabase.auth.resetPasswordForEmail(adminResult.email, {
        redirectTo: `${window.location.origin}/reset-password`
      });
      if (resetError) throw resetError;
      setSentTo(adminResult.email);
      setSent(true);
    } catch {
      setError('Could not send the reset link. Please try again later.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="auth-wrapper">
      <div className="auth-card">
        <div className="auth-brand">
          <img className="auth-logo-icon" src="/magic-meat-logo.png" alt="MAGIC MEAT logo" />
          <h1>Forgot password?</h1>
          <p className="auth-tagline">Enter the Admin email to receive a password reset link.</p>
        </div>

        <form className="auth-reset-form" onSubmit={handleSubmit}>
          <div className="input-field">
            <label htmlFor="admin-reset-email">Admin email</label>
            <div className="input-wrap">
              <Mail size={16} className="field-icon" />
              <input
                id="admin-reset-email"
                type="email"
                autoComplete="email"
                placeholder="Enter the admin email"
                required
                value={email}
                onChange={event => {
                  setEmail(event.target.value);
                  setError('');
                }}
              />
            </div>
          </div>

          {error && <p className="auth-alert error-alert" role="alert">{error}</p>}
          {sent && (
            <p className="auth-alert success-alert" role="status">
              If the admin account exists, Supabase has sent a reset link to {sentTo}.
            </p>
          )}

          <button type="submit" className="auth-submit-btn" disabled={loading}>
            {loading ? 'Sending reset link...' : 'Send reset link'}
            <ArrowRight size={16} />
          </button>
        </form>

        <Link className="auth-forgot-password" to="/">
          <ArrowLeft size={15} /> Back to login
        </Link>
      </div>
    </div>
  );
}
