-- Automations: what to watch and what to send.
CREATE TABLE automations (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  name            TEXT    NOT NULL DEFAULT '',
  enabled         INTEGER NOT NULL DEFAULT 1,
  enabled_at      INTEGER NOT NULL,             -- ms; comments made before this are left alone
  mode            TEXT    NOT NULL DEFAULT 'post', -- 'post' (existing post) or 'next' (waits for next post)
  media_id        TEXT,                         -- NULL while a 'next' automation is still waiting
  media_permalink TEXT,
  media_caption   TEXT,
  connected_at    INTEGER,
  keywords        TEXT    NOT NULL DEFAULT '[]', -- JSON array; empty = any comment
  public_reply    INTEGER NOT NULL DEFAULT 1,
  public_replies  TEXT    NOT NULL DEFAULT '[]', -- JSON array, one picked at random
  opening_dm      INTEGER NOT NULL DEFAULT 1,
  opening_text    TEXT    NOT NULL DEFAULT '',
  opening_button  TEXT    NOT NULL DEFAULT '',
  follow_check    INTEGER NOT NULL DEFAULT 0,
  follow_text     TEXT    NOT NULL DEFAULT '',
  follow_button   TEXT    NOT NULL DEFAULT '',
  link_text       TEXT    NOT NULL DEFAULT '',
  links           TEXT    NOT NULL DEFAULT '[]', -- JSON [{title,url}], 1-3
  nudge_minutes   INTEGER NOT NULL DEFAULT 60,   -- 0 = off
  nudge_text      TEXT    NOT NULL DEFAULT '',
  created_at      INTEGER NOT NULL,
  updated_at      INTEGER NOT NULL
);
CREATE INDEX automations_media ON automations(media_id);

-- One row per comment (or keyword DM) we saw. source_key makes handling idempotent.
CREATE TABLE runs (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  source_key       TEXT    NOT NULL UNIQUE,  -- 'c:<comment id>' or 'm:<message id>'
  source           TEXT    NOT NULL,         -- 'comment' | 'dm'
  automation_id    INTEGER,
  matched          INTEGER NOT NULL DEFAULT 0,
  media_id         TEXT,
  comment_id       TEXT,
  comment_text     TEXT,
  comment_at       INTEGER,
  user_id          TEXT,
  username         TEXT,
  status           TEXT    NOT NULL,  -- skipped|queued|waiting_tap|waiting_follow|link_sent|clicked|failed
  reason           TEXT,
  public_status    TEXT,              -- NULL (off) | sent | retry | failed
  public_text      TEXT,
  next_action      TEXT,              -- private_reply | link  (work still to do)
  retry_at         INTEGER,
  attempts         INTEGER NOT NULL DEFAULT 0,
  private_reply_at INTEGER,
  tapped_at        INTEGER,
  follow_asks      INTEGER NOT NULL DEFAULT 0,
  window_until     INTEGER,           -- last moment we may message them (24h minus 10 min margin)
  link_sent_at     INTEGER,
  nudge_due_at     INTEGER,
  nudged_at        INTEGER,
  clicked_at       INTEGER,
  clicks           INTEGER NOT NULL DEFAULT 0,
  last_postback    TEXT,
  created_at       INTEGER NOT NULL,
  updated_at       INTEGER NOT NULL
);
CREATE INDEX runs_automation ON runs(automation_id);
CREATE INDEX runs_created ON runs(created_at);
CREATE INDEX runs_private_reply ON runs(private_reply_at);
CREATE INDEX runs_retry ON runs(retry_at) WHERE next_action IS NOT NULL;
CREATE INDEX runs_public_retry ON runs(updated_at) WHERE public_status = 'retry';
CREATE INDEX runs_nudge ON runs(nudge_due_at) WHERE nudge_due_at IS NOT NULL AND nudged_at IS NULL AND clicked_at IS NULL;
CREATE INDEX runs_user ON runs(user_id);

CREATE TABLE clicks (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id        INTEGER,
  automation_id INTEGER,
  button        INTEGER,
  at            INTEGER NOT NULL
);
CREATE INDEX clicks_automation ON clicks(automation_id);

CREATE TABLE settings (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

-- Approximate self-counted usage per UTC day (Cloudflare's limits reset at 00:00 UTC).
CREATE TABLE usage_daily (
  day          TEXT PRIMARY KEY,
  requests     INTEGER NOT NULL DEFAULT 0,
  rows_written INTEGER NOT NULL DEFAULT 0,
  rows_read    INTEGER NOT NULL DEFAULT 0,
  queries      INTEGER NOT NULL DEFAULT 0
);

-- Publish time of posts we looked up, so old posts are never fetched twice.
CREATE TABLE media_cache (
  media_id   TEXT PRIMARY KEY,
  timestamp  INTEGER,
  caption    TEXT,
  permalink  TEXT,
  checked_at INTEGER NOT NULL
);

-- Dry-run mode only: messages that would have been sent, and fake Instagram state.
CREATE TABLE outbox (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  at        INTEGER NOT NULL,
  kind      TEXT NOT NULL,
  recipient TEXT NOT NULL,
  payload   TEXT NOT NULL
);
CREATE TABLE dev_state (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
