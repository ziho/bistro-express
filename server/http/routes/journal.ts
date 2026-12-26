import { Hono } from 'hono';
import { z } from 'zod';
import {
  ANSWERS, FINISH_KEYS, JOURNAL, JOURNAL_PASSWORD_RULE, TASTING_KEYS, USAGE, YES_NO, isJournalPassword, isUsed,
} from '../../../shared/journal.js';
import { isValidDateString, isValidTimeString, isValidTimeZone, todayInZone } from '../../../shared/time.js';
import { sha256 } from '../../lib/crypto.js';
import { badRequest } from '../../lib/errors.js';
import { singleLine, UUID_RE } from '../../lib/validation.js';
import { clientKey, ok, readGuestToken, readJson, requireAdminListener, requireGuestAccess } from '../helpers.js';
import type { Ctx, HonoEnv } from '../types.js';

const password = z.string().min(1).max(JOURNAL.maxPassword);
const settings = z.strictObject({
  current: password.optional(),
  password: password.refine(isJournalPassword),
});
const identity = z.strictObject({ id: z.string().regex(UUID_RE), version: z.number().int().positive() });
const entry = z.strictObject({
  ...identity.shape,
  version: z.number().int().nonnegative(),
  date: z.string().refine(isValidDateString),
  count: z.number().int().min(1).max(JOURNAL.maxCount),
  time: z.string().refine(isValidTimeString).nullable(),
  minutes: z.number().int().min(1).max(JOURNAL.maxMinutes).nullable(),
  place: singleLine(JOURNAL.maxPlace),
  helper: z.enum(USAGE),
  names: z.array(singleLine(JOURNAL.maxName).refine(s => !!s && !/[,，、]/.test(s)))
    .max(JOURNAL.maxHelpers).transform(names => [...new Set(names)]),
  apron: z.enum(USAGE),
  apronCount: z.number().int().min(0).max(JOURNAL.maxAprons).optional(),
  tasting: z.partialRecord(z.enum(TASTING_KEYS), z.enum(YES_NO)).optional(),
  finishes: z.partialRecord(z.enum(FINISH_KEYS), z.enum(ANSWERS)).optional(),
}).refine(e => isUsed(e.helper) || !e.names.length)
  .refine(e => e.apronCount === undefined || (e.apronCount === 0 ? e.apron === 'no' : isUsed(e.apron)))
  .refine(e => e.count > 1 || !Object.values(e.finishes ?? {}).includes('some'));
const save = z.strictObject({ entry, zone: z.string().max(100).refine(isValidTimeZone) });

function credentials(c: Ctx) {
  const owner = c.get('listener') === 'admin' ? 'admin' : sha256(readGuestToken(c));
  const token = /^Bearer ([\w-]{43})$/.exec(c.req.header('authorization') ?? '')?.[1] ?? '';
  return { owner, token };
}

export async function setJournalPassword(c: Ctx) {
  requireAdminListener(c);
  const parsed = settings.safeParse((await readJson(c)).value);
  if (!parsed.success) throw badRequest(`新口令应为 ${JOURNAL_PASSWORD_RULE}。`);
  await c.get('app').journal.setPassword(clientKey(c), parsed.data.password, parsed.data.current);
  return ok(c, { configured: true });
}

export function journalRoutes() {
  const r = new Hono<HonoEnv>();
  r.use('*', async (c, next) => {
    requireGuestAccess(c);
    await next();
  });
  r.get('/status', c => ok(c, { configured: c.get('app').journal.configured() }));
  r.post('/unlock', async c => {
    const parsed = z.strictObject({ password }).safeParse((await readJson(c)).value);
    if (!parsed.success) throw badRequest('请填写共用口令。');
    const { owner } = credentials(c);
    return ok(c, await c.get('app').journal.unlock(clientKey(c), owner, parsed.data.password));
  });
  r.post('/lock', c => {
    const { owner, token } = credentials(c);
    c.get('app').journal.lock(owner, token);
    return ok(c, { locked: true });
  });
  r.post('/pause', c => {
    const { owner, token } = credentials(c);
    c.get('app').journal.pause(owner, token);
    return ok(c, null);
  });
  r.post('/sync', async c => {
    const { owner, token } = credentials(c);
    const parsed = z.strictObject({ revision: z.string().regex(UUID_RE).optional() }).safeParse((await readJson(c)).value);
    if (!parsed.success) throw badRequest('请刷新后重试。');
    return ok(c, c.get('app').journal.sync(owner, token, parsed.data.revision));
  });
  r.post('/save', async c => {
    const { owner, token } = credentials(c);
    const parsed = save.safeParse((await readJson(c)).value);
    if (!parsed.success) throw badRequest('请检查日期、次数、时间和选填内容。');
    const { entry, zone } = parsed.data;
    const app = c.get('app');
    if (entry.date > todayInZone(zone, app.clock())) throw badRequest('只能记录今天或以前的日期。');
    return ok(c, app.journal.save(owner, token, entry));
  });
  r.post('/remove', async c => {
    const { owner, token } = credentials(c);
    const parsed = identity.safeParse((await readJson(c)).value);
    if (!parsed.success) throw badRequest('记录编号或版本无效。');
    return ok(c, c.get('app').journal.remove(owner, token, parsed.data.id, parsed.data.version));
  });
  return r;
}
