import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import handler, { resetKeepaliveCooldown } from '../api/supabase-keepalive.mjs';

function responseRecorder() {
  return {
    code: 0,
    body: null,
    headers: {},
    setHeader(name, value) { this.headers[name] = value; },
    status(code) { this.code = code; return this; },
    json(body) { this.body = body; return this; },
  };
}

test('仅允许 GET 请求并禁止缓存', async () => {
  resetKeepaliveCooldown();
  const res = responseRecorder();
  await handler({ method: 'POST', headers: {} }, res, { env: {} });
  assert.equal(res.code, 405);
  assert.equal(res.headers['Cache-Control'], 'no-store');
  assert.equal(res.headers.Allow, 'GET');
  assert.equal(res.body.error, 'METHOD_NOT_ALLOWED');
});

test('未配置 CRON_SECRET 时拒绝普通 UA，仅放行 vercel-cron 并支持实例冷却', async () => {
  resetKeepaliveCooldown();
  let calls = 0;
  const fetchImpl = async (url, init) => {
    calls += 1;
    assert.equal(url, 'https://demo.supabase.co/rest/v1/weather_ai_analyses?select=id&limit=1');
    assert.equal(init.method, 'GET');
    assert.equal(init.headers.apikey, 'sb_secret_test');
    assert.equal(init.headers.Authorization, undefined);
    return { ok: true, status: 200 };
  };
  const env = { SUPABASE_URL: 'https://demo.supabase.co/', SUPABASE_SECRET_KEY: 'sb_secret_test' };

  const blocked = responseRecorder();
  await handler({ method: 'GET', headers: { 'user-agent': 'Mozilla/5.0' } }, blocked, { env, fetchImpl });
  assert.equal(blocked.code, 401);
  assert.equal(calls, 0);

  let nowMs = 1_700_000_000_000;
  const first = responseRecorder();
  await handler(
    { method: 'GET', headers: { 'user-agent': 'vercel-cron/1.0' } },
    first,
    { env, fetchImpl, now: () => nowMs, cooldownMs: 300_000 },
  );
  assert.equal(first.code, 200);
  assert.equal(first.body.ok, true);
  assert.equal(first.body.skipped, undefined);
  assert.equal(calls, 1);

  // 冷却窗口内重复触发不再次查库
  nowMs += 60_000;
  const throttled = responseRecorder();
  await handler(
    { method: 'GET', headers: { 'user-agent': 'vercel-cron/1.0' } },
    throttled,
    { env, fetchImpl, now: () => nowMs, cooldownMs: 300_000 },
  );
  assert.equal(throttled.code, 200);
  assert.equal(throttled.body.skipped, 'cooldown');
  assert.equal(calls, 1);

  // 超过冷却窗口后恢复查库
  nowMs += 300_000;
  const afterCooldown = responseRecorder();
  await handler(
    { method: 'GET', headers: { 'user-agent': 'vercel-cron/1.0' } },
    afterCooldown,
    { env, fetchImpl, now: () => nowMs, cooldownMs: 300_000 },
  );
  assert.equal(afterCooldown.code, 200);
  assert.equal(afterCooldown.body.skipped, undefined);
  assert.equal(calls, 2);
});

test('配置 CRON_SECRET 时强制校验 Bearer 令牌并兼容旧 service_role JWT', async () => {
  resetKeepaliveCooldown();
  let seenHeaders = null;
  const fetchImpl = async (_url, init) => {
    seenHeaders = init.headers;
    return { ok: true, status: 200 };
  };
  const env = {
    CRON_SECRET: 'super-secret-token-1234',
    SUPABASE_URL: 'https://demo.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY: 'eyJ.legacy.jwt',
  };

  // 即使带 vercel-cron UA，缺少或错误的 Bearer 仍被拒绝
  const noAuth = responseRecorder();
  await handler({ method: 'GET', headers: { 'user-agent': 'vercel-cron/1.0' } }, noAuth, { env, fetchImpl });
  assert.equal(noAuth.code, 401);

  const wrongAuth = responseRecorder();
  await handler({ method: 'GET', headers: { authorization: 'Bearer wrong' } }, wrongAuth, { env, fetchImpl });
  assert.equal(wrongAuth.code, 401);

  // 合法 Bearer（包括外部监控 UA）通过并传递旧 JWT 头
  const okRes = responseRecorder();
  await handler(
    { method: 'GET', headers: { authorization: 'Bearer super-secret-token-1234', 'user-agent': 'cron-job.org' } },
    okRes,
    { env, fetchImpl },
  );
  assert.equal(okRes.code, 200);
  assert.equal(okRes.body.ok, true);
  assert.equal(seenHeaders.apikey, 'eyJ.legacy.jwt');
  assert.equal(seenHeaders.Authorization, 'Bearer eyJ.legacy.jwt');
});

test('缺少 Supabase 配置或上游异常时返回清晰状态码', async () => {
  resetKeepaliveCooldown();
  const missing = responseRecorder();
  await handler(
    { method: 'GET', headers: { 'user-agent': 'vercel-cron/1.0' } },
    missing,
    { env: { SUPABASE_URL: 'https://demo.supabase.co' } },
  );
  assert.equal(missing.code, 503);
  assert.equal(missing.body.error, 'SUPABASE_NOT_CONFIGURED');

  const paused = responseRecorder();
  await handler(
    { method: 'GET', headers: { 'user-agent': 'vercel-cron/1.0' } },
    paused,
    {
      env: { SUPABASE_URL: 'https://demo.supabase.co', SUPABASE_SECRET_KEY: 'sb_secret_test' },
      fetchImpl: async () => ({ ok: false, status: 540 }),
    },
  );
  assert.equal(paused.code, 502);
  assert.equal(paused.body.error, 'SUPABASE_UPSTREAM_ERROR');
  assert.equal(paused.body.upstreamStatus, 540);

  const unreachable = responseRecorder();
  await handler(
    { method: 'GET', headers: { 'user-agent': 'vercel-cron/1.0' } },
    unreachable,
    {
      env: { SUPABASE_URL: 'https://demo.supabase.co', SUPABASE_SECRET_KEY: 'sb_secret_test' },
      fetchImpl: async () => { throw new Error('network down'); },
    },
  );
  assert.equal(unreachable.code, 502);
  assert.equal(unreachable.body.error, 'SUPABASE_UNREACHABLE');
});

test('vercel.json 配置了兼容 Hobby 套餐的每日保活定时任务', () => {
  const vercelConfig = JSON.parse(fs.readFileSync(path.resolve('vercel.json'), 'utf8'));
  assert.ok(Array.isArray(vercelConfig.crons) && vercelConfig.crons.length >= 2);
  for (const job of vercelConfig.crons) {
    assert.equal(job.path, '/api/supabase-keepalive');
    // 精确匹配每天一次（分 时 * * *，避免 Hobby 套餐拒绝高频表达式）
    assert.match(job.schedule, /^\d{1,2} \d{1,2} \* \* \*$/);
  }
});
