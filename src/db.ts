// Thin wrapper around D1 that counts queries and rows so we can stay inside
// the free plan (50 D1 queries per invocation, 100k rows written per day).

type Param = string | number | null | undefined | boolean;

function clean(params: Param[]): (string | number | null)[] {
  return params.map((p) => (p === undefined ? null : typeof p === 'boolean' ? (p ? 1 : 0) : p));
}

export class Db {
  queries = 0;
  written = 0;
  read = 0;
  constructor(public d1: D1Database) {}

  private track(meta: any) {
    this.written += meta?.rows_written ?? 0;
    this.read += meta?.rows_read ?? 0;
  }

  async all<T = any>(sql: string, ...params: Param[]): Promise<T[]> {
    this.queries++;
    const r = await this.d1.prepare(sql).bind(...clean(params)).all<T>();
    this.track(r.meta);
    return r.results ?? [];
  }

  async first<T = any>(sql: string, ...params: Param[]): Promise<T | null> {
    const rows = await this.all<T>(sql, ...params);
    return rows[0] ?? null;
  }

  async run(sql: string, ...params: Param[]): Promise<{ changes: number; lastId: number }> {
    this.queries++;
    const r = await this.d1.prepare(sql).bind(...clean(params)).run();
    this.track(r.meta);
    return { changes: r.meta.changes ?? 0, lastId: Number(r.meta.last_row_id ?? 0) };
  }

  async batch(stmts: [string, ...Param[]][]) {
    if (!stmts.length) return [];
    this.queries++;
    const res = await this.d1.batch(stmts.map(([s, ...p]) => this.d1.prepare(s).bind(...clean(p))));
    for (const r of res) this.track(r.meta);
    return res;
  }
}

// ---- Usage accounting -------------------------------------------------------
// Counting every request with its own write would double our writes, so counts
// are kept in memory per isolate and flushed every 20 requests or 60 seconds
// (and on every cron run). Numbers are therefore approximate (slightly low).

const pending = { requests: 0, written: 0, read: 0, queries: 0, last: Date.now() };

export function utcDay(ms = Date.now()) {
  return new Date(ms).toISOString().slice(0, 10);
}

export async function recordUsage(db: Db, force = false) {
  pending.requests += 1;
  pending.written += db.written;
  pending.read += db.read;
  pending.queries += db.queries;
  db.written = db.read = db.queries = 0;
  if (!force && pending.requests < 20 && Date.now() - pending.last < 60_000) return;
  const snap = { ...pending };
  pending.requests = pending.written = pending.read = pending.queries = 0;
  pending.last = Date.now();
  try {
    await db.d1
      .prepare(
        `INSERT INTO usage_daily (day, requests, rows_written, rows_read, queries) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(day) DO UPDATE SET requests = usage_daily.requests + excluded.requests,
           rows_written = usage_daily.rows_written + excluded.rows_written,
           rows_read = usage_daily.rows_read + excluded.rows_read,
           queries = usage_daily.queries + excluded.queries`,
      )
      .bind(utcDay(), snap.requests, snap.written + 2, snap.read, snap.queries + 1)
      .run();
  } catch {
    // Put the numbers back and try again next time.
    pending.requests += snap.requests;
    pending.written += snap.written;
    pending.read += snap.read;
    pending.queries += snap.queries;
  }
}

// ---- Settings (key/value) ---------------------------------------------------

export async function getSettings(db: Db): Promise<Record<string, string>> {
  const rows = await db.all<{ key: string; value: string }>('SELECT key, value FROM settings');
  return Object.fromEntries(rows.map((r) => [r.key, r.value]));
}

export async function setSetting(db: Db, key: string, value: string) {
  await db.run(
    'INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at',
    key,
    value,
    Date.now(),
  );
}
