// Runs every 5 minutes (Cron Trigger "*/5 * * * *"), and on demand via /api/cron/dms.
// Each step checks the per-invocation budget so one run never exceeds the free plan.

import { Db, recordUsage, setSetting, utcDay } from './db';
import { Engine, keywordsOf } from './flow';
import { makeEngine, tokenFingerprint } from './engine';
import { matchKeyword } from './match';
import { Automation, DAY, Env, MINUTE, PRIVATE_REPLY_MAX_AGE, Run } from './types';

export interface CronReport {
  connected: string[];
  nudges: number;
  nudgesSkipped: number;
  retried: number;
  publicRetried: number;
  caughtUp: number;
  tokenRefresh?: string;
  errors: string[];
}

export async function runCron(env: Env, db: Db, opts: { now?: number; baseUrl?: string } = {}): Promise<CronReport> {
  const now = opts.now ?? Date.now();
  const eng = await makeEngine(env, db, { now: () => now, baseUrl: opts.baseUrl });
  const report: CronReport = { connected: [], nudges: 0, nudgesSkipped: 0, retried: 0, publicRetried: 0, caughtUp: 0, errors: [] };
  const step = async (name: string, fn: () => Promise<void>) => {
    try {
      await fn();
    } catch (e: any) {
      report.errors.push(`${name}: ${e?.message ?? e}`);
      console.log('cron step failed', name, e?.message ?? e);
    }
  };
  await step('token', () => refreshToken(eng, report));
  await step('connect', () => connectNextPost(eng, report));
  await step('nudges', () => sendNudges(eng, report));
  await step('retries', () => retryQueued(eng, report));
  await step('catch-up', () => catchUp(eng, report));
  await step('prune', () => prune(eng));
  await recordUsage(db, true);
  return report;
}

/** Long-lived Instagram tokens last 60 days; refresh weekly so the bot never goes dark. */
async function refreshToken(eng: Engine, report: CronReport) {
  if (!eng.env.IG_ACCESS_TOKEN || eng.env.DMS_DRY_RUN === '1') return;
  const s = eng.settings;
  const last = Number(s.token_refresh_tried_at || 0);
  if (eng.now() - last < 7 * DAY) return;
  await setSetting(eng.db, 'token_refresh_tried_at', String(eng.now()));
  try {
    const r = await eng.graph.refreshToken();
    await setSetting(eng.db, 'ig_token', r.access_token);
    await setSetting(eng.db, 'ig_token_src', await tokenFingerprint(eng.env.IG_ACCESS_TOKEN));
    await setSetting(eng.db, 'token_expires_at', String(eng.now() + r.expires_in * 1000));
    await setSetting(eng.db, 'token_refresh_error', '');
    report.tokenRefresh = 'refreshed';
  } catch (e: any) {
    await setSetting(eng.db, 'token_refresh_error', String(e?.message ?? e).slice(0, 300));
    // Tokens can only be refreshed once they are 24h old: try again tomorrow.
    await setSetting(eng.db, 'token_refresh_tried_at', String(eng.now() - 6 * DAY));
    report.tokenRefresh = `failed: ${e?.message ?? e}`;
  }
}


/** "Next post" automations connect to the first post published after they were set up whose caption has the keyword. */
async function connectNextPost(eng: Engine, report: CronReport) {
  const autos = await eng.automations();
  const waiting = autos.filter((a) => a.mode === 'next' && !a.media_id);
  if (!waiting.length || !eng.hasBudget(1, 4)) return;
  const watched = new Set(
    (await eng.db.all<{ media_id: string }>('SELECT DISTINCT media_id FROM automations WHERE media_id IS NOT NULL')).map((r) => r.media_id),
  );
  const media = (await eng.graph.listMedia(10))
    .filter((m) => m.timestamp && !watched.has(m.id))
    .sort((a, b) => Date.parse(a.timestamp!) - Date.parse(b.timestamp!)); // oldest first
  const open = [...waiting]; // already oldest first
  for (const m of media) {
    const ts = Date.parse(m.timestamp!);
    const a = open.find((w) => ts >= w.enabled_at && matchKeyword(m.caption ?? '', keywordsOf(w)) !== null);
    if (!a) continue;
    if (await eng.connect(a, m.id, m.permalink, m.caption)) {
      report.connected.push(`automation ${a.id} → post ${m.id}`);
      open.splice(open.indexOf(a), 1);
    }
    if (!open.length) break;
  }
}

async function sendNudges(eng: Engine, report: CronReport) {
  const due = await eng.db.all<Run>(
    `SELECT * FROM runs WHERE nudge_due_at IS NOT NULL AND nudged_at IS NULL AND clicked_at IS NULL AND nudge_due_at <= ?
     ORDER BY nudge_due_at LIMIT 10`,
    eng.now(),
  );
  for (const run of due) {
    if (!eng.hasBudget(2, 3)) break;
    const auto = await eng.automationById(run.automation_id);
    if (!auto || !eng.windowOpen(run)) {
      await eng.db.run(
        'UPDATE runs SET nudge_due_at = NULL, reason = ?, updated_at = ? WHERE id = ?',
        `${run.reason ?? 'Link sent'} · nudge skipped (the 24-hour messaging window had closed)`, eng.now(), run.id,
      );
      report.nudgesSkipped++;
      continue;
    }
    try {
      await eng.graph.sendMessage({ id: run.user_id! }, await eng.linkMessage(run, auto, auto.nudge_text || 'Just in case you missed it 👇'));
      await eng.db.run(
        'UPDATE runs SET nudged_at = ?, reason = ?, updated_at = ? WHERE id = ?',
        eng.now(), `${run.reason ?? 'Link sent'} · nudge sent (no click after ${auto.nudge_minutes} min)`, eng.now(), run.id,
      );
      report.nudges++;
    } catch (e: any) {
      // One nudge only: never retry it.
      await eng.db.run(
        'UPDATE runs SET nudge_due_at = NULL, reason = ?, updated_at = ? WHERE id = ?',
        `${run.reason ?? 'Link sent'} · nudge failed (${String(e?.message ?? e).slice(0, 120)})`, eng.now(), run.id,
      );
      report.nudgesSkipped++;
    }
  }
}

async function retryQueued(eng: Engine, report: CronReport) {
  const due = await eng.db.all<Run>(
    'SELECT * FROM runs WHERE next_action IS NOT NULL AND retry_at <= ? ORDER BY retry_at, id LIMIT 12',
    eng.now(),
  );
  for (const run of due) {
    if (!eng.hasBudget(3, 5)) break;
    const auto = await eng.automationById(run.automation_id);
    if (run.next_action === 'private_reply') await eng.privateReply(run, auto);
    else await eng.sendLink(run, auto);
    report.retried++;
  }
  const publics = await eng.db.all<Run>(
    "SELECT * FROM runs WHERE public_status = 'retry' AND updated_at <= ? ORDER BY updated_at LIMIT 5",
    eng.now() - 5 * MINUTE,
  );
  for (const run of publics) {
    if (!eng.hasBudget(1, 3)) break;
    const auto = await eng.automationById(run.automation_id);
    if (auto) await eng.publicReply(run, auto, true);
    report.publicRetried++;
  }
}

/** Safety net for webhooks that never arrived: look at recent comments on watched posts. */
async function catchUp(eng: Engine, report: CronReport) {
  const autos = await eng.automations();
  const posts = new Map<string, Automation[]>();
  for (const a of autos) if (a.media_id) posts.set(a.media_id, [...(posts.get(a.media_id) ?? []), a]);
  const ids = [...posts.keys()].sort();
  if (!ids.length) return;
  const me = await eng.me();
  // Rotate through watched posts, 3 per run, so many automations still fit the budget.
  const cursor = Number(eng.settings.catchup_cursor || 0) % ids.length;
  const pick = ids.length <= 3 ? ids : [...ids.slice(cursor), ...ids.slice(0, cursor)].slice(0, 3);
  if (ids.length > 3) await setSetting(eng.db, 'catchup_cursor', String((cursor + 3) % ids.length));

  for (const mediaId of pick) {
    if (!eng.hasBudget(4, 8)) break;
    const since = Math.min(...posts.get(mediaId)!.map((a) => a.enabled_at));
    const comments = (await eng.graph.listComments(mediaId, 50)).filter((c) => {
      const ts = c.timestamp ? Date.parse(c.timestamp) : 0;
      const fromId = c.from?.id;
      return ts >= since && eng.now() - ts < PRIVATE_REPLY_MAX_AGE && fromId !== me.user_id && (c.username ?? c.from?.username) !== me.username;
    });
    if (!comments.length) continue;
    const keys = comments.map((c) => `c:${c.id}`);
    const seen = new Set(
      (await eng.db.all<{ source_key: string }>(
        `SELECT source_key FROM runs WHERE source_key IN (${keys.map(() => '?').join(',')})`, ...keys,
      )).map((r) => r.source_key),
    );
    for (const c of comments) {
      if (seen.has(`c:${c.id}`)) continue;
      if (!eng.hasBudget(3, 6)) return;
      const result = await eng.handleComment({
        id: c.id,
        text: c.text ?? '',
        fromId: c.from?.id,
        fromUsername: c.username ?? c.from?.username,
        mediaId,
        at: Date.parse(c.timestamp!),
      });
      if (result === 'handled') report.caughtUp++;
    }
  }
}

/** Once a day: drop dry-run outbox entries and old skipped comments to keep the database small. */
async function prune(eng: Engine) {
  const today = utcDay(eng.now());
  if (eng.settings.pruned_day === today || !eng.hasBudget(0, 4)) return;
  await eng.db.batch([
    ['DELETE FROM outbox WHERE at < ?', eng.now() - 7 * DAY],
    ["DELETE FROM runs WHERE id IN (SELECT id FROM runs WHERE status = 'skipped' AND created_at < ? LIMIT 500)", eng.now() - 60 * DAY],
    ['DELETE FROM usage_daily WHERE day < ?', utcDay(eng.now() - 60 * DAY)],
  ]);
  await setSetting(eng.db, 'pruned_day', today);
}

