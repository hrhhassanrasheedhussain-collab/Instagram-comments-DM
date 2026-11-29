#!/usr/bin/env node
// Command line for automations, so they can be set up without opening the dashboard.
//
//   npm run dms:next -- --keyword guide --link "Get the guide=https://…" --message "Here you go 👇"
//
// Talks to the Worker at DMS_URL (default http://localhost:8787) using DMS_PASSWORD
// (put both in a .env file, which is git-ignored).
import { api, config } from './config.mjs';

const HELP = `Usage: npm run dms:next -- [options]

Create (default: waits for your NEXT post)
  --keyword <word>        keyword to match; repeat or comma-separate. None = any comment
  --link "Text=https://…" link button (button text max 20 chars); repeat up to 3 times
  --message "text"        the link message (default "Here you go 👇")
  --post <url|media id>   watch a post that's already up instead of the next post
  --name "text"           a name for the dashboard
  --direct                no opening DM: the private reply is the link message itself
  --follow                ask people to follow you before sending the link
  --no-reply              don't reply publicly under the comment
  --replies "a|b|c"       public reply lines, one picked at random
  --opening "text"        opening DM text      --button "text"  its button (max 20 chars)
  --nudge <minutes>       follow-up if no link opened after N minutes (default 60, 0 = off)
  --off                   create it switched off

Manage
  --list                  show automations and their funnels
  --delete <id>           delete an automation
  --on <id> / --off <id>  switch one on or off

Config: DMS_URL and DMS_PASSWORD (environment or .env)`;

function parse(argv) {
  const o = { keywords: [], links: [], flags: new Set() };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const val = () => {
      const v = argv[++i];
      if (v === undefined || v.startsWith('--')) throw new Error(`${a} needs a value`);
      return v;
    };
    switch (a) {
      case '--keyword': case '--keywords': case '-k': o.keywords.push(...val().split(',')); break;
      case '--link': case '-l': o.links.push(val()); break;
      case '--message': case '-m': o.message = val(); break;
      case '--post': o.post = val(); break;
      case '--name': o.name = val(); break;
      case '--replies': o.replies = val(); break;
      case '--opening': o.opening = val(); break;
      case '--button': o.button = val(); break;
      case '--nudge': o.nudge = Number(val()); break;
      case '--delete': o.delete = val(); break;
      case '--on': o.on = val(); break;
      case '--off': if (argv[i + 1] && /^\d+$/.test(argv[i + 1])) o.offId = argv[++i]; else o.flags.add('off'); break;
      case '--direct': case '--follow': case '--no-reply': case '--list': case '--help': case '-h': o.flags.add(a.replace(/^-+/, '')); break;
      default: throw new Error(`Unknown option ${a}. Run with --help.`);
    }
  }
  return o;
}

function parseLink(s) {
  const m = /^(.*?)\s*=\s*(https?:\/\/\S+)$/.exec(s);
  if (!m) throw new Error(`--link "${s}" should look like "Button text=https://example.com"`);
  return { title: m[1].trim(), url: m[2] };
}

const pad = (s, n) => String(s).padEnd(n);

async function list(cfg) {
  const [autos, stats] = await Promise.all([api(cfg, '/api/automations'), api(cfg, '/api/stats?days=0')]);
  if (!autos.length) return console.log('No automations yet.');
  const by = Object.fromEntries(stats.map((s) => [s.automation_id, s]));
  for (const a of autos) {
    const s = by[a.id] || {};
    const target = a.waiting ? 'waiting for next post' : a.media_permalink || `post ${a.media_id}`;
    console.log(`#${a.id} ${a.enabled ? 'ON ' : 'OFF'} ${a.name || '(no name)'}`);
    console.log(`    keywords: ${a.keywords.length ? a.keywords.join(', ') : '(any comment)'}   watching: ${target}`);
    console.log(`    ${a.opening_dm ? 'opening DM' : 'direct link'}${a.follow_check && a.opening_dm ? ' + follow check' : ''}${a.public_reply ? ' + public reply' : ''}${a.nudge_minutes && a.opening_dm ? ` + nudge ${a.nudge_minutes} min` : ''}`);
    console.log(`    links: ${a.links.map((l) => `${l.title} → ${l.url}`).join(' | ')}`);
    console.log(`    funnel: ${['Comments', 'DMs', 'Taps', 'Links', 'Clicks'].map((l, i) => `${l} ${[s.comments, s.dms, s.taps, s.links, s.clicks][i] ?? 0}`).join(' → ')}${s.dm_triggers ? `  (+${s.dm_triggers} via DM)` : ''}`);
  }
}

async function main() {
  const o = parse(process.argv.slice(2));
  if (o.flags.has('help') || o.flags.has('h')) return console.log(HELP);
  const cfg = config();
  if (!cfg.password) throw new Error('Set DMS_PASSWORD (your dashboard password) in .env or the environment.');
  if (o.flags.has('list')) return list(cfg);
  if (o.delete) {
    await api(cfg, `/api/automations/${o.delete}`, { method: 'DELETE' });
    return console.log(`Deleted automation #${o.delete}.`);
  }
  if (o.on || o.offId) {
    const id = o.on || o.offId;
    await api(cfg, `/api/automations/${id}`, { method: 'PUT', body: JSON.stringify({ enabled: !!o.on }) });
    return console.log(`Automation #${id} switched ${o.on ? 'on' : 'off'}.`);
  }
  if (!o.links.length) throw new Error('Give at least one --link "Button text=https://…" (or --list / --help).');
  const body = {
    name: o.name ?? (o.keywords.length ? `Keyword: ${o.keywords.join(', ')}` : 'Any comment'),
    keywords: o.keywords,
    links: o.links.map(parseLink),
    opening_dm: !o.flags.has('direct'),
    follow_check: o.flags.has('follow'),
    public_reply: !o.flags.has('no-reply'),
    enabled: !o.flags.has('off'),
  };
  if (o.post) Object.assign(body, { mode: 'post', post: o.post });
  else body.mode = 'next';
  if (o.message) body.link_text = o.message;
  if (o.replies) body.public_replies = o.replies.split('|');
  if (o.opening) body.opening_text = o.opening;
  if (o.button) body.opening_button = o.button;
  if (o.nudge !== undefined) body.nudge_minutes = o.nudge;
  const a = await api(cfg, '/api/automations', { method: 'POST', body: JSON.stringify(body) });
  console.log(`✓ Created automation #${a.id} on ${cfg.url}`);
  console.log(a.waiting
    ? `  Waiting for your next post${a.keywords.length ? ` whose caption mentions "${a.keywords.join('" or "')}"` : ''} — it connects itself (checked every 5 minutes, or on the first keyword comment).`
    : `  Watching ${a.media_permalink || `post ${a.media_id}`}.`);
  console.log(`  Keywords: ${a.keywords.length ? a.keywords.join(', ') : '(any comment)'}`);
  console.log(`  Flow: ${a.public_reply ? 'public reply → ' : ''}${a.opening_dm ? `opening DM ("${a.opening_button}") → ${a.follow_check ? 'follow check → ' : ''}` : ''}link DM${a.opening_dm && a.nudge_minutes ? ` → nudge after ${a.nudge_minutes} min` : ''}`);
  console.log(`  Links: ${a.links.map((l) => `${l.title} → ${l.url}`).join(' | ')}`);
}

main().catch((e) => {
  console.error(`✗ ${e.message}`);
  process.exit(1);
});
