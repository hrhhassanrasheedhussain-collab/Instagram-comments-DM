// Instagram API with Instagram Login (graph.instagram.com). Only official endpoints.
// In dry-run mode FakeGraph is used instead: nothing leaves the Worker, every
// would-be message is written to the `outbox` table.

import type { Db } from './db';

export type ErrKind = 'rate' | 'auth' | 'temporary' | 'window' | 'other';

export class GraphError extends Error {
  constructor(
    public status: number,
    public code: number | undefined,
    public subcode: number | undefined,
    message: string,
  ) {
    super(message);
  }
  get kind(): ErrKind {
    const c = this.code;
    if (this.status === 429 || c === 4 || c === 17 || c === 32 || c === 613 || c === 80002 || c === 80006) return 'rate';
    if (c === 190 || c === 102 || this.status === 401) return 'auth';
    if (this.subcode === 2018278 || this.subcode === 2534022 || c === 551) return 'window';
    if (this.status >= 500 || c === 1 || c === 2 || this.status === 0) return 'temporary';
    return 'other';
  }
}

export interface Media {
  id: string;
  caption?: string;
  timestamp?: string;
  permalink?: string;
  media_product_type?: string;
}

export interface IgComment {
  id: string;
  text?: string;
  timestamp?: string;
  username?: string;
  from?: { id: string; username?: string };
}

export type Recipient = { comment_id: string } | { id: string };

export interface Graph {
  calls: number;
  me(): Promise<{ user_id: string; username: string }>;
  listMedia(limit: number): Promise<Media[]>;
  getMedia(id: string): Promise<Media | null>;
  listComments(mediaId: string, limit: number): Promise<IgComment[]>;
  /** true / false, or null when Instagram didn't say. */
  isFollower(userId: string): Promise<boolean | null>;
  sendMessage(recipient: Recipient, message: unknown, hintUserId?: string | null): Promise<void>;
  replyToComment(commentId: string, text: string): Promise<void>;
  subscribeApp(): Promise<unknown>;
  refreshToken(): Promise<{ access_token: string; expires_in: number }>;
}

export class RealGraph implements Graph {
  calls = 0;
  private base: string;
  constructor(private token: string, version = 'v23.0') {
    this.base = `https://graph.instagram.com/${version}`;
  }

  private async req(method: 'GET' | 'POST', path: string, params: Record<string, string> = {}, body?: unknown) {
    this.calls++;
    const url = new URL(path.startsWith('http') ? path : this.base + path);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
    url.searchParams.set('access_token', this.token);
    let res: Response;
    try {
      res = await fetch(url, {
        method,
        headers: { Authorization: `Bearer ${this.token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch (e: any) {
      throw new GraphError(0, undefined, undefined, `Network error: ${e?.message ?? e}`);
    }
    const data: any = await res.json().catch(() => ({}));
    if (!res.ok || data?.error) {
      const err = data?.error ?? {};
      throw new GraphError(res.status, err.code, err.error_subcode, err.message ?? `HTTP ${res.status}`);
    }
    return data;
  }

  me() {
    return this.req('GET', '/me', { fields: 'user_id,username' });
  }
  async listMedia(limit: number) {
    const d = await this.req('GET', '/me/media', { fields: 'id,caption,timestamp,permalink,media_product_type', limit: String(limit) });
    return (d.data ?? []) as Media[];
  }
  async getMedia(id: string) {
    try {
      return (await this.req('GET', `/${id}`, { fields: 'id,caption,timestamp,permalink,media_product_type' })) as Media;
    } catch (e) {
      if (e instanceof GraphError && e.kind === 'other') return null;
      throw e;
    }
  }
  async listComments(mediaId: string, limit: number) {
    const d = await this.req('GET', `/${mediaId}/comments`, { fields: 'id,text,timestamp,username,from', limit: String(limit) });
    return (d.data ?? []) as IgComment[];
  }
  async isFollower(userId: string) {
    const d = await this.req('GET', `/${userId}`, { fields: 'username,is_user_follow_business' });
    return typeof d.is_user_follow_business === 'boolean' ? d.is_user_follow_business : null;
  }
  async sendMessage(recipient: Recipient, message: unknown) {
    await this.req('POST', '/me/messages', {}, { recipient, message });
  }
  async replyToComment(commentId: string, text: string) {
    await this.req('POST', `/${commentId}/replies`, { message: text });
  }
  subscribeApp() {
    return this.req('POST', '/me/subscribed_apps', { subscribed_fields: 'comments,messages,messaging_postbacks' });
  }
  refreshToken() {
    return this.req('GET', 'https://graph.instagram.com/refresh_access_token', { grant_type: 'ig_refresh_token' });
  }
}

// ---- Dry run -----------------------------------------------------------------
// Fake Instagram state lives in `dev_state` (set by the simulator through /api/dev/*):
//   me         {user_id, username}
//   media      [{id, caption, timestamp, permalink, in_list}]   in_list=false mimics a trial reel
//   comments   {"<media id>": [{id, text, timestamp, from:{id,username}}]}
//   followers  ["<user id>", ...]
// Users whose id starts with "nobuttons" behave like accounts that can't receive buttons.

export const FAKE_ME = { user_id: '17840000000000001', username: 'my_account' };

export class FakeGraph implements Graph {
  calls = 0;
  constructor(private db: Db, private now: () => number) {}

  private async state<T>(key: string, fallback: T): Promise<T> {
    const row = await this.db.first<{ value: string }>('SELECT value FROM dev_state WHERE key = ?', key);
    return row ? (JSON.parse(row.value) as T) : fallback;
  }
  private async out(kind: string, recipient: string, payload: unknown) {
    await this.db.run('INSERT INTO outbox (at, kind, recipient, payload) VALUES (?, ?, ?, ?)', this.now(), kind, recipient, JSON.stringify(payload));
  }

  async me() {
    this.calls++;
    return this.state('me', FAKE_ME);
  }
  async listMedia(limit: number) {
    this.calls++;
    const media = await this.state<(Media & { in_list?: boolean })[]>('media', []);
    return media
      .filter((m) => m.in_list !== false)
      .sort((a, b) => String(b.timestamp).localeCompare(String(a.timestamp)))
      .slice(0, limit);
  }
  async getMedia(id: string) {
    this.calls++;
    return (await this.state<Media[]>('media', [])).find((m) => m.id === id) ?? null;
  }
  async listComments(mediaId: string, limit: number) {
    this.calls++;
    const all = await this.state<Record<string, IgComment[]>>('comments', {});
    return (all[mediaId] ?? []).slice(0, limit);
  }
  async isFollower(userId: string) {
    this.calls++;
    return (await this.state<string[]>('followers', [])).includes(userId);
  }
  async sendMessage(recipient: Recipient, message: any, hintUserId?: string | null) {
    this.calls++;
    const to = 'comment_id' in recipient ? `private reply to comment ${recipient.comment_id}` : `user ${recipient.id}`;
    const user = 'id' in recipient ? recipient.id : hintUserId ?? '';
    if (message?.attachment && user.startsWith('nobuttons')) {
      throw new GraphError(400, 100, 2018047, '(dry run) This account cannot receive button messages');
    }
    await this.out('dm', to, message);
  }
  async replyToComment(commentId: string, text: string) {
    this.calls++;
    await this.out('public_reply', `comment ${commentId}`, { message: text });
  }
  async subscribeApp() {
    this.calls++;
    return { success: true, dry_run: true };
  }
  async refreshToken() {
    this.calls++;
    return { access_token: 'dry-run-token', expires_in: 5_184_000 };
  }
}
