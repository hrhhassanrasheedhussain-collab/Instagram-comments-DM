import { Db, getSettings, setSetting } from './db';
import { Engine } from './flow';
import { FakeGraph, Graph, RealGraph } from './graph';
import type { Env } from './types';

export const isDryRun = (env: Env) => env.DMS_DRY_RUN === '1' || env.DMS_DRY_RUN === 'true';

/** The token in D1 (refreshed weekly by cron) wins, unless you've since put a new token in the Worker secret. */
export async function currentToken(env: Env, settings: Record<string, string>) {
  const secret = env.IG_ACCESS_TOKEN ?? '';
  if (settings.ig_token && secret && settings.ig_token_src === (await tokenFingerprint(secret))) return settings.ig_token;
  return secret;
}

export async function makeEngine(env: Env, db: Db, opts: { now?: () => number; baseUrl?: string } = {}): Promise<Engine> {
  const settings = await getSettings(db);
  const now = opts.now ?? (() => Date.now());
  const graph: Graph = isDryRun(env)
    ? new FakeGraph(db, now)
    : new RealGraph(await currentToken(env, settings), env.IG_API_VERSION || 'v23.0');
  const reqBase = (opts.baseUrl ?? '').replace(/\/$/, '');
  // Remember our public URL so the cron job (which has no request) can build tracked links.
  if (reqBase && reqBase.startsWith('https://') && settings.base_url !== reqBase) {
    await setSetting(db, 'base_url', reqBase);
    settings.base_url = reqBase;
  }
  const baseUrl = (env.PUBLIC_URL || reqBase || settings.base_url || '').replace(/\/$/, '');
  return new Engine(env, db, graph, settings, now, baseUrl);
}

export async function tokenFingerprint(token: string) {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token)));
  return [...d.slice(0, 8)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
