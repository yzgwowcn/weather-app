// Supabase 免费版定时保活接口：由 Vercel Cron 每日定时调用，
// 通过服务端密钥对既有表执行极轻量的真实只读查询，避免项目因长期无数据库活动自动暂停。
// 鉴权策略：
//   - 已配置 CRON_SECRET 时：严格校验 Authorization: Bearer <CRON_SECRET>（兼容 Vercel Cron 与外部监控）；
//   - 未配置 CRON_SECRET 时：仅放行 Vercel Cron 请求头（User-Agent 含 vercel-cron/1.0），并启用实例内冷却防刷。
import { timingSafeEqual } from 'node:crypto';

export const KEEPALIVE_TIMEOUT_MS = 10000;
export const DEFAULT_COOLDOWN_MS = 5 * 60 * 1000;

let lastCheckedAtMs = 0;

export function resetKeepaliveCooldown() {
  lastCheckedAtMs = 0;
}

function send(res, status, body, extraHeaders = {}) {
  res.setHeader('Cache-Control', 'no-store');
  for (const [name, value] of Object.entries(extraHeaders)) {
    res.setHeader(name, value);
  }
  res.status(status).json(body);
}

function getHeader(req, name) {
  const headers = req?.headers || {};
  const direct = headers[name] ?? headers[name.toLowerCase()];
  if (typeof direct === 'string') return direct;
  if (Array.isArray(direct) && typeof direct[0] === 'string') return direct[0];
  return '';
}

function secretMatches(actual, expected) {
  const actualBuf = Buffer.from(String(actual || ''), 'utf8');
  const expectedBuf = Buffer.from(String(expected || ''), 'utf8');
  if (actualBuf.length !== expectedBuf.length || expectedBuf.length === 0) return false;
  return timingSafeEqual(actualBuf, expectedBuf);
}

function isAuthorized(req, env) {
  const cronSecret = String(env.CRON_SECRET || '').trim();
  if (cronSecret) {
    const auth = getHeader(req, 'authorization');
    return secretMatches(auth, `Bearer ${cronSecret}`);
  }
  const userAgent = getHeader(req, 'user-agent').toLowerCase();
  return userAgent.includes('vercel-cron/1.0');
}

function supabaseConfig(env) {
  const url = String(env.SUPABASE_URL || '').replace(/\/$/, '');
  const key = env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY || '';
  if (!url || !key) return null;
  return { url, key };
}

export async function pingSupabase({ env = process.env, fetchImpl = fetch, timeoutMs = KEEPALIVE_TIMEOUT_MS } = {}) {
  const cfg = supabaseConfig(env);
  if (!cfg) return { ok: false, code: 503, error: 'SUPABASE_NOT_CONFIGURED' };

  const authHeaders = cfg.key.startsWith('sb_secret_') ? {} : { Authorization: `Bearer ${cfg.key}` };
  try {
    const response = await fetchImpl(`${cfg.url}/rest/v1/weather_ai_analyses?select=id&limit=1`, {
      method: 'GET',
      headers: {
        apikey: cfg.key,
        Accept: 'application/json',
        ...authHeaders,
      },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) {
      return { ok: false, code: 502, error: 'SUPABASE_UPSTREAM_ERROR', upstreamStatus: response.status };
    }
    return { ok: true, code: 200 };
  } catch {
    return { ok: false, code: 502, error: 'SUPABASE_UNREACHABLE' };
  }
}

export default async function handler(req, res, deps = {}) {
  const env = deps.env || process.env;
  const fetchImpl = deps.fetchImpl || fetch;
  const now = typeof deps.now === 'function' ? deps.now : Date.now;
  const cooldownMs = Number.isFinite(deps.cooldownMs) ? deps.cooldownMs : DEFAULT_COOLDOWN_MS;

  if (req.method !== 'GET') {
    return send(res, 405, { ok: false, error: 'METHOD_NOT_ALLOWED' }, { Allow: 'GET' });
  }
  if (!isAuthorized(req, env)) {
    return send(res, 401, { ok: false, error: 'UNAUTHORIZED' });
  }

  const nowMs = now();
  const hasSecret = Boolean(String(env.CRON_SECRET || '').trim());
  if (!hasSecret && lastCheckedAtMs > 0 && nowMs - lastCheckedAtMs < cooldownMs) {
    return send(res, 200, { ok: true, skipped: 'cooldown', checkedAt: new Date(lastCheckedAtMs).toISOString() });
  }

  const result = await pingSupabase({ env, fetchImpl });
  if (!result.ok) {
    console.error(`supabase-keepalive: ${result.error}${result.upstreamStatus ? ` (${result.upstreamStatus})` : ''}`);
    const payload = { ok: false, error: result.error };
    if (result.upstreamStatus) payload.upstreamStatus = result.upstreamStatus;
    return send(res, result.code, payload);
  }

  lastCheckedAtMs = nowMs;
  return send(res, 200, { ok: true, checkedAt: new Date(nowMs).toISOString() });
}
