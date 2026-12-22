/**
 * 版本检查的缓存文件必须**每个包一份**（2026-11-17，Mr.Q 抓到的）。
 *
 * ## 现场
 *
 * 面板角标显示「v0.16.5 → v1.12.3」—— 左边是模拟鱼生，右边那个 1.12.3
 * 是**环游世界**的版本号，life 从来没有 1.12.x。
 *
 * 根因：这个 `data` 目录是**所有扩展共用**的，而两边各自实现了一份版本检查，
 * 缓存却都写死成 `version-check.json`。谁最后查谁覆盖 ——
 * 22:33 环游世界重启时写进了 1.12.3，模拟鱼生读到就以为自己是那个版本。
 *
 * ## 这条守什么
 *
 * **两个包共用同一个 dataDir 时，缓存文件必须是两份。** 撞在一起不只是显示错版本，
 * 还会让「要不要更新」的判断整个失真 —— 一个包提示用户升级到另一个包的版本。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const { VersionCheck } = await import('../src/version-check.ts');

/** 一个不联网的假 fetch：永远说「最新是 1.0.0」。 */
const fakeFetch = async () => ({
  ok: true,
  status: 200,
  json: async () => ({ latest: '1.0.0' }),
});

test('两个包共用 dataDir，缓存文件是两份', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'vc-'));

  const life = new VersionCheck({
    dataDir: dir, current: '1.0.0', pkg: 'coopani-world-life', fetchImpl: fakeFetch,
  });
  const journey = new VersionCheck({
    dataDir: dir, current: '1.0.0', pkg: 'coopani-world-journey', fetchImpl: fakeFetch,
  });

  await life.refresh(true);
  await journey.refresh(true);

  const files = readdirSync(dir).filter((f) => f.startsWith('version-check'));
  assert.equal(
    files.length, 2,
    `两个包写了同一份缓存（一共只有 ${files.length} 个文件：${files.join(', ')}）`,
  );
  /* 旧的共用文件名不该再被新建出来。 */
  assert.equal(existsSync(join(dir, 'version-check.json')), false,
    '还在写老的共用文件名 version-check.json');
});

test('两个包各自的缓存互不覆盖', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'vc2-'));

  /* life 查到 9.9.9，journey 查到 1.0.0 —— 必须各读各的。 */
  const life = new VersionCheck({
    dataDir: dir, current: '1.0.0', pkg: 'coopani-world-life',
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ latest: '9.9.9' }) }),
  });
  await life.refresh(true);

  const journey = new VersionCheck({
    dataDir: dir, current: '1.0.0', pkg: 'coopani-world-journey', fetchImpl: fakeFetch,
  });
  await journey.refresh(true);

  assert.equal(life.state().latest, '9.9.9', 'life 的缓存被 journey 覆盖了');
  assert.equal(journey.state().latest, '1.0.0');

  /* 重新构造一遍（模拟重启），两边读回来还是各自的。 */
  const life2 = new VersionCheck({ dataDir: dir, current: '1.0.0', pkg: 'coopani-world-life' });
  const journey2 = new VersionCheck({ dataDir: dir, current: '1.0.0', pkg: 'coopani-world-journey' });
  assert.equal(life2.state().latest, '9.9.9');
  assert.equal(journey2.state().latest, '1.0.0');
});

/* ---------------- Hub 清单优先、npm 兜底（2026-12-22） ---------------- */

const HUB = 'https://hub.example.test/v1/releases';
const NPM = 'https://registry.npmjs.org/-/package/coopani-world-life/dist-tags';
const hubBody = (pkg = {}) => ({ ok: true, data: { packages: { 'coopani-world-life': { latest: '3.9.0', publishedAt: new Date(Date.now() - 26 * 3_600_000).toISOString(), highlights: ['日程与七日攒钱预测', '', 7, 'x'.repeat(81), '荣誉柜四档分层', '多余的第4条'], ...pkg } } } });
const hubOk = (body = hubBody()) => ({ ok: true, status: 200, json: async () => body, headers: { get: (k) => (k.toLowerCase() === 'etag' ? '"rel-abc"' : null) } });

test('不传 releasesUrl：保持单次 npm 请求（旧用法零改动）', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'vc3-'));
  const calls = [];
  const vc = new VersionCheck({
    dataDir: dir, current: '1.0.0', fetchImpl: async (url) => { calls.push(String(url)); return fakeFetch(); },
  });
  await vc.refresh(true);
  assert.equal(calls.length, 1, `应当只发 1 个请求，实际 ${calls.length}`);
  assert.match(calls[0], /registry\.npmjs\.org/);
});

test('Hub 命中：拿到版本、发布时间与最多 3 条亮点；304 复用缓存不丢亮点', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'vc4-'));
  const calls = [];
  let answer = () => hubOk();
  const mk = () => new VersionCheck({
    dataDir: dir, current: '3.8.0', releasesUrl: () => HUB,
    fetchImpl: async (url, init = {}) => {
      calls.push({ url: String(url), inm: init.headers?.['If-None-Match'] });
      return answer();
    },
  });
  const vc = mk();
  const s = await vc.refresh(true);
  assert.equal(calls.length, 1, 'Hub 命中后不该再打 npm');
  assert.equal(s.latest, '3.9.0');
  assert.equal(s.source, 'hub');
  assert.equal(s.outdated, true);
  assert.equal(s.marketReady, true, '发布已超过 24 小时');
  assert.deepEqual(s.highlights, ['日程与七日攒钱预测', '荣誉柜四档分层', '多余的第4条'], '空串、非字符串、超 80 字的都不要');

  answer = () => ({ ok: false, status: 304, json: async () => { throw new Error('304 没有响应体'); } });
  const again = mk();
  const s2 = await again.refresh(true);
  assert.equal(calls[1].inm, '"rel-abc"', '重启后要带上缓存的 ETag');
  assert.equal(s2.latest, '3.9.0');
  assert.deepEqual(s2.highlights, s.highlights, '304 时沿用缓存里的亮点');
  assert.equal(s2.source, 'hub');
});

test('Hub 500 / 超时 / 缺包：静默回退 npm，换版本时清掉旧版亮点', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'vc5-'));
  let answer = () => hubOk();
  let npm = { ok: true, status: 200, json: async () => ({ latest: '3.9.0' }) };
  let hubCalls = 0;
  const mk = () => new VersionCheck({
    dataDir: dir, current: '3.8.0', releasesUrl: HUB,
    fetchImpl: async (url) => {
      if (String(url) === HUB) { hubCalls++; return answer(); }
      return npm;
    },
  });
  await mk().refresh(true);
  assert.equal(hubCalls, 1);

  for (const fail of [
    () => ({ ok: false, status: 500, json: async () => ({}) }),
    () => { throw new Error('aborted'); },
    () => hubOk(hubBody({ latest: '' })),
    () => ({ ok: true, status: 200, json: async () => ({ ok: true, data: { packages: { 'coopani-world-journey': { latest: '9.9.9' } } } }) }),
  ]) {
    answer = fail;
    const s = await mk().refresh(true);
    assert.equal(s.latest, '3.9.0', 'npm 给的是同一个版本');
    assert.equal(s.source, 'npm');
  }

  /* 缓存里是 Hub 给的 3.9.0；这次 Hub 不通，npm 说已经是 3.9.2 —— 旧版的亮点不能留给 3.9.2。 */
  answer = () => ({ ok: false, status: 503 });
  npm = { ok: true, status: 200, json: async () => ({ latest: '3.9.2' }) };
  const moved = await mk().refresh(true);
  assert.equal(moved.latest, '3.9.2');
  assert.equal(moved.source, 'npm');
  assert.deepEqual(moved.highlights, [], 'npm 报了别的版本：旧版的亮点必须清掉');
  assert.equal(moved.publishedAt, '');

  answer = () => ({ ok: false, status: 503 });
  npm = { ok: false, status: 503, json: async () => ({}) };
  const none = await mk().refresh(true);
  assert.equal(none.latest, '3.9.2', '两边都不通：保留上次的结果，不抛错');
});

test('24 小时市场缓冲：刚发布未满一天 marketReady=false，满一天或不知道发布时间为 true', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'vc6-'));
  const mk = (publishedAt) => new VersionCheck({
    dataDir: dir, current: '3.8.0', releasesUrl: HUB, fetchImpl: async () => hubOk(hubBody({ publishedAt })),
  });
  const hoursAgo = (h) => new Date(Date.now() - h * 3_600_000).toISOString();
  assert.equal((await mk(hoursAgo(1)).refresh(true)).marketReady, false);
  assert.equal((await mk(hoursAgo(25)).refresh(true)).marketReady, true);
  assert.equal((await mk('').refresh(true)).marketReady, true, '查不到发布时间时不瞎猜');
  assert.equal((await mk('not-a-date').refresh(true)).marketReady, true);
});
