export const JOURNAL = {
  pinLength: 8, minPassword: 10, maxPassword: 128, maxCount: 99, maxMinutes: 1440,
  maxPlace: 80, maxHelpers: 12, maxName: 40, maxAprons: 999,
  refreshMs: 20_000, backgroundMs: 60_000, leaseMs: 120_000,
} as const;

export const JOURNAL_PASSWORD_RULE = `${JOURNAL.pinLength} 位数字或 ${JOURNAL.minPassword} 到 ${JOURNAL.maxPassword} 个字符`;
export function isJournalPassword(value: string): boolean {
  if (value.length === JOURNAL.pinLength) return !/\D/.test(value);
  return value.trim().length >= JOURNAL.minPassword && value.length <= JOURNAL.maxPassword;
}

// New entries offer two choices. Older entries can still contain other values.
export const YES_NO = ['yes', 'no'] as const;
export const USAGE = [...YES_NO, 'some', 'unknown'] as const;
export type Usage = typeof USAGE[number];
export const usageLabel: Record<Usage, string> = {
  yes: '有', no: '没有', some: '部分', unknown: '未填',
};

export const TASTING_LABELS = { his: '男方试味', hers: '女方试味' } as const;
type TastingKey = keyof typeof TASTING_LABELS;
export const TASTING_KEYS = Object.keys(TASTING_LABELS) as TastingKey[];
export type Tasting = Partial<Record<TastingKey, typeof YES_NO[number]>>;

export const ANSWERS = ['yes', 'no', 'some', 'unsure', 'unknown'] as const;
export type Answer = typeof ANSWERS[number];
export const answerLabel: Record<Answer, string> = { ...usageLabel, unsure: '不确定' };
export const FINISH_LABELS = {
  his: '男方出餐', hers: '女方出餐',
} as const;
export type FinishKey = keyof typeof FINISH_LABELS;
export const FINISH_KEYS = Object.keys(FINISH_LABELS) as FinishKey[];
export type Finishes = Partial<Record<FinishKey, Answer>>;

export function finishOptions(multiple: boolean): Answer[] {
  return ANSWERS.filter(answer => answer !== 'unknown' && (multiple || answer !== 'some'));
}

export function finishValue(results: Finishes | undefined, key: FinishKey): Answer {
  return results?.[key] ?? 'unknown';
}

export interface JournalInput {
  date: string;
  count: number;
  time: string | null;
  minutes: number | null;
  place: string;
  helper: Usage;
  names: string[];
  apron: Usage;
  apronCount?: number;
  tasting?: Tasting;
  finishes?: Finishes;
}

export interface JournalEntry extends JournalInput {
  id: string;
  version: number;
}

// Defaults belong to a fresh form only. Never apply them when opening an existing entry.
export function blankEntry(date: string): JournalEntry {
  return {
    id: crypto.randomUUID(), version: 0, date, count: 1, time: null, minutes: null, place: '',
    helper: 'no', names: [], apron: 'yes', apronCount: 1,
    tasting: { his: 'yes', hers: 'yes' }, finishes: { his: 'yes', hers: 'yes' },
  };
}

export interface JournalSnapshot {
  revision: string;
  entries: JournalEntry[];
}

export const isUsed = (value: Usage) => value === 'yes' || value === 'some';

export function helperNames(text: string): string[] {
  return [...new Set(text.split(/[，,、]/).map(s => s.trim().replace(/\s+/g, ' ')).filter(Boolean))];
}

export function summarize(entries: readonly JournalInput[]) {
  let count = 0;
  let timed = 0;
  let minutes = 0;
  const byDay = new Map<string, number>();
  const byMonth = Array<number>(12).fill(0);
  const places = new Map<string, number>();
  const helpers = new Map<string, number>();
  const helper = { yes: 0, no: 0, some: 0, unknown: 0 };
  const apron = { ...helper };
  let apronTotal = 0;
  let apronMissing = 0;
  const tasting = TASTING_KEYS.map(key => ({
    key, label: TASTING_LABELS[key], totals: { yes: 0, no: 0, unknown: 0 },
  }));
  const finishes = FINISH_KEYS.map(key => ({
    key, label: FINISH_LABELS[key], totals: { yes: 0, no: 0, some: 0, unsure: 0, unknown: 0 },
  }));
  for (const e of entries) {
    count += e.count;
    if (e.minutes !== null) {
      timed += e.count;
      minutes += e.minutes;
    }
    byDay.set(e.date, (byDay.get(e.date) ?? 0) + e.count);
    const month = Number(e.date.slice(5, 7)) - 1;
    byMonth[month] = (byMonth[month] ?? 0) + e.count;
    places.set(e.place, (places.get(e.place) ?? 0) + e.count);
    // A partial answer cannot tell us how many times. These totals are in entries.
    helper[e.helper]++;
    apron[e.apron]++;
    // Each quantity covers the whole entry. Only an explicit "no" implies zero.
    if (e.apronCount !== undefined) apronTotal += e.apronCount;
    else if (e.apron !== 'no') apronMissing++;
    for (const { key, totals } of tasting) totals[e.tasting?.[key] ?? 'unknown']++;
    for (const { key, totals } of finishes) totals[finishValue(e.finishes, key)]++;
    if (isUsed(e.helper)) {
      for (const name of new Set(e.names.length ? e.names : [''])) {
        helpers.set(name, (helpers.get(name) ?? 0) + 1);
      }
    }
  }
  const rank = (map: Map<string, number>) => [...map].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh'));
  return {
    count, timed, minutes, average: timed ? Math.round(10 * minutes / timed) / 10 : null,
    byDay, byMonth, places: rank(places), helpers: rank(helpers), helper, apron, tasting, finishes,
    apronTotal: apronMissing === entries.length ? null : apronTotal, apronMissing,
  };
}
