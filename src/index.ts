import { Hono, type Context, type Next } from 'hono';
import { buildAutomation, present, toRow, type AutomationInput } from './automations';
import { runCron } from './cron';
import { Db, recordUsage, setSetting, utcDay } from './db';
import { dashboardHtml } from './dashboard';
import { isDryRun, makeEngine } from './engine';
import { fromB64url, hmacHex, safeEqual, verifyLink, b64url } from './links';
import { deletionHtml, privacyHtml, simplePage } from './pages';
import { parseWebhook } from './webhook';
import { Automation, DEFAULT_HOURLY_LIMIT, Env, HOUR } from './types';

type App = { Bindings: Env; Variables: { db: Db; usageHandled: boolean } };
const app = new Hono<App>();
const origin = (c: Context) => new URL(c.req.url).origin;

// Request-scoped DB wrapper + usage accounting.
app.use('*', async (c, next) => {
  c.set('db', new Db(c.env.DB));
  c.set('usageHandled', false);
  await next();
  if (!c.get('usageHandled')) {
    try {
      c.executionCtx.waitUntil(recordUsage(c.get('db')));
    } catch {}
  }
});

// ---- Password protection (everything except the webhook, /go/ and the public legal pages) ----

async function auth(c: Context<App>, next: Next) {
  const pw = c.env.DASHBOARD_PASSWORD;
  if (!pw) return c.text('Set a dashboard password first:  npx wrangler secret put DASHBOARD_PASSWORD', 503);
  const h = c.req.header('Authorization') ?? '';
  let given = '';
  if (h.startsWith('Basic ')) {
    try {
      const decoded = new TextDecoder().decode(fromB64url(h.slice(6).replace(/\+/g, '-').replace(/\//g, '_')));
      given = decoded.slice(decoded.indexOf(':') + 1);
    } catch {}
  } else if (h.startsWith('Bearer ')) given = h.slice(7);
  if (given && safeEqual(given, pw)) return next();
  return c.text('Password required', 401, { 'WWW-Authenticate': 'Basic realm="Instagram DMs", charset="UTF-8"' });
}

// ---- Public: legal pages, link redirect, webhook ---------------------------------------

app.get('/', (c) => c.redirect('/dashboard'));
app.get('/privacy', (c) => c.html(privacyHtml(c.env, origin(c))));
app.get('/data-deletion', (c) => c.html(deletionHtml(c.env, origin(c), c.req.query('code'))));

// Meta's optional data-deletion callback (signed_request signed with the app secret).
app.post('/data-deletion', async (c) => {
  const form = await c.req.parseBody();
  const sr = String(form.signed_request ?? '');
  const [sig, payload] = sr.split('.');
  const secret = c.env.IG_APP_SECRET;
  if (!sig || !payload || !secret) return c.json({ error: 'invalid request' }, 400);
  const expected = await hmacHex(secret, payload);
  const given = [...fromB64url(sig)].map((b) => b.toString(16).padStart(2, '0')).join('');
  if (!safeEqual(expected, given)) return c.json({ error: 'bad signature' }, 400);
  let userId = '';
  try {
    userId = String(JSON.parse(new TextDecoder().decode(fromB64url(payload))).user_id ?? '');
  } catch {}
  const db = c.get('db');
  if (userId) await deleteUserData(db, userId);
  const code = b64url(crypto.getRandomValues(new Uint8Array(9)));
  return c.json({ url: `${origin(c)}/data-deletion?code=${code}`, confirmation_code: code });
});

app.get('/go/:token', async (c) => {
  const secret = c.env.LINK_SECRET || c.env.IG_APP_SECRET;
  const claim = secret ? await verifyLink(secret, c.req.param('token')) : null;
  if (!claim) return c.html(simplePage('Link not valid', 'This link is broken or has been tampered with.'), 404);
  const db = c.get('db');
  const now = Date.now();
  c.set('usageHandled', true);
  c.executionCtx.waitUntil(
    db
      .batch([
        ['INSERT INTO clicks (run_id, automation_id, button, at) VALUES (?, ?, ?, ?)', claim.r, claim.a, claim.i, now],
        [
          `UPDATE runs SET clicks = clicks + 1, clicked_at = COALESCE(clicked_at, ?),
             reason = CASE WHEN clicked_at IS NULL THEN 'Link clicked' ELSE reason END,
             status = CASE WHEN status IN ('link_sent', 'waiting_tap', 'waiting_follow') THEN 'clicked' ELSE status END, updated_at = ?
           WHERE id = ?`,
          now, now, claim.r,
        ],
      ])
      .catch((e) => console.log('click record failed', e?.message))
      .finally(() => recordUsage(db)),
  );
  return c.redirect(claim.u, 302);
});

export async function verifyToken(env: Env) {
  if (env.WEBHOOK_VERIFY_TOKEN) return env.WEBHOOK_VERIFY_TOKEN;
  if (!env.IG_APP_SECRET) return '';
  return (await hmacHex(env.IG_APP_SECRET, 'webhook-verify-token')).slice(0, 24);
}

app.get('/api/dms/webhook', async (c) => {
  const token = await verifyToken(c.env);
  if (c.req.query('hub.mode') === 'subscribe' && token && c.req.query('hub.verify_token') === token) {
    return c.text(c.req.query('hub.challenge') ?? '');
  }
  return c.text('Verification failed', 403);
});

app.post('/api/dms/webhook', async (c) => {
  const secret = c.env.IG_APP_SECRET;
  if (!secret) return c.text('IG_APP_SECRET is not set', 500);
  const raw = await c.req.text();
  const sig = c.req.header('X-Hub-Signature-256') ?? '';
  if (!safeEqual(sig, `sha256=${await hmacHex(secret, raw)}`)) return c.text('Bad signature', 401);
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return c.text('Bad JSON', 400);
  }
  const events = parseWebhook(body);
  if (!events.comments.length && !events.dms.length && !events.postbacks.length) return c.text('EVENT_RECEIVED');

  // Answer Meta right away; do the sending after the response (ctx.waitUntil).
  const db = c.get('db');
  const dryNow = isDryRun(c.env) ? Number(c.req.header('X-Dry-Run-Now')) || 0 : 0;
  const base = origin(c);
  c.set('usageHandled', true);
  c.executionCtx.waitUntil(
    (async () => {
      const eng = await makeEngine(c.env, db, { now: dryNow ? () => dryNow : undefined, baseUrl: base });
      for (const cm of events.comments) await eng.handleComment(cm).catch((e) => console.log('comment failed', e?.message));
      for (const pb of events.postbacks) await eng.handlePostback(pb).catch((e) => console.log('postback failed', e?.message));
      for (const dm of events.dms) await eng.handleDM(dm).catch((e) => console.log('dm failed', e?.message));
    })()
      .catch((e) => console.log('webhook processing failed', e?.message))
      .finally(() => recordUsage(db)),
  );
  return c.text('EVENT_RECEIVED');
});

// ---- Everything below needs the password -------------------------------------------------

app.use('/dashboard', auth);
app.use('/api/*', async (c, next) => (c.req.path === '/api/dms/webhook' ? next() : auth(c, next)));

app.get('/dashboard', (c) => c.html(dashboardHtml(isDryRun(c.env))));

app.all('/api/cron/dms', async (c) => {
  const now = isDryRun(c.env) && c.req.query('now') ? Number(c.req.query('now')) : undefined;
  c.set('usageHandled', true);
  return c.json(await runCron(c.env, c.get('db'), { now, baseUrl: origin(c) }));
});

app.get('/api/automations', async (c) => {
  const rows = await c.get('db').all<Automation>('SELECT * FROM automations ORDER BY created_at DESC, id DESC');
  return c.json(rows.map(present));
});

async function resolvePost(c: Context<App>, body: AutomationInput & { post?: string }) {
  const post = String(body.post ?? '').trim();
  if (!post) return null;
  if (/^\d+$/.test(post)) return { id: post, permalink: null as string | null };
  const norm = (u: string) => u.replace(/[?#].*$/, '').replace(/\/+$/, '').replace('://instagram.com', '://www.instagram.com').toLowerCase();
  const eng = await makeEngine(c.env, c.get('db'), { baseUrl: origin(c) });
  const media = await eng.graph.listMedia(50);
  const m = media.find((x) => x.permalink && norm(x.permalink) === norm(post));
  if (!m) throw new Error("Couldn't find that post among your 50 most recent posts. Paste its media ID instead.");
  return { id: m.id, permalink: m.permalink ?? null };
}

/** Best effort: show the post's link on the dashboard instead of a bare media id. */
async function fillPermalink(c: Context<App>, value: { media_id: string | null; media_permalink: string | null }) {
  if (!value.media_id || value.media_permalink) return;
  try {
    const eng = await makeEngine(c.env, c.get('db'), { baseUrl: origin(c) });
    value.media_permalink = (await eng.graph.getMedia(value.media_id))?.permalink ?? null;
  } catch {}
}

app.post('/api/automations', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as AutomationInput & { post?: string };
  try {
    const p = await resolvePost(c, body);
    if (p) Object.assign(body, { media_id: p.id, media_permalink: p.permalink, mode: 'post' });
  } catch (e: any) {
    return c.json({ errors: [e.message] }, 400);
  }
  const { value, errors } = buildAutomation(body);
  if (errors.length) return c.json({ errors }, 400);
  await fillPermalink(c, value);
  const row = toRow(value);
  const now = Date.now();
  const cols = [...Object.keys(row), 'enabled_at', 'created_at', 'updated_at'];
  const vals = [...Object.values(row), now, now, now];
  const db = c.get('db');
  const r = await db.run(`INSERT INTO automations (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`, ...vals);
  return c.json(present((await db.first<Automation>('SELECT * FROM automations WHERE id = ?', r.lastId))!), 201);
});

app.put('/api/automations/:id', async (c) => {
  const db = c.get('db');
  const ex = await db.first<Automation>('SELECT * FROM automations WHERE id = ?', Number(c.req.param('id')));
  if (!ex) return c.json({ errors: ['Not found'] }, 404);
  const body = (await c.req.json().catch(() => ({}))) as AutomationInput & { post?: string };
  try {
    const p = await resolvePost(c, body);
    if (p) Object.assign(body, { media_id: p.id, media_permalink: p.permalink, mode: 'post' });
  } catch (e: any) {
    return c.json({ errors: [e.message] }, 400);
  }
  const now = Date.now();
  const switchedToNext = body.mode === 'next' && ex.mode !== 'next';
  if (switchedToNext) body.media_id = null;
  const { value, errors } = buildAutomation(body, ex);
  if (errors.length) return c.json({ errors }, 400);
  if (value.media_id !== ex.media_id) value.media_permalink = body.media_permalink ?? null;
  await fillPermalink(c, value);
  const row = toRow(value);
  const turnedOn = value.enabled && !ex.enabled;
  const sets = Object.keys(row).map((k) => `${k} = ?`);
  const vals: (string | number | null)[] = Object.values(row);
  // Comments made while an automation was off (or before it waited for a new post) are left alone.
  if (turnedOn || switchedToNext) sets.push('enabled_at = ?'), vals.push(now);
  if (switchedToNext || value.media_id !== ex.media_id) sets.push('connected_at = ?'), vals.push(value.media_id && value.mode === 'next' ? now : null);
  sets.push('updated_at = ?');
  vals.push(now);
  await db.run(`UPDATE automations SET ${sets.join(', ')} WHERE id = ?`, ...vals, ex.id);
  return c.json(present((await db.first<Automation>('SELECT * FROM automations WHERE id = ?', ex.id))!));
});

app.delete('/api/automations/:id', async (c) => {
  const r = await c.get('db').run('DELETE FROM automations WHERE id = ?', Number(c.req.param('id')));
  return r.changes ? c.json({ deleted: true }) : c.json({ errors: ['Not found'] }, 404);
});

app.get('/api/stats', async (c) => {
  const days = Number(c.req.query('days') || 30);
  const since = days > 0 ? Date.now() - days * 24 * HOUR : 0;
  const rows = await c.get('db').all(
    `SELECT automation_id,
       SUM(source = 'comment' AND matched = 1 AND status != 'skipped') AS comments,
       SUM(private_reply_at IS NOT NULL) AS dms,
       SUM(tapped_at IS NOT NULL AND source = 'comment') AS taps,
       SUM(link_sent_at IS NOT NULL) AS links,
       SUM(clicked_at IS NOT NULL) AS clicks,
       SUM(source = 'dm') AS dm_triggers,
       SUM(nudged_at IS NOT NULL) AS nudges,
       SUM(status = 'failed') AS failed,
       SUM(status = 'queued') AS queued
     FROM runs WHERE automation_id IS NOT NULL AND created_at >= ? GROUP BY automation_id`,
    since,
  );
  return c.json(rows);
});

app.get('/api/activity', async (c) => {
  const limit = Math.min(Number(c.req.query('limit') || 100), 500);
  const auto = c.req.query('automation');
  const rows = await c.get('db').all(
    `SELECT r.id, r.source, r.automation_id, a.name AS automation_name, a.keywords, r.matched, r.media_id, r.comment_text, r.username, r.user_id,
            r.status, r.reason, r.public_status, r.public_text, r.created_at, r.updated_at, r.private_reply_at, r.tapped_at, r.link_sent_at,
            r.nudged_at, r.clicked_at, r.clicks, r.follow_asks, r.next_action, r.retry_at
     FROM runs r LEFT JOIN automations a ON a.id = r.automation_id
     ${auto ? 'WHERE r.automation_id = ?' : ''} ORDER BY r.id DESC LIMIT ?`,
    ...(auto ? [Number(auto), limit] : [limit]),
  );
  return c.json(rows);
});

app.get('/api/usage', async (c) => {
  const db = c.get('db');
  c.set('usageHandled', true);
  await recordUsage(db, true);
  const history = await db.all('SELECT * FROM usage_daily ORDER BY day DESC LIMIT 7');
  const hour = await db.first<{ n: number }>('SELECT COUNT(*) AS n FROM runs WHERE private_reply_at > ?', Date.now() - HOUR);
  const settings = Object.fromEntries((await db.all<{ key: string; value: string }>("SELECT key, value FROM settings WHERE key = 'hourly_limit'")).map((r) => [r.key, r.value]));
  return c.json({
    today: history.find((h: any) => h.day === utcDay()) ?? { day: utcDay(), requests: 0, rows_written: 0, rows_read: 0, queries: 0 },
    history,
    private_replies_last_hour: hour?.n ?? 0,
    hourly_limit: Number(settings.hourly_limit) || DEFAULT_HOURLY_LIMIT,
    limits: { requests: 100_000, rows_written: 100_000, rows_read: 5_000_000, cpu_ms: 10, queries_per_invocation: 50, subrequests_per_invocation: 50 },
    cloudflare: await cloudflareUsage(c.env),
  });
});

/** Optional: exact numbers from Cloudflare's GraphQL Analytics API (free). Needs CF_API_TOKEN with "Account Analytics: Read". */
async function cloudflareUsage(env: Env) {
  if (!env.CF_API_TOKEN || !env.CF_ACCOUNT_ID) return null;
  const day = utcDay();
  const query = `query($acct: String!, $start: Time!, $end: Time!, $day: Date!) { viewer { accounts(filter: {accountTag: $acct}) {
      workersInvocationsAdaptive(limit: 1000, filter: {datetime_geq: $start, datetime_leq: $end}) { sum { requests errors subrequests } quantiles { cpuTimeP50 cpuTimeP99 } }
      d1AnalyticsAdaptiveGroups(limit: 1000, filter: {date_geq: $day, date_leq: $day}) { sum { readQueries writeQueries rowsRead rowsWritten } } } } }`;
  try {
    const res = await fetch('https://api.cloudflare.com/client/v4/graphql', {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.CF_API_TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query, variables: { acct: env.CF_ACCOUNT_ID, start: `${day}T00:00:00Z`, end: new Date().toISOString(), day } }),
    });
    const data: any = await res.json();
    if (data.errors?.length) return { error: data.errors[0].message };
    const acct = data.data?.viewer?.accounts?.[0] ?? {};
    const sum = (rows: any[], f: string) => (rows ?? []).reduce((n, r) => n + (r.sum?.[f] ?? 0), 0);
    const w = acct.workersInvocationsAdaptive ?? [];
    const d = acct.d1AnalyticsAdaptiveGroups ?? [];
    return {
      requests: sum(w, 'requests'),
      errors: sum(w, 'errors'),
      cpu_p50_ms: Math.max(0, ...w.map((r: any) => r.quantiles?.cpuTimeP50 ?? 0)) / 1000,
      cpu_p99_ms: Math.max(0, ...w.map((r: any) => r.quantiles?.cpuTimeP99 ?? 0)) / 1000,
      rows_read: sum(d, 'rowsRead'),
      rows_written: sum(d, 'rowsWritten'),
    };
  } catch (e: any) {
    return { error: String(e?.message ?? e) };
  }
}

app.get('/api/setup', async (c) => {
  const db = c.get('db');
  const eng = await makeEngine(c.env, db, { baseUrl: origin(c) });
  let account: unknown = null;
  let accountError = '';
  try {
    account = await eng.graph.me();
    await setSetting(db, 'me', JSON.stringify(account));
  } catch (e: any) {
    accountError = e?.message ?? String(e);
  }
  const s = eng.settings;
  return c.json({
    dry_run: isDryRun(c.env),
    webhook_url: `${origin(c)}/api/dms/webhook`,
    verify_token: await verifyToken(c.env),
    privacy_url: `${origin(c)}/privacy`,
    deletion_url: `${origin(c)}/data-deletion`,
    fields: ['comments', 'messages', 'messaging_postbacks'],
    secrets: {
      IG_ACCESS_TOKEN: !!c.env.IG_ACCESS_TOKEN,
      IG_APP_SECRET: !!c.env.IG_APP_SECRET,
      DASHBOARD_PASSWORD: !!c.env.DASHBOARD_PASSWORD,
      CF_API_TOKEN: !!c.env.CF_API_TOKEN,
    },
    owner: { name: c.env.OWNER_NAME ?? '', email: c.env.CONTACT_EMAIL ?? '' },
    account,
    account_error: accountError,
    token: {
      refreshed_from_secret: !!s.ig_token,
      expires_at: Number(s.token_expires_at) || null,
      last_refresh_attempt: Number(s.token_refresh_tried_at) || null,
      error: s.token_refresh_error || '',
    },
    hourly_limit: Number(s.hourly_limit) || DEFAULT_HOURLY_LIMIT,
  });
});

app.post('/api/setup/subscribe', async (c) => {
  const eng = await makeEngine(c.env, c.get('db'), { baseUrl: origin(c) });
  try {
    return c.json({ ok: true, result: await eng.graph.subscribeApp() });
  } catch (e: any) {
    return c.json({ ok: false, error: e?.message ?? String(e) }, 400);
  }
});

app.post('/api/setup/hourly-limit', async (c) => {
  const { limit } = (await c.req.json().catch(() => ({}))) as { limit?: number };
  const n = Number(limit);
  if (!Number.isInteger(n) || n < 1 || n > 750) return c.json({ errors: ['Limit must be between 1 and 750'] }, 400);
  await setSetting(c.get('db'), 'hourly_limit', String(n));
  return c.json({ ok: true, hourly_limit: n });
});

app.get('/api/media', async (c) => {
  const eng = await makeEngine(c.env, c.get('db'), { baseUrl: origin(c) });
  try {
    const media = await eng.graph.listMedia(25);
    const watched = new Set((await c.get('db').all<{ media_id: string }>('SELECT media_id FROM automations WHERE media_id IS NOT NULL')).map((r) => r.media_id));
    return c.json(media.map((m) => ({ ...m, watched: watched.has(m.id) })));
  } catch (e: any) {
    return c.json({ errors: [e?.message ?? String(e)] }, 400);
  }
});

async function deleteUserData(db: Db, user: string) {
  const u = user.replace(/^@/, '');
  const res = await db.batch([
    ['DELETE FROM clicks WHERE run_id IN (SELECT id FROM runs WHERE user_id = ? OR lower(username) = lower(?))', u, u],
    ['DELETE FROM runs WHERE user_id = ? OR lower(username) = lower(?)', u, u],
  ]);
  return res[1]?.meta?.changes ?? 0;
}

app.post('/api/data/delete', async (c) => {
  const { user } = (await c.req.json().catch(() => ({}))) as { user?: string };
  if (!user) return c.json({ errors: ['Give a username or user id'] }, 400);
  return c.json({ deleted_records: await deleteUserData(c.get('db'), user) });
});

// ---- Dry-run helpers (only when DMS_DRY_RUN=1) ----------------------------------------

app.use('/api/dev/*', async (c, next) => (isDryRun(c.env) ? next() : c.json({ errors: ['Only available in dry-run mode'] }, 404)));
app.use('/api/outbox', async (c, next) => (isDryRun(c.env) ? next() : c.json({ errors: ['Only available in dry-run mode'] }, 404)));

app.get('/api/outbox', async (c) => {
  const after = Number(c.req.query('after') || 0);
  const rows = await c.get('db').all('SELECT * FROM outbox WHERE id > ? ORDER BY id DESC LIMIT 200', after);
  return c.json(rows.map((r: any) => ({ ...r, payload: JSON.parse(r.payload) })));
});

app.post('/api/dev/state', async (c) => {
  const { key, value } = (await c.req.json()) as { key: string; value: unknown };
  await c.get('db').run('INSERT OR REPLACE INTO dev_state (key, value) VALUES (?, ?)', key, JSON.stringify(value));
  return c.json({ ok: true });
});

app.post('/api/dev/reset', async (c) => {
  await c.get('db').batch([
    ['DELETE FROM runs'], ['DELETE FROM clicks'], ['DELETE FROM automations'], ['DELETE FROM outbox'],
    ['DELETE FROM dev_state'], ['DELETE FROM media_cache'], ['DELETE FROM settings'],
  ]);
  return c.json({ ok: true });
});

app.notFound((c) => c.text('Not found', 404));
app.onError((e, c) => {
  console.log('error', e?.message);
  return c.json({ errors: ['Something went wrong: ' + (e?.message ?? 'unknown')] }, 500);
});

export default {
  fetch: app.fetch,
  async scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(runCron(env, new Db(env.DB)).then((r) => console.log('cron', JSON.stringify(r))));
  },
};
