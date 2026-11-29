// The comment-to-DM flow. Everything that talks to Instagram goes through here.
//
//   comment ──► public reply (random line, optional)
//          └─► private reply: opening DM with one button ──tap──► [follow check] ──► link DM ──► [one nudge]
//                    (or, with the opening DM off, the private reply *is* the link DM)
//   keyword DM ──► link DM straight away (the 24h window is already open)

import { Db, setSetting } from './db';
import { Graph, GraphError } from './graph';
import { signLink } from './links';
import { matchKeyword, parseKeywords } from './match';
import {
  Automation, DEFAULTS, DEFAULT_HOURLY_LIMIT, Env, HOUR, LinkButton, MINUTE, PRIVATE_REPLY_MAX_AGE, Run, WINDOW_MS,
} from './types';

export interface IncomingComment {
  id: string;
  text: string;
  fromId?: string;
  fromUsername?: string;
  mediaId?: string;
  parentId?: string;
  at: number;
  ownerId?: string;
}
export interface IncomingDM {
  senderId: string;
  text: string;
  mid: string;
  at: number;
  ownerId?: string;
}
export interface IncomingPostback {
  senderId: string;
  payload: string;
  mid: string;
  at: number;
}

const json = <T>(s: string | null | undefined, fallback: T): T => {
  try {
    return s ? (JSON.parse(s) as T) : fallback;
  } catch {
    return fallback;
  }
};
export const keywordsOf = (a: Automation) => parseKeywords(json<string[]>(a.keywords, []));
export const linksOf = (a: Automation) => json<LinkButton[]>(a.links, []);

function errText(e: unknown) {
  return e instanceof Error ? e.message : String(e);
}

export class Engine {
  private autos: Automation[] | null = null;
  private hourCount: number | null = null;
  private meCache: { user_id: string; username: string } | null = null;

  constructor(
    public env: Env,
    public db: Db,
    public graph: Graph,
    public settings: Record<string, string>,
    private nowFn: () => number,
    public baseUrl: string,
  ) {}

  now() {
    return this.nowFn();
  }

  /** Free plan: 50 external subrequests and 50 D1 queries per invocation. Keep a margin. */
  hasBudget(fetches = 3, queries = 6) {
    return this.graph.calls + fetches <= 45 && this.db.queries + queries <= 45;
  }

  async me() {
    if (this.meCache) return this.meCache;
    const stored = json<{ user_id: string; username: string } | null>(this.settings.me, null);
    if (stored?.user_id) return (this.meCache = stored);
    try {
      const m = await this.graph.me();
      this.meCache = { user_id: String(m.user_id ?? ''), username: String(m.username ?? '') };
      if (this.meCache.user_id) await setSetting(this.db, 'me', JSON.stringify(this.meCache));
    } catch {
      this.meCache = { user_id: '', username: '' };
    }
    return this.meCache;
  }

  async automations(): Promise<Automation[]> {
    if (!this.autos) this.autos = await this.db.all<Automation>('SELECT * FROM automations WHERE enabled = 1 ORDER BY created_at, id');
    return this.autos;
  }

  async automationById(id: number | null): Promise<Automation | null> {
    if (id == null) return null;
    const cached = this.autos?.find((a) => a.id === id);
    return cached ?? (await this.db.first<Automation>('SELECT * FROM automations WHERE id = ?', id));
  }

  // ---- Incoming comment ------------------------------------------------------

  async handleComment(c: IncomingComment): Promise<string> {
    if (!c.id || !c.mediaId) return 'invalid';
    const me = await this.me();
    const own =
      (c.fromId && (c.fromId === me.user_id || c.fromId === c.ownerId)) ||
      (c.fromUsername && me.username && c.fromUsername.toLowerCase() === me.username.toLowerCase());
    if (own) return 'own comment';

    const autos = await this.automations();
    let watchers = autos.filter((a) => a.media_id === c.mediaId);
    if (!watchers.length) {
      const connected = await this.connectOnComment(c, autos);
      if (!connected) return 'post not watched';
      watchers = [connected];
    }

    let chosen: Automation | null = null;
    for (const a of watchers) {
      if (matchKeyword(c.text, keywordsOf(a)) !== null) {
        chosen = a;
        break;
      }
    }
    const auto = chosen ?? watchers[0];
    const now = this.now();
    let status = 'queued';
    let reason: string | null = 'Working on it…';
    if (!chosen) {
      status = 'skipped';
      reason = "Comment doesn't contain the keyword";
    } else if (Math.floor(c.at / 1000) < Math.floor(auto.enabled_at / 1000)) {
      // Meta's webhook time has 1-second resolution, so compare in whole seconds.
      status = 'skipped';
      reason = 'Comment was made before this automation was switched on — left alone';
    } else if (now - c.at > PRIVATE_REPLY_MAX_AGE) {
      status = 'skipped';
      reason = 'Comment is older than 7 days — Instagram no longer allows a private reply';
    }

    const ins = await this.db.run(
      `INSERT OR IGNORE INTO runs (source_key, source, automation_id, matched, media_id, comment_id, comment_text, comment_at,
         user_id, username, status, reason, next_action, retry_at, created_at, updated_at)
       VALUES (?, 'comment', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      `c:${c.id}`, auto.id, chosen ? 1 : 0, c.mediaId, c.id, c.text.slice(0, 1000), c.at, c.fromId, c.fromUsername,
      status, reason, status === 'queued' ? 'private_reply' : null, status === 'queued' ? now : null, now, now,
    );
    if (ins.changes === 0) return 'duplicate';
    if (status === 'skipped') return 'skipped';

    const run = { ...(await this.db.first<Run>('SELECT * FROM runs WHERE id = ?', ins.lastId))! };
    await Promise.all([
      auto.public_reply ? this.publicReply(run, auto, false) : Promise.resolve(),
      this.privateReply(run, auto),
    ]);
    return 'handled';
  }

  /** A waiting "next post" automation grabs a post nothing watches yet (catches trial reels). */
  private async connectOnComment(c: IncomingComment, autos: Automation[]): Promise<Automation | null> {
    const candidates = autos.filter((a) => a.mode === 'next' && !a.media_id && matchKeyword(c.text, keywordsOf(a)) !== null);
    if (!candidates.length) return null;
    let media = await this.db.first<{ timestamp: number | null; caption: string | null; permalink: string | null }>(
      'SELECT timestamp, caption, permalink FROM media_cache WHERE media_id = ?', c.mediaId,
    );
    if (!media) {
      let m = null;
      try {
        m = await this.graph.getMedia(c.mediaId!);
      } catch {
        return null; // try again on a later comment
      }
      media = { timestamp: m?.timestamp ? Date.parse(m.timestamp) : null, caption: m?.caption ?? null, permalink: m?.permalink ?? null };
      await this.db.run(
        'INSERT OR REPLACE INTO media_cache (media_id, timestamp, caption, permalink, checked_at) VALUES (?, ?, ?, ?, ?)',
        c.mediaId, media.timestamp, media.caption, media.permalink, this.now(),
      );
    }
    // Only posts published after the automation was set up, so old posts (maybe run by ManyChat) are never grabbed.
    if (!media.timestamp) return null;
    for (const a of candidates) {
      if (media.timestamp >= a.enabled_at && (await this.connect(a, c.mediaId!, media.permalink, media.caption))) return a;
    }
    return null;
  }

  async connect(a: Automation, mediaId: string, permalink: string | null | undefined, caption: string | null | undefined) {
    const now = this.now();
    const r = await this.db.run(
      'UPDATE automations SET media_id = ?, media_permalink = ?, media_caption = ?, connected_at = ?, updated_at = ? WHERE id = ? AND media_id IS NULL',
      mediaId, permalink ?? null, (caption ?? '').slice(0, 300), now, now, a.id,
    );
    if (r.changes) Object.assign(a, { media_id: mediaId, media_permalink: permalink ?? null, media_caption: caption ?? null, connected_at: now });
    return r.changes > 0;
  }

  // ---- Public reply ----------------------------------------------------------

  async publicReply(run: Run, auto: Automation, isRetry: boolean) {
    const options = json<string[]>(auto.public_replies, []).map((s) => s.trim()).filter(Boolean);
    const list = options.length ? options : DEFAULTS.public_replies;
    const text = list[Math.floor(Math.random() * list.length)];
    let status = 'sent';
    if (!this.hasBudget(1, 2)) {
      await this.db.run("UPDATE runs SET public_status = 'retry', updated_at = ? WHERE id = ?", this.now(), run.id);
      return;
    }
    try {
      await this.graph.replyToComment(run.comment_id!, text);
    } catch (e) {
      const k = e instanceof GraphError ? e.kind : 'temporary';
      status = !isRetry && (k === 'rate' || k === 'temporary' || k === 'auth') ? 'retry' : 'failed';
      console.log('public reply failed', run.id, errText(e));
    }
    await this.db.run('UPDATE runs SET public_status = ?, public_text = ?, updated_at = ? WHERE id = ?', status, text, this.now(), run.id);
  }

  // ---- Private reply (the first DM) -----------------------------------------

  private async overHourlyLimit(): Promise<boolean> {
    const limit = Number(this.settings.hourly_limit) || DEFAULT_HOURLY_LIMIT;
    if (this.hourCount === null) {
      const r = await this.db.first<{ n: number }>('SELECT COUNT(*) AS n FROM runs WHERE private_reply_at > ?', this.now() - HOUR);
      this.hourCount = r?.n ?? 0;
    }
    return this.hourCount >= limit;
  }

  async privateReply(run: Run, auto: Automation | null) {
    const now = this.now();
    if (!auto) return this.finish(run, 'failed', 'The automation was deleted before the DM could be sent');
    if (run.comment_at && now - run.comment_at > PRIVATE_REPLY_MAX_AGE)
      return this.finish(run, 'failed', 'Waited too long — the comment is now older than 7 days, so Instagram no longer allows a private reply');
    if (!this.hasBudget()) return this.queue(run, 'private_reply', now, 'Busy — will send on the next run (within 5 minutes)');
    if (await this.overHourlyLimit())
      return this.queue(run, 'private_reply', now + 5 * MINUTE, 'Hourly private-reply limit reached — queued, will send automatically');

    const direct = !auto.opening_dm;
    const message = direct ? await this.linkMessage(run, auto, auto.link_text || DEFAULTS.link_text) : this.openingMessage(run, auto);
    try {
      await this.graph.sendMessage({ comment_id: run.comment_id! }, message, run.user_id);
    } catch (e) {
      if (e instanceof GraphError && e.kind === 'other') {
        // Some accounts can't receive buttons in a private reply: fall back to plain text with the link in it.
        try {
          const text = await this.plainText(run, auto, direct ? auto.link_text || DEFAULTS.link_text : auto.opening_text || DEFAULTS.opening_text);
          await this.graph.sendMessage({ comment_id: run.comment_id! }, { text }, run.user_id);
          this.hourCount = (this.hourCount ?? 0) + 1;
          await this.db.run(
            `UPDATE runs SET status = 'link_sent', reason = ?, private_reply_at = ?, link_sent_at = ?, next_action = NULL, retry_at = NULL, updated_at = ? WHERE id = ?`,
            "Link sent as plain text (their account can't receive buttons)", now, now, now, run.id,
          );
          return;
        } catch (e2) {
          return this.fail(run, 'private_reply', e2);
        }
      }
      return this.fail(run, 'private_reply', e);
    }
    this.hourCount = (this.hourCount ?? 0) + 1;
    if (direct) {
      await this.db.run(
        `UPDATE runs SET status = 'link_sent', reason = 'Link sent', private_reply_at = ?, link_sent_at = ?, next_action = NULL, retry_at = NULL, updated_at = ? WHERE id = ?`,
        now, now, now, run.id,
      );
    } else {
      await this.db.run(
        `UPDATE runs SET status = 'waiting_tap', reason = ?, private_reply_at = ?, next_action = NULL, retry_at = NULL, updated_at = ? WHERE id = ?`,
        `Opening DM sent — waiting for them to tap "${auto.opening_button || DEFAULTS.opening_button}"`, now, now, run.id,
      );
    }
  }

  openingMessage(run: Run, auto: Automation) {
    return buttonTemplate(auto.opening_text || DEFAULTS.opening_text, [
      { type: 'postback', title: auto.opening_button || DEFAULTS.opening_button, payload: `OPEN:${run.id}` },
    ]);
  }

  async trackedUrl(run: Run, auto: Automation, i: number, url: string) {
    const secret = this.env.LINK_SECRET || this.env.IG_APP_SECRET;
    if (!secret || !this.baseUrl) return url; // can't track without a secret and a public URL
    return `${this.baseUrl}/go/${await signLink(secret, { r: run.id, a: auto.id, i, u: url })}`;
  }

  async linkMessage(run: Run, auto: Automation, text: string) {
    const links = linksOf(auto);
    const buttons = await Promise.all(
      links.map(async (l, i) => ({ type: 'web_url', url: await this.trackedUrl(run, auto, i, l.url), title: l.title })),
    );
    return buttonTemplate(text, buttons);
  }

  async plainText(run: Run, auto: Automation, text: string) {
    const lines = await Promise.all(linksOf(auto).map(async (l, i) => `${l.title}: ${await this.trackedUrl(run, auto, i, l.url)}`));
    return `${text}\n\n${lines.join('\n')}`.slice(0, 1000);
  }

  // ---- Button taps -------------------------------------------------------------

  async handlePostback(p: IncomingPostback): Promise<string> {
    const m = /^(OPEN|FOLLOW):(\d+)$/.exec(p.payload ?? '');
    if (!m) return 'unknown payload';
    const now = this.now();
    // Atomic de-duplication: Meta retries webhooks, a retried tap must not send twice.
    const upd = await this.db.run(
      `UPDATE runs SET last_postback = ?, user_id = ?, tapped_at = COALESCE(tapped_at, ?), window_until = ?, updated_at = ?
       WHERE id = ? AND (last_postback IS NULL OR last_postback != ?) AND private_reply_at IS NOT NULL
         AND (? = 'OPEN' OR follow_asks > 0)`,
      p.mid, p.senderId, p.at, p.at + WINDOW_MS, now, Number(m[2]), p.mid, m[1],
    );
    if (!upd.changes) return 'duplicate or unknown run';
    const run = (await this.db.first<Run>('SELECT * FROM runs WHERE id = ?', Number(m[2])))!;
    const auto = await this.automationById(run.automation_id);
    if (!auto) return 'automation deleted';

    let suffix = '';
    if (auto.follow_check) {
      let following: boolean | null = null;
      try {
        following = await this.graph.isFollower(p.senderId);
      } catch (e) {
        console.log('follow check failed', errText(e));
      }
      if (following === false && run.follow_asks < 2) return this.sendFollowAsk(run, auto);
      if (following === false) suffix = " (they still didn't show as a follower after two asks — sent anyway, Instagram can lag behind a new follow)";
      if (following === null) suffix = " (couldn't check follow status — sent anyway)";
    }
    await this.sendLink(run, auto, suffix);
    return 'link';
  }

  private async sendFollowAsk(run: Run, auto: Automation) {
    const msg = buttonTemplate(auto.follow_text || DEFAULTS.follow_text, [
      { type: 'postback', title: auto.follow_button || DEFAULTS.follow_button, payload: `FOLLOW:${run.id}` },
    ]);
    try {
      await this.graph.sendMessage({ id: run.user_id! }, msg);
    } catch (e) {
      await this.fail(run, 'link', e);
      return 'failed';
    }
    const n = run.follow_asks + 1;
    await this.db.run(
      `UPDATE runs SET status = 'waiting_follow', reason = ?, follow_asks = ?, updated_at = ? WHERE id = ?`,
      `Asked them to follow first (${n} of 2) — waiting for them to tap "${auto.follow_button || DEFAULTS.follow_button}"`, n, this.now(), run.id,
    );
    return 'follow ask';
  }

  windowOpen(run: Run) {
    return !!run.window_until && this.now() < run.window_until;
  }

  async sendLink(run: Run, auto: Automation | null, suffix = '') {
    const now = this.now();
    if (!auto) return this.finish(run, 'failed', 'The automation was deleted before the link could be sent');
    if (!this.windowOpen(run)) return this.finish(run, 'failed', 'The 24-hour messaging window closed before the link could be sent');
    if (!this.hasBudget(2, 3)) return this.queue(run, 'link', now, 'Busy — will send on the next run (within 5 minutes)');
    let reason = `Link sent${suffix}`;
    try {
      await this.graph.sendMessage({ id: run.user_id! }, await this.linkMessage(run, auto, auto.link_text || DEFAULTS.link_text));
    } catch (e) {
      if (!(e instanceof GraphError && e.kind === 'other')) return this.fail(run, 'link', e);
      try {
        await this.graph.sendMessage({ id: run.user_id! }, { text: await this.plainText(run, auto, auto.link_text || DEFAULTS.link_text) });
        reason = `Link sent as plain text (their account can't receive buttons)${suffix}`;
      } catch (e2) {
        return this.fail(run, 'link', e2);
      }
    }
    const nudgeAt = auto.nudge_minutes > 0 && !run.clicked_at ? now + auto.nudge_minutes * MINUTE : null;
    await this.db.run(
      `UPDATE runs SET status = ?, reason = ?, link_sent_at = ?, nudge_due_at = ?, nudged_at = NULL, next_action = NULL, retry_at = NULL, updated_at = ? WHERE id = ?`,
      run.clicked_at ? 'clicked' : 'link_sent', reason, now, nudgeAt, now, run.id,
    );
  }

  // ---- Keyword sent as a DM -----------------------------------------------------

  async handleDM(d: IncomingDM): Promise<string> {
    const me = await this.me();
    if (d.senderId === me.user_id || d.senderId === d.ownerId) return 'own message';
    if (/^\s*delete my data\s*$/i.test(d.text)) {
      await this.db.batch([
        ['DELETE FROM clicks WHERE run_id IN (SELECT id FROM runs WHERE user_id = ?)', d.senderId],
        ['DELETE FROM runs WHERE user_id = ?', d.senderId],
      ]);
      try {
        await this.graph.sendMessage({ id: d.senderId }, { text: 'Done — every record this bot kept about you has been deleted.' });
      } catch {}
      return 'deleted data';
    }
    const autos = (await this.automations()).filter((a) => keywordsOf(a).length > 0);
    const auto = autos.find((a) => matchKeyword(d.text, keywordsOf(a)) !== null);
    if (!auto) return 'no keyword';
    const now = this.now();
    const ins = await this.db.run(
      `INSERT OR IGNORE INTO runs (source_key, source, automation_id, matched, comment_text, comment_at, user_id, status, reason,
         window_until, tapped_at, created_at, updated_at)
       VALUES (?, 'dm', ?, 1, ?, ?, ?, 'queued', 'Working on it…', ?, ?, ?, ?)`,
      `m:${d.mid}`, auto.id, d.text.slice(0, 1000), d.at, d.senderId, d.at + WINDOW_MS, d.at, now, now,
    );
    if (!ins.changes) return 'duplicate';
    const run = (await this.db.first<Run>('SELECT * FROM runs WHERE id = ?', ins.lastId))!;
    await this.sendLink(run, auto);
    return 'link';
  }

  // ---- Bookkeeping --------------------------------------------------------------

  async queue(run: Run, action: string, at: number, reason: string) {
    await this.db.run(
      `UPDATE runs SET status = 'queued', reason = ?, next_action = ?, retry_at = ?, updated_at = ? WHERE id = ?`,
      reason, action, at, this.now(), run.id,
    );
  }

  async finish(run: Run, status: string, reason: string) {
    await this.db.run(
      'UPDATE runs SET status = ?, reason = ?, next_action = NULL, retry_at = NULL, updated_at = ? WHERE id = ?',
      status, reason, this.now(), run.id,
    );
  }

  async fail(run: Run, action: string, e: unknown) {
    const now = this.now();
    const kind = e instanceof GraphError ? e.kind : 'temporary';
    const attempts = run.attempts + 1;
    console.log('send failed', run.id, action, kind, errText(e));
    if (kind === 'rate') return this.queue(run, action, now + 15 * MINUTE, 'Instagram rate limit — queued, will retry automatically');
    if (kind === 'auth')
      return this.queue(run, action, now + 30 * MINUTE, 'Instagram token is invalid or expired — open Setup and reconnect. Will keep retrying.');
    if (kind === 'temporary' && attempts < 5) {
      await this.db.run(
        `UPDATE runs SET status = 'queued', reason = ?, next_action = ?, retry_at = ?, attempts = ?, updated_at = ? WHERE id = ?`,
        `Instagram had a temporary problem — retrying (${attempts} of 5)`, action, now + attempts * 5 * MINUTE, attempts, now, run.id,
      );
      return;
    }
    if (kind === 'window') return this.finish(run, 'failed', 'The 24-hour messaging window has closed');
    return this.finish(run, 'failed', `Instagram rejected the message: ${errText(e).slice(0, 200)}`);
  }
}

function buttonTemplate(text: string, buttons: unknown[]) {
  return { attachment: { type: 'template', payload: { template_type: 'button', text: text.slice(0, 640), buttons } } };
}
