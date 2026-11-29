export interface Env {
  DB: D1Database;
  IG_ACCESS_TOKEN?: string;
  IG_APP_SECRET?: string;
  DASHBOARD_PASSWORD?: string;
  WEBHOOK_VERIFY_TOKEN?: string;
  LINK_SECRET?: string;
  DMS_DRY_RUN?: string;
  IG_API_VERSION?: string;
  PUBLIC_URL?: string;
  OWNER_NAME?: string;
  CONTACT_EMAIL?: string;
  CF_API_TOKEN?: string;
  CF_ACCOUNT_ID?: string;
}

export interface LinkButton {
  title: string;
  url: string;
}

export interface Automation {
  id: number;
  name: string;
  enabled: number;
  enabled_at: number;
  mode: 'post' | 'next';
  media_id: string | null;
  media_permalink: string | null;
  media_caption: string | null;
  connected_at: number | null;
  keywords: string; // JSON
  public_reply: number;
  public_replies: string; // JSON
  opening_dm: number;
  opening_text: string;
  opening_button: string;
  follow_check: number;
  follow_text: string;
  follow_button: string;
  link_text: string;
  links: string; // JSON
  nudge_minutes: number;
  nudge_text: string;
  created_at: number;
  updated_at: number;
}

export interface Run {
  id: number;
  source_key: string;
  source: 'comment' | 'dm';
  automation_id: number | null;
  matched: number;
  media_id: string | null;
  comment_id: string | null;
  comment_text: string | null;
  comment_at: number | null;
  user_id: string | null;
  username: string | null;
  status: string;
  reason: string | null;
  public_status: string | null;
  public_text: string | null;
  next_action: string | null;
  retry_at: number | null;
  attempts: number;
  private_reply_at: number | null;
  tapped_at: number | null;
  follow_asks: number;
  window_until: number | null;
  link_sent_at: number | null;
  nudge_due_at: number | null;
  nudged_at: number | null;
  clicked_at: number | null;
  clicks: number;
  last_postback: string | null;
  created_at: number;
  updated_at: number;
}

export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;
export const MINUTE = 60_000;
/** Instagram's standard messaging window, minus a 10-minute safety margin. */
export const WINDOW_MS = DAY - 10 * MINUTE;
/** Private replies must be sent within 7 days of the comment. */
export const PRIVATE_REPLY_MAX_AGE = 7 * DAY;
export const DEFAULT_HOURLY_LIMIT = 750;

export const DEFAULTS = {
  public_replies: ['Sent you a DM 📩', 'In your DMs 🙌', 'Check your DMs ✨', 'Just sent it over 💌'],
  opening_text: "Hey! Thanks for the comment 🙌 Tap the button and I'll send you the link.",
  opening_button: 'Send me the link',
  follow_text: 'Almost there! Follow me first, then tap the button below and the link is yours 👇',
  follow_button: "I'm following",
  link_text: 'Here you go 👇',
  nudge_text: "Just in case you missed it, here's the link again 👇",
};
