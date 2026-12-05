'use client';
import { useEffect, useState } from 'react';
import { supabase } from '../../../lib/supabase';

export default function ResetPasswordPage() {
  const [password, setPassword] = useState('');
  const [done, setDone] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!supabase) { setError('Supabase is not configured yet.'); return; }
    setBusy(true); setError('');
    const { error } = await supabase.auth.updateUser({ password });
    setBusy(false);
    if (error) setError(error.message);
    else setDone(true);
  }

  return (
    <main style={{ maxWidth: 480, margin: '60px auto', padding: 20 }}>
      <h1 className="serif">Set a new password</h1>
      <p className="muted">You arrived here from the password-reset email sent by Supabase Auth.</p>
      {done ? (
        <p>Password updated. You can now sign in with your new password. <a href="/">Back to Nest Group</a></p>
      ) : (
        <form onSubmit={submit}>
          <label>New password</label>
          <input type="password" required minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} placeholder="At least 8 characters" />
          {error && <p style={{ color: '#b3261e' }}>{error}</p>}
          <p><button className="btn" disabled={busy}>{busy ? 'Saving…' : 'Save new password'}</button></p>
        </form>
      )}
    </main>
  );
}
