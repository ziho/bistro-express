import { randomToken } from '../server/lib/crypto.js';
import { randomInt, randomUUID } from 'node:crypto';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { blankEntry, finishOptions, helperNames, JOURNAL, summarize, YES_NO, type JournalEntry } from '../shared/journal.js';
import { createTestEnv, type Client, type TestEnv } from './helpers.js';

const api = '/bistro/api';
const root = api + '/journal';
const setup = api + '/admin/journal/password';
const password = randomToken();
const entry = (changes: Partial<JournalEntry> = {}): JournalEntry => ({
  id: randomUUID(), version: 0, date: '2030-01-14', count: 2, time: '23:39', minutes: 40,
  place: '测试厨房甲', helper: 'some', names: ['测试帮手甲'], apron: 'yes', ...changes,
});
const save = (e: JournalEntry) => ({ entry: e, zone: 'Asia/Shanghai' });
let env: TestEnv;
let guest: Client;
let admin: Client;
beforeEach(async () => {
  env = await createTestEnv();
  guest = await env.guest();
  admin = await env.admin();
});
afterEach(() => env.cleanup());

async function configure() {
  expect((await admin.post(setup, { password })).status).toBe(200);
}
async function unlock(client = guest, pass = password) {
  const result = await client.post(root + '/unlock', { password: pass });
  expect(result.status).toBe(200);
  expect(result.headers.get('cache-control')).toContain('no-store');
  return { headers: { authorization: 'Bearer ' + result.body.data.token } };
}

it('only initializes privately, and requires a separate scoped lease even on the private listener', async () => {
  const anon = env.publicClient();
  expect((await anon.get(root + '/status')).status).toBe(401);
  expect((await anon.post(root + '/unlock', { password })).status).toBe(401);
  expect((await guest.post(setup, { password })).status).toBe(404);
  expect((await guest.post(root + '/unlock', { password })).status).toBe(409);
  expect((await admin.post(setup, { password: 'short' })).status).toBe(400);
  expect((await admin.post(setup, { password }, { origin: null })).status).toBe(403);
  await configure();
  expect((await admin.post(setup, { password })).status).toBe(409);
  expect((await guest.get(root + '/status')).body.data).toEqual({ configured: true });
  for (const client of [admin, guest]) {
    expect((await client.post(root + '/sync')).status).toBe(403);
    expect((await client.post(root + '/save', save(entry()))).status).toBe(403);
    expect((await client.post(root + '/remove', { id: randomUUID(), version: 1 })).status).toBe(403);
  }
  const auth = await unlock();
  expect((await (await env.guest()).post(root + '/sync', {}, auth)).status).toBe(403);
  expect((await admin.post(root + '/sync', {}, auth)).status).toBe(403);
  expect((await guest.post(root + '/save', save(entry()), { ...auth, origin: null })).status).toBe(403);
  await guest.post(root + '/lock', {}, auth);
  expect((await guest.post(root + '/sync', {}, auth)).status).toBe(403);
  const auth2 = await unlock();
  env.advance(JOURNAL.leaseMs);
  expect((await guest.post(root + '/sync', {}, auth2)).status).toBe(403);
  const auth3 = await unlock();
  await guest.post(api + '/auth/logout');
  expect((await guest.post(root + '/sync', {}, auth3)).status).toBe(401);
});

it('allows exactly eight digits as the only short journal password and preserves leading zeros', async () => {
  const pin = '0' + randomInt(1_000_000, 10_000_000);
  for (const invalid of [pin.slice(1), pin + '0', 'x' + pin.slice(1), pin + '  ', 'a'.repeat(129)]) {
    expect((await admin.post(setup, { password: invalid })).status).toBe(400);
  }
  expect((await guest.post(setup, { password: pin })).status).toBe(404);
  expect((await admin.post(setup, { password: pin })).status).toBe(200);
  expect((await guest.post(root + '/unlock', { password: pin.slice(1) })).status).toBe(403);
  const auth = await unlock(guest, pin);
  expect((await guest.post(root + '/sync', {}, auth)).status).toBe(200);
  const long = password.slice(0, JOURNAL.minPassword);
  expect((await admin.post(setup, { current: pin, password: long })).status).toBe(200);
  expect((await guest.post(root + '/sync', {}, auth)).status).toBe(403);
  expect((await admin.post(setup, { current: long, password: pin })).status).toBe(200);
  await unlock(admin, pin);
});

it('shortens the server lease in the background, even if a suspended phone cannot send a lock request', async () => {
  await configure();
  const auth = await unlock();
  await guest.post(root + '/pause', {}, auth);
  env.advance(JOURNAL.backgroundMs - 500);
  expect((await guest.post(root + '/sync', {}, auth)).status).toBe(200);
  env.advance(1000);
  expect((await guest.post(root + '/sync', {}, auth)).status).toBe(200);
  await guest.post(root + '/pause', {}, auth);
  env.advance(JOURNAL.backgroundMs);
  expect((await guest.post(root + '/sync', {}, auth)).status).toBe(403);
});

it('keeps entries out of meal data, notification delivery, idempotency and plaintext SQLite columns', async () => {
  await configure();
  const auth = await unlock();
  const first = entry();
  const result = await guest.post(root + '/save', save(first), auth);
  expect(result.status, result.text).toBe(200);
  expect(result.body.data.entries).toEqual([{ ...first, version: 1 }]);
  expect(result.headers.get('cache-control')).toContain('no-store');
  expect((await guest.get(api + '/plans')).body.data).toEqual([]);
  expect((await guest.get(api + '/catalog')).text).not.toContain(first.place);
  expect((await admin.get(api + '/plans')).text).not.toContain(first.place);
  const { db } = env.ctx;
  for (const table of ['plans', 'notifications', 'idempotency_keys', 'plan_shopping']) {
    expect(db.prepare('SELECT count(*) AS n FROM ' + table).get()).toEqual({ n: 0 });
  }
  const image = db.serialize();
  for (const value of [first.place, first.names[0]!, first.time!, first.date, password, auth.headers.authorization.slice(7)]) {
    expect(image.includes(Buffer.from(value))).toBe(false);
  }
  expect(env.provider.sent).toHaveLength(0);
});

it('syncs both phones, ignores duplicate saves, handles stale edits and deletes, and excludes empty durations', async () => {
  await configure();
  const second = await env.guest();
  const a = await unlock();
  const b = await unlock(second);
  const one = entry();
  const two = entry({ time: null, minutes: null, helper: 'unknown', names: [], apron: 'unknown', place: '', count: 1 });
  const write = (item: JournalEntry) => guest.post(root + '/save', save(item), a);
  await write(one);
  expect((await write(one)).body.data.entries).toHaveLength(1);
  await write(two);
  const { entries, revision } = (await second.post(root + '/sync', {}, b)).body.data;
  expect(entries).toHaveLength(2);
  expect(summarize(entries)).toMatchObject({ count: 3, timed: 2, minutes: 40, average: 20 });
  expect((await second.post(root + '/sync', { revision }, b)).body.data).toBeNull();
  const update = { ...one, version: 1, place: '测试厨房乙' };
  expect((await write(update)).status).toBe(200);
  expect((await write(update)).status).toBe(200);
  expect((await second.post(root + '/save', save({ ...update, count: 5 }), b)).status).toBe(409);
  expect((await second.post(root + '/remove', { id: one.id, version: 1 }, b)).status).toBe(409);
  const sync = await second.post(root + '/sync', { revision }, b);
  expect(sync.body.data.entries).toContainEqual({ ...update, version: 2 });
  expect((await second.post(root + '/remove', { id: one.id, version: 2 }, b)).status).toBe(200);
  expect((await write({ ...update, version: 2 })).status).toBe(409);
  expect((await guest.post(root + '/sync', {}, a)).body.data.entries).toEqual([{ ...two, version: 1 }]);
});

it('checks field combinations, rejects future dates, and preserves the local calendar day', async () => {
  await configure();
  const auth = await unlock();
  for (const edits of [
    { date: '2030-02-30' }, { date: '2030-01-16' }, { count: 0 }, { count: 1.5 }, { minutes: -2 },
    { minutes: 1441 }, { time: '25:10' }, { helper: 'no' as const }, { names: ['   '] }, { place: 'x'.repeat(81) },
  ]) {
    expect((await guest.post(root + '/save', save(entry(edits)), auth)).status).toBe(400);
  }
  const e = entry({ date: '2030-01-16', names: [' A ', 'A', 'B'] });
  const result = await guest.post(root + '/save', { entry: e, zone: 'Pacific/Auckland' }, auth);
  expect(result.body.data.entries).toEqual([{ ...e, names: ['A', 'B'], version: 1 }]);
});

it('requires the old password to rotate, revokes active leases and retains encrypted rows', async () => {
  await configure();
  const auth = await unlock();
  const first = entry();
  await guest.post(root + '/save', save(first), auth);
  const next = randomToken();
  expect((await admin.post(setup, { current: 'wrong', password: next })).status).toBe(403);
  expect((await admin.post(setup, { current: password, password: next })).status).toBe(200);
  expect((await guest.post(root + '/sync', {}, auth)).status).toBe(403);
  expect((await guest.post(root + '/unlock', { password })).status).toBe(403);
  const renewed = await unlock(guest, next);
  expect((await guest.post(root + '/sync', {}, renewed)).body.data.entries).toEqual([{ ...first, version: 1 }]);
});

it('throttles repeated wrong unlocks separately from the meal entrance', async () => {
  await configure();
  for (let i = 0; i < 6; i++) {
    expect((await guest.post(root + '/unlock', { password: 'wrong' })).status).toBe(403);
  }
  const denied = await guest.post(root + '/unlock', { password });
  expect(denied.status).toBe(429);
  expect(denied.headers.get('retry-after')).toBeTruthy();
  expect((await (await env.guest()).get(api + '/plans')).status).toBe(200);
  env.advance(15 * 60_000);
  await unlock();
});

it('starts each new entry with one apron and independent answers for both people', () => {
  const first = blankEntry('2030-01-14');
  const other = blankEntry('2030-01-14');
  expect(first).toMatchObject({ version: 0, date: '2030-01-14', count: 1, helper: 'no', names: [], apron: 'yes', apronCount: 1 });
  expect(first.tasting).toEqual({ his: 'yes', hers: 'yes' });
  expect(first.finishes).toEqual({ his: 'yes', hers: 'yes' });
  expect(first.id).not.toBe(other.id);
  first.names.push('蓝莓');
  first.tasting!.his = 'no';
  first.finishes!.hers = 'no';
  expect(other.names).toEqual([]);
  expect(other.tasting).toEqual({ his: 'yes', hers: 'yes' });
  expect(other.finishes?.hers).toBe('yes');
});

it('only offers partial answers when recording multiple occasions', () => {
  expect(YES_NO).toEqual(['yes', 'no']);
  expect(finishOptions(false)).toEqual(['yes', 'no', 'unsure']);
  expect(finishOptions(true)).toEqual(['yes', 'no', 'some', 'unsure']);
});

it('keeps old answers separate from defaults when new and old entries are synced', async () => {
  await configure();
  const auth = await unlock();
  const old = entry({ apron: 'unknown' });
  const fresh = blankEntry(old.date);
  for (const item of [old, fresh]) {
    expect((await guest.post(root + '/save', save(item), auth)).status).toBe(200);
  }
  const { entries } = (await guest.post(root + '/sync', {}, auth)).body.data;
  expect(entries).toContainEqual({ ...old, version: 1 });
  expect(entries).toContainEqual({ ...fresh, version: 1 });
  const summary = summarize(entries);
  expect(summary.helper).toEqual({ yes: 0, no: 1, some: 1, unknown: 0 });
  expect(summary.apron).toEqual({ yes: 1, no: 0, some: 0, unknown: 1 });
  expect(summary.apronTotal).toBe(1);
  expect(summary.apronMissing).toBe(1);
  for (const { totals } of summary.tasting) expect(totals).toEqual({ yes: 1, no: 0, unknown: 1 });
  for (const { totals } of summary.finishes) expect(totals).toMatchObject({ yes: 1, unknown: 1 });
});

it('syncs independent tasting answers and one apron total across both phones', async () => {
  await configure();
  const a = await unlock();
  const phone = await env.guest();
  const b = await unlock(phone);
  const first = entry({ count: 2, apronCount: 3, tasting: { his: 'yes', hers: 'no' } });
  expect((await guest.post(root + '/save', save(first), a)).status).toBe(200);
  const [received] = (await phone.post(root + '/sync', {}, b)).body.data.entries;
  expect(received).toEqual({ ...first, version: 1 });
  const edit = { ...received, apron: 'no', apronCount: 0, tasting: { his: 'no', hers: 'yes' } };
  expect((await phone.post(root + '/save', save(edit), b)).status).toBe(200);
  expect((await guest.post(root + '/sync', {}, a)).body.data.entries).toEqual([{ ...edit, version: 2 }]);
  const row = env.ctx.db.prepare('SELECT sealed FROM journal_entries WHERE id = ?').get(first.id) as { sealed: Buffer };
  for (const name of ['tasting', 'apronCount']) expect(row.sealed.includes(Buffer.from(name))).toBe(false);
  expect(env.provider.sent).toHaveLength(0);
});

it('rejects contradictory quantities and unsupported tasting options', async () => {
  await configure();
  const auth = await unlock();
  const item = entry();
  for (const patch of [
    { apronCount: 0 }, { apronCount: -1 }, { apronCount: 1.5 }, { apronCount: '2' },
    { apronCount: JOURNAL.maxAprons + 1 }, { apron: 'no', apronCount: 1 }, { apron: 'some', apronCount: 0 },
    { apron: 'unknown', apronCount: 1 }, { tasting: { his: 'some' } }, { tasting: { hers: 'unknown' } },
    { tasting: { extra: 'yes' } }, { tasting: { his: true } }, { tasting: null },
  ]) {
    const result = await guest.post(root + '/save', { ...save(item), entry: { ...item, ...patch } }, auth);
    expect(result.status).toBe(400);
  }
  const legacy = entry({ apron: 'some', apronCount: 2, tasting: { hers: 'no' } });
  const result = await guest.post(root + '/save', save(legacy), auth);
  expect(result.body.data.entries).toEqual([{ ...legacy, version: 1 }]);
});

it('sums apron quantities once per entry and keeps unrecorded answers separate', () => {
  const summary = summarize([
    entry({ count: 2, apronCount: 3, tasting: { his: 'no', hers: 'yes' } }),
    entry({ count: 1, apron: 'no', apronCount: 0, tasting: { his: 'yes', hers: 'yes' } }),
    entry({ count: 3, apron: 'some', apronCount: 2, tasting: { hers: 'no' } }),
    entry({ count: 1 }),
  ]);
  expect(summary).toMatchObject({ count: 7, apronTotal: 5, apronMissing: 1 });
  expect(summary.tasting).toEqual([
    { key: 'his', label: '男方试味', totals: { yes: 1, no: 1, unknown: 2 } },
    { key: 'hers', label: '女方试味', totals: { yes: 2, no: 1, unknown: 1 } },
  ]);
  expect(summarize([entry()]).apronTotal).toBeNull();
  expect(summarize([entry({ apron: 'no' })])).toMatchObject({ apronTotal: 0, apronMissing: 0 });
});

it('hides retired answers and lets an older grouped entry be saved as one occasion', async () => {
  await configure();
  const { token } = await env.ctx.journal.unlock('fixture', 'fixture', password);
  const original = entry({ finishes: { his: 'yes', hers: 'no' } });
  // Simulate a row saved before the two fields were retired.
  const old = { ...original, finishes: { ...original.finishes, sauce: 'some', water: 'yes' } };
  env.ctx.journal.save('fixture', token, old);
  const auth = await unlock();
  const { entries } = (await guest.post(root + '/sync', {}, auth)).body.data;
  expect(entries).toEqual([{ ...original, version: 1 }]);
  const edit = { ...entries[0], count: 1 };
  for (let attempt = 0; attempt < 2; attempt++) {
    const response = await guest.post(root + '/save', save(edit), auth);
    expect(response.body.data.entries).toEqual([{ ...edit, version: 2 }]);
  }
});

it('counts grouped entries by occasion for time and place, and by record for partial answers', () => {
  const data = [
    entry({ names: helperNames('蓝、白，蓝, 白') }),
    entry({ minutes: 10, count: 1, helper: 'no', apron: 'some', names: [] }),
    entry({ date: '2030-02-01', count: 3, minutes: null, apron: 'unknown', place: '', names: [] }),
  ];
  const summary = summarize(data);
  expect(summary.count).toBe(6);
  expect(summary.byMonth.slice(0, 2)).toEqual([3, 3]);
  expect(summary.byDay.get('2030-01-14')).toBe(3);
  expect(summary.average).toBe(16.7);
  expect(summary.places).toContainEqual(['测试厨房甲', 3]);
  expect(summary.helpers).toHaveLength(3);
  expect(summary.helper).toEqual({ yes: 0, no: 1, some: 2, unknown: 0 });
  expect(summary.apron).toEqual({ yes: 1, no: 0, some: 1, unknown: 1 });
  expect(summarize([data[2]!]).average).toBeNull();
});

it('keeps independent answers through encrypted sync and lets either phone clear an answer', async () => {
  await configure();
  const a = await unlock();
  const phone = await env.guest();
  const b = await unlock(phone);
  const legacy = entry();
  const first = await guest.post(root + '/save', save(legacy), a);
  expect(first.body.data.entries).toEqual([{ ...legacy, version: 1 }]);
  const finishes = { his: 'some', hers: 'unsure' } as const;
  const updated = { ...legacy, version: 1, finishes };
  expect((await guest.post(root + '/save', save(updated), a)).status).toBe(200);
  expect((await guest.post(root + '/save', save(updated), a)).body.data.entries).toHaveLength(1);
  const received = await phone.post(root + '/sync', {}, b);
  expect(received.body.data.entries).toEqual([{ ...updated, version: 2 }]);
  const next = { ...updated, version: 2, finishes: { ...finishes, hers: 'unknown' as const } };
  expect((await phone.post(root + '/save', save(next), b)).status).toBe(200);
  expect((await guest.post(root + '/sync', {}, a)).body.data.entries).toEqual([{ ...next, version: 3 }]);
  const row = env.ctx.db.prepare('SELECT sealed FROM journal_entries WHERE id = ?').get(legacy.id) as { sealed: Buffer };
  for (const key of ['finishes', 'unknown']) expect(row.sealed.includes(Buffer.from(key))).toBe(false);
  expect(env.provider.sent).toHaveLength(0);
});

it('accepts a single answer but rejects invalid names, values and partial answers for one occasion', async () => {
  await configure();
  const a = await unlock();
  const single = entry({ count: 1 });
  for (const finishes of [{ other: 'yes' }, { his: 'maybe' }, { hers: false }, { his: 'some' }, { water: 'yes' }, { sauce: 'no' }, null]) {
    const result = await guest.post(root + '/save', { ...save(single), entry: { ...single, finishes } }, a);
    expect(result.status).toBe(400);
  }
  const result = await guest.post(root + '/save', save({ ...single, finishes: { hers: 'yes' } }), a);
  expect(result.body.data.entries[0].finishes).toEqual({ hers: 'yes' });
});

it('counts missing, unsure and partial answers separately without inferring any other result', () => {
  const { finishes } = summarize([
    entry(), entry({ count: 3, finishes: { his: 'no', hers: 'some' } }),
    entry({ finishes: { his: 'unsure', hers: 'no' } }),
  ]);
  const counts = Object.fromEntries(finishes.map(row => [row.key, row.totals]));
  expect(counts.his).toEqual({ yes: 0, no: 1, some: 0, unsure: 1, unknown: 1 });
  expect(counts.hers).toEqual({ yes: 0, no: 1, some: 1, unsure: 0, unknown: 1 });
  expect(Object.keys(counts)).toEqual(['his', 'hers']);
});
