// Parses Meta's webhook payload for "Instagram API with Instagram Login".
// Only three things matter: new comments, text DMs, and button taps (postbacks).
// Seen receipts, reactions, edits, deletions and our own echoes are ignored.

import type { IncomingComment, IncomingDM, IncomingPostback } from './flow';

export interface ParsedWebhook {
  comments: IncomingComment[];
  dms: IncomingDM[];
  postbacks: IncomingPostback[];
  ignored: number;
}

const toMs = (t: unknown, fallback: number) => {
  const n = Number(t);
  if (!n) return fallback;
  return n > 1e12 ? n : n * 1000;
};

export function parseWebhook(body: any, now = Date.now()): ParsedWebhook {
  const out: ParsedWebhook = { comments: [], dms: [], postbacks: [], ignored: 0 };
  if (!body || !Array.isArray(body.entry)) return out;
  for (const entry of body.entry) {
    const ownerId = entry?.id ? String(entry.id) : undefined;
    const entryAt = toMs(entry?.time, now);
    for (const ch of entry?.changes ?? []) {
      const v = ch?.value;
      if (ch?.field === 'comments' && v?.id && v?.media?.id) {
        out.comments.push({
          id: String(v.id),
          text: String(v.text ?? ''),
          fromId: v.from?.id ? String(v.from.id) : undefined,
          fromUsername: v.from?.username,
          mediaId: String(v.media.id),
          parentId: v.parent_id,
          at: entryAt,
          ownerId,
        });
      } else out.ignored++;
    }
    for (const m of entry?.messaging ?? []) {
      const senderId = m?.sender?.id ? String(m.sender.id) : '';
      const at = toMs(m?.timestamp, now);
      if (!senderId) {
        out.ignored++;
      } else if (m.postback?.payload) {
        out.postbacks.push({ senderId, payload: String(m.postback.payload), mid: String(m.postback.mid ?? `${senderId}:${at}`), at });
      } else if (
        m.message &&
        !m.message.is_echo &&
        !m.message.is_deleted &&
        !m.message.is_unsupported &&
        typeof m.message.text === 'string' &&
        m.message.mid
      ) {
        out.dms.push({ senderId, text: m.message.text, mid: String(m.message.mid), at, ownerId });
      } else {
        out.ignored++; // read receipts, reactions, message_edit, echoes, attachments
      }
    }
  }
  return out;
}
