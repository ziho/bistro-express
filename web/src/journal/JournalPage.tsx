import { ChevronLeft, ChevronRight, LockKeyhole, Plus } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { blankEntry, JOURNAL, summarize, type JournalEntry } from '../../../shared/journal';
import { useSession } from '../api/queries';
import { Loading } from '../components/Loading';
import { monthOf, monthTitle, moveByKey } from '../lib/calendar';
import { useToday } from '../lib/hooks';
import { EntryEditor } from './EntryEditor';
import { GreenPlush, useJournalStatus } from './JournalCover';
import { MonthView, YearView } from './JournalViews';
import { useJournal, type JournalWrite } from './useJournal';
import './journal.css';

function Gate({ busy, notice, unlock }: Pick<ReturnType<typeof useJournal>, 'busy' | 'notice' | 'unlock'>) {
  const status = useJournalStatus();
  const session = useSession();
  const passwordField = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const clear = () => {
      if (document.hidden && passwordField.current) passwordField.current.value = '';
    };
    document.addEventListener('visibilitychange', clear);
    return () => document.removeEventListener('visibilitychange', clear);
  }, []);

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const password = String(new FormData(form).get('password'));
    form.reset();
    void unlock(password);
  }

  return (
    <section className="journal-lock">
      <GreenPlush interactive />
      <h1>啊绿面壁</h1>
      {status.isPending ? <Loading /> : status.isError ? (
        <button type="button" className="btn" onClick={() => void status.refetch()}>加载失败，重新加载</button>
      ) : !status.data.configured ? (
        <div>
          <p className="muted">请先在内网后台设置共用口令。</p>
          {session.data?.admin
            ? <Link to="/admin/journal" className="btn btn-primary">设置口令</Link>
            : <button className="btn btn-ghost" onClick={() => void status.refetch()}>已设置，重新加载</button>}
        </div>
      ) : (
        <>
          <p className="muted">点一下啊绿，让它再转个身。</p>
          <form className="gate-form" onSubmit={submit}>
            <label className="field-label" htmlFor="journal-pass">共用口令</label>
            <input ref={passwordField} id="journal-pass" className="input" name="password" type="password" required maxLength={JOURNAL.maxPassword}
              autoComplete="off" disabled={busy}
              aria-describedby={notice ? 'journal-pass-error journal-pass-hint' : 'journal-pass-hint'} />
            {notice && <p id="journal-pass-error" className="field-error" role="alert">{notice}</p>}
            <button className="btn btn-primary" disabled={busy}>
              <LockKeyhole aria-hidden="true" />{busy ? '正在解锁…' : '解锁'}
            </button>
            <p id="journal-pass-hint" className="field-hint">离开此页即锁定，切到后台 1 分钟后锁定。</p>
          </form>
        </>
      )}
    </section>
  );
}

function Book({ entries, write, lock }: { entries: JournalEntry[]; write: JournalWrite; lock: () => void }) {
  const today = useToday();
  const [cursor, setCursor] = useState(today);
  const [filter, setFilter] = useState('');
  const [annual, setAnnual] = useState(false);
  const [editor, setEditor] = useState<JournalEntry | null>(null);
  const sorted = useMemo(() => [...entries].sort((a, b) =>
    b.date.localeCompare(a.date) || (b.time ?? '').localeCompare(a.time ?? '')), [entries]);
  const year = cursor.slice(0, 4);
  const prefix = annual ? year : cursor.slice(0, 7);
  const selected = sorted.filter(e => e.date.startsWith(prefix));
  const summary = summarize(selected);
  const current = today.startsWith(prefix);
  const defaultDay = filter || (current || annual ? today : cursor);
  function go(date: string) {
    setCursor(date > today ? today : date);
    setFilter('');
  }
  function openMonth(date: string) {
    go(date);
    setAnnual(false);
  }
  function done(date: string, removed: boolean) {
    setEditor(null);
    openMonth(date);
    if (filter && !removed) setFilter(date);
  }

  return (
    <>
      <header className="journal-heading">
        <div className="journal-title"><GreenPlush /><h1>啊绿面壁</h1></div>
        <div className="journal-actions">
          <button className="btn btn-ghost btn-sm" onClick={lock}><LockKeyhole aria-hidden="true" />锁定</button>
          <button className="btn btn-primary btn-sm" onClick={() => setEditor(blankEntry(defaultDay))}>
            <Plus aria-hidden="true" />记一次
          </button>
        </div>
      </header>
      <div className="journal-toolbar">
        <div className="journal-tabs" role="group" aria-label="查看方式">
          <button aria-pressed={!annual} onClick={() => setAnnual(false)}>月历</button>
          <button aria-pressed={annual} onClick={() => setAnnual(true)}>年度统计</button>
        </div>
        <div className="journal-period">
          <button className="icon-btn" disabled={annual ? year === '0001' : prefix === '0001-01'}
            aria-label={annual ? '上一年' : '上个月'} onClick={() => go(moveByKey(cursor, 'PageUp', annual))}>
            <ChevronLeft aria-hidden="true" />
          </button>
          <strong aria-live="polite">{annual ? year + '年' : monthTitle(monthOf(cursor))}</strong>
          <button className="icon-btn" aria-label={annual ? '下一年' : '下个月'} disabled={current}
            onClick={() => go(moveByKey(cursor, 'PageDown', annual))}><ChevronRight aria-hidden="true" /></button>
          {!current && <button type="button" className="journal-link" onClick={() => go(today)}>{annual ? '今年' : '本月'}</button>}
        </div>
      </div>
      {annual
        ? <YearView year={year} today={today} showMonth={openMonth} summary={summary} />
        : <MonthView today={today} date={current ? today : cursor} summary={summary} entries={selected}
          filter={filter} select={setFilter} edit={setEditor} />}
      {editor && <EntryEditor key={editor.id} initial={editor} entries={sorted} today={today} write={write}
        close={() => setEditor(null)} done={done} />}
    </>
  );
}

export default function JournalPage() {
  const { data, notice, busy, covered, unlock, lock, write, sync } = useJournal();
  return (
    <div className="journal" data-covered={covered || undefined}>
      {data ? <>
        {notice && <p className="field-error" role="alert">{notice} <button className="journal-link" onClick={() => void sync()}>重试</button></p>}
        <Book entries={data.entries} write={write} lock={() => lock()} />
      </> : <Gate busy={busy} notice={notice} unlock={unlock} />}
    </div>
  );
}
