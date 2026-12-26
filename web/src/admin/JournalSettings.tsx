import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { JOURNAL, JOURNAL_PASSWORD_RULE, isJournalPassword } from '../../../shared/journal';
import { api, ApiError } from '../api/client';
import { Loading } from '../components/Loading';
import { useJournalStatus } from '../journal/JournalCover';

export function JournalSettings() {
  const status = useJournalStatus();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  if (status.isPending) return <Loading />;
  if (status.isError) return <button className="btn" onClick={() => void status.refetch()}>加载失败，重新加载</button>;
  const ready = status.data.configured;
  const action = ready ? '更改口令' : '设置口令';

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const values = new FormData(form);
    const password = String(values.get('password'));
    if (!isJournalPassword(password)) return setError(`新口令应为 ${JOURNAL_PASSWORD_RULE}。`);
    if (password !== values.get('repeat')) return setError('两次输入的口令不一致。');
    setBusy(true);
    setError('');
    try {
      await api('POST', '/admin/journal/password', { json: { password, current: ready ? values.get('current') : undefined } });
      form.reset();
      setDone(true);
      await status.refetch();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '未能保存，请稍后重试。');
      if (err instanceof ApiError && err.status === 409) void status.refetch();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="admin-page" style={{ maxWidth: 520, marginInline: 'auto' }}>
      <h1>啊绿面壁</h1>
      {done ? (
        <p role="status">共用口令已保存。请在前台输入新口令。</p>
      ) : (
        <form key={action} onSubmit={submit}>
          <p className="muted">请设置两人共用的独立口令，建议使用容易记住的长短语。忘记口令将无法恢复以前的记录。</p>
          {ready && (
            <label className="field"><span className="field-label">当前口令</span>
              <input className="input" name="current" type="password" autoComplete="current-password" required maxLength={JOURNAL.maxPassword} />
            </label>
          )}
          <label className="field"><span className="field-label">新口令（{JOURNAL_PASSWORD_RULE}）</span>
            <input className="input" name="password" type="password" autoComplete="new-password" required minLength={JOURNAL.pinLength} maxLength={JOURNAL.maxPassword} />
          </label>
          <label className="field"><span className="field-label">确认新口令</span>
            <input className="input" name="repeat" type="password" autoComplete="new-password" required maxLength={JOURNAL.maxPassword} />
          </label>
          {error && <p className="field-error" role="alert">{error}</p>}
          {ready && <p className="field-hint">更改后，所有设备都需要重新解锁。未保存的修改会丢失。</p>}
          <div className="stack-actions">
            <button className="btn btn-primary" disabled={busy}>{busy ? '正在保存…' : action}</button>
          </div>
        </form>
      )}
      {(ready || done) && <div className="stack-actions"><Link to="/journal" className="btn">前往啊绿面壁</Link></div>}
    </div>
  );
}
