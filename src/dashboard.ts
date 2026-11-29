// The dashboard: one self-contained page (no build step, no external assets).
export function dashboardHtml(dryRun: boolean) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Comment → DM</title>
<style>
:root{--bg:#f6f6f8;--card:#fff;--ink:#17171c;--mut:#6b6b76;--line:#e4e4ea;--acc:#d6246e;--ok:#1a8f4c;--warn:#b26a00;--bad:#c62828;--info:#2f5bd3}
*{box-sizing:border-box}body{margin:0;font:14px/1.5 system-ui,-apple-system,Segoe UI,sans-serif;background:var(--bg);color:var(--ink)}
header{background:var(--card);border-bottom:1px solid var(--line);padding:14px 22px;display:flex;gap:18px;align-items:center;flex-wrap:wrap;position:sticky;top:0;z-index:5}
header h1{font-size:17px;margin:0}nav{display:flex;gap:4px;flex-wrap:wrap}
nav button{border:0;background:none;padding:7px 12px;border-radius:8px;cursor:pointer;font:inherit;color:var(--mut)}
nav button.on{background:#f1e4ea;color:var(--acc);font-weight:600}
.badge{background:#fff3cd;color:#7a5600;border:1px solid #f0d88a;padding:2px 9px;border-radius:99px;font-size:12px;font-weight:600}
main{max-width:1100px;margin:0 auto;padding:22px}
.card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:16px 18px;margin-bottom:14px}
.row{display:flex;gap:10px;align-items:center;flex-wrap:wrap}.sp{flex:1}
.btn{border:1px solid var(--line);background:#fff;padding:7px 13px;border-radius:8px;cursor:pointer;font:inherit}
.btn.pri{background:var(--acc);border-color:var(--acc);color:#fff}.btn.sm{padding:4px 9px;font-size:13px}.btn.danger{color:var(--bad)}
.mut{color:var(--mut)}.kw{display:inline-block;background:#f1f1f5;border-radius:6px;padding:1px 7px;margin:2px 3px 2px 0;font-size:13px}
.funnel{display:grid;grid-template-columns:repeat(5,1fr);gap:8px;margin-top:12px}
.step{background:#fafafc;border:1px solid var(--line);border-radius:10px;padding:9px 10px}
.step b{display:block;font-size:20px}.step small{color:var(--mut)}
.bar{height:5px;background:#eee;border-radius:9px;margin-top:6px;overflow:hidden}.bar i{display:block;height:100%;background:var(--acc)}
table{width:100%;border-collapse:collapse}th,td{text-align:left;padding:8px 6px;border-bottom:1px solid var(--line);vertical-align:top}
th{font-size:12px;color:var(--mut);font-weight:600;text-transform:uppercase;letter-spacing:.03em}
.pill{display:inline-block;padding:1px 8px;border-radius:99px;font-size:12px;font-weight:600;white-space:nowrap}
.p-sent{background:#e3f5ea;color:var(--ok)}.p-wait{background:#e8eefc;color:var(--info)}.p-skip{background:#f0f0f3;color:var(--mut)}
.p-queue{background:#fff3e0;color:var(--warn)}.p-fail{background:#fdecea;color:var(--bad)}
.meter{margin:10px 0 16px}.meter .track{height:10px;background:#eee;border-radius:9px;overflow:hidden}.meter .track i{display:block;height:100%}
.copy{display:flex;gap:6px}.copy input{flex:1;font:13px ui-monospace,Menlo,monospace;padding:7px;border:1px solid var(--line);border-radius:8px;background:#fafafc}
dialog{border:0;border-radius:14px;padding:0;width:min(720px,96vw);max-height:92vh}dialog::backdrop{background:#0006}
dialog form{padding:20px 22px}dialog h2{margin:0 0 6px}
fieldset{border:1px solid var(--line);border-radius:10px;margin:12px 0;padding:10px 14px}legend{font-weight:600;padding:0 6px}
label{display:block;margin:7px 0 3px;font-weight:500}input[type=text],input[type=number],input[type=url],textarea,select{width:100%;padding:7px 9px;border:1px solid var(--line);border-radius:8px;font:inherit}
textarea{min-height:64px}.chk{display:flex;gap:8px;align-items:center;font-weight:600}.chk input{width:auto}
.hint{font-size:12px;color:var(--mut)}.err{background:#fdecea;color:var(--bad);border-radius:8px;padding:8px 12px;margin:8px 0;white-space:pre-line}
.links .lrow{display:grid;grid-template-columns:180px 1fr 30px;gap:6px;margin-bottom:6px}
.out{border-left:3px solid var(--acc);padding:6px 12px;margin:8px 0;background:#fafafc;border-radius:0 8px 8px 0}
.out .b{display:inline-block;border:1px solid var(--line);border-radius:8px;padding:3px 10px;margin:4px 4px 0 0;background:#fff;font-size:13px}
ol li{margin:6px 0}
</style></head><body>
<header><h1>📩 Comment → DM</h1>${dryRun ? '<span class="badge">DRY RUN — nothing is sent to Instagram</span>' : ''}
<nav id="tabs"></nav></header><main id="main"></main>
<dialog id="dlg"></dialog>
<script>
const DRY = ${dryRun ? 'true' : 'false'};
const TABS = ['Automations','Activity','Usage','Setup'].concat(DRY ? ['Outbox'] : []);
let tab = location.hash.slice(1) || 'Automations';
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
const fmt = (n) => Number(n || 0).toLocaleString();
const ago = (t) => { if (!t) return ''; const s = (Date.now() - t) / 1000; if (s < 60) return 'just now'; if (s < 3600) return Math.floor(s/60) + ' min ago'; if (s < 86400) return Math.floor(s/3600) + ' h ago'; return new Date(t).toLocaleDateString(); };
const chars = (s) => [...String(s || '')].length;
async function api(path, opts = {}) {
  const r = await fetch(path, { ...opts, headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) } });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((data.errors || [r.statusText]).join('\\n'));
  return data;
}
function nav() {
  $('#tabs').innerHTML = TABS.map((t) => '<button class="' + (t === tab ? 'on' : '') + '" data-t="' + t + '">' + t + '</button>').join('');
  document.querySelectorAll('#tabs button').forEach((b) => b.onclick = () => { tab = b.dataset.t; location.hash = tab; render(); });
}
async function render() { nav(); const m = $('#main'); m.innerHTML = '<p class="mut">Loading…</p>';
  try { await ({ Automations: renderAutos, Activity: renderActivity, Usage: renderUsage, Setup: renderSetup, Outbox: renderOutbox })[tab](m); }
  catch (e) { m.innerHTML = '<div class="err">' + esc(e.message) + '</div>'; } }

// ---------- Automations ----------
let AUTOS = [];
async function renderAutos(m) {
  const [autos, stats] = await Promise.all([api('/api/automations'), api('/api/stats?days=0')]);
  AUTOS = autos;
  const byId = Object.fromEntries(stats.map((s) => [s.automation_id, s]));
  m.innerHTML = '<div class="row" style="margin-bottom:14px"><h2 style="margin:0">Automations</h2><span class="sp"></span><button class="btn pri" id="new">+ New automation</button></div>' +
    (autos.length ? '' : '<div class="card mut">No automations yet. Create one, or from the command line: <code>npm run dms:next -- --keyword guide --link "Get the guide=https://…"</code></div>') +
    autos.map((a) => card(a, byId[a.id] || {})).join('');
  $('#new').onclick = () => edit(null);
  m.querySelectorAll('[data-edit]').forEach((b) => b.onclick = () => edit(AUTOS.find((a) => a.id == b.dataset.edit)));
  m.querySelectorAll('[data-del]').forEach((b) => b.onclick = async () => { if (confirm('Delete this automation? Its activity history is kept.')) { await api('/api/automations/' + b.dataset.del, { method: 'DELETE' }); render(); } });
  m.querySelectorAll('[data-toggle]').forEach((b) => b.onclick = async () => { const a = AUTOS.find((x) => x.id == b.dataset.toggle); await api('/api/automations/' + a.id, { method: 'PUT', body: JSON.stringify({ enabled: !a.enabled }) }); render(); });
}
function card(a, s) {
  const kw = a.keywords.length ? a.keywords.map((k) => '<span class="kw">' + esc(k) + '</span>').join('') : '<span class="mut">any comment</span>';
  const target = a.waiting ? '⏳ Waiting for your next post' + (a.keywords.length ? ' whose caption mentions the keyword' : '')
    : (a.media_permalink ? '<a href="' + esc(a.media_permalink) + '" target="_blank">' + esc(a.media_permalink) + '</a>' : 'Post ' + esc(a.media_id)) + (a.mode === 'next' && a.connected_at ? ' <span class="mut">(connected ' + ago(a.connected_at) + ')</span>' : '');
  const steps = [['Comments', s.comments], ['DMs', s.dms], ['Taps', a.opening_dm ? s.taps : null], ['Links', s.links], ['Clicks', s.clicks]];
  const top = Math.max(1, s.comments || 0, s.links || 0);
  const flags = [a.public_reply ? 'public reply' : null, a.opening_dm ? 'opening DM' : 'direct link', a.follow_check && a.opening_dm ? 'follow check' : null, a.nudge_minutes && a.opening_dm ? 'nudge after ' + a.nudge_minutes + ' min' : null].filter(Boolean).join(' · ');
  return '<div class="card"><div class="row"><b style="font-size:16px">' + esc(a.name || ('Automation #' + a.id)) + '</b>' +
    (a.enabled ? '<span class="pill p-sent">On</span>' : '<span class="pill p-skip">Off</span>') + '<span class="sp"></span>' +
    '<button class="btn sm" data-toggle="' + a.id + '">' + (a.enabled ? 'Switch off' : 'Switch on') + '</button>' +
    '<button class="btn sm" data-edit="' + a.id + '">Edit</button><button class="btn sm danger" data-del="' + a.id + '">Delete</button></div>' +
    '<div style="margin-top:6px">Keywords: ' + kw + '</div><div class="mut">Watching: ' + target + '</div><div class="mut">' + esc(flags) + '</div>' +
    '<div class="funnel">' + steps.map(([l, v], i) => '<div class="step"><small>' + l + '</small><b>' + (v == null ? '—' : fmt(v)) + '</b>' +
      (i && v != null && steps[i-1][1] ? '<small>' + Math.round(100 * v / Math.max(1, steps[i-1][1] ?? steps[0][1])) + '% of previous</small>' : '<small>&nbsp;</small>') +
      '<div class="bar"><i style="width:' + Math.min(100, 100 * (v || 0) / top) + '%"></i></div></div>').join('') + '</div>' +
    ((s.dm_triggers || s.nudges || s.failed || s.queued) ? '<div class="mut" style="margin-top:8px">' + [s.dm_triggers ? fmt(s.dm_triggers) + ' keyword DMs' : '', s.nudges ? fmt(s.nudges) + (s.nudges == 1 ? ' nudge sent' : ' nudges sent') : '', s.queued ? fmt(s.queued) + ' queued' : '', s.failed ? fmt(s.failed) + ' failed' : ''].filter(Boolean).join(' · ') + '</div>' : '') + '</div>';
}
async function edit(a) {
  const isNew = !a;
  a = a || { enabled: true, mode: 'next', keywords: [], public_reply: true, public_replies: ['Sent you a DM 📩', 'In your DMs 🙌', 'Check your DMs ✨', 'Just sent it over 💌'],
    opening_dm: true, opening_text: "Hey! Thanks for the comment 🙌 Tap the button and I'll send you the link.", opening_button: 'Send me the link',
    follow_check: false, follow_text: 'Almost there! Follow me first, then tap the button below and the link is yours 👇', follow_button: "I'm following",
    link_text: 'Here you go 👇', links: [{ title: '', url: '' }], nudge_minutes: 60, nudge_text: "Just in case you missed it, here's the link again 👇" };
  const d = $('#dlg');
  d.innerHTML = '<form method="dialog" id="f"><h2>' + (isNew ? 'New automation' : 'Edit automation') + '</h2><div id="ferr"></div>' +
    '<label>Name (just for you)</label><input type="text" name="name" value="' + esc(a.name || '') + '" placeholder="Free guide reel">' +
    '<fieldset><legend>1. Trigger</legend><label>Watch</label><select name="mode"><option value="next"' + (a.mode === 'next' ? ' selected' : '') + '>My next post (connects itself)</option><option value="post"' + (a.mode === 'post' ? ' selected' : '') + '>A post that\\'s already up</option></select>' +
    '<div id="postpick"><label>Post</label><select name="media_id"><option value="">Loading your posts…</option></select><div class="hint">Or paste a media ID / post URL: <input type="text" name="post" placeholder="https://www.instagram.com/reel/…" style="margin-top:4px"></div></div>' +
    '<label>Keywords <span class="hint">(comma separated, case doesn\\'t matter, whole words; leave empty to trigger on any comment)</span></label><input type="text" name="keywords" value="' + esc(a.keywords.join(', ')) + '" placeholder="guide, free guide">' +
    '<div class="hint">Someone DMing you a keyword triggers the same flow (link sent straight away).</div></fieldset>' +
    '<fieldset><legend>2. Public reply</legend><label class="chk"><input type="checkbox" name="public_reply"' + (a.public_reply ? ' checked' : '') + '> Reply under their comment</label><label>One line per reply — one is picked at random</label><textarea name="public_replies">' + esc(a.public_replies.join('\\n')) + '</textarea></fieldset>' +
    '<fieldset><legend>3. Opening DM</legend><label class="chk"><input type="checkbox" name="opening_dm"' + (a.opening_dm ? ' checked' : '') + '> Send an opening DM with a button first (opens the 24-hour window)</label><div class="hint">Off = the private reply is the link message itself; follow check and nudge are skipped.</div>' +
    '<label>Message</label><textarea name="opening_text">' + esc(a.opening_text) + '</textarea><label>Button text <span class="hint cc" data-for="opening_button"></span></label><input type="text" name="opening_button" value="' + esc(a.opening_button) + '"></fieldset>' +
    '<fieldset><legend>4. Follow check</legend><label class="chk"><input type="checkbox" name="follow_check"' + (a.follow_check ? ' checked' : '') + '> Ask them to follow me first</label><div class="hint">Asks at most twice; the second time they tap, the link is sent anyway (Instagram can lag behind a new follow).</div>' +
    '<label>Message</label><textarea name="follow_text">' + esc(a.follow_text) + '</textarea><label>Button text <span class="hint cc" data-for="follow_button"></span></label><input type="text" name="follow_button" value="' + esc(a.follow_button) + '"></fieldset>' +
    '<fieldset><legend>5. Link DM</legend><label>Message</label><textarea name="link_text">' + esc(a.link_text) + '</textarea><label>Link buttons (1–3; button text max 20 characters)</label><div class="links" id="links"></div><button type="button" class="btn sm" id="addlink">+ Add link</button></fieldset>' +
    '<fieldset><legend>6. Nudge</legend><label>If no link was opened after … minutes (0 = off)</label><input type="number" name="nudge_minutes" min="0" max="1380" value="' + a.nudge_minutes + '"><label>Nudge message</label><textarea name="nudge_text">' + esc(a.nudge_text) + '</textarea><div class="hint">Sent once, only while the 24-hour window is still open.</div></fieldset>' +
    '<label class="chk"><input type="checkbox" name="enabled"' + (a.enabled ? ' checked' : '') + '> Switched on <span class="hint">(comments made before it was switched on are left alone)</span></label>' +
    '<div class="row" style="margin-top:16px"><span class="sp"></span><button type="button" class="btn" id="cancel">Cancel</button><button class="btn pri" id="save">Save</button></div></form>';
  const f = $('#f', d);
  const links = $('#links', d);
  const addLink = (l) => { if (links.children.length >= 3) return; const r = document.createElement('div'); r.className = 'lrow';
    r.innerHTML = '<input type="text" placeholder="Get the guide" value="' + esc(l.title) + '"><input type="url" placeholder="https://…" value="' + esc(l.url) + '"><button type="button" class="btn sm">✕</button>';
    r.querySelector('button').onclick = () => r.remove(); links.appendChild(r); };
  a.links.forEach(addLink); if (!a.links.length) addLink({ title: '', url: '' });
  $('#addlink', d).onclick = () => addLink({ title: '', url: '' });
  const cc = () => d.querySelectorAll('.cc').forEach((s) => { const n = chars(f[s.dataset.for].value); s.textContent = '(' + n + '/20)'; s.style.color = n > 20 ? 'var(--bad)' : ''; });
  f.addEventListener('input', cc); cc();
  const pick = $('#postpick', d); const showPick = () => pick.style.display = f.mode.value === 'post' ? '' : 'none'; f.mode.onchange = showPick; showPick();
  api('/api/media').then((media) => { f.media_id.innerHTML = '<option value="">— choose —</option>' + media.map((m) => '<option value="' + m.id + '"' + (m.id === a.media_id ? ' selected' : '') + '>' +
    esc((m.timestamp || '').slice(0, 10) + ' · ' + (m.caption || '(no caption)').slice(0, 60)) + (m.watched && m.id !== a.media_id ? ' (already watched)' : '') + '</option>').join('') +
    (a.media_id && !media.some((m) => m.id === a.media_id) ? '<option value="' + esc(a.media_id) + '" selected>Post ' + esc(a.media_id) + '</option>' : ''); })
    .catch((e) => { f.media_id.innerHTML = '<option value="' + esc(a.media_id || '') + '">' + (a.media_id ? 'Post ' + esc(a.media_id) : "Couldn't load posts") + '</option>'; });
  $('#cancel', d).onclick = () => d.close();
  f.onsubmit = async (ev) => { ev.preventDefault();
    const body = { name: f.name.value, mode: f.mode.value, keywords: f.keywords.value, public_reply: f.public_reply.checked,
      public_replies: f.public_replies.value.split('\\n').map((s) => s.trim()).filter(Boolean), opening_dm: f.opening_dm.checked,
      opening_text: f.opening_text.value, opening_button: f.opening_button.value, follow_check: f.follow_check.checked, follow_text: f.follow_text.value,
      follow_button: f.follow_button.value, link_text: f.link_text.value, nudge_minutes: Number(f.nudge_minutes.value), nudge_text: f.nudge_text.value,
      enabled: f.enabled.checked, links: [...links.children].map((r) => ({ title: r.children[0].value.trim(), url: r.children[1].value.trim() })).filter((l) => l.title || l.url) };
    if (body.mode === 'post') { if (f.post.value.trim()) body.post = f.post.value.trim(); else body.media_id = f.media_id.value; }
    try { await api(isNew ? '/api/automations' : '/api/automations/' + a.id, { method: isNew ? 'POST' : 'PUT', body: JSON.stringify(body) }); d.close(); render(); }
    catch (e) { $('#ferr', d).innerHTML = '<div class="err">' + esc(e.message) + '</div>'; d.querySelector('form').scrollTop = 0; $('#ferr', d).scrollIntoView(); } };
  d.showModal();
}

// ---------- Activity ----------
const PILL = { link_sent: ['Sent', 'p-sent'], clicked: ['Clicked', 'p-sent'], waiting_tap: ['Waiting for tap', 'p-wait'], waiting_follow: ['Waiting for follow', 'p-wait'],
  skipped: ['Skipped', 'p-skip'], queued: ['Queued', 'p-queue'], failed: ['Failed', 'p-fail'] };
async function renderActivity(m) {
  const autos = await api('/api/automations');
  const sel = new URLSearchParams(location.search).get('a') || '';
  const rows = await api('/api/activity?limit=150' + (sel ? '&automation=' + sel : ''));
  m.innerHTML = '<div class="row" style="margin-bottom:12px"><h2 style="margin:0">Recent activity</h2><span class="sp"></span><select id="af" style="width:auto"><option value="">All automations</option>' +
    autos.map((a) => '<option value="' + a.id + '"' + (sel == a.id ? ' selected' : '') + '>' + esc(a.name || '#' + a.id) + '</option>').join('') + '</select><button class="btn" id="rf">Refresh</button></div>' +
    '<div class="card" style="padding:4px 12px"><table><thead><tr><th>When</th><th>Who</th><th>Comment / message</th><th>Result</th></tr></thead><tbody>' +
    (rows.length ? rows.map((r) => { const p = PILL[r.status] || [r.status, 'p-skip'];
      return '<tr><td class="mut" title="' + new Date(r.created_at).toLocaleString() + '">' + ago(r.created_at) + '</td><td>' + (r.username ? '@' + esc(r.username) : '<span class="mut">' + esc(r.user_id || '') + '</span>') +
        '<div class="hint">' + esc(r.automation_name || (r.automation_id ? 'deleted automation' : '')) + (r.source === 'dm' ? ' · via DM' : '') + '</div></td><td>' + esc(r.comment_text) + '</td><td><span class="pill ' + p[1] + '">' + p[0] + '</span> ' + esc(r.reason || '') +
        (r.public_status ? '<div class="hint">Public reply: ' + esc(r.public_status === 'sent' ? '“' + r.public_text + '”' : r.public_status === 'retry' ? 'will retry' : 'failed') + '</div>' : '') + '</td></tr>'; }).join('')
      : '<tr><td colspan="4" class="mut">Nothing yet. Comments on watched posts show up here.</td></tr>') + '</tbody></table></div>';
  $('#af').onchange = (e) => { history.replaceState(null, '', '?a=' + e.target.value + '#Activity'); render(); };
  $('#rf').onclick = render;
}

// ---------- Usage ----------
function meter(label, used, limit, note) {
  const pct = Math.min(100, 100 * used / limit); const color = pct > 85 ? 'var(--bad)' : pct > 60 ? 'var(--warn)' : 'var(--ok)';
  return '<div class="meter"><div class="row"><b>' + label + '</b><span class="sp"></span><span>' + fmt(used) + ' / ' + fmt(limit) + ' (' + pct.toFixed(pct < 1 ? 2 : 0) + '%)</span></div>' +
    '<div class="track"><i style="width:' + Math.max(pct, 0.5) + '%;background:' + color + '"></i></div>' + (note ? '<div class="hint">' + note + '</div>' : '') + '</div>';
}
async function renderUsage(m) {
  const u = await api('/api/usage'); const t = u.today; const cf = u.cloudflare;
  m.innerHTML = '<h2>Free plan usage today</h2><p class="mut">Cloudflare\\'s daily limits reset at 00:00 UTC. On the free plan nothing is ever charged — if a limit is hit, requests fail until the reset.</p>' +
    '<div class="card"><h3 style="margin-top:0">Counted by the bot (approximate)</h3>' +
    meter('Worker requests', t.requests, u.limits.requests, 'Webhooks, link clicks, dashboard and cron runs.') +
    meter('D1 rows written', t.rows_written, u.limits.rows_written, 'About 2–4 writes per comment handled.') +
    meter('D1 rows read', t.rows_read, u.limits.rows_read) +
    meter('Private replies in the last hour', u.private_replies_last_hour, u.hourly_limit, 'Instagram allows about 750 an hour. Anything over is queued and sent later, never dropped.') +
    '<div class="hint">CPU: each request must stay under ' + u.limits.cpu_ms + ' ms. Meta is answered before any sending happens, and network waits don\\'t count as CPU.</div></div>' +
    '<div class="card"><h3 style="margin-top:0">Exact numbers from Cloudflare</h3>' + (cf && !cf.error ?
      meter('Worker requests (all your Workers)', cf.requests, u.limits.requests) + meter('D1 rows written', cf.rows_written, u.limits.rows_written) + meter('D1 rows read', cf.rows_read, u.limits.rows_read) +
      '<p>CPU time per request: median <b>' + cf.cpu_p50_ms.toFixed(2) + ' ms</b>, 99th percentile <b>' + cf.cpu_p99_ms.toFixed(2) + ' ms</b> (limit 10 ms). Errors today: ' + fmt(cf.errors) + '.</p>'
      : (cf && cf.error ? '<div class="err">' + esc(cf.error) + '</div>' : '<p class="mut">Optional. To see exact requests, CPU time and database numbers, create a free Cloudflare API token with <b>Account Analytics: Read</b> and run <code>npx wrangler secret put CF_API_TOKEN</code> and <code>npx wrangler secret put CF_ACCOUNT_ID</code>.</p>')) + '</div>' +
    '<div class="card"><h3 style="margin-top:0">Last 7 days</h3><table><tr><th>Day (UTC)</th><th>Requests</th><th>Rows written</th><th>Rows read</th></tr>' +
    u.history.map((h) => '<tr><td>' + h.day + '</td><td>' + fmt(h.requests) + '</td><td>' + fmt(h.rows_written) + '</td><td>' + fmt(h.rows_read) + '</td></tr>').join('') + '</table></div>';
}

// ---------- Setup ----------
const copyBox = (v) => '<div class="copy"><input readonly value="' + esc(v) + '"><button class="btn sm" onclick="navigator.clipboard.writeText(this.previousElementSibling.value);this.textContent=\\'Copied\\'">Copy</button></div>';
const ok = (b, yes, no) => b ? '<span class="pill p-sent">✓ ' + yes + '</span>' : '<span class="pill p-fail">✗ ' + no + '</span>';
async function renderSetup(m) {
  const s = await api('/api/setup');
  m.innerHTML = '<h2>Setup</h2><div class="card"><h3 style="margin-top:0">Paste these into Meta</h3>' +
    '<label>Webhook callback URL</label>' + copyBox(s.webhook_url) + '<label>Verify token</label>' + copyBox(s.verify_token || '(set IG_APP_SECRET first)') +
    '<label>Webhook fields to subscribe</label><p>' + s.fields.map((f) => '<span class="kw">' + f + '</span>').join('') + '</p>' +
    '<label>Privacy policy URL</label>' + copyBox(s.privacy_url) + '<label>Data deletion URL</label>' + copyBox(s.deletion_url) +
    (s.owner.name && s.owner.email ? '' : '<div class="err">Fill in OWNER_NAME and CONTACT_EMAIL in wrangler.toml and redeploy — they appear on the privacy page Meta reviews.</div>') + '</div>' +
    '<div class="card"><h3 style="margin-top:0">Status</h3><p>' + ok(s.secrets.IG_APP_SECRET, 'App secret set', 'IG_APP_SECRET missing') + ' ' + ok(s.secrets.IG_ACCESS_TOKEN, 'Instagram token set', 'IG_ACCESS_TOKEN missing') + ' ' +
    ok(s.account, s.account ? 'Connected as @' + esc(s.account.username) : '', 'Instagram account not reachable') + '</p>' + (s.account_error ? '<div class="err">' + esc(s.account_error) + '</div>' : '') +
    '<p class="mut">Token: ' + (s.token.expires_at ? 'auto-refreshed, valid until ' + new Date(s.token.expires_at).toLocaleDateString() : 'refreshed automatically every 7 days (tokens last 60 days)') + (s.token.error ? ' — last refresh failed: ' + esc(s.token.error) : '') + '</p>' +
    '<div class="row"><button class="btn" id="sub">Subscribe my account to webhooks</button><span id="subr" class="mut"></span></div>' +
    '<div class="row" style="margin-top:12px"><span>Private-reply limit per hour</span><input type="number" id="hl" min="1" max="750" value="' + s.hourly_limit + '" style="width:110px"><button class="btn sm" id="hls">Save</button></div></div>' +
    '<div class="card"><h3 style="margin-top:0">Checklist</h3><ol>' +
    '<li>Meta app with the use case <b>Manage messaging & content on Instagram</b>; permissions <code>instagram_business_manage_comments</code> and <code>instagram_business_manage_messages</code>.</li>' +
    '<li>Instagram → API setup with Instagram login: add your account, generate a token → <code>npx wrangler secret put IG_ACCESS_TOKEN</code>.</li>' +
    '<li>Configure webhooks with the URL and verify token above; subscribe to <code>comments</code>, <code>messages</code>, <code>messaging_postbacks</code>; switch on the webhook subscription for your account (or press the button above).</li>' +
    '<li>App settings → Basic: privacy policy + data deletion URLs, then switch the app to <b>Live</b>.</li>' +
    '<li>Phone: Instagram → Settings → Messages and story replies → Message controls → Connected tools → <b>Allow access to messages</b>.</li>' +
    '<li>Test from a second account on a reel nothing else watches. Never run ManyChat and this bot on the same post.</li></ol></div>' +
    '<div class="card"><h3 style="margin-top:0">Delete someone\\'s data</h3><div class="row"><input type="text" id="du" placeholder="@username or user id" style="flex:1"><button class="btn danger" id="dd">Delete</button><span id="ddr" class="mut"></span></div></div>';
  $('#sub').onclick = async () => { $('#subr').textContent = '…'; try { await api('/api/setup/subscribe', { method: 'POST' }); $('#subr').textContent = 'Subscribed ✓'; } catch (e) { $('#subr').textContent = e.message; } };
  $('#hls').onclick = async () => { try { await api('/api/setup/hourly-limit', { method: 'POST', body: JSON.stringify({ limit: Number($('#hl').value) }) }); $('#hls').textContent = 'Saved'; } catch (e) { alert(e.message); } };
  $('#dd').onclick = async () => { if (!$('#du').value || !confirm('Delete all records for ' + $('#du').value + '?')) return; const r = await api('/api/data/delete', { method: 'POST', body: JSON.stringify({ user: $('#du').value }) }); $('#ddr').textContent = r.deleted_records + ' records deleted'; };
}

// ---------- Outbox (dry run) ----------
async function renderOutbox(m) {
  const rows = await api('/api/outbox');
  const body = (p) => { if (p.text) return esc(p.text).replace(/\\n/g, '<br>'); if (p.message) return esc(p.message);
    const t = p.attachment?.payload; if (!t) return '<code>' + esc(JSON.stringify(p)) + '</code>';
    return esc(t.text).replace(/\\n/g, '<br>') + '<div>' + t.buttons.map((b) => '<span class="b">' + (b.type === 'web_url' ? '🔗 ' : '▶ ') + esc(b.title) + '</span>' + (b.type === 'web_url' ? '<span class="hint"> ' + esc(b.url.slice(0, 70)) + '…</span>' : '<span class="hint"> payload ' + esc(b.payload) + '</span>')).join('<br>') + '</div>'; };
  m.innerHTML = '<div class="row"><h2>Dry-run outbox</h2><span class="sp"></span><button class="btn" id="rf">Refresh</button></div><p class="mut">Messages that would have been sent to Instagram, newest first.</p>' +
    (rows.length ? rows.map((r) => '<div class="out"><div class="hint">' + new Date(r.at).toLocaleString() + ' · ' + (r.kind === 'dm' ? 'DM' : 'Public reply') + ' → ' + esc(r.recipient) + '</div>' + body(r.payload) + '</div>').join('') : '<div class="card mut">Empty. Run <code>npm run simulate</code>.</div>');
  $('#rf').onclick = render;
}
window.addEventListener('hashchange', () => { const t = location.hash.slice(1); if (TABS.includes(t) && t !== tab) { tab = t; render(); } });
render();
</script></body></html>`;
}
