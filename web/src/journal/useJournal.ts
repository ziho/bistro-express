import { useCallback, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { JOURNAL, type JournalSnapshot } from '../../../shared/journal';
import { api, ApiError } from '../api/client';

function release(token: string) {
  if (token) void api('POST', '/journal/lock', { journalToken: token, keepalive: true }).catch(() => {});
}

export function useJournal() {
  const [data, setData] = useState<JournalSnapshot | null>(null);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [covered, setCovered] = useState(document.hidden);
  // Private data lives only in this route. A late response must never reopen a locked page.
  const state = useRef({ token: '', revision: '', generation: 0, writing: false, lastSeen: 0 });
  const discard = useCallback(() => {
    const s = state.current;
    s.generation++;
    release(s.token);
    s.token = s.revision = '';
    s.writing = false;
  }, []);
  const lock = useCallback((message = '') => {
    discard();
    setData(null);
    setBusy(false);
    setNotice(message);
  }, [discard]);

  const accept = useCallback((result: JournalSnapshot | null) => {
    const s = state.current;
    s.lastSeen = Date.now();
    setNotice('');
    if (result) {
      s.revision = result.revision;
      setData(result);
    }
  }, []);

  const sync = useCallback(async () => {
    const s = state.current;
    if (!s.token || !s.revision || s.writing || document.hidden) return;
    if (Date.now() - s.lastSeen >= JOURNAL.leaseMs) return lock('已锁定，请重新解锁。');
    const generation = ++s.generation;
    try {
      const result = await api<JournalSnapshot | null>('POST', '/journal/sync', {
        journalToken: s.token, json: { revision: s.revision },
      });
      if (generation === s.generation) accept(result);
    } catch (err) {
      if (generation !== s.generation) return;
      if (err instanceof ApiError && [401, 403].includes(err.status)) lock(err.message);
      else setNotice('同步失败，将在联网后重试。');
    }
  }, [accept, lock]);

  useEffect(() => {
    let hiddenAt = document.hidden ? Date.now() : 0;
    let timer = 0;
    const expire = () => lock('已锁定，请重新解锁。');
    function visibility() {
      clearTimeout(timer);
      if (document.hidden) {
        hiddenAt = hiddenAt || Date.now();
        flushSync(() => setCovered(true));
        const journalToken = state.current.token;
        if (journalToken) void api('POST', '/journal/pause', { journalToken, keepalive: true }).catch(() => {});
        timer = window.setTimeout(expire, JOURNAL.backgroundMs - (Date.now() - hiddenAt));
      } else {
        // Mobile browsers can freeze timers while in the background.
        const expired = hiddenAt && Date.now() - hiddenAt >= JOURNAL.backgroundMs;
        hiddenAt = 0;
        flushSync(() => {
          if (expired) expire();
          setCovered(false);
        });
        void sync();
      }
    }
    const leave = () => flushSync(() => lock());
    const refresh = window.setInterval(sync, JOURNAL.refreshMs);
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('pagehide', leave);
    window.addEventListener('online', sync);
    return () => {
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('pagehide', leave);
      window.removeEventListener('online', sync);
      clearInterval(refresh);
      clearTimeout(timer);
      discard();
    };
  }, [discard, lock, sync]);

  async function unlock(password: string) {
    const s = state.current;
    const generation = ++s.generation;
    setBusy(true);
    setNotice('');
    try {
      const { token } = await api<{ token: string }>('POST', '/journal/unlock', { json: { password } });
      if (generation !== s.generation) return release(token);
      s.token = token;
      s.lastSeen = Date.now();
      const result = await api<JournalSnapshot>('POST', '/journal/sync', { journalToken: token, json: {} });
      if (generation === s.generation) accept(result);
    } catch (err) {
      if (generation === s.generation) lock(err instanceof ApiError ? err.message : '解锁失败，请重试。');
    } finally {
      if (generation === s.generation) setBusy(false);
    }
  }

  async function write(action: 'save' | 'remove', json: unknown) {
    const s = state.current;
    if (!s.token || s.writing) return false;
    s.writing = true;
    const generation = ++s.generation;
    try {
      const result = await api<JournalSnapshot>('POST', '/journal/' + action, { journalToken: s.token, json });
      if (generation !== s.generation) return false;
      accept(result);
      return true;
    } catch (err) {
      if (generation !== s.generation) return false;
      if (err instanceof ApiError && [401, 403].includes(err.status)) {
        lock(err.message);
        return false;
      }
      if (err instanceof ApiError && err.status === 409) {
        s.writing = false;
        void sync();
      }
      throw err;
    } finally {
      if (generation === s.generation) s.writing = false;
    }
  }

  return { data, notice, busy, covered, unlock, lock, write, sync };
}

export type JournalWrite = ReturnType<typeof useJournal>['write'];
