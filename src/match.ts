// Keyword matching: case-insensitive, whole word (or whole phrase) anywhere in the text.
// "send me the GUIDE please" matches "guide"; "guidebook" does not.

export function parseKeywords(input: unknown): string[] {
  const list = Array.isArray(input) ? input : String(input ?? '').split(',');
  const out: string[] = [];
  for (const k of list) {
    const v = String(k).trim().replace(/\s+/g, ' ');
    if (v && !out.some((o) => o.toLowerCase() === v.toLowerCase())) out.push(v);
  }
  return out;
}

const cache = new Map<string, RegExp>();

function keywordRegex(keyword: string): RegExp {
  let re = cache.get(keyword);
  if (!re) {
    const body = keyword
      .trim()
      .split(/\s+/)
      .map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
      .join('\\s+');
    re = new RegExp(`(?<![\\p{L}\\p{N}_])${body}(?![\\p{L}\\p{N}_])`, 'iu');
    if (cache.size > 500) cache.clear();
    cache.set(keyword, re);
  }
  return re;
}

/**
 * Returns the keyword that matched, '' when there are no keywords (any text matches),
 * or null when nothing matched.
 */
export function matchKeyword(text: string | null | undefined, keywords: string[]): string | null {
  if (!keywords.length) return '';
  const t = String(text ?? '');
  for (const k of keywords) if (keywordRegex(k).test(t)) return k;
  return null;
}
