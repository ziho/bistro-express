import { CalendarPlus, ChevronRight, Clock3, MapPin } from 'lucide-react';
import {
  ANSWERS, answerLabel, blankEntry, FINISH_KEYS, FINISH_LABELS, finishValue, summarize,
  TASTING_KEYS, TASTING_LABELS, USAGE, usageLabel, YES_NO, type Answer, type JournalEntry,
} from '../../../shared/journal';
import { fullDateLabel, monthGrid, monthOf, shortDateLabel, WEEKDAY_HEADERS } from '../lib/calendar';

type Summary = ReturnType<typeof summarize>;

export function Totals({ summary }: { summary: Summary }) {
  const { count, minutes, timed, average } = summary;
  return (
    <div className="journal-totals">
      <dl>
        <div><dt>次数</dt><dd>{count}<small> 次</small></dd></div>
        <div><dt>总用时</dt><dd>{timed ? minutes : '—'}<small> 分钟</small></dd></div>
        <div><dt>平均每次</dt><dd>{average ?? '—'}<small> 分钟</small></dd></div>
      </dl>
      {timed < count && <p className="field-hint">有 {count - timed} 次未填用时，未计入总用时和平均值。</p>}
    </div>
  );
}

interface MonthProps {
  today: string;
  date: string;
  summary: Summary;
  entries: JournalEntry[];
  filter: string;
  select: (day: string) => void;
  edit: (entry: JournalEntry) => void;
}

export function MonthView({ today, date, summary, entries, filter, select, edit }: MonthProps) {
  const displayed = entries.filter(e => !filter || filter === e.date);
  const month = monthOf(date);
  return (
    <div className="journal-columns">
      <section className="journal-paper journal-month" aria-label="月历">
        <Totals summary={summary} />
        <div className="journal-calendar-scroll" role="group" aria-label="选择日期，可横向滚动" tabIndex={0}>
          <div className="journal-days">
            {WEEKDAY_HEADERS.map(d => <span key={d} className="journal-weekday">{d}</span>)}
            {monthGrid(month).flat().map((day, i) => {
              if (!day) return <span key={i} />;
              const n = summary.byDay.get(day) ?? 0;
              return (
                <button key={day} type="button" aria-label={`${fullDateLabel(day)}，${n} 次`}
                  disabled={day > today} aria-pressed={filter === day} aria-current={day === today ? 'date' : undefined}
                  onClick={() => select(day === filter ? '' : day)}>
                  <span>{Number(day.slice(-2))}</span>
                  {n > 0 && <small>{n}次</small>}
                </button>
              );
            })}
          </div>
        </div>
      </section>
      <section className="journal-list">
        <div className="journal-row">
          <h2>{filter ? shortDateLabel(filter, today) : '当月明细'}</h2>
          {filter ? <button type="button" className="journal-link" onClick={() => select('')}>查看整月</button>
            : summary.apronTotal !== null && <span className="field-hint">围裙已记 {summary.apronTotal} 个</span>}
        </div>
        {displayed.length ? (
          <ul className="journal-paper">
            {displayed.map(e => (
              <li key={e.id}>
                <button type="button" onClick={() => edit(e)}>
                  <span className="journal-entry">
                    <strong>{shortDateLabel(e.date, today)}{e.time && ' · ' + e.time}</strong>
                    <b>{e.count} 次</b>
                    {(e.minutes !== null || e.place) && <span className="journal-facts">
                      {e.minutes !== null && <span><Clock3 aria-hidden="true" />{e.count > 1 && '共 '}{e.minutes} 分钟</span>}
                      {e.place && <span><MapPin aria-hidden="true" />{e.place}</span>}
                    </span>}
                    <span className="journal-detail">
                      <span>帮手 · {usageLabel[e.helper]}{e.names.length ? `（${e.names.join('、')}）` : ''}</span>
                      <span>围裙 · {e.apronCount === undefined ? usageLabel[e.apron]
                        : (e.apron === 'some' ? '部分，' : '') + e.apronCount + ' 个'}</span>
                    </span>
                    <span className="journal-detail journal-answers">
                      {TASTING_KEYS.map(key => {
                        const value = e.tasting?.[key];
                        return value && <span key={key}>{TASTING_LABELS[key]} · {answerLabel[value]}</span>;
                      })}
                    </span>
                    <span className="journal-detail journal-answers">
                      {FINISH_KEYS.map(key => {
                        const value = finishValue(e.finishes, key);
                        return value === 'unknown' ? null : <span key={key}>{FINISH_LABELS[key]} · {answerLabel[value]}</span>;
                      })}
                    </span>
                  </span>
                  <ChevronRight aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <div className="journal-empty">
            <p>{filter ? '呢日仲未有记录。' : '呢个月仲未有记录。'}</p>
            <button className="btn btn-ghost btn-sm" onClick={() => edit(blankEntry(filter || date))}>
              <CalendarPlus aria-hidden="true" />{filter ? '记在这天' : '补记一次'}
            </button>
          </div>
        )}
      </section>
    </div>
  );
}

function Ranking({ items, unit, empty }: { items: [string, number][]; unit: string; empty: string }) {
  return (
    <dl className="journal-ranking">
      {items.map(([key, count]) => (
        <div key={key}><dt>{key || empty}</dt><dd>{count} {unit}</dd></div>
      ))}
    </dl>
  );
}

function AnswerTable<T extends Answer>({ title, options, rows }: {
  title: string;
  options: readonly T[];
  rows: { key: string; label: string; totals: Record<T, number> }[];
}) {
  const columns = options.filter(a => a === 'yes' || a === 'no' || rows.some(row => row.totals[a] > 0));
  return (
    <section className="journal-paper">
      <h2>{title}（条）</h2>
      <div className="journal-table-scroll" role="group" aria-label={`${title}表格，可横向滚动`} tabIndex={0}>
        <table className="journal-results" aria-label={title}>
          <thead><tr><th scope="col">项目</th>{columns.map(a => <th scope="col" key={a}>{answerLabel[a]}</th>)}</tr></thead>
          <tbody>{rows.map(({ key, label, totals }) => (
            <tr key={key}><th scope="row">{label}</th>{columns.map(a => <td key={a}>{totals[a]}</td>)}</tr>
          ))}</tbody>
        </table>
      </div>
    </section>
  );
}

interface YearProps {
  summary: Summary;
  today: string;
  year: string;
  showMonth: (date: string) => void;
}

export function YearView({ summary, today, year, showMonth }: YearProps) {
  const max = Math.max(1, ...summary.byMonth);
  return (
    <section aria-label="年度统计" className="journal-year">
      <div className="journal-paper">
        <Totals summary={summary} />
        <div className="journal-row"><h2>每月次数</h2><span className="field-hint">点月份看明细</span></div>
        <div className="journal-chart">
          {summary.byMonth.map((n, i) => {
            const date = `${year}-${String(i + 1).padStart(2, '0')}-01`;
            const future = date > today;
            return (
              <button type="button" key={i} aria-label={`${i + 1}月，${n} 次`} onClick={() => showMonth(date)} disabled={future}>
                <b>{future ? '—' : n}</b>
                <span style={{ height: `${100 * n / max}px` }} />
                <small>{i + 1}月</small>
              </button>
            );
          })}
        </div>
      </div>
      {!summary.count ? <p className="journal-empty">呢年仲未有记录。</p> : (
        <>
          <div className="journal-report">
            <section className="journal-paper">
              <h2>地点</h2>
              <Ranking items={summary.places} unit="次" empty="未填地点" />
            </section>
            {(['helper', 'apron'] as const).map(key => (
              <section key={key} className="journal-paper">
                <h2>{key === 'helper' ? '帮手' : '围裙'}</h2>
                <Ranking items={USAGE.filter(u => u === 'yes' || u === 'no' || summary[key][u] > 0)
                  .map(u => [usageLabel[u], summary[key][u]])} unit="条" empty="" />
                {key === 'helper' && summary.helpers.length > 0 && <>
                  <h3>帮手名字</h3>
                  <Ranking items={summary.helpers} unit="条" empty="未填名字" />
                </>}
                {key === 'apron' && <>
                  <dl className="journal-ranking journal-quantity">
                    <div><dt>已记总数</dt><dd>{summary.apronTotal === null ? '—' : summary.apronTotal + ' 个'}</dd></div>
                  </dl>
                  {summary.apronMissing > 0 && <p className="field-hint">{summary.apronMissing} 条未填数量，未计入总数。</p>}
                </>}
              </section>
            ))}
          </div>
          <div className="journal-tables">
            <AnswerTable title="试味记录" options={[...YES_NO, 'unknown'] as const} rows={summary.tasting} />
            <AnswerTable title="出餐记录" options={ANSWERS} rows={summary.finishes} />
          </div>
          <p className="field-hint">地点按次数统计，围裙数量按每条填写的个数相加。帮手、围裙使用情况、试味和出餐按记录条数统计。</p>
        </>
      )}
    </section>
  );
}
