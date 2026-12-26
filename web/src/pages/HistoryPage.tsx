import { Search, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { addDays, formatDateLabel, isPastDate } from '../../../shared/time';
import type { Plan } from '../../../shared/types';
import { OUTING_LABEL, outingKind, type OutingKind } from '../../../shared/venue';
import { usePlans } from '../api/queries';
import { EmptyPlate } from '../components/Illustrations';
import { Loading } from '../components/Loading';
import { PlanCard } from '../components/PlanCard';
import { useToday } from '../lib/hooks';
import { planDisplay, planItemsText } from '../lib/planView';
import '../styles/history-detail.css';

const MODES: { key: OutingKind | 'all'; label: string }[] = [
  { key: 'all', label: '全部' },
  { key: 'home', label: OUTING_LABEL.home },
  { key: 'restaurant', label: OUTING_LABEL.restaurant },
  { key: 'treat', label: OUTING_LABEL.treat },
];

function groupByMonth(plans: Plan[]): [string, Plan[]][] {
  const map = new Map<string, Plan[]>();
  for (const p of plans) {
    const [y, m] = planDisplay(p).date.split('-');
    const label = `${y}年${Number(m)}月`;
    map.set(label, [...(map.get(label) ?? []), p]);
  }
  return [...map.entries()];
}

export function HistoryPage() {
  const today = useToday();
  const plans = usePlans({ to: addDays(today, 2) });
  const [query, setQuery] = useState('');
  const [mode, setMode] = useState<OutingKind | 'all'>('all');
  const past = useMemo(
    () =>
      (plans.data ?? [])
        .filter((p) => isPastDate(p.date, p.timeZone))
        .sort((a, b) => {
          const va = planDisplay(a);
          const vb = planDisplay(b);
          return `${vb.date} ${vb.time ?? ''}`.localeCompare(`${va.date} ${va.time ?? ''}`);
        }),
    [plans.data],
  );
  const visible = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase('zh-CN');
    return past.filter((p) => {
      if (mode !== 'all' && outingKind(p) !== mode) return false;
      if (!needle) return true;
      const date = planDisplay(p).date;
      const text = [p.mealLabel, planItemsText(p), p.note, date, formatDateLabel(date), OUTING_LABEL[outingKind(p)]].join(' ');
      return text.toLocaleLowerCase('zh-CN').includes(needle);
    });
  }, [past, query, mode]);

  return (
    <div className="history">
      <div className="history-page-head">
        <h1>之前的安排</h1>
        <p className="muted">睇返之前嘅安排，想再食就撳「再来一顿」。</p>
      </div>
      {plans.isPending ? (
        <Loading />
      ) : plans.isError ? (
        <p className="error-text">加载失败：{plans.error.message}</p>
      ) : past.length === 0 ? (
        <div className="empty-state">
          <EmptyPlate className="empty-art" />
          <p>仲未有之前嘅安排。</p>
        </div>
      ) : (
        <>
          <div className="history-controls">
            <div className="search-box">
              <Search aria-hidden="true" />
              <label htmlFor="history-search" className="sr-only">搜索过去的安排</label>
              <input id="history-search" className="input" type="search" placeholder="搜索菜名、店铺或日期" value={query} onChange={(e) => setQuery(e.target.value)} enterKeyHint="search" />
              {query && <button type="button" className="icon-btn" aria-label="清除搜索" onClick={() => setQuery('')}><X aria-hidden="true" /></button>}
            </div>
            <div className="history-mode-filter" role="group" aria-label="按用餐方式筛选">
              {MODES.map((option) => (
                <button key={option.key} type="button" className="chip" aria-pressed={mode === option.key} onClick={() => setMode(option.key)}>
                  {option.label}
                </button>
              ))}
            </div>
            <p className="muted small history-result-count" role="status">找到 {visible.length} 次安排</p>
          </div>
          {visible.length === 0 ? (
            <div className="empty-state history-filter-empty">
              <p>没有找到符合条件的安排。</p>
              <button type="button" className="btn btn-ghost" onClick={() => { setQuery(''); setMode('all'); }}>清除筛选</button>
            </div>
          ) : groupByMonth(visible).map(([month, list]) => (
            <section key={month} className="history-month" aria-label={month}>
              <h2 className="section-title">{month}</h2>
              <ul className="plan-list">
                {list.map((p) => (
                  <li key={p.id}>
                    <PlanCard plan={p} showDate fromHistory />
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </>
      )}
    </div>
  );
}
