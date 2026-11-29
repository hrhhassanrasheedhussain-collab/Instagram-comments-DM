// Validation for automation settings, shared by the dashboard and the command line.

import { parseKeywords } from './match';
import { Automation, DEFAULTS, LinkButton } from './types';

export const chars = (s: string) => [...s].length; // Instagram counts characters, not bytes

export interface AutomationInput {
  name?: string;
  enabled?: boolean;
  mode?: 'post' | 'next';
  media_id?: string | null;
  media_permalink?: string | null;
  keywords?: string[] | string;
  public_reply?: boolean;
  public_replies?: string[];
  opening_dm?: boolean;
  opening_text?: string;
  opening_button?: string;
  follow_check?: boolean;
  follow_text?: string;
  follow_button?: string;
  link_text?: string;
  links?: LinkButton[];
  nudge_minutes?: number;
  nudge_text?: string;
}

const bool = (v: unknown, d: boolean) => (v === undefined ? d : v === true || v === 1 || v === '1' || v === 'true');
const str = (v: unknown, d: string) => (v === undefined || v === null ? d : String(v).trim());

/** Merges input over an existing automation (or defaults) and validates the result. */
export function buildAutomation(input: AutomationInput, existing?: Automation) {
  const errors: string[] = [];
  const ex = existing;
  const parse = <T>(s: string | undefined, d: T): T => {
    try {
      return s ? JSON.parse(s) : d;
    } catch {
      return d;
    }
  };

  const mode = (input.mode ?? ex?.mode ?? (input.media_id ? 'post' : 'next')) as 'post' | 'next';
  if (mode !== 'post' && mode !== 'next') errors.push('mode must be "post" or "next"');
  let media_id = input.media_id !== undefined ? (input.media_id ? String(input.media_id).trim() : null) : ex?.media_id ?? null;
  if (mode === 'post' && !media_id) errors.push('Pick the post to watch (or use "next post" mode)');
  if (mode === 'next' && input.media_id === undefined && !ex) media_id = null;

  const keywords = input.keywords !== undefined ? parseKeywords(input.keywords) : parse<string[]>(ex?.keywords, []);
  const public_replies = (input.public_replies ?? parse<string[]>(ex?.public_replies, DEFAULTS.public_replies))
    .map((s) => String(s).trim())
    .filter(Boolean);
  const links = (input.links ?? parse<LinkButton[]>(ex?.links, [])).map((l) => ({ title: str(l?.title, ''), url: str(l?.url, '') }));

  const v = {
    name: str(input.name, ex?.name ?? ''),
    enabled: bool(input.enabled, ex ? !!ex.enabled : true),
    mode,
    media_id,
    media_permalink: input.media_permalink !== undefined ? input.media_permalink : ex?.media_permalink ?? null,
    keywords,
    public_reply: bool(input.public_reply, ex ? !!ex.public_reply : true),
    public_replies,
    opening_dm: bool(input.opening_dm, ex ? !!ex.opening_dm : true),
    opening_text: str(input.opening_text, ex?.opening_text || DEFAULTS.opening_text),
    opening_button: str(input.opening_button, ex?.opening_button || DEFAULTS.opening_button),
    follow_check: bool(input.follow_check, ex ? !!ex.follow_check : false),
    follow_text: str(input.follow_text, ex?.follow_text || DEFAULTS.follow_text),
    follow_button: str(input.follow_button, ex?.follow_button || DEFAULTS.follow_button),
    link_text: str(input.link_text, ex?.link_text || DEFAULTS.link_text),
    links,
    nudge_minutes: input.nudge_minutes !== undefined ? Number(input.nudge_minutes) : ex?.nudge_minutes ?? 60,
    nudge_text: str(input.nudge_text, ex?.nudge_text || DEFAULTS.nudge_text),
  };

  if (v.public_reply && !v.public_replies.length) errors.push('Add at least one public reply line (or switch public replies off)');
  if (v.public_replies.some((s) => chars(s) > 300)) errors.push('Public reply lines must be 300 characters or fewer');
  if (!links.length || links.length > 3) errors.push('Add one to three link buttons');
  links.forEach((l, i) => {
    if (!l.title) errors.push(`Link ${i + 1}: button text is required`);
    if (chars(l.title) > 20) errors.push(`Link ${i + 1}: button text "${l.title}" is ${chars(l.title)} characters — Instagram allows 20`);
    if (!/^https:\/\/[^\s]+$/i.test(l.url) && !/^http:\/\/[^\s]+$/i.test(l.url)) errors.push(`Link ${i + 1}: "${l.url}" is not a valid http(s) URL`);
  });
  for (const [label, val] of [['Opening button', v.opening_button], ['Follow button', v.follow_button]] as const) {
    if (!val) errors.push(`${label} text is required`);
    if (chars(val) > 20) errors.push(`${label} text "${val}" is ${chars(val)} characters — Instagram allows 20`);
  }
  for (const [label, val] of [['Opening message', v.opening_text], ['Follow message', v.follow_text], ['Link message', v.link_text], ['Nudge message', v.nudge_text]] as const) {
    if (!val) errors.push(`${label} can't be empty`);
    if (chars(val) > 640) errors.push(`${label} must be 640 characters or fewer`);
  }
  if (!Number.isInteger(v.nudge_minutes) || v.nudge_minutes < 0 || v.nudge_minutes > 1380)
    errors.push('Nudge delay must be a whole number of minutes between 0 (off) and 1380 (23 hours)');
  if (keywords.some((k) => chars(k) > 100)) errors.push('Keywords must be 100 characters or fewer');
  return { value: v, errors };
}

export type BuiltAutomation = ReturnType<typeof buildAutomation>['value'];

/** Columns + values for INSERT/UPDATE. */
export function toRow(v: BuiltAutomation) {
  return {
    name: v.name,
    enabled: v.enabled ? 1 : 0,
    mode: v.mode,
    media_id: v.media_id,
    media_permalink: v.media_permalink,
    keywords: JSON.stringify(v.keywords),
    public_reply: v.public_reply ? 1 : 0,
    public_replies: JSON.stringify(v.public_replies),
    opening_dm: v.opening_dm ? 1 : 0,
    opening_text: v.opening_text,
    opening_button: v.opening_button,
    follow_check: v.follow_check ? 1 : 0,
    follow_text: v.follow_text,
    follow_button: v.follow_button,
    link_text: v.link_text,
    links: JSON.stringify(v.links),
    nudge_minutes: v.nudge_minutes,
    nudge_text: v.nudge_text,
  };
}

export function present(a: Automation) {
  const p = (s: string, d: unknown) => {
    try {
      return JSON.parse(s);
    } catch {
      return d;
    }
  };
  return {
    ...a,
    enabled: !!a.enabled,
    public_reply: !!a.public_reply,
    opening_dm: !!a.opening_dm,
    follow_check: !!a.follow_check,
    keywords: p(a.keywords, []),
    public_replies: p(a.public_replies, []),
    links: p(a.links, []),
    waiting: a.mode === 'next' && !a.media_id,
  };
}
