#!/usr/bin/env node
// Dry-run simulator: starts a local Worker with DMS_DRY_RUN=1 (fresh database), fires
// signed fake Meta webhooks through every step of the flow, and checks what the bot
// *would* have sent. Nothing reaches Instagram. The transcript is saved to outbox/dry-run.md.
//
//   npm run simulate                 # starts its own local Worker on port 8799
//   npm run simulate -- --url http://localhost:8787   # use an already running dry-run Worker
import { spawn, execSync } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { api as rawApi, config } from './config.mjs';

const args = process.argv.slice(2);
const urlArg = args.includes('--url') ? args[args.indexOf('--url') + 1] : null;
const cfg = config();
const PORT = 8799;
cfg.url = urlArg || `http://localhost:${PORT}`;
if (!cfg.appSecret || !cfg.password) {
  console.error('Needs IG_APP_SECRET and DASHBOARD_PASSWORD in .dev.vars (copy .dev.vars.example).');
  process.exit(1);
}
const api = (p, o) => rawApi(cfg, p, o);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const MIN = 60_000;
let T0 = 0; // simulated "now", set once the Worker is up
const iso = (ms) => new Date(ms).toISOString().replace(/\.\d+Z$/, '+0000');
const ME = { user_id: '17840000000000001', username: 'my_account' };

const log = [];
const out = (s = '') => {
  console.log(s);
  log.push(s);
};
let failures = 0;
const check = (cond, label) => {
  out(`   ${cond ? '✓' : '✗ FAILED:'} ${label}`);
  if (!cond) failures++;
};

// ---- Local Worker --------------------------------------------------------------
let server;
async function startServer() {
  if (urlArg) return;
  rmSync('.wrangler/sim', { recursive: true, force: true });
  execSync('npx wrangler d1 migrations apply dms --local --persist-to .wrangler/sim', { stdio: 'ignore' });
  server = spawn('npx', ['wrangler', 'dev', '--local', '--persist-to', '.wrangler/sim', '--var', 'DMS_DRY_RUN:1', '--port', String(PORT)], {
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: true,
  });
  let logs = '';
  server.stdout.on('data', (d) => (logs += d));
  server.stderr.on('data', (d) => (logs += d));
  for (let i = 0; i < 60; i++) {
    try {
      if ((await fetch(`${cfg.url}/privacy`)).ok) return;
    } catch {}
    await sleep(1000);
  }
  console.error(logs);
  throw new Error('Local Worker did not start');
}
function stopServer() {
  if (server) try { process.kill(-server.pid); } catch {}
}

// ---- Fake Meta webhooks ----------------------------------------------------------
async function webhook(body, now, { secret = cfg.appSecret } = {}) {
  const raw = JSON.stringify(body);
  const sig = 'sha256=' + createHmac('sha256', secret).update(raw).digest('hex');
  return fetch(`${cfg.url}/api/dms/webhook`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': sig, 'X-Dry-Run-Now': String(now) },
    body: raw,
  });
}
const comment = (id, mediaId, text, from, at) =>
  webhook({ object: 'instagram', entry: [{ id: ME.user_id, time: Math.floor(at / 1000), changes: [{ field: 'comments', value: { id, text, from, media: { id: mediaId, media_product_type: 'REELS' } } }] }] }, at);
const messaging = (item, at) => webhook({ object: 'instagram', entry: [{ id: ME.user_id, time: at, messaging: [{ recipient: { id: ME.user_id }, timestamp: at, ...item }] }] }, at);
const tap = (sender, payload, at) => messaging({ sender: { id: sender }, postback: { mid: `pb_${sender}_${at}`, title: 'tap', payload } }, at);
const dm = (sender, text, at) => messaging({ sender: { id: sender }, message: { mid: `m_${sender}_${at}`, text } }, at);
const cron = (now) => api(`/api/cron/dms?now=${now}`, { method: 'POST' });
const devState = (key, value) => api('/api/dev/state', { method: 'POST', body: JSON.stringify({ key, value }) });

// ---- Reading results -----------------------------------------------------------------
let lastOutbox = 0;
let allOutbox = [];
function describe(o) {
  const p = o.payload;
  if (o.kind === 'public_reply') return `public reply under the comment: “${p.message}”`;
  const where = o.recipient.startsWith('private') ? 'private reply DM' : `DM to ${o.recipient.replace('user ', '')}`;
  if (p.text) return `${where} (plain text): “${p.text.replace(/\n+/g, ' ⏎ ')}”`;
  const t = p.attachment.payload;
  const btns = t.buttons.map((b) => (b.type === 'postback' ? `[▶ ${b.title}]` : `[🔗 ${b.title} → ${b.url.length > 60 ? b.url.slice(0, 57) + '…' : b.url}]`)).join(' ');
  return `${where}: “${t.text}” ${btns}`;
}
async function newMessages(waitMs = 1500, expectAny = true) {
  const start = Date.now();
  let rows = [];
  while (Date.now() - start < waitMs) {
    await sleep(150);
    rows = (await api(`/api/outbox?after=${lastOutbox}`)).reverse();
    if (rows.length && expectAny) {
      await sleep(250);
      rows = (await api(`/api/outbox?after=${lastOutbox}`)).reverse();
      break;
    }
  }
  if (rows.length) lastOutbox = rows[rows.length - 1].id;
  allOutbox.push(...rows);
  for (const r of rows) out(`   ↳ ${describe(r)}`);
  if (!rows.length) out('   ↳ (nothing sent)');
  return rows;
}
const quiet = () => newMessages(900, false);
async function runFor(commentOrUser) {
  const rows = await api('/api/activity?limit=200');
  return rows.find((r) => r.source_key === commentOrUser || r.user_id === commentOrUser || r.username === commentOrUser);
}
async function runByUser(u) {
  return (await api('/api/activity?limit=200')).find((r) => r.username === u || r.user_id === u);
}
const step = (n, title) => out(`\n▶ ${n}. ${title}`);

// ---- The scenario -------------------------------------------------------------------
async function main() {
  await startServer();
  T0 = Date.now() + 2000;
  if (urlArg) await api('/api/dev/reset', { method: 'POST' });
  out(`# Dry run of the comment-to-DM flow\n\nWorker: ${cfg.url} (DMS_DRY_RUN=1, fresh local database). Simulated start: ${new Date(T0).toISOString()}`);

  await devState('me', ME);
  await devState('media', [{ id: 'P1', caption: 'My morning routine. Comment GUIDE for the free guide', timestamp: iso(T0 - 2 * 24 * 60 * MIN), permalink: 'https://www.instagram.com/reel/P1/' }]);
  await devState('followers', ['u_dave']);

  step(1, 'Set up automation A on an existing reel (keywords "guide", "free guide"; follow check on; nudge after 60 min; two links)');
  const A = await api('/api/automations', {
    method: 'POST',
    body: JSON.stringify({
      name: 'Free guide reel', mode: 'post', media_id: 'P1', keywords: ['guide', 'free guide'], follow_check: true, nudge_minutes: 60,
      links: [{ title: 'Get the guide', url: 'https://example.com/guide' }, { title: 'Watch the video', url: 'https://example.com/video' }],
    }),
  });
  check(A.id && A.mode === 'post', `automation #${A.id} watching post P1`);

  step(2, '@alice comments “send me the GUIDE please” on the reel');
  await comment('c_alice', 'P1', 'send me the GUIDE please', { id: 'u_alice', username: 'alice' }, T0);
  let msgs = await newMessages();
  check(msgs.some((m) => m.kind === 'public_reply'), 'public reply posted (one line picked at random)');
  check(msgs.some((m) => m.kind === 'dm' && m.payload.attachment?.payload.buttons[0].type === 'postback'), 'opening DM sent as a private reply with one button');
  const aliceRun = await runByUser('alice');
  check(aliceRun?.status === 'waiting_tap', `status: ${aliceRun?.reason}`);

  step(3, 'Meta retries the same webhook (same comment id)');
  await comment('c_alice', 'P1', 'send me the GUIDE please', { id: 'u_alice', username: 'alice' }, T0);
  check((await quiet()).length === 0, 'handled exactly once — nothing sent twice');

  step(4, '@bob comments “is this a guidebook?” (no whole-word keyword)');
  await comment('c_bob', 'P1', 'is this a guidebook?', { id: 'u_bob', username: 'bob' }, T0 + 1000);
  check((await quiet()).length === 0, 'nothing sent');
  check((await runByUser('bob'))?.reason === "Comment doesn't contain the keyword", 'activity shows: skipped — no keyword');

  step(5, 'I comment “guide” on my own reel');
  await comment('c_me', 'P1', 'guide', { id: ME.user_id, username: ME.username }, T0 + 2000);
  check((await quiet()).length === 0, 'own comments are ignored');

  step(6, '@carol\'s comment from before the automation was switched on arrives late');
  await comment('c_carol', 'P1', 'guide', { id: 'u_carol', username: 'carol' }, A.enabled_at - 3 * 60 * MIN);
  check((await quiet()).length === 0, 'left alone (ManyChat or I may already have answered it)');
  check((await runByUser('carol'))?.status === 'skipped', `activity: ${(await runByUser('carol'))?.reason}`);

  step(7, '@alice taps “Send me the link” — she does not follow me yet');
  await tap('u_alice', `OPEN:${aliceRun.id}`, T0 + 1 * MIN);
  msgs = await newMessages();
  check(msgs[0]?.payload.attachment?.payload.buttons[0].payload === `FOLLOW:${aliceRun.id}`, 'asked to follow first, with an “I\'m following” button (ask 1 of 2)');

  step(8, '@alice taps “I\'m following” (Instagram still says she isn\'t following)');
  await tap('u_alice', `FOLLOW:${aliceRun.id}`, T0 + 2 * MIN);
  msgs = await newMessages();
  check(msgs[0]?.payload.attachment?.payload.buttons[0].type === 'postback', 'asked a second time (ask 2 of 2)');

  step(9, '@alice taps “I\'m following” again');
  await tap('u_alice', `FOLLOW:${aliceRun.id}`, T0 + 3 * MIN);
  msgs = await newMessages();
  const aliceLink = msgs[0]?.payload.attachment?.payload.buttons;
  check(aliceLink?.length === 2 && aliceLink.every((b) => b.type === 'web_url' && b.url.includes('/go/')), 'link DM sent anyway, with 2 tracked link buttons');
  check((await runByUser('u_alice'))?.status === 'link_sent', `status: ${(await runByUser('u_alice'))?.reason}`);

  step(10, 'Meta retries @alice\'s last tap');
  await tap('u_alice', `FOLLOW:${aliceRun.id}`, T0 + 3 * MIN);
  check((await quiet()).length === 0, 'duplicate tap ignored');

  step(11, '@dave (already a follower) comments “Free Guide!!”, taps, and opens the link');
  await comment('c_dave', 'P1', 'Free Guide!!', { id: 'u_dave', username: 'dave' }, T0 + 4 * MIN);
  await newMessages();
  const daveRun = await runByUser('dave');
  await tap('u_dave', `OPEN:${daveRun.id}`, T0 + 5 * MIN);
  msgs = await newMessages();
  check(msgs[0]?.payload.attachment?.payload.buttons[0].type === 'web_url', 'link sent straight away — he follows');
  const goUrl = msgs[0].payload.attachment.payload.buttons[0].url;
  const res = await fetch(goUrl, { redirect: 'manual' });
  check(res.status === 302 && res.headers.get('location') === 'https://example.com/guide', `/go/ redirect → ${res.headers.get('location')}`);
  await sleep(400);
  check((await runByUser('u_dave'))?.status === 'clicked', 'click recorded');
  const forged = goUrl.replace(/\.[^.]+$/, '.AAAAAAAAAAAAAAAAAAAAAA');
  check((await fetch(forged, { redirect: 'manual' })).status === 404, 'a forged /go/ token is rejected (404)');

  step(12, '@erin sends me “GUIDE” as a DM');
  await dm('u_erin', 'GUIDE', T0 + 6 * MIN);
  msgs = await newMessages();
  check(msgs[0]?.recipient === 'user u_erin' && msgs[0]?.payload.attachment?.payload.buttons[0].type === 'web_url', 'link sent straight away (window already open, no button step)');

  step(13, 'Seen receipt, reaction, edit and my own echo arrive');
  await messaging({ sender: { id: 'u_erin' }, read: { mid: 'x' } }, T0 + 7 * MIN);
  await messaging({ sender: { id: 'u_erin' }, reaction: { mid: 'x', action: 'react', reaction: 'love' } }, T0 + 7 * MIN);
  await messaging({ sender: { id: 'u_erin' }, message_edit: { mid: 'x', text: 'guide', num_edit: 1 } }, T0 + 7 * MIN);
  await messaging({ sender: { id: ME.user_id }, message: { mid: 'echo1', text: 'guide', is_echo: true } }, T0 + 7 * MIN);
  check((await quiet()).length === 0, 'all ignored');

  step(14, 'Security: forged signature, webhook verification challenge');
  const bad = await webhook({ object: 'instagram', entry: [] }, T0, { secret: 'wrong-secret' });
  check(bad.status === 401, 'webhook with a bad signature → 401');
  const setup = await api('/api/setup');
  const ch = await fetch(`${cfg.url}/api/dms/webhook?hub.mode=subscribe&hub.verify_token=${setup.verify_token}&hub.challenge=12345`);
  check((await ch.text()) === '12345', 'verification challenge answered with the right verify token');
  check((await fetch(`${cfg.url}/api/dms/webhook?hub.mode=subscribe&hub.verify_token=nope&hub.challenge=1`)).status === 403, 'wrong verify token → 403');
  check((await fetch(`${cfg.url}/api/automations`)).status === 401, 'automation API without the password → 401');

  step(15, 'Instagram\'s hourly limit: set the limit to what\'s already been sent, then @ivy comments');
  const used = (await api('/api/usage')).private_replies_last_hour;
  await api('/api/setup/hourly-limit', { method: 'POST', body: JSON.stringify({ limit: used }) });
  await comment('c_ivy', 'P1', 'guide 🙏', { id: 'u_ivy', username: 'ivy' }, T0 + 8 * MIN);
  msgs = await newMessages();
  check(msgs.every((m) => m.kind === 'public_reply'), 'public reply posted, private reply held back');
  check((await runByUser('ivy'))?.status === 'queued', `activity: ${(await runByUser('ivy'))?.reason}`);
  await api('/api/setup/hourly-limit', { method: 'POST', body: JSON.stringify({ limit: 750 }) });
  out('   … the limit frees up; the 5-minute cron runs');
  const r15 = await cron(T0 + 14 * MIN);
  msgs = await newMessages();
  check(r15.retried === 1 && msgs[0]?.recipient.startsWith('private reply'), 'queued private reply sent by the cron — never dropped');

  step(16, '60+ minutes later: cron checks for nudges');
  await cron(T0 + 70 * MIN);
  msgs = await newMessages();
  const nudged = msgs.map((m) => m.recipient);
  check(nudged.includes('user u_alice'), '@alice gets one nudge (link not opened yet)');
  check(!nudged.includes('user u_dave'), '@dave gets no nudge (he already opened the link)');
  await cron(T0 + 75 * MIN);
  check((await quiet()).length === 0, 'nobody is nudged twice');

  step(17, '"Next post" automation B, created with the command line: keyword "recipe", --direct');
  execSync(`node scripts/dms.mjs --keyword recipe --link "Get the recipe=https://example.com/recipe" --message "Here's the recipe 🍝" --direct`, {
    env: { ...process.env, DMS_URL: cfg.url }, stdio: 'pipe',
  }).toString().trim().split('\n').forEach((l) => out('   $ ' + l));
  const B = (await api('/api/automations')).find((a) => a.keywords.includes('recipe'));
  check(B?.waiting, 'B is waiting for my next post');
  out('   … I publish a new reel whose caption says "Comment RECIPE"');
  await devState('media', [
    { id: 'P1', caption: 'My morning routine. Comment GUIDE for the free guide', timestamp: iso(T0 - 2 * 24 * 60 * MIN), permalink: 'https://www.instagram.com/reel/P1/' },
    { id: 'P2', caption: 'Pasta in 10 minutes 🍝 Comment RECIPE and I\'ll send it', timestamp: iso(T0 + 80 * MIN), permalink: 'https://www.instagram.com/reel/P2/' },
  ]);
  const r17 = await cron(T0 + 90 * MIN);
  check(r17.connected.some((s) => s.includes('P2')), `cron connected it: ${r17.connected.join(', ')}`);
  await comment('c_frank', 'P2', 'Recipe please!', { id: 'u_frank', username: 'frank' }, T0 + 91 * MIN);
  msgs = await newMessages();
  check(msgs.some((m) => m.recipient.startsWith('private reply') && m.payload.attachment?.payload.buttons[0].type === 'web_url'), 'direct mode: the private reply is the link DM itself');

  step(18, '@hank\'s account can\'t receive buttons in a private reply');
  await comment('c_hank', 'P2', 'recipe', { id: 'nobuttons_hank', username: 'hank' }, T0 + 92 * MIN);
  msgs = await newMessages();
  check(msgs.some((m) => m.payload.text && m.payload.text.includes('/go/')), 'fell back to plain text with the (tracked) link in it');

  step(19, 'Trial reel: automation C waits for keyword "preset"; the new reel never shows in the media list');
  const C = await api('/api/automations', { method: 'POST', body: JSON.stringify({ name: 'Presets', mode: 'next', keywords: ['preset'], links: [{ title: 'Get the presets', url: 'https://example.com/presets' }] }) });
  await devState('media', [
    { id: 'P1', caption: 'My morning routine. Comment GUIDE for the free guide', timestamp: iso(T0 - 2 * 24 * 60 * MIN), permalink: 'https://www.instagram.com/reel/P1/' },
    { id: 'P2', caption: 'Pasta in 10 minutes 🍝 Comment RECIPE and I\'ll send it', timestamp: iso(T0 + 80 * MIN), permalink: 'https://www.instagram.com/reel/P2/' },
    { id: 'P3', caption: 'Trial reel: my Lightroom look', timestamp: iso(T0 + 95 * MIN), permalink: 'https://www.instagram.com/reel/P3/', in_list: false },
  ]);
  await cron(T0 + 95 * MIN);
  check((await api('/api/automations')).find((a) => a.id === C.id).waiting, 'cron can\'t see the trial reel, C keeps waiting');
  await comment('c_gina', 'P3', 'PRESET pls', { id: 'u_gina', username: 'gina' }, T0 + 96 * MIN);
  msgs = await newMessages();
  check((await api('/api/automations')).find((a) => a.id === C.id).media_id === 'P3', 'the first keyword comment connected C to the trial reel');
  check(msgs.some((m) => m.recipient.startsWith('private reply')), 'and @gina got her opening DM');

  step(20, 'A comment whose webhook never arrived (catch-up)');
  await devState('comments', {
    P1: [
      { id: 'c_jack', text: 'guide please', timestamp: iso(T0 + 100 * MIN), username: 'jack', from: { id: 'u_jack', username: 'jack' } },
      { id: 'c_alice', text: 'send me the GUIDE please', timestamp: iso(T0), username: 'alice', from: { id: 'u_alice', username: 'alice' } },
      { id: 'c_old', text: 'guide', timestamp: iso(T0 - 24 * 60 * MIN), username: 'olga', from: { id: 'u_olga', username: 'olga' } },
    ],
  });
  const r20 = await cron(T0 + 101 * MIN);
  msgs = await newMessages();
  check(r20.caughtUp === 1 && msgs.some((m) => m.recipient === 'private reply to comment c_jack'), 'cron found @jack\'s comment and handled it');
  check(!msgs.some((m) => m.recipient.includes('c_alice') || m.recipient.includes('c_old')), 'already-handled and pre-switch-on comments left alone');

  step(21, '24-hour window: @kim gets the link, then nothing happens for a day');
  await devState('followers', ['u_dave', 'u_kim']);
  await comment('c_kim', 'P1', 'guide', { id: 'u_kim', username: 'kim' }, T0 + 102 * MIN);
  await newMessages();
  await tap('u_kim', `OPEN:${(await runByUser('kim')).id}`, T0 + 103 * MIN);
  await newMessages();
  const r21 = await cron(T0 + 27 * 60 * MIN);
  check(r21.nudgesSkipped >= 1 && (await quiet()).length === 0, 'nudge skipped — the window (24h minus a 10-minute margin) had closed');

  step(22, '@erin DMs “delete my data”');
  await dm('u_erin', 'delete my data', T0 + 28 * 60 * MIN);
  await newMessages();
  check(!(await runByUser('u_erin')), 'all of @erin\'s records deleted');

  out('\n## Funnels');
  const [autos, stats] = await Promise.all([api('/api/automations'), api('/api/stats?days=0')]);
  for (const a of autos.reverse()) {
    const s = stats.find((x) => x.automation_id === a.id) || {};
    out(`   #${a.id} ${a.name}: Comments ${s.comments ?? 0} → DMs ${s.dms ?? 0} → Taps ${s.taps ?? 0} → Links ${s.links ?? 0} → Clicks ${s.clicks ?? 0}`);
  }
  out('\n## Activity (newest first)');
  for (const r of await api('/api/activity?limit=50')) out(`   ${(r.username ? '@' + r.username : r.user_id).padEnd(14)} ${(r.status).padEnd(14)} ${r.reason}`);

  out(`\n${failures ? `✗ ${failures} check(s) failed` : '✓ All checks passed'} · ${allOutbox.length} would-be messages in the outbox, nothing sent to Instagram.`);
  mkdirSync('outbox', { recursive: true });
  writeFileSync('outbox/dry-run.md', log.join('\n') + '\n');
  writeFileSync('outbox/dry-run-outbox.json', JSON.stringify(allOutbox, null, 2));
  out('Transcript saved to outbox/dry-run.md, raw outbox to outbox/dry-run-outbox.json');
}

main()
  .catch((e) => {
    console.error('\nSimulator error:', e.message);
    failures++;
  })
  .finally(() => {
    stopServer();
    process.exit(failures ? 1 : 0);
  });
