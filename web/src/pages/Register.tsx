import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../AuthContext';
import { ErrorNote } from '../components/UI';
import type { Role } from '../types';

export default function Register() {
  const { register } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<Role>(params.get('role') === 'vendor' ? 'vendor' : 'customer');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const user = await register({ name, email, password, role });
      navigate(user.role === 'vendor' ? '/dashboard' : '/');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth-wrap">
      <form className="panel auth-card" onSubmit={submit}>
        <span className="eyebrow">Join Bazaario</span>
        <h1>Create an account</h1>
        {error && <ErrorNote message={error} />}

        <div className="role-picker" role="radiogroup" aria-label="Account type">
          <button
            type="button"
            className={role === 'customer' ? 'active' : ''}
            onClick={() => setRole('customer')}
          >
            <strong>I'm shopping</strong>
            <span>Buy from independent shops</span>
          </button>
          <button type="button" className={role === 'vendor' ? 'active' : ''} onClick={() => setRole('vendor')}>
            <strong>I'm selling</strong>
            <span>Open a shop and list products</span>
          </button>
        </div>

        <label>
          Name
          <input value={name} onChange={(e) => setName(e.target.value)} required autoComplete="name" />
        </label>
        <label>
          Email
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email" />
        </label>
        <label>
          Password
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            minLength={8}
            autoComplete="new-password"
          />
          <small className="muted">At least 8 characters.</small>
        </label>
        <button className="btn btn-primary" disabled={busy}>
          {busy ? 'Creating account…' : role === 'vendor' ? 'Create shop account' : 'Create account'}
        </button>
        <p className="muted small">
          Already registered? <Link to="/login">Sign in</Link>
        </p>
        {role === 'vendor' && (
          <p className="muted small">New shops start as pending until an admin approves them.</p>
        )}
      </form>
    </div>
  );
}
