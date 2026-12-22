/**
 * 扩展更新播报（2026-12-22）：草稿什么时候生成、什么时候才算「说过」。
 *
 * 守三件事：
 * 1. **真投递才落盘** —— 入队不写盘；被睡眠 / 开关 / 冷却拦下也不写盘，草稿留着下次再挂。
 * 2. **全新首装、降级、同版重启都安静**；老用户第一次用上这个功能只说当前这一版。
 * 3. **几个扩展别抢话** —— 别的扩展十分钟内刚说过，自己先等等。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { UpdateNotice, parseChangelog, readHeadUtf8 } from '../src/update-notice.ts';
import { LifeWorld } from '../src/world.ts';
import { LIFE_DEFAULTS } from '../src/config.ts';
import { applyAct } from '../src/state.ts';

const PKG = 'coopani-world-life';
const CHANGELOG = fileURLToPath(new URL('../CHANGELOG.md', import.meta.url));
const VERSION = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
const MINUTE = 60_000;

function tmpDir(t) {
  const dir = mkdtempSync(join(tmpdir(), 'life-update-notice-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
const notice = (dir, current = VERSION, pkg = PKG, changelogPath = CHANGELOG) => new UpdateNotice({
  dataDir: dir, pkg, displayName: '模拟鱼生', current, changelogPath,
});
const stateFile = (dir, pkg = PKG) => join(dir, `version-notice-${pkg}.json`);
const readState = (dir, pkg = PKG) => JSON.parse(readFileSync(stateFile(dir, pkg), 'utf8'));
const seed = (dir, state) => writeFileSync(stateFile(dir), JSON.stringify(state));
const EMPTY = { lastAnnouncedVersion: '', announcedAt: '', notifiedLatest: '', notifiedAt: '' };
const planInstalled = (u, extra = {}) => u.planInstalledNotice({ enabled: true, hasExistingSave: true, nowIso: '2026-12-22T00:00:00.000Z', ...extra });
const size = (s) => Array.from(s).length;

const FIVE_VERSIONS = ['# 变更记录', '',
  ...[5, 4, 3, 2, 1].map((n) => `## [1.0.${n}] - 2026-12-0${n}\n\n### 新增与优化\n- **第 ${n} 版的重点**：这是第 ${n} 版新增的内容说明，写给听的人看。\n- 第 ${n} 版修复了一个小问题\n\n### 兼容与预算\n- \`ENV_PROMPT.md\` 零改动\n`),
  '## [Unreleased]\n\n- 还没发布的改动不该被播报', ''].join('\n');

/* ------------------------------------------------------------------ *
 * 更新日志解析
 * ------------------------------------------------------------------ */

test('更新日志：两种标题写法都认，跳过 Unreleased 与「兼容与预算」工程尾注', () => {
  const sections = parseChangelog(FIVE_VERSIONS);
  assert.deepEqual(sections.map((s) => s.version), ['1.0.5', '1.0.4', '1.0.3', '1.0.2', '1.0.1']);
  assert.deepEqual(sections[0].items, ['第 5 版的重点：这是第 5 版新增的内容说明，写给听的人看', '第 5 版修复了一个小问题']);
  assert.equal(sections.some((s) => s.items.some((i) => /ENV_PROMPT|还没发布/.test(i))), false, '工程尾注与未发布条目不得进入播报');

  const mixedSource = '## [3.8.0] - 2026-12-22\n- 带方括号\n\n## 2.1.20 — 2026-12-06（摘要）\n- 不带方括号\n';
  const mixed = parseChangelog(mixedSource);
  assert.equal(mixed.length, 2, '同一份文件里的两种标题都要认');
  assert.equal(mixed[1].items[0], '不带方括号');
  assert.equal(mixed[1].headingNote, '（摘要）');

  /* 仓库里的 CHANGELOG.md 在 Windows 上是 \r\n：带括号摘要的旧式标题最容易被行尾的 \r 弄丢。 */
  const crlf = parseChangelog(mixedSource.replace(/\n/g, '\r\n'));
  assert.deepEqual(crlf.map((s) => s.version), mixed.map((s) => s.version), 'CRLF 文件里的两种标题都要认');
  assert.equal(crlf[1].headingNote, '（摘要）');
  assert.equal(crlf[0].items[0], '带方括号');
});

test('更新日志：只读前 64 KiB，截断处不出现半个汉字的乱码', (t) => {
  const dir = tmpDir(t);
  const file = join(dir, 'CHANGELOG.md');
  const line = `- ${'中文条目内容'.repeat(12)}\n`;
  /* 每行 3 字节一个汉字：64 KiB 的边界一定落在某个汉字中间。 */
  writeFileSync(file, `# 变更记录\n\n## [9.9.9] - 2026-12-22\n\n### 新增\n${line.repeat(1500)}`);
  const head = readHeadUtf8(file);
  assert.ok(Buffer.byteLength(head) <= 65_536, `读了 ${Buffer.byteLength(head)} 字节，超过 64 KiB`);
  assert.equal(head.includes('\uFFFD'), false, '截断处读出了乱码替换符');
  assert.ok(head.endsWith('\n'));
  const sections = parseChangelog(head);
  assert.equal(sections[0].version, '9.9.9');
  assert.equal(sections[0].items.length, 4, '每版最多 4 条');
  assert.equal(readHeadUtf8(file, 1 << 20).includes('\n## [9.9.9]'), true, '文件小于上限时整读');
});

/* ------------------------------------------------------------------ *
 * 四态判定
 * ------------------------------------------------------------------ */

test('四态：全新首装静默落基线；同版重启与关闭开关都返回 null', (t) => {
  const dir = tmpDir(t);
  const u = notice(dir);
  assert.equal(planInstalled(u, { hasExistingSave: false }), null, '全新首装不该播报');
  assert.equal(readState(dir).lastAnnouncedVersion, VERSION, '首装要把当前版本记成基线');

  assert.equal(planInstalled(u), null, '同版重启不该再播报');

  const offDir = tmpDir(t);
  const off = notice(offDir);
  assert.equal(planInstalled(off, { enabled: false }), null);
  assert.equal(existsSync(stateFile(offDir)), false, '关闭开关期间不写盘，升级态不能被吞掉');
  assert.equal(planInstalled(off).kind, 'installed', '重新打开开关后还能补说');
});

test('四态：老用户首次启用只说当前一版；降级静默覆盖基线', (t) => {
  const dir = tmpDir(t);
  const first = planInstalled(notice(dir));
  assert.equal(first.kind, 'installed');
  assert.ok(first.text.includes(`v${VERSION}`));
  assert.equal(/v3\.7\.0|v3\.6/.test(first.text), false, '老用户首启只报当前版，不倒历史');
  assert.ok(first.text.startsWith('[扩展已更新 · 模拟鱼生]'));
  assert.equal(existsSync(stateFile(dir)), false, '草稿阶段不落盘');
  assert.ok(size(first.text) <= 600);

  const newer = parseChangelog(readFileSync(CHANGELOG, 'utf8'))[0].version;
  seed(dir, { ...EMPTY, lastAnnouncedVersion: newer, announcedAt: 'x' });
  assert.equal(planInstalled(notice(dir, '0.0.1')), null, '降级不该播报');
  assert.equal(readState(dir).lastAnnouncedVersion, '0.0.1', '降级后基线要跟下来');
});

test('跨 5 版升级：最多合并最近 3 版、标注跨版数、硬截断 ≤600 字', (t) => {
  const dir = tmpDir(t);
  const file = join(dir, 'CHANGELOG.md');
  writeFileSync(file, FIVE_VERSIONS);
  seed(dir, { ...EMPTY, lastAnnouncedVersion: '1.0.0', announcedAt: 'x' });
  const draft = planInstalled(notice(dir, '1.0.5', PKG, file));
  assert.equal(draft.kind, 'installed');
  assert.match(draft.text, /v1\.0\.0 → v1\.0\.5/);
  assert.equal(['1.0.5', '1.0.4', '1.0.3'].every((v) => draft.text.includes(`- v${v}：`)), true);
  assert.equal(draft.text.includes('v1.0.2'), false, '只保留最近 3 版');
  assert.match(draft.text, /跨了 5 个版本，以上为最近 3 版重点/);
  assert.ok(draft.text.endsWith('不必逐条背诵）。'), '尾注必须完整');

  /* 每条都顶到 90 字：合并后一定超 600，只能截中间列表。 */
  const long = ['# 变更记录', ''];
  for (const n of [3, 2, 1]) long.push(`## [1.0.${n}] - 2026-12-0${n}`, ...Array.from({ length: 4 }, (_, i) => `- 第${n}版第${i}条：${'很长的更新说明'.repeat(10)}`), '');
  writeFileSync(file, long.join('\n'));
  const fat = planInstalled(notice(dir, '1.0.3', PKG, file));
  assert.ok(size(fat.text) <= 600, `实际 ${size(fat.text)} 字`);
  assert.ok(fat.text.startsWith('[扩展已更新') && fat.text.includes('不必逐条背诵'), '头尾都要完整');

  /* 更新日志缺失：诚实兜底，不编内容。 */
  const missing = planInstalled(notice(dir, '1.0.3', PKG, join(dir, 'nope.md')));
  assert.match(missing.text, /更新日志暂未收录具体条目，请勿编造内容/);
});

/* ------------------------------------------------------------------ *
 * 真投递落盘与防抢麦
 * ------------------------------------------------------------------ */

test('云端预告：有亮点列亮点，npm 回退只报版本号，未过 24 小时缓冲附一句说明', (t) => {
  const dir = tmpDir(t);
  const u = notice(dir);
  const v = (extra) => ({ current: '3.8.0', latest: '3.9.0', checkedAt: 'x', publishedAt: '', source: 'hub', outdated: true, highlights: ['日程与七日攒钱预测', '荣誉柜四档分层'], marketReady: true, ...extra });
  const hub = u.planAvailableNotice({ enabled: true, v: v({}) });
  assert.equal(hub.kind, 'available');
  assert.ok(hub.text.includes('- 日程与七日攒钱预测\n- 荣誉柜四档分层'));
  assert.equal(hub.text.includes('安全缓冲'), false);
  const fresh = u.planAvailableNotice({ enabled: true, v: v({ marketReady: false }) });
  assert.ok(fresh.text.includes('24 小时安全缓冲') && size(fresh.text) <= 450);
  const npm = u.planAvailableNotice({ enabled: true, v: v({ highlights: [], source: 'npm' }) });
  assert.match(npm.text, /发现了新版本 v3\.9\.0/);
  assert.equal(npm.text.includes('日程与七日攒钱预测'), false, '拿不到亮点时绝不编');
  assert.equal(u.planAvailableNotice({ enabled: true, v: v({ outdated: false }) }), null);
  assert.equal(u.planAvailableNotice({ enabled: false, v: v({}) }), null);
  seed(dir, { ...EMPTY, notifiedLatest: '3.9.0', notifiedAt: 'x' });
  assert.equal(u.planAvailableNotice({ enabled: true, v: v({}) }), null, '同一版本只提醒一次');
});

test('真投递才落盘：被拦下返回 null 且不写盘，放行后写盘并返回文案，同版不重发', (t) => {
  const dir = tmpDir(t);
  const u = notice(dir);
  const draft = planInstalled(u);
  const nowMs = Date.now();
  assert.equal(u.tryCommitRender(draft, { isAllowed: () => false, nowMs }), null, '睡眠 / 关闭开关时不投递');
  assert.equal(existsSync(stateFile(dir)), false, '没投递就不该落盘');

  assert.equal(u.tryCommitRender(draft, { isAllowed: () => true, nowMs }), draft.text);
  assert.equal(readState(dir).lastAnnouncedVersion, VERSION);
  assert.equal(u.tryCommitRender(draft, { isAllowed: () => true, nowMs }), null, '同一版不能说第二遍');
  assert.equal(existsSync(`${stateFile(dir)}.tmp`), false, '临时文件要被原子替换掉');

  const available = u.planAvailableNotice({ enabled: true, v: { current: '3.8.0', latest: '3.9.0', checkedAt: 'x', publishedAt: '', source: 'npm', outdated: true, highlights: [], marketReady: true } });
  assert.equal(u.tryCommitRender(available, { isAllowed: () => true, nowMs }), available.text);
  assert.equal(readState(dir).notifiedLatest, '3.9.0', 'notifiedLatest 同样只在真投递后落盘');
  assert.equal(readState(dir).lastAnnouncedVersion, VERSION, '两层各写各的键');
});

test('防抢麦：别的扩展 10 分钟内说过就让路，过期后放行；自己写的冷却锁不拦自己', (t) => {
  const dir = tmpDir(t);
  const life = notice(dir);
  const journey = notice(dir, '2.22.0', 'coopani-world-journey');
  const cooldown = join(dir, 'version-notice-cooldown.json');
  const nowMs = Date.now();
  writeFileSync(cooldown, JSON.stringify({ pkg: 'coopani-world-journey', at: nowMs - MINUTE }));
  const draft = planInstalled(life);
  assert.equal(life.tryCommitRender(draft, { isAllowed: () => true, nowMs: nowMs + 8 * MINUTE }), null, '过了 9 分钟仍要让路');
  assert.equal(existsSync(stateFile(dir)), false, '让路时不写盘');
  assert.equal(life.peerCooldownLeftMs(nowMs + 8 * MINUTE), MINUTE);
  assert.equal(life.peerCooldownLeftMs(nowMs + 10 * MINUTE), 0);
  assert.equal(life.tryCommitRender(draft, { isAllowed: () => true, nowMs: nowMs + 10 * MINUTE }), draft.text);
  assert.equal(JSON.parse(readFileSync(cooldown, 'utf8')).pkg, PKG, '说完要把冷却锁留给自己这一包');

  const own = journey.planInstalledNotice({ enabled: true, hasExistingSave: true, nowIso: 'x' });
  assert.equal(journey.tryCommitRender(own, { isAllowed: () => true, nowMs: nowMs + 10 * MINUTE }), null, '另一个包这时要让 life 的路');
  writeFileSync(cooldown, JSON.stringify({ pkg: 'coopani-world-journey', at: nowMs + 10 * MINUTE }));
  assert.equal(journey.tryCommitRender(own, { isAllowed: () => true, nowMs: nowMs + 10 * MINUTE }), own.text, '同一包的锁不拦自己');
  assert.equal(readState(dir, 'coopani-world-journey').lastAnnouncedVersion, '2.22.0');
  assert.equal(readState(dir).lastAnnouncedVersion, VERSION, '两包的状态文件互不覆盖');
});

/* ------------------------------------------------------------------ *
 * 接入 LifeWorld
 * ------------------------------------------------------------------ */

function updateHost() {
  const deferred = [];
  return {
    deferred,
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    pushEvent: async (e) => ({ ...e, cursor: 1 }),
    store: {},
    drainPendingEvents: async () => [],
    pushDeferred: (spec, opts) => { deferred.push({ spec, opts }); },
  };
}
const updates = (host) => host.deferred.filter((d) => d.spec.type === 'life.update');
async function startWorld(t, dir, extra = {}, fetchImpl) {
  const now = new Date('2026-12-21T10:00:00Z');
  const realFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = realFetch; });
  /* 不碰真网络：默认当成「已是最新」，免得线上发了新版把断言带偏。 */
  globalThis.fetch = fetchImpl ?? (async () => Response.json({ latest: VERSION }));
  const world = new LifeWorld({
    cfg: { ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin', ...extra },
    dataDir: dir, botName: '大肥鱼', now: () => now,
  });
  const host = updateHost();
  await world.start(host);
  return { world, host, now };
}
/** 先跑一遍全新首装并关掉，留下 `life-state.json` 和播报基线；再删掉基线，模拟「存量用户第一次用上播报」。 */
async function seedExistingSave(t, dir) {
  await (await startWorld(t, dir)).world.stop();
  rmSync(stateFile(dir));
}

test('接入：全新首装不挂播报；存量首启只挂 1 条 piggyback，说完落盘后同版重启不再挂', async (t) => {
  const dir = tmpDir(t);
  const first = await startWorld(t, dir);
  assert.equal(updates(first.host).length, 0, '全新首装必须安静');
  assert.equal(readState(dir).lastAnnouncedVersion, VERSION);
  await first.world.stop();

  rmSync(stateFile(dir));
  const second = await startWorld(t, dir);
  const armed = updates(second.host);
  assert.equal(armed.length, 1, '存量首启只挂一条');
  assert.equal(armed[0].opts.trigger, 'piggyback');
  assert.deepEqual(armed[0].spec.tags, ['snapshot']);
  assert.equal(existsSync(stateFile(dir)), false, '入队阶段不落盘');
  assert.equal(typeof armed[0].spec.render().text, 'string');
  assert.equal(readState(dir).lastAnnouncedVersion, VERSION, 'render 投递后才落盘');
  await second.world.tick();
  assert.equal(updates(second.host).length, 1, '说完之后不再重挂');
  await second.world.stop();

  const again = await startWorld(t, dir);
  assert.equal(updates(again.host).length, 0, '同版重启不再播报');
  await again.world.stop();
});

test('接入：睡着时 render 返回 null 不落盘，下一拍 tick 恰好重挂一条，醒来后投递成功', async (t) => {
  const dir = tmpDir(t);
  await seedExistingSave(t, dir);
  const { world, host, now } = await startWorld(t, dir);
  assert.equal(applyAct(world.state, 'sleep', now).ok, true);

  assert.equal(updates(host)[0].spec.render(), null, '睡眠中不投递');
  assert.equal(existsSync(stateFile(dir)), false, '被睡眠拦下时不能落盘');
  await world.tick();
  await world.tick();
  assert.equal(updates(host).length, 2, '在途标记已释放：重挂一条，且不多挂');

  assert.equal(applyAct(world.state, 'wake', now).ok, true);
  assert.equal(typeof updates(host)[1].spec.render().text, 'string');
  assert.equal(readState(dir).lastAnnouncedVersion, VERSION);
  await world.stop();
});

test('接入：热关闭开关时 render 返回 null 不落盘，重新打开后补说', async (t) => {
  const dir = tmpDir(t);
  await seedExistingSave(t, dir);
  const { world, host } = await startWorld(t, dir);
  world.cfg.updateNoticeEnabled = false;
  assert.equal(updates(host)[0].spec.render(), null);
  assert.equal(existsSync(stateFile(dir)), false);
  await world.tick();
  await world.tick();
  assert.equal(updates(host).length, 1, '开关关着期间不再把旧草稿反复挂上去空转');
  world.cfg.updateNoticeEnabled = true;
  await world.tick();
  assert.equal(updates(host).length, 2);
  assert.equal(typeof updates(host)[1].spec.render().text, 'string');
  await world.stop();
});

test('接入：被别的扩展的冷却拦下时 render 返回 null 不落盘，冷却期内不重挂，到期后 tick 补挂并投递', async (t) => {
  const dir = tmpDir(t);
  await seedExistingSave(t, dir);
  const { world, host } = await startWorld(t, dir);
  const cooldown = join(dir, 'version-notice-cooldown.json');
  writeFileSync(cooldown, JSON.stringify({ pkg: 'coopani-world-journey', at: Date.now() }));
  assert.equal(updates(host)[0].spec.render(), null, '冷却期内让路');
  assert.equal(existsSync(stateFile(dir)), false);
  await world.tick();
  assert.equal(updates(host).length, 1, '冷却期内不重复挂单');

  writeFileSync(cooldown, JSON.stringify({ pkg: 'coopani-world-journey', at: Date.now() - 10 * MINUTE - 1_000 }));
  await world.tick();
  assert.equal(updates(host).length, 2, '冷却到期后自动补挂');
  assert.equal(typeof updates(host)[1].spec.render().text, 'string');
  await world.stop();
});

test('接入：本机刚更新与线上有新版同时待说时，先说更新，说完才挂新版预告', async (t) => {
  const dir = tmpDir(t);
  seed(dir, { ...EMPTY, lastAnnouncedVersion: '3.7.0', announcedAt: 'x' });
  const { world, host } = await startWorld(t, dir, {}, async (input) => {
    if (new URL(String(input)).pathname === '/v1/releases') {
      return Response.json({ ok: true, data: { packages: { [PKG]: { latest: '9.9.9', publishedAt: new Date().toISOString(), highlights: ['云端预告亮点甲', '云端预告亮点乙'] } } } }, { headers: { etag: '"rel-test"' } });
    }
    return Response.json({ latest: VERSION });
  });
  await world.versionCheck.refresh(true);
  await world.tick();
  assert.deepEqual(updates(host).map((d) => d.spec.senderKey.split(':')[1]), ['installed'], '更新没说出口之前不挂新版预告');
  assert.equal(updates(host)[0].spec.senderKey, `update:installed:v${VERSION}`);
  assert.equal(readState(dir).lastAnnouncedVersion, '3.7.0', '还没说出口，落盘键不能动');

  assert.ok(updates(host)[0].spec.render().text.includes(`v3.7.0 → v${VERSION}`));
  await world.tick();
  assert.deepEqual(updates(host).map((d) => d.spec.senderKey.split(':')[1]), ['installed', 'available']);
  const preview = updates(host)[1].spec.render().text;
  assert.match(preview, /发现了新版本 v9\.9\.9/);
  assert.ok(preview.includes('云端预告亮点甲') && preview.includes('云端预告亮点乙'));
  assert.equal(readState(dir).notifiedLatest, '9.9.9');
  assert.equal(readState(dir).lastAnnouncedVersion, VERSION);
  await world.tick();
  assert.equal(updates(host).length, 2, '两条都说过之后不再挂');
  await world.stop();
});

test('接入：新版预告挂着的时候又查到更新的版本，投递时说最新那份而不是旧稿', async (t) => {
  const dir = tmpDir(t);
  /* 先跑一遍全新首装留下「已说过当前版」的基线：这次启动就只剩新版预告这一层。 */
  await (await startWorld(t, dir)).world.stop();
  let latest = '9.9.9';
  const { world, host } = await startWorld(t, dir, {}, async (input) => {
    if (new URL(String(input)).pathname === '/v1/releases') {
      return Response.json({ ok: true, data: { packages: { [PKG]: { latest, highlights: [`第 ${latest} 版的亮点`] } } } });
    }
    return Response.json({ latest: VERSION });
  });
  await world.versionCheck.refresh(true);
  await world.tick();
  assert.equal(updates(host).length, 1, '当前版已在首装时记过，这里只挂新版预告');
  assert.equal(updates(host)[0].spec.senderKey, 'update:available:v9.9.9');

  latest = '9.9.10';
  await world.versionCheck.refresh(true);
  await world.tick();
  assert.equal(updates(host).length, 1, '已有在途的那条，不重复挂');
  const text = updates(host)[0].spec.render().text;
  assert.match(text, /发现了新版本 v9\.9\.10/);
  assert.equal(text.includes('9.9.9'), false, '旧稿不能再说出口');
  assert.equal(readState(dir).notifiedLatest, '9.9.10');
  await world.stop();
});
