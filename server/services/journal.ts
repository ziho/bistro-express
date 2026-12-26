import { createCipheriv, createDecipheriv, randomBytes, randomUUID, scrypt } from 'node:crypto';
import { FINISH_KEYS, JOURNAL, type Finishes, type JournalEntry, type JournalSnapshot } from '../../shared/journal.js';
import type { DB } from '../db/connection.js';
import { randomToken, sha256 } from '../lib/crypto.js';
import { conflict, HttpError } from '../lib/errors.js';
import { createAuthLimiter } from '../lib/rateLimit.js';

// Store only a wrapped, random data key. Each row is separately authenticated against its ID and version.
const KEY_CONTEXT = 'bistro-journal:v1:key';
const entryContext = (id: string, version: number) => `bistro-journal:v1:${id}:${version}`;
const locked = () => new HttpError(403, 'journal_locked', '已锁定，请重新输入口令。');
const changed = () => conflict('journal_changed', '记录已在另一台设备上更改或删除。请关闭编辑，查看最新记录。');
type Envelope = { salt: Buffer; wrapped: Buffer };
type Row = { id: string; version: number; sealed: Buffer };

function derive(password: string, salt: Buffer) {
  return new Promise<Buffer>((resolve, reject) => {
    scrypt(password, salt, 32, { N: 65536, r: 8, p: 2, maxmem: 128 * 1024 * 1024 }, (error, result) => {
      if (error) reject(error);
      else resolve(result);
    });
  });
}

function seal(key: Buffer, data: Buffer, context: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(context));
  const bytes = Buffer.concat([cipher.update(data), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), bytes]);
}

function open(key: Buffer, payload: Buffer, context: string) {
  const decipher = createDecipheriv('aes-256-gcm', key, payload.subarray(0, 12));
  decipher.setAAD(Buffer.from(context));
  decipher.setAuthTag(payload.subarray(12, 28));
  return Buffer.concat([decipher.update(payload.subarray(28)), decipher.final()]);
}

function decode(key: Buffer, row: Row): JournalEntry {
  const data = open(key, row.sealed, entryContext(row.id, row.version));
  try {
    return JSON.parse(data.toString('utf8')) as JournalEntry;
  } finally {
    data.fill(0);
  }
}

// Only current answers leave the server. Preserve retired answers on edits to older rows.
function splitAnswers({ finishes, ...fields }: JournalEntry) {
  const retired = { ...finishes };
  const current: Finishes = {};
  for (const field of FINISH_KEYS) {
    const value = retired[field];
    if (value !== undefined) current[field] = value;
    delete retired[field];
  }
  const entry = Object.keys(current).length ? { ...fields, finishes: current } : fields;
  return { entry, retired };
}

interface Lease {
  owner: string;
  key: Buffer;
  until: number;
  timer: NodeJS.Timeout;
}

export function createJournal(db: DB, clock: () => Date) {
  const now = () => clock().getTime();
  const limiter = createAuthLimiter({
    perClient: 6, perClientWindowMs: 15 * 60_000, global: 30, globalWindowMs: 60 * 60_000, now,
  });
  const envelope = () => db.prepare('SELECT salt, wrapped FROM journal_keys WHERE id = 1').get() as Envelope | undefined;
  const leases = new Map<string, Lease>();
  let revision = randomUUID();
  let deriving = 0;

  function revoke(digest: string) {
    const lease = leases.get(digest);
    if (lease) {
      clearTimeout(lease.timer);
      lease.key.fill(0);
      leases.delete(digest);
    }
  }

  function renew(digest: string, owner: string, key: Buffer, ttl: number = JOURNAL.leaseMs) {
    const prev = leases.get(digest);
    if (prev) clearTimeout(prev.timer);
    const timer = setTimeout(() => revoke(digest), ttl);
    timer.unref();
    leases.set(digest, { owner, key, until: now() + ttl, timer });
  }

  function access(owner: string, token: string) {
    const digest = sha256(token);
    const lease = leases.get(digest);
    if (!lease || lease.owner !== owner) throw locked();
    if (lease.until <= now()) {
      revoke(digest);
      throw locked();
    }
    renew(digest, owner, lease.key);
    return lease.key;
  }

  async function withBudget<T>(client: string, action: () => Promise<T>) {
    const wait = limiter.blockedFor(client);
    if (wait || deriving >= 2) {
      throw new HttpError(429, 'rate_limited', wait ? `请在 ${Math.ceil(wait / 60)} 分钟后再试。` : '请稍后再试。', { retryAfter: wait || 2 });
    }
    deriving++;
    try {
      const result = await action();
      limiter.succeed(client);
      return result;
    } finally {
      deriving--;
    }
  }

  async function unwrap(client: string, password: string, stored: Envelope) {
    const wrappingKey = await derive(password, stored.salt);
    try {
      return open(wrappingKey, stored.wrapped, KEY_CONTEXT);
    } catch {
      limiter.fail(client);
      throw new HttpError(403, 'wrong_password', '口令不对，请重新输入。');
    } finally {
      wrappingKey.fill(0);
    }
  }

  function snapshot(key: Buffer): JournalSnapshot {
    const rows = db.prepare('SELECT id, version, sealed FROM journal_entries').all() as Row[];
    return { revision, entries: rows.map(row => splitAnswers(decode(key, row)).entry) };
  }

  return {
    configured: () => Boolean(envelope()),
    setPassword(client: string, password: string, current?: string) {
      return withBudget(client, async () => {
        const old = envelope();
        const stale = () => conflict('journal_setup_changed', '口令设置已变更，请刷新后重试。');
        if (Boolean(old) !== Boolean(current)) throw stale();
        const key = old ? await unwrap(client, current!, old) : randomBytes(32);
        try {
          const salt = randomBytes(16);
          const wrappingKey = await derive(password, salt);
          try {
            const wrapped = seal(wrappingKey, key, KEY_CONTEXT);
            const result = old
              ? db.prepare('UPDATE journal_keys SET salt = ?, wrapped = ? WHERE id = 1 AND salt = ?').run(salt, wrapped, old.salt)
              : db.prepare('INSERT OR IGNORE INTO journal_keys (id, salt, wrapped) VALUES (1, ?, ?)').run(salt, wrapped);
            if (!result.changes) throw stale();
            for (const digest of leases.keys()) revoke(digest);
          } finally {
            wrappingKey.fill(0);
          }
        } finally {
          key.fill(0);
        }
      });
    },
    unlock(client: string, owner: string, password: string) {
      return withBudget(client, async () => {
        const stored = envelope();
        if (!stored) throw conflict('journal_unset', '请先在内网后台设置共用口令。');
        const key = await unwrap(client, password, stored);
        if (!envelope()?.salt.equals(stored.salt)) {
          key.fill(0);
          throw locked();
        }
        const token = randomToken();
        renew(sha256(token), owner, key);
        return { token };
      });
    },
    lock(owner: string, token: string) {
      const digest = sha256(token);
      if (leases.get(digest)?.owner === owner) revoke(digest);
    },
    pause(owner: string, token: string) {
      const digest = sha256(token);
      const lease = leases.get(digest);
      if (!lease || lease.owner !== owner) return;
      const remaining = lease.until - now();
      if (remaining <= 0) revoke(digest);
      else renew(digest, owner, lease.key, Math.min(remaining, JOURNAL.backgroundMs));
    },
    logout(guest: string) {
      if (!guest) return;
      for (const [digest, lease] of leases) if (lease.owner === sha256(guest)) revoke(digest);
    },
    sync(owner: string, token: string, known: string | undefined) {
      const key = access(owner, token);
      return known === revision ? null : snapshot(key);
    },
    save(owner: string, token: string, input: JournalEntry) {
      const key = access(owner, token);
      const { id, version } = input;
      // Keep the same ID on retries. No plaintext response goes to the shared idempotency table.
      const entry = { ...input, version: version + 1 };
      if (version > 0) {
        const previous = db.prepare('SELECT * FROM journal_entries WHERE id = ?').get(id) as Row | undefined;
        if (!previous) throw changed();
        const { retired } = splitAnswers(decode(key, previous));
        if (Object.keys(retired).length) entry.finishes = { ...entry.finishes, ...retired };
      }
      const data = Buffer.from(JSON.stringify(entry));
      try {
        const sealed = seal(key, data, entryContext(id, entry.version));
        const result = version === 0
          ? db.prepare('INSERT OR IGNORE INTO journal_entries (id, version, sealed) VALUES (?, ?, ?)').run(id, 1, sealed)
          : db.prepare('UPDATE journal_entries SET version = ?, sealed = ? WHERE id = ? AND version = ?').run(entry.version, sealed, id, version);
        if (result.changes) revision = randomUUID();
        else {
          const row = db.prepare('SELECT * FROM journal_entries WHERE id = ?').get(id) as Row | undefined;
          if (!row || row.version !== entry.version || !data.equals(Buffer.from(JSON.stringify(decode(key, row))))) throw changed();
        }
        return snapshot(key);
      } finally {
        data.fill(0);
      }
    },
    remove(owner: string, token: string, id: string, version: number) {
      const key = access(owner, token);
      const res = db.prepare('DELETE FROM journal_entries WHERE id = ? AND version = ?').run(id, version);
      if (res.changes) revision = randomUUID();
      else if (db.prepare('SELECT 1 FROM journal_entries WHERE id = ?').get(id)) throw changed();
      return snapshot(key);
    },
  };
}
