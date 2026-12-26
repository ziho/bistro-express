import { Minus, Plus, Trash2 } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import {
  answerLabel, FINISH_KEYS, FINISH_LABELS, finishOptions, finishValue, helperNames, isUsed, JOURNAL,
  TASTING_KEYS, TASTING_LABELS, YES_NO, type Answer, type Finishes, type FinishKey, type JournalEntry, type Tasting,
} from '../../../shared/journal';
import { ApiError } from '../api/client';
import { Sheet } from '../components/Sheet';
import { viewerTimeZone } from '../lib/drafts';
import type { JournalWrite } from './useJournal';

function ChoiceField<T extends Answer>({ label, options, value, change }: {
  label: string;
  options: readonly T[];
  value: Answer | undefined;
  change: (value: T) => void;
}) {
  return (
    <fieldset className="field">
      <legend className="field-label">{label}</legend>
      <div className="journal-options" style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}>
        {options.map(option => (
          <label key={option} className="segmented-option">
            <input type="radio" name={label} value={option} checked={value === option} onChange={() => change(option)} />
            <span>{answerLabel[option]}</span>
          </label>
        ))}
      </div>
      {!options.some(option => option === value) && (
        <p className="field-hint">{value === 'some' ? '原记录为「部分」' : '原记录为空'}，不选则保留。</p>
      )}
    </fieldset>
  );
}

function Counter({ id, unit, value, max, change, required = true }: {
  id: string;
  unit: string;
  value: string;
  max: number;
  change: (value: string) => void;
  required?: boolean;
}) {
  const n = Number(value);
  const step = (delta: number) => change(String(Math.max(1, Math.min(max, Math.trunc(n) + delta))));
  return (
    <div className="journal-counter">
      <button type="button" className="icon-btn" aria-label={'减少' + unit} disabled={n <= 1}
        onClick={() => step(-1)}><Minus aria-hidden="true" /></button>
      <input id={id} type="number" inputMode="numeric" min={1} max={max} required={required}
        placeholder={required ? undefined : '选填'} value={value} onChange={e => change(e.target.value)} />
      <button type="button" className="icon-btn" aria-label={'增加' + unit} disabled={n >= max}
        onClick={() => step(1)}><Plus aria-hidden="true" /></button>
    </div>
  );
}

interface Props {
  initial: JournalEntry;
  today: string;
  entries: JournalEntry[];
  write: JournalWrite;
  close: () => void;
  done: (date: string, removed: boolean) => void;
}

export function EntryEditor({ initial, today, entries, write, close, done }: Props) {
  const [count, setCount] = useState(String(initial.count));
  const [helper, setHelper] = useState(initial.helper);
  const [apron, setApron] = useState(initial.apron);
  const [apronCount, setApronCount] = useState(String(initial.apronCount ?? ''));
  const [tasting, setTasting] = useState<Tasting>(initial.tasting ?? {});
  const [finishes, setFinishes] = useState<Finishes>(initial.finishes ?? {});
  const [names, setNames] = useState(initial.names.join('、'));
  const [place, setPlace] = useState(initial.place);
  const [removing, setRemoving] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const edit = initial.version > 0;
  const places = [...new Set(entries.map(e => e.place).filter(Boolean))].slice(0, 4);
  const helpers = [...new Set(entries.flatMap(e => e.names))].slice(0, 5);
  const chosen = helperNames(names);
  const stale = edit && entries.find(e => e.id === initial.id)?.version !== initial.version;
  const multiple = Number(count) > 1;
  const partial = FINISH_KEYS.filter(key => finishes[key] === 'some').map(key => FINISH_LABELS[key]);

  function finishField(key: FinishKey) {
    const value = finishValue(finishes, key);
    return (
      <ChoiceField label={FINISH_LABELS[key]} options={finishOptions(multiple || value === 'some')} value={value}
        change={option => { setError(''); setFinishes(prev => ({ ...prev, [key]: option })); }} />
    );
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || stale) return;
    const fields = new FormData(event.currentTarget);
    const date = String(fields.get('date'));
    const list = helper === 'yes' ? chosen : helper === 'some' ? initial.names : [];
    if (!removing && !multiple && partial.length) {
      setError(`单次不能选「部分」，请重新选择${partial.join('、')}。`);
      return;
    }
    if (!removing && (list.length > JOURNAL.maxHelpers || list.some(name => name.length > JOURNAL.maxName))) {
      setError(`最多填 ${JOURNAL.maxHelpers} 个帮手，每个名字不超过 ${JOURNAL.maxName} 个字。`);
      return;
    }
    const entry: JournalEntry = {
      ...initial, date, count: Number(count), time: String(fields.get('time') || '') || null,
      minutes: fields.get('minutes') ? Number(fields.get('minutes')) : null,
      helper, apron, place: place.trim(), names: list,
      apronCount: apron === 'no' ? 0 : apronCount ? Number(apronCount) : undefined,
      tasting: Object.keys(tasting).length ? tasting : undefined,
      finishes: Object.keys(finishes).length ? finishes : undefined,
    };
    setBusy(true);
    setError('');
    try {
      const saved = removing
        ? await write('remove', { id: initial.id, version: initial.version })
        : await write('save', { entry, zone: viewerTimeZone() });
      if (saved) done(removing ? initial.date : date, removing);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '操作未完成，请稍后重试。');
    } finally {
      setBusy(false);
    }
  }

  const cancel = () => {
    if (busy) return;
    setError('');
    if (removing) setRemoving(false);
    else close();
  };
  return (
    <Sheet open onClose={cancel} variant="drawer" title={removing ? '删除记录' : edit ? '修改记录' : '记一次'}
      footer={
        <>
          {(error || stale) && <p className="field-error" role="alert">{stale ? '这条记录已更改或删除，请关闭后查看最新内容。' : error}</p>}
          {!removing && edit && (
            <button className="icon-btn journal-delete" aria-label="删除记录" disabled={busy || stale}
              onClick={() => { setError(''); setRemoving(true); }}>
              <Trash2 aria-hidden="true" />
            </button>
          )}
          <button className="btn" onClick={cancel} disabled={busy}>取消</button>
          <button className={removing ? 'btn btn-danger-solid' : 'btn btn-primary'} type="submit" form="journal-entry"
            disabled={busy || stale} formNoValidate={removing}>
            {busy ? '处理中…' : removing ? '确认删除' : edit ? '保存修改' : '保存'}
          </button>
        </>
      }>
      {removing && <p>确定删除 {initial.date} 的这条记录（{initial.count} 次）吗？两台设备都会同步删除，无法撤销。</p>}
      <form id="journal-entry" autoComplete="off" onSubmit={submit} hidden={removing}>
        <div className="journal-pair">
          <label className="field">
            <span className="field-label">日期</span>
            <input className="input" name="date" type="date" required min="0001-01-01" max={today} defaultValue={initial.date} />
          </label>
          <div className="field">
            <label htmlFor="journal-count" className="field-label">次数</label>
            <Counter id="journal-count" unit="一次" value={count} max={JOURNAL.maxCount} change={setCount} />
          </div>
        </div>
        <div className="journal-optional">时间和地点选填{multiple && ' · 合记时填总用时'}</div>
        <div className="journal-pair">
          <label className="field">
            <span className="field-label">开火时间</span>
            <input className="input" name="time" type="time" defaultValue={initial.time ?? ''} />
          </label>
          <label className="field">
            <span className="field-label">{Number(count) > 1 ? '总用时' : '用时'}（分钟）</span>
            <input className="input" type="number" name="minutes" min={1} max={JOURNAL.maxMinutes} inputMode="numeric"
              placeholder="选填" defaultValue={initial.minutes ?? ''} />
          </label>
        </div>
        <label className="field">
          <span className="field-label">地点</span>
          <input className="input" type="text" value={place} onChange={e => setPlace(e.target.value)}
            placeholder="填个简称就行" maxLength={JOURNAL.maxPlace} spellCheck={false} />
        </label>
        {places.length > 0 && <div className="journal-picks">
          {places.map(p => <button type="button" key={p} aria-pressed={p === place} onClick={() => setPlace(p === place ? '' : p)}>{p}</button>)}
        </div>}
        <div className="journal-pair">
          <ChoiceField label="帮手" options={YES_NO} value={helper} change={value => {
            setError('');
            setHelper(value);
            if (value === 'no') setNames('');
          }} />
          <ChoiceField label="围裙" options={YES_NO} value={apron} change={value => {
            setApron(value);
            setApronCount(value === 'no' ? '0' : Number(apronCount) > 0 ? apronCount : '1');
          }} />
        </div>
        {isUsed(apron) && (
          <div className="field journal-pair journal-apron-count">
            <div>
              <label className="field-label" htmlFor="journal-aprons">围裙数量（个）</label>
              {multiple && <p className="field-hint">合记填总数</p>}
            </div>
            <Counter id="journal-aprons" unit="一个围裙" value={apronCount} max={JOURNAL.maxAprons} change={setApronCount}
              required={!edit || initial.apronCount !== undefined || !isUsed(initial.apron)} />
          </div>
        )}
        {helper === 'yes' && <>
          <label className="field">
            <span className="field-label">帮手名字</span>
            <input type="text" className="input" value={names} placeholder="多个名字用顿号隔开" spellCheck={false}
              onChange={e => setNames(e.target.value)} maxLength={JOURNAL.maxHelpers * (JOURNAL.maxName + 1)} />
          </label>
          {helpers.length > 0 && <div className="journal-picks">
            {helpers.map(name => <button key={name} type="button" aria-pressed={chosen.includes(name)}
              onClick={() => setNames((chosen.includes(name) ? chosen.filter(n => n !== name) : [...chosen, name]).join('、'))}>
              {name}
            </button>)}
          </div>}
        </>}
        <div className="journal-pair">
          {TASTING_KEYS.map(key => (
            <ChoiceField key={key} label={TASTING_LABELS[key]} options={YES_NO} value={tasting[key]}
              change={value => setTasting(prev => ({ ...prev, [key]: value }))} />
          ))}
        </div>
        {finishField('his')}
        {finishField('hers')}
      </form>
    </Sheet>
  );
}
