import assert from 'node:assert/strict';
import { test } from 'node:test';
import { matchKeyword, parseKeywords } from '../src/match';
import { signLink, verifyLink } from '../src/links';
import { parseWebhook } from '../src/webhook';
import { buildAutomation } from '../src/automations';

test('keywords: case-insensitive whole words anywhere', () => {
  assert.equal(matchKeyword('send me the GUIDE please', ['guide']), 'guide');
  assert.equal(matchKeyword('Guide!!', ['guide']), 'guide');
  assert.equal(matchKeyword('#guide', ['guide']), 'guide');
  assert.equal(matchKeyword('guidebook', ['guide']), null);
  assert.equal(matchKeyword('misguided', ['guide']), null);
  assert.equal(matchKeyword('anything', []), '');
});

test('keywords: multi-word keywords match as a phrase', () => {
  assert.equal(matchKeyword('can I get the FREE   guide?', ['free guide']), 'free guide');
  assert.equal(matchKeyword('free stuff and a guide', ['free guide']), null);
  assert.equal(matchKeyword('Café recipe', ['café']), 'café');
});

test('parseKeywords trims, dedupes and accepts comma strings', () => {
  assert.deepEqual(parseKeywords(' guide, Guide ,free  guide,,'), ['guide', 'free guide']);
});

test('signed links verify, and tampering is rejected', async () => {
  const t = await signLink('s3cret', { r: 1, a: 2, i: 0, u: 'https://example.com/x' });
  assert.deepEqual(await verifyLink('s3cret', t), { r: 1, a: 2, i: 0, u: 'https://example.com/x' });
  assert.equal(await verifyLink('other', t), null);
  const [body, sig] = t.split('.');
  const forged = Buffer.from(JSON.stringify({ r: 1, a: 2, i: 0, u: 'https://evil.example' })).toString('base64url');
  assert.equal(await verifyLink('s3cret', `${forged}.${sig}`), null);
  assert.ok(body);
});

test('webhook parsing ignores receipts, reactions, edits and echoes', () => {
  const p = parseWebhook({
    object: 'instagram',
    entry: [{
      id: '1', time: 1700000000,
      changes: [{ field: 'comments', value: { id: 'c1', text: 'guide', from: { id: 'u', username: 'x' }, media: { id: 'm' } } }],
      messaging: [
        { sender: { id: 'u' }, timestamp: 1700000000000, message: { mid: 'a', text: 'guide' } },
        { sender: { id: 'u' }, timestamp: 1700000000000, postback: { mid: 'b', payload: 'OPEN:1' } },
        { sender: { id: 'u' }, read: { mid: 'x' } },
        { sender: { id: 'u' }, reaction: { mid: 'x' } },
        { sender: { id: 'u' }, message_edit: { mid: 'x' } },
        { sender: { id: '1' }, message: { mid: 'e', text: 'hi', is_echo: true } },
      ],
    }],
  });
  assert.equal(p.comments.length, 1);
  assert.equal(p.comments[0].at, 1700000000000);
  assert.equal(p.dms.length, 1);
  assert.equal(p.postbacks.length, 1);
  assert.equal(p.ignored, 4);
});

test('automation validation enforces Instagram limits', () => {
  const ok = buildAutomation({ keywords: 'guide', links: [{ title: 'Get the guide', url: 'https://x.com' }] });
  assert.deepEqual(ok.errors, []);
  assert.equal(ok.value.mode, 'next');
  const bad = buildAutomation({ mode: 'post', links: [{ title: 'x'.repeat(21), url: 'nope' }, { title: 'a', url: 'https://a' }, { title: 'b', url: 'https://b' }, { title: 'c', url: 'https://c' }], nudge_minutes: 2000 });
  assert.ok(bad.errors.some((e) => e.includes('post to watch')));
  assert.ok(bad.errors.some((e) => e.includes('one to three')));
  assert.ok(bad.errors.some((e) => e.includes('21 characters')));
  assert.ok(bad.errors.some((e) => e.includes('not a valid')));
  assert.ok(bad.errors.some((e) => e.includes('Nudge')));
});
