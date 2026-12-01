import { useEffect, useState, type FormEvent } from 'react';
import { Check, Copy, Eye, EyeOff, KeyRound, Link2, LockOpen, Mail, RefreshCw, ShieldAlert } from 'lucide-react';
import { PASSWORD_MIN } from '@/features/auth/schemas';

interface LearnerSecurityState {
  id: string;
  email: string;
  isLocked: boolean;
  lockedUntil: string | null;
  failedCount: number;
  hasCredentialPassword: boolean;
}

interface LearnerSecurityPanelProps {
  userId: string;
  onFeedback: (message: string) => void;
}

function generateStrongPassword(length = 14): string {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnopqrstuvwxyz';
  const digits = '23456789';
  const symbols = '!@#$%&*?';
  const all = upper + lower + digits + symbols;
  const random = new Uint32Array(length);
  crypto.getRandomValues(random);
  const required = [
    upper[random[0]! % upper.length]!,
    lower[random[1]! % lower.length]!,
    digits[random[2]! % digits.length]!,
    symbols[random[3]! % symbols.length]!,
  ];
  for (let i = 4; i < length; i += 1) {
    required.push(all[random[i]! % all.length]!);
  }
  for (let i = required.length - 1; i > 0; i -= 1) {
    const j = random[i]! % (i + 1);
    [required[i], required[j]] = [required[j]!, required[i]!];
  }
  return required.join('');
}

async function adminRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
    ...init,
  });
  const payload = (await response.json().catch(() => ({}))) as { error?: { message?: string } } & T;
  if (!response.ok) {
    throw new Error(payload?.error?.message || 'Request failed. Please try again.');
  }
  return payload;
}

export function LearnerSecurityPanel({ userId, onFeedback }: LearnerSecurityPanelProps) {
  const [security, setSecurity] = useState<LearnerSecurityState | null>(null);
  const [loading, setLoading] = useState(true);
  const [newPassword, setNewPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [savingPassword, setSavingPassword] = useState(false);
  const [unlocking, setUnlocking] = useState(false);
  const [generatingLink, setGeneratingLink] = useState(false);
  const [resetUrl, setResetUrl] = useState('');
  const [copiedField, setCopiedField] = useState<'password' | 'link' | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    setLoading(true);
    setNewPassword('');
    setResetUrl('');
    setError('');
    setCopiedField(null);

    adminRequest<LearnerSecurityState>(`/api/admin/users/${encodeURIComponent(userId)}/security`)
      .then((data) => {
        if (active) setSecurity(data);
      })
      .catch((err: unknown) => {
        if (active) setError(err instanceof Error ? err.message : 'Could not load account security status.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [userId]);

  async function copyValue(value: string, field: 'password' | 'link') {
    if (!value) return;
    await navigator.clipboard.writeText(value);
    setCopiedField(field);
    window.setTimeout(() => setCopiedField((current) => (current === field ? null : current)), 2000);
  }

  async function handleSetPassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = newPassword;
    if (trimmed.length < PASSWORD_MIN) {
      setError(`Password must be at least ${PASSWORD_MIN} characters.`);
      return;
    }
    setError('');
    setSavingPassword(true);
    try {
      await adminRequest(`/api/admin/users/${encodeURIComponent(userId)}/password`, {
        method: 'POST',
        body: JSON.stringify({ newPassword: trimmed }),
      });
      setSecurity((prev) => (prev ? { ...prev, isLocked: false, lockedUntil: null, failedCount: 0, hasCredentialPassword: true } : prev));
      onFeedback('Learner password updated. Active sessions were signed out and any lockout was cleared.');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not update password.');
    } finally {
      setSavingPassword(false);
    }
  }

  async function handleResetLink(sendEmail: boolean) {
    setError('');
    setGeneratingLink(true);
    try {
      const data = await adminRequest<{ url: string; emailed: boolean; mailError?: string | null }>(
        `/api/admin/users/${encodeURIComponent(userId)}/reset-link`,
        {
          method: 'POST',
          body: JSON.stringify({ sendEmail }),
        },
      );
      setResetUrl(data.url);
      if (sendEmail && data.mailError) {
        setError(`${data.mailError} You can still copy the generated 1-hour link below.`);
      } else {
        onFeedback(
          data.emailed
            ? 'One-time reset link e-mailed to the learner (valid for 1 hour).'
            : 'One-time reset link generated (valid for 1 hour). Copy and send it to the learner.',
        );
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not generate reset link.');
    } finally {
      setGeneratingLink(false);
    }
  }

  async function handleUnlock() {
    setError('');
    setUnlocking(true);
    try {
      await adminRequest(`/api/admin/users/${encodeURIComponent(userId)}/unlock`, { method: 'POST' });
      setSecurity((prev) => (prev ? { ...prev, isLocked: false, lockedUntil: null, failedCount: 0 } : prev));
      onFeedback('Account lockout cleared. The learner can sign in again.');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not unlock account.');
    } finally {
      setUnlocking(false);
    }
  }

  return (
    <div className="learner-security-box" data-testid="learner-security-panel">
      <div className="grant-list-title">
        <h4>
          <KeyRound size={14} style={{ verticalAlign: '-2px', marginRight: 6 }} />
          Account security &amp; password
        </h4>
        <span>
          {loading
            ? 'Checking status…'
            : security?.hasCredentialPassword
              ? 'Password login enabled'
              : 'No password set yet'}
        </span>
      </div>

      {error && <div className="access-error" role="alert">{error}</div>}

      {security?.isLocked && (
        <div className="security-lockout-banner" role="status">
          <div>
            <ShieldAlert size={16} />
            <span>
              Account temporarily locked after {security.failedCount} failed sign-in attempts.
            </span>
          </div>
          <button
            type="button"
            className="btn btn-outline btn-compact"
            onClick={() => void handleUnlock()}
            disabled={unlocking}
          >
            <LockOpen size={14} /> {unlocking ? 'Unlocking…' : 'Unlock account'}
          </button>
        </div>
      )}

      <form className="security-password-form" onSubmit={(e) => void handleSetPassword(e)}>
        <label htmlFor="admin-learner-password">Set new password directly</label>
        <div className="security-password-row">
          <div className="security-input-wrap">
            <input
              id="admin-learner-password"
              type={showPassword ? 'text' : 'password'}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder={`At least ${PASSWORD_MIN} characters`}
              minLength={PASSWORD_MIN}
              maxLength={128}
              autoComplete="new-password"
              data-testid="input-admin-new-password"
            />
            <button
              type="button"
              className="icon-action"
              onClick={() => setShowPassword((v) => !v)}
              aria-label={showPassword ? 'Hide password' : 'Show password'}
              title={showPassword ? 'Hide password' : 'Show password'}
            >
              {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
            </button>
          </div>

          <button
            type="button"
            className="btn btn-outline btn-compact"
            onClick={() => {
              setNewPassword(generateStrongPassword());
              setShowPassword(true);
            }}
            title="Generate strong password"
          >
            <RefreshCw size={14} /> Generate
          </button>

          {newPassword && (
            <button
              type="button"
              className="btn btn-outline btn-compact"
              onClick={() => void copyValue(newPassword, 'password')}
              title="Copy password"
            >
              {copiedField === 'password' ? <Check size={14} /> : <Copy size={14} />}
              {copiedField === 'password' ? 'Copied' : 'Copy'}
            </button>
          )}

          <button
            type="submit"
            className="btn btn-primary btn-compact"
            disabled={savingPassword || newPassword.length < PASSWORD_MIN}
            data-testid="button-admin-save-password"
          >
            {savingPassword ? 'Updating…' : 'Save password'}
          </button>
        </div>
      </form>

      <div className="security-reset-link-area">
        <div className="security-reset-actions">
          <span>Or let the learner choose their own password (1-hour one-time link):</span>
          <div>
            <button
              type="button"
              className="btn btn-outline btn-compact"
              onClick={() => void handleResetLink(false)}
              disabled={generatingLink}
              data-testid="button-admin-create-reset-link"
            >
              <Link2 size={14} /> {generatingLink ? 'Working…' : 'Generate reset link'}
            </button>
            <button
              type="button"
              className="btn btn-outline btn-compact"
              onClick={() => void handleResetLink(true)}
              disabled={generatingLink}
              data-testid="button-admin-email-reset-link"
            >
              <Mail size={14} /> Email reset link
            </button>
          </div>
        </div>

        {resetUrl && (
          <div className="security-link-result">
            <input type="text" readOnly value={resetUrl} aria-label="One-time password reset link" onFocus={(e) => e.currentTarget.select()} />
            <button
              type="button"
              className="btn btn-outline btn-compact"
              onClick={() => void copyValue(resetUrl, 'link')}
            >
              {copiedField === 'link' ? <Check size={14} /> : <Copy size={14} />}
              {copiedField === 'link' ? 'Copied link' : 'Copy link'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
