// Usage readers against a fixture home directory shaped like the real tools' files
// (codex-cli 0.157.0, Claude Code 2.1.289, kiro-cli 2.27.1), plus the opt-in status line script.
import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { claudeCaptureFile, claudeStatusLineScript, codexLiveUsage, currentBlock, legacyClaudeCaptureFiles, LiveUsage, minimaxPlanUsage, minimaxUsage, parseMiniMaxRemains, readUsage } from '../usage';

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'hb-usage-'));
const put = (rel: string, body: string) => {
  fs.mkdirSync(path.dirname(path.join(home, rel)), { recursive: true });
  fs.writeFileSync(path.join(home, rel), body);
};
const H = 3600_000;
const now = Date.UTC(2026, 9, 5, 18, 30); // 2026-10-05 18:30 UTC
const iso = (t: number) => new Date(t).toISOString();
const sec = (t: number) => Math.floor(t / 1000);

// Codex: an older rollout with rate limits, and a newer one without (newest-first search must skip it).
put('.codex/sessions/2026/10/05/rollout-a.jsonl', [
  JSON.stringify({ timestamp: iso(now - 2 * H), type: 'event_msg', payload: { type: 'token_count', rate_limits: {
    primary: { used_percent: 28, window_minutes: 300, resets_at: sec(now + H) },
    secondary: { used_percent: 23, window_minutes: 10080, resets_at: sec(now - H) }, plan_type: 'team' } } }),
  JSON.stringify({ timestamp: iso(now - H), type: 'response_item', payload: { type: 'message' } }),
].join('\n'));
put('.codex/sessions/2026/10/05/rollout-b.jsonl', JSON.stringify({ type: 'session_meta', payload: {} }) + '\n');
fs.utimesSync(path.join(home, '.codex/sessions/2026/10/05/rollout-a.jsonl'), new Date(now - H), new Date(now - H));

// Claude: one message in an earlier block, two in the current one (one written twice while streaming).
const msg = (t: number, id: string, input: number, output: number, cacheRead = 0) =>
  JSON.stringify({ type: 'assistant', timestamp: iso(t), requestId: `r-${id}`, message: { id, usage: { input_tokens: input, output_tokens: output, cache_creation_input_tokens: 10, cache_read_input_tokens: cacheRead } } });
put('.claude/projects/-p/s1.jsonl', [
  msg(now - 7 * H, 'm0', 1000, 1000),
  msg(now - 2 * H - 10 * 60_000, 'm1', 100, 50, 5000),
  msg(now - 2 * H - 10 * 60_000, 'm1', 100, 50, 5000),
  JSON.stringify({ type: 'user', timestamp: iso(now - H), message: { content: 'hi' } }),
  msg(now - 30 * 60_000, 'm2', 200, 100),
].join('\n'));
put('.herdr-handlr/claude-usage.json', JSON.stringify({ rate_limits: { five_hour: { used_percentage: 42.5, resets_at: sec(now + 2 * H) }, seven_day: { used_percentage: 11, resets_at: sec(now + 50 * H) } } }));

// Kiro: credits today, earlier this month, and last month (ignored).
const local = (d: number, h: number) => new Date(2026, 9, d, h).getTime();
put('.kiro/sessions/cli/a.json', JSON.stringify({ session_state: { conversation_metadata: { user_turn_metadatas: [
  { end_timestamp: iso(local(5, 9)), metering_usage: [{ value: 0.25, unit: 'credit' }, { value: 0.05, unit: 'credit' }] },
  { end_timestamp: iso(local(2, 9)), metering_usage: [{ value: 1.5, unit: 'credit' }] },
  { end_timestamp: iso(new Date(2026, 8, 30).getTime()), metering_usage: [{ value: 9, unit: 'credit' }] },
] } } }));

(async () => {
  const kiroNow = local(5, 12);
  const usage = await readUsage(home, now);
  const by = (id: string) => usage.find((u) => u.id === id)!;
  assert.deepStrictEqual(usage.map((u) => u.id), ['claude', 'codex', 'kiro']);

  const codex = by('codex');
  assert.strictEqual(codex.plan, 'team');
  assert.deepStrictEqual(codex.windows.map((w) => [w.label, w.usedPercent, !!w.reset]), [['5h', 28, false], ['7d', 0, true]], 'weekly window already reset');
  assert.strictEqual(codex.asOf, now - 2 * H);
  console.log('✓ codex rate limits (5h / 7d, reset windows)');

  const claude = by('claude');
  assert.deepStrictEqual(claude.windows.map((w) => [w.label, w.usedPercent]), [['5h', 42.5], ['7d', 11]]);
  assert.strictEqual(claude.canSetUpLimits, undefined);
  assert.deepStrictEqual(claude.block, { startsAt: now - 3 * H, endsAt: now + 2 * H, tokens: 160 + 310, cacheRead: 5000, exact: true },
    'the real session window (reset time − 5h); streamed duplicate counted once');
  console.log('✓ claude limits from status line capture + current 5-hour block');

  const kiro = (await readUsage(home, kiroNow)).find((u) => u.id === 'kiro')!;
  assert.deepStrictEqual([kiro.credits!.today.toFixed(2), kiro.credits!.month.toFixed(2)], ['0.30', '1.80']);
  assert.deepStrictEqual(kiro.windows, [], 'no allowance set: no bar');
  const kiroLimited = (await readUsage(home, kiroNow, { kiroMonthlyCredits: 50 })).find((u) => u.id === 'kiro')!;
  assert.deepStrictEqual(
    [kiroLimited.credits!.limit, kiroLimited.windows[0].label, kiroLimited.windows[0].usedPercent.toFixed(1), kiroLimited.windows[0].resetsAt],
    [50, 'mo', '3.6', new Date(2026, 10, 1).getTime()],
    'allowance: % of the month used, resets on the 1st',
  );
  console.log('✓ kiro credits today / this month');

  // A status line set up before the renames (Herdr Hub, Herdr Cockpit) still writes its capture there: read the newer one.
  const legacy = legacyClaudeCaptureFiles(home)[0];
  fs.mkdirSync(path.dirname(legacy), { recursive: true });
  fs.writeFileSync(legacy, JSON.stringify({ rate_limits: { five_hour: { used_percentage: 77, resets_at: sec(now + H) } } }));
  const later = new Date(Date.now() + 60_000);
  fs.utimesSync(legacy, later, later);
  assert.strictEqual((await readUsage(home, now))[0].windows[0].usedPercent, 77, 'the newer (pre-rename) capture wins');
  fs.rmSync(claudeCaptureFile(home));
  assert.strictEqual((await readUsage(home, now))[0].windows[0].usedPercent, 77, 'the pre-rename capture alone still works');
  fs.rmSync(legacy);
  console.log('✓ claude capture from before the rename still read');

  const noCapture = (await readUsage(home, now))[0];
  assert.strictEqual(noCapture.canSetUpLimits, true, 'offers setup without a capture');
  const est = Math.floor((now - 2 * H - 10 * 60_000) / H) * H;
  assert.deepStrictEqual(noCapture.block, { startsAt: est, endsAt: est + 5 * H, tokens: 470, cacheRead: 5000, exact: false }, 'estimated block from the first message hour');
  const live = { id: 'codex', name: 'Codex', windows: [{ label: '5h', usedPercent: 3 }], live: true };
  assert.strictEqual((await readUsage(home, now, { codexLive: live })).find((u) => u.id === 'codex'), live, 'live Codex numbers win over logs');
  assert.deepStrictEqual((await readUsage(home, now, { only: new Set(['kiro']) })).map((u) => u.id), ['kiro'], 'agents not running are not read');
  assert.strictEqual(currentBlock([{ ts: now - 6 * H, tokens: 1, cacheRead: 0 }], now), undefined, 'no current block after 5h idle');
  console.log('✓ claude without capture offers setup');

  // The status line script: saves only rate_limits (with jq) and prints the limits.
  const script = path.join(home, 'statusline.sh');
  fs.writeFileSync(script, claudeStatusLineScript(claudeCaptureFile(home)));
  const input = JSON.stringify({ cwd: '/secret/path', session_id: 's', rate_limits: { five_hour: { used_percentage: 42.6, resets_at: 1 }, seven_day: { used_percentage: 7, resets_at: 2 } } });
  const hasJq = (() => { try { execFileSync('sh', ['-c', 'command -v jq']); return true; } catch { return false; } })();
  const printed = execFileSync('sh', [script], { input }).toString().trim();
  const saved = JSON.parse(fs.readFileSync(claudeCaptureFile(home), 'utf8'));
  if (hasJq) {
    assert.strictEqual(printed, '5h 42% · 7d 7%');
    assert.deepStrictEqual(Object.keys(saved), ['rate_limits'], 'only rate_limits are kept');
  }
  assert.strictEqual(saved.rate_limits.five_hour.used_percentage, 42.6);
  console.log(`✓ status line script saves rate_limits${hasJq ? ' (jq: only that) and prints them' : ''}`);
  // Live Codex: a fake `codex app-server` speaking the protocol (initialize, then account/rateLimits/read).
  const fake = path.join(home, 'codex');
  fs.writeFileSync(fake, `#!/usr/bin/env node
if (process.argv[2] !== 'app-server') process.exit(2);
require('readline').createInterface({ input: process.stdin }).on('line', (l) => {
  const m = JSON.parse(l);
  if (m.method === 'initialize') console.log(JSON.stringify({ id: m.id, result: { userAgent: 'fake' } }));
  if (m.method === 'account/rateLimits/read') console.log(JSON.stringify({ id: m.id, result: { rateLimits: {
    planType: 'team', primary: { usedPercent: 12, windowDurationMins: 300, resetsAt: ${sec(Date.now() + H)} },
    secondary: { usedPercent: 40, windowDurationMins: 10080, resetsAt: ${sec(Date.now() + 50 * H)} } } } }));
});
`, { mode: 0o755 });
  const lu = await codexLiveUsage(fake);
  assert.deepStrictEqual([lu?.live, lu?.plan, lu?.windows.map((w) => [w.label, w.usedPercent])], [true, 'team', [['5h', 12], ['7d', 40]]]);
  assert.strictEqual(await codexLiveUsage(path.join(home, 'missing-codex'), 2000), undefined, 'no Codex: undefined, no throw');
  console.log('✓ live Codex limits via app-server protocol');

  // MiniMax Code: the plan's remaining quota comes from MiniMax's API, with the CLI's own token.
  const remains = {
    model_remains: [{
      model_name: 'general',
      start_time: now - H, end_time: now + 4 * H, remains_time: 4 * H,
      current_interval_status: 1, current_interval_remaining_percent: 90,
      current_interval_total_count: 0, current_interval_usage_count: 0,
      weekly_start_time: now - 2 * 24 * H, weekly_end_time: now + 5 * 24 * H, weekly_remains_time: 5 * 24 * H,
      current_weekly_status: 1, current_weekly_remaining_percent: 4,
      current_weekly_total_count: 0, current_weekly_usage_count: 0,
    }],
    base_resp: { status_code: 0, status_msg: 'success' },
  };
  const mm = parseMiniMaxRemains(remains, now)!;
  assert.deepStrictEqual(mm.windows.map((w) => [w.label, w.usedPercent, w.resetsAt]), [['5h', 10, now + 4 * H], ['7d', 96, now + 5 * 24 * H]],
    'MiniMax reports what is left; the sidebar shows what was used, like every other agent');
  assert.deepStrictEqual([mm.id, mm.name, mm.live], ['mcode', 'MiniMax', true]);
  const unlimited = parseMiniMaxRemains({ model_remains: [{ model_name: 'general', current_interval_status: 3, current_weekly_status: 3 }] }, now)!;
  assert.deepStrictEqual(unlimited.windows.map((w) => w.unlimited), [true, true]);
  assert.strictEqual(parseMiniMaxRemains({ model_remains: [] }, now), undefined, 'no plan: no usage');

  // The request: the CLI's own access token, and nothing else from that file.
  const mmHome = fs.mkdtempSync(path.join(os.tmpdir(), 'hb-mm-'));
  const authFile = path.join(mmHome, '.minimax', 'auth', 'prod', 'en', 'mcode-public', 'auth.json');
  fs.mkdirSync(path.dirname(authFile), { recursive: true });
  fs.writeFileSync(authFile, JSON.stringify({ records: { 'x': { accessToken: 'tok-123', refreshToken: 'refresh-456', clientId: 'cid' } } }));
  let asked = '';
  const fakeFetch = (async (url: string, opts: any) => {
    asked = `${url} ${opts?.headers?.Authorization}`;
    return { ok: true, json: async () => remains } as any;
  }) as unknown as typeof fetch;
  const mmUsage = await minimaxUsage(mmHome, now, fakeFetch);
  assert.strictEqual(mmUsage?.windows[0].usedPercent, 10);
  assert.ok(asked.startsWith('https://platform.minimax.io/v1/api/openplatform/coding_plan/remains'), asked);
  assert.ok(asked.endsWith('Bearer tok-123'), 'the token is the CLI\'s own');
  assert.ok(!asked.includes('refresh-456'), 'the refresh token is never used');
  assert.strictEqual(await minimaxUsage(fs.mkdtempSync(path.join(os.tmpdir(), 'hb-mm-none-')), now, fakeFetch), undefined, 'not logged in: no usage');
  fs.rmSync(mmHome, { recursive: true, force: true });
  console.log('✓ minimax plan usage (remaining 5h / 7d, from the API)');

  // When MiniMax doesn't answer, the sidebar says why instead of dropping it from the list.
  const mmHome2 = fs.mkdtempSync(path.join(os.tmpdir(), 'hb-mm-err-'));
  const authFile2 = path.join(mmHome2, '.minimax', 'auth', 'prod', 'en', 'mcode-public', 'auth.json');
  fs.mkdirSync(path.dirname(authFile2), { recursive: true });
  fs.writeFileSync(authFile2, JSON.stringify({ records: { x: { accessToken: 'tok-123' } } }));
  const unauthorized = (async () => ({ ok: false, status: 401, json: async () => ({}) })) as unknown as typeof fetch;
  const rejected = await minimaxPlanUsage(mmHome2, now, unauthorized);
  assert.strictEqual(rejected.usage, undefined, 'no numbers when MiniMax rejects the token');
  assert.ok(/rejected/i.test(rejected.error ?? ''), rejected.error);
  const offline = (async () => {
    throw new Error('network down');
  }) as unknown as typeof fetch;
  assert.ok(/could not be reached/i.test((await minimaxPlanUsage(mmHome2, now, offline)).error ?? ''), 'the network error is reported');
  assert.ok(
    /not logged in/i.test((await minimaxPlanUsage(fs.mkdtempSync(path.join(os.tmpdir(), 'hb-mm-no-')), now, fakeFetch)).error ?? ''),
    'not logged in is reported',
  );
  // An expired token is the usual reason: the CLI refreshes it when you use MiniMax Code.
  fs.writeFileSync(authFile2, JSON.stringify({ records: { x: { accessToken: 'tok-123', expiresAtMs: Date.now() - 1000 } } }));
  assert.ok(/expired/i.test((await minimaxPlanUsage(mmHome2, now, fakeFetch)).error ?? ''), 'an expired token is reported');
  fs.rmSync(mmHome2, { recursive: true, force: true });
  console.log('✓ minimax failures say why (expired token, rejected, offline, not logged in)');

  // The live numbers live between polls: the last good ones stay when a refresh fails.
  let calls = 0;
  const liveCache = new LiveUsage(async () => {
    calls++;
    if (calls === 1) return { id: 'mcode', name: 'MiniMax', windows: [{ label: '5h', usedPercent: 10 }], live: true, asOf: 1 };
    throw new Error('MiniMax did not answer');
  });
  const first = await liveCache.refresh();
  assert.strictEqual(first?.live, true, 'the first fetch is live');
  await liveCache.refresh(true); // forced: the fetch fails
  assert.strictEqual(liveCache.current?.live, false, 'the numbers stay, but they are stale');
  assert.strictEqual(liveCache.current?.windows[0].usedPercent, 10, 'the last good numbers are kept');
  assert.strictEqual(liveCache.lastError, 'MiniMax did not answer', 'the reason is kept');
  const dropped = new LiveUsage(async () => undefined, 5 * 60_000, 5 * 60_000, false);
  await dropped.refresh();
  assert.strictEqual(dropped.current, undefined, 'a provider with a local fallback drops its live numbers');
  // A failed refresh is retried sooner than a good one.
  let tries = 0;
  const retry = new LiveUsage(async () => {
    tries++;
    if (tries === 1) return { id: 'mcode', name: 'MiniMax', windows: [{ label: '5h', usedPercent: 10 }], live: true };
    throw new Error('nope');
  }, 60 * 60_000, 0);
  await retry.refresh();
  await retry.refresh(true); // forced: this one fails
  await retry.refresh(); // a failure is retried at once (retryMs 0 here)
  assert.strictEqual(tries, 3, 'a failed refresh is retried sooner than a good one');
  console.log('✓ live usage keeps the last good numbers when a refresh fails');

  fs.rmSync(home, { recursive: true, force: true });
  console.log('\nusage tests passed');
})().catch((e) => { console.error(e); process.exit(1); });
