// Where the CLI and simulator find the Worker and its password.
// Order: environment variables, then .env, then .dev.vars (local development).
import { existsSync, readFileSync } from 'node:fs';

function readVars(file) {
  if (!existsSync(file)) return {};
  const out = {};
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (m) out[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
  return out;
}

export function config() {
  const env = { ...readVars('.dev.vars'), ...readVars('.env'), ...process.env };
  return {
    url: (env.DMS_URL || 'http://localhost:8787').replace(/\/$/, ''),
    password: env.DMS_PASSWORD || env.DASHBOARD_PASSWORD || '',
    appSecret: env.IG_APP_SECRET || '',
  };
}

export async function api(cfg, path, opts = {}) {
  const res = await fetch(cfg.url + path, {
    ...opts,
    headers: { Authorization: `Bearer ${cfg.password}`, 'Content-Type': 'application/json', ...(opts.headers || {}) },
  });
  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    data = { errors: [text.slice(0, 300)] };
  }
  if (!res.ok) {
    const err = new Error((data.errors || [`HTTP ${res.status}`]).join('\n'));
    err.status = res.status;
    throw err;
  }
  return data;
}
