// Public pages Meta requires before an app can go Live.
import type { Env } from './types';

const esc = (s: string) => s.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!);

const shell = (title: string, body: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title>
<style>body{font:16px/1.6 system-ui,-apple-system,Segoe UI,sans-serif;max-width:720px;margin:40px auto;padding:0 20px;color:#1b1b1f}
h1{font-size:28px}h2{font-size:19px;margin-top:28px}code{background:#f2f2f5;padding:2px 5px;border-radius:4px}</style></head>
<body>${body}</body></html>`;

export const simplePage = (title: string, text: string) => shell(title, `<h1>${esc(title)}</h1><p>${esc(text)}</p>`);

function owner(env: Env) {
  const name = env.OWNER_NAME?.trim() || 'the owner of this Instagram account';
  const email = env.CONTACT_EMAIL?.trim();
  return { name: esc(name), contact: email ? `<a href="mailto:${esc(email)}">${esc(email)}</a>` : 'a direct message to our Instagram account' };
}

export function privacyHtml(env: Env, origin: string) {
  const o = owner(env);
  return shell(
    'Privacy Policy',
    `<h1>Privacy Policy</h1>
<p>This policy explains how ${o.name} ("we") handles information when you interact with our Instagram account through our automated
comment-and-message tool. The tool uses Meta's official Instagram API.</p>
<h2>What we collect</h2>
<ul>
<li>Your Instagram-scoped user ID and username, as provided by Instagram.</li>
<li>The text of comments you leave on our posts and messages you send to our account that contain a keyword.</li>
<li>Which buttons you tapped in our messages, and whether and when you opened a link we sent you.</li>
<li>Whether you follow our account, only when a flow asks you to follow first.</li>
</ul>
<h2>Why we use it</h2>
<p>Only to reply to your comment, send you the link you asked for, send at most one reminder within Instagram's 24-hour messaging window,
and measure how well our posts perform. We do not sell, rent or share your information with anyone, and we do not use it for advertising.</p>
<h2>Where it is stored and for how long</h2>
<p>Records are stored in a private database hosted on Cloudflare. Records of comments that didn't trigger anything are deleted after
60 days. Other records are kept until you ask us to delete them or we delete the tool.</p>
<h2>Your choices</h2>
<p>You can ask us to delete everything we hold about you at any time. See <a href="${origin}/data-deletion">${origin}/data-deletion</a>.</p>
<h2>Contact</h2>
<p>Questions about this policy: ${o.contact}.</p>
<p><small>Last updated ${new Date().toISOString().slice(0, 10)}.</small></p>`,
  );
}

export function deletionHtml(env: Env, _origin: string, code?: string) {
  const o = owner(env);
  const done = code
    ? `<p><strong>Your deletion request was received and processed.</strong> Confirmation code: <code>${esc(code)}</code></p>`
    : '';
  return shell(
    'Data Deletion',
    `<h1>Delete your data</h1>${done}
<p>You can have every record our Instagram tool keeps about you deleted in either of these ways:</p>
<ol>
<li><strong>Instantly:</strong> send a direct message to our Instagram account with exactly the words <code>delete my data</code>.
The tool deletes your records straight away and confirms by message.</li>
<li><strong>By request:</strong> contact ${o.contact} with your Instagram username. We delete your records within 30 days and confirm when done.</li>
</ol>
<p>Removing our app from your Instagram settings (Settings → Apps and websites) also sends us a deletion request, which is processed automatically.</p>
<p>Deleted: your user ID, username, comment and message text, button taps and link clicks.</p>`,
  );
}
