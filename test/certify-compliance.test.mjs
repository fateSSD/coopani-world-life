import test from 'node:test';
import assert from 'node:assert/strict';
import {
  closeSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { LifeWorld, LIFE_DESCRIBE } from '../src/world.ts';
import { LIFE_DEFAULTS, lifeConfigGroups } from '../src/config.ts';
import { listArtifacts, readArtifact, writeArtifact } from '../src/artifacts.ts';
import { loadWorkshopCatalog, modsRootDir, PERSONAL_NOTEBOOK_MOD_ID, resolveModsRoot } from '../src/workshop.ts';
import { appendGuardrailAudit, GUARDRAIL_AUDIT_FILE } from '../src/curiosity-guardrails.ts';
import { appendCuriosityShadowLog, readLocalDailyUsageUsd, SHADOW_LOG_FILE } from '../src/curiosity-heartbeat.ts';
import { readMeetUid } from '../src/bridge.ts';
import { probeLegacyUid } from '../src/hub-client.ts';
import { receiveHubVisitGift } from '../src/hub-visits.ts';
import { freshState } from '../src/state.ts';
import pkg from '../package.json' with { type: 'json' };

function mkTempDir(prefix) {
  return mkdtempSync(join(tmpdir(), prefix));
}

function makeSilentHost(pushed = [], warnings = []) {
  return {
    log: {
      trace() {},
      debug() {},
      info() {},
      warn(m) { warnings.push(String(m)); },
      error(m) { warnings.push(String(m)); },
    },
    pushEvent: async (e) => { pushed.push(e); return e; },
    pushDeferred: (item, opts) => { pushed.push({ deferred: item, opts }); },
    store: {},
    drainPendingEvents: async () => [],
  };
}

test('B1 回归：空档连续 save_custom 两道菜谱重启均可见、B 档升级新增改写及分叉笔记本无损合流与冲突留副本', async () => {
  // 1) 空档连续两道自创配方 + 重启复读
  const dir1 = mkTempDir('life-b1-fresh-');
  try {
    const now = new Date('2026-12-30T10:00:00+08:00');
    const w1 = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin' },
      dataDir: dir1,
      botName: '大肥鱼',
      now: () => now,
    });
    await w1.start(makeSilentHost());
    const cookTool = w1.tools().find((t) => t.name === 'life_cook');
    const r1 = await cookTool.handler({
      action: 'save_custom',
      custom: {
        id: 'soup_one',
        name: '萝卜热汤',
        ingredients: [{ itemId: 'radish', qty: 1 }],
        material_cost: 5,
        sell_price: 15,
      },
    });
    assert.match(r1.text, /已将自创配方「萝卜热汤」/);
    const r2 = await cookTool.handler({
      action: 'save_custom',
      custom: {
        id: 'soup_two',
        name: '萝卜清汤',
        ingredients: [{ itemId: 'radish', qty: 1 }],
        material_cost: 5,
        sell_price: 15,
      },
    });
    assert.match(r2.text, /已将自创配方「萝卜清汤」/);
    await w1.stop();

    assert.equal(existsSync(join(dir1, 'mods')), false, '新档保存自创配方绝不回写旧 mods 目录');
    const cat = loadWorkshopCatalog(dir1);
    const ids = cat.recipes.map((x) => x.id).sort();
    assert.deepEqual(ids, ['soup_one', 'soup_two'], '重启后两道自创配方必须全部可读');
  } finally {
    rmSync(dir1, { recursive: true, force: true });
  }

  // 2) B 档升级新增 + 改写 + 分叉笔记本无损合流与同 ID 冲突留副本
  const dir2 = mkTempDir('life-b1-dual-');
  try {
    mkdirSync(join(dir2, 'mods', PERSONAL_NOTEBOOK_MOD_ID), { recursive: true });
    mkdirSync(join(dir2, 'life-mods', PERSONAL_NOTEBOOK_MOD_ID), { recursive: true });
    const manifest = JSON.stringify({ schemaVersion: 1, modId: PERSONAL_NOTEBOOK_MOD_ID, name: '个人自创私房笔记本', version: '1.0.0', author: '大肥鱼' });
    writeFileSync(join(dir2, 'mods', PERSONAL_NOTEBOOK_MOD_ID, 'manifest.json'), manifest, 'utf8');
    writeFileSync(join(dir2, 'life-mods', PERSONAL_NOTEBOOK_MOD_ID, 'manifest.json'), manifest, 'utf8');
    writeFileSync(join(dir2, 'mods', PERSONAL_NOTEBOOK_MOD_ID, 'recipes.json'), JSON.stringify({
      schemaVersion: 1,
      modId: PERSONAL_NOTEBOOK_MOD_ID,
      recipes: [
        { id: 'soup_shared', kind: 'dish', name: '萝卜旧汤', tier: 'simple', ingredients: [{ itemId: 'radish', qty: 1 }], materialCostOwnCash: 5, baseSellPrice: 15, effects: { hunger: 24, cozy: 3 } },
        { id: 'soup_legacy_only', kind: 'dish', name: '旧独有汤', tier: 'simple', ingredients: [{ itemId: 'radish', qty: 1 }], materialCostOwnCash: 5, baseSellPrice: 16, effects: { hunger: 24, cozy: 3 } },
      ],
    }), 'utf8');
    writeFileSync(join(dir2, 'life-mods', PERSONAL_NOTEBOOK_MOD_ID, 'recipes.json'), JSON.stringify({
      schemaVersion: 1,
      modId: PERSONAL_NOTEBOOK_MOD_ID,
      recipes: [
        { id: 'soup_shared', kind: 'dish', name: '萝卜新汤', tier: 'simple', ingredients: [{ itemId: 'radish', qty: 1 }], materialCostOwnCash: 5, baseSellPrice: 18, effects: { hunger: 24, cozy: 3 } },
      ],
    }), 'utf8');

    const res = resolveModsRoot(dir2);
    assert.equal(res.status, 'dual_root');
    assert.ok(res.warnings.some((w) => w.includes('soup_shared')), '同 ID 冲突必须给出显式警告');

    const merged = JSON.parse(readFileSync(join(dir2, 'life-mods', PERSONAL_NOTEBOOK_MOD_ID, 'recipes.json'), 'utf8')).recipes;
    const byId = new Map(merged.map((r) => [r.id, r]));
    assert.equal(byId.get('soup_shared')?.name, '萝卜新汤', '新目录已有同 ID 条目不得被静默覆盖');
    assert.equal(byId.get('soup_legacy_only')?.name, '旧独有汤', '旧目录独有配方必须无损并入');
    assert.ok(byId.has('soup_shared_legacy_copy'), '旧目录冲突版本必须保留为可辨副本供用户挑选');
  } finally {
    rmSync(dir2, { recursive: true, force: true });
  }
});

test('B2 回归：旧 mods/enabled.json 被只读句柄占用时不回迁兰州/不丢岗位与照片墙、空新目录不遮蔽旧档、审计日志逐代补迁', async () => {
  // 1) 句柄占用旧 mods/enabled.json -> 启动保城/保岗/保照片墙/零停用通知 -> 解锁重启自动补迁
  const dirLock = mkTempDir('life-b2-lock-');
  let fd = null;
  try {
    const samplePackSrc = new URL('../examples/sample_chengdu_pack', import.meta.url);
    mkdirSync(join(dirLock, 'mods'), { recursive: true });
    cpSync(samplePackSrc, join(dirLock, 'mods', 'sample_chengdu_pack'), { recursive: true });
    writeFileSync(join(dirLock, 'mods', 'enabled.json'), JSON.stringify({
      schemaVersion: 1,
      packs: { sample_chengdu_pack: { enabled: true, updatedAtMs: Date.now() } },
    }), 'utf8');

    const baseState = freshState(new Date('2026-12-30T10:00:00+08:00'));
    baseState.workshopTownId = 'mod:sample_chengdu_pack:chengdu';
    baseState.job = { id: 'mod:sample_chengdu_pack:cd_teahouse_apprentice', what: '茶馆茶艺学徒', daily: 128, lastAt: '' };
    baseState.homeDecor = { ...(baseState.homeDecor || {}), photoWallIds: ['mod:sample_chengdu_pack:cd_teahouse_afternoon'] };
    writeFileSync(join(dirLock, 'life-state.json'), JSON.stringify(baseState), 'utf8');

    // 打开旧 enabled.json 只读句柄（Windows 下可阻止目录重命名，触发 migration_blocked）
    fd = openSync(join(dirLock, 'mods', 'enabled.json'), 'r');
    const warnings = [];
    const w1 = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin' },
      dataDir: dirLock,
      botName: '大肥鱼',
      now: () => new Date('2026-12-30T10:05:00+08:00'),
    });
    await w1.start(makeSilentHost([], warnings));

    // 无论平台是否阻止目录 rename，成都城、岗位与照片墙都绝不能清空，且不得出现停用通知
    assert.equal(w1.state.workshopTownId, 'mod:sample_chengdu_pack:chengdu', '占用期绝不回迁兰州');
    assert.equal(w1.state.job.id, 'mod:sample_chengdu_pack:cd_teahouse_apprentice', '占用期绝不清空岗位');
    assert.deepEqual(w1.state.homeDecor.photoWallIds, ['mod:sample_chengdu_pack:cd_teahouse_afternoon'], '占用期绝不清空照片墙');
    const disableNotices = (w1.state.noticeBoard || []).filter((n) => String(n.text || '').includes('已移除') || String(n.text || '').includes('停用'));
    assert.equal(disableNotices.length, 0, '迁移受阻绝不发工坊停用通知');
    if (process.platform === 'win32') {
      assert.equal(existsSync(join(dirLock, 'life-mods')), false, '占用阻塞时绝不另建空 life-mods');
    }
    await w1.stop();

    // 释放句柄后重启：自动补迁至 life-mods，三项进度依然完整
    closeSync(fd);
    fd = null;
    const w2 = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin' },
      dataDir: dirLock,
      botName: '大肥鱼',
      now: () => new Date('2026-12-30T10:10:00+08:00'),
    });
    await w2.start(makeSilentHost());
    assert.equal(existsSync(join(dirLock, 'life-mods', 'sample_chengdu_pack')), true, '解锁重启后必须自动补迁至 life-mods');
    assert.equal(w2.state.workshopTownId, 'mod:sample_chengdu_pack:chengdu');
    assert.equal(w2.state.job.id, 'mod:sample_chengdu_pack:cd_teahouse_apprentice');
    assert.deepEqual(w2.state.homeDecor.photoWallIds, ['mod:sample_chengdu_pack:cd_teahouse_afternoon']);
    await w2.stop();
  } finally {
    if (fd !== null) try { closeSync(fd); } catch {}
    rmSync(dirLock, { recursive: true, force: true });
  }

  // 2) 空 life-mods / 空 life-artifacts 不遮蔽非空旧目录
  const dirEmpty = mkTempDir('life-b2-empty-shell-');
  try {
    mkdirSync(join(dirEmpty, 'life-mods'), { recursive: true });
    mkdirSync(join(dirEmpty, 'mods', 'my_pack'), { recursive: true });
    writeFileSync(join(dirEmpty, 'mods', 'enabled.json'), JSON.stringify({ schemaVersion: 1, packs: { my_pack: { enabled: true, updatedAtMs: 1 } } }), 'utf8');
    const mr = resolveModsRoot(dirEmpty);
    assert.equal(mr.status, 'ready_new');
    assert.equal(existsSync(join(dirEmpty, 'life-mods', 'my_pack')), true, '空壳 life-mods 不得遮蔽旧 mods');

    mkdirSync(join(dirEmpty, 'life-artifacts'), { recursive: true });
    mkdirSync(join(dirEmpty, 'artifacts'), { recursive: true });
    writeFileSync(join(dirEmpty, 'artifacts', 'art_old.md'), '---\nid: art_old\ntitle: 旧篇\ndateKey: 2026-12-30\nsummary: s\n---\n内容\n', 'utf8');
    const la = listArtifacts(dirEmpty);
    assert.equal(la.ok, true);
    assert.equal(la.articles.some((a) => a.id === 'art_old'), true, '空壳 life-artifacts 不得遮蔽旧 artifacts');
    assert.equal(existsSync(join(dirEmpty, 'life-artifacts', 'art_old.md')), true);
  } finally {
    rmSync(dirEmpty, { recursive: true, force: true });
  }

  // 3) 审计日志 .1 / .2 在主文件已迁后仍可逐代补迁
  const dirAudit = mkTempDir('life-b2-audit-');
  try {
    writeFileSync(join(dirAudit, GUARDRAIL_AUDIT_FILE), '{"ts":"2026-12-31T00:00:00Z","kind":"new"}\n', 'utf8');
    writeFileSync(join(dirAudit, 'guardrail-audit.jsonl.1'), '{"ts":"2026-12-30T00:00:00Z","kind":"gen1"}\n', 'utf8');
    writeFileSync(join(dirAudit, 'guardrail-audit.jsonl.2'), '{"ts":"2026-12-29T00:00:00Z","kind":"gen2"}\n', 'utf8');
    const res = appendGuardrailAudit(dirAudit, { kind: 'spend', scope: 'b2' });
    assert.equal(res.ok, true);
    assert.equal(existsSync(join(dirAudit, `${GUARDRAIL_AUDIT_FILE}.1`)), true, '主文件已迁后旧 .1 仍须独立补迁');
    assert.equal(existsSync(join(dirAudit, `${GUARDRAIL_AUDIT_FILE}.2`)), true, '主文件已迁后旧 .2 仍须独立补迁');
    assert.equal(existsSync(join(dirAudit, 'guardrail-audit.jsonl.1')), false);
    assert.equal(existsSync(join(dirAudit, 'guardrail-audit.jsonl.2')), false);
  } finally {
    rmSync(dirAudit, { recursive: true, force: true });
  }
});

test('B3 回归：模型美元用量 available=false / totalCostUsd=null，旧 active+美元预算存档触发保守暂停并支持面板确认', async () => {
  const dir = mkTempDir('life-b3-usage-');
  try {
    const usage = readLocalDailyUsageUsd(dir, '2026-12-31');
    assert.equal(usage.available, false);
    assert.equal(usage.totalCostUsd, null);
    assert.equal(usage.budgetCheckStatus, 'unavailable');

    const clock = new Date('2026-12-27T15:00:00+08:00');
    const pushed = [];
    const cfg = {
      ...LIFE_DEFAULTS(),
      enabled: true,
      weatherMode: 'builtin',
      curiosityHeartbeatMode: 'active',
      curiosityDailyBudgetUsd: 0.35, // 模拟旧版升级存档保留了旧美元日预算
    };
    const world = new LifeWorld({ cfg, dataDir: dir, botName: '大肥鱼', now: () => clock });
    await world.start(makeSilentHost(pushed));
    world.state.vitals = { food: 82, energy: 85, clean: 80, fun: 52, social: 55 };
    world.state.job.lastAt = '2026-12-27';
    world.state.wants = [{ id: 'w-b3', what: '整理一本手账', scale: 'small', kind: 'thing', since: new Date(clock.getTime() - 10 * 3_600_000).toISOString(), note: '' }];

    await world.tick();
    assert.equal(pushed.filter((x) => x.deferred?.type === 'life.curiosity').length, 0, '旧 active+美元预算未确认前必须保守暂停');
    assert.equal(world.state.curiosityHeartbeat?.lastEval?.decision, 'legacy_budget_paused');
    assert.equal(world.state.curiosityHeartbeat?.lastEval?.dailyUsdSpent, null);

    const snapBefore = await world.webUi().invoke('extensions', 'snapshot', []);
    assert.equal(snapBefore.curiosityHeartbeat.available, false);
    assert.equal(snapBefore.curiosityHeartbeat.totalCostUsd, null);
    assert.equal(snapBefore.curiosityHeartbeat.budgetCheckStatus, 'unavailable');
    assert.equal(snapBefore.curiosityHeartbeat.legacyBudgetMigrationPaused, true);

    // 用户在面板确认改按每日次数上限控制后，恢复正常主动唤醒
    const confirmed = await world.webUi().invoke('extensions', 'confirmCuriosityCapMode', []);
    assert.equal(confirmed.ok, true);
    assert.equal(confirmed.curiosityHeartbeat.legacyBudgetMigrationPaused, false);
    assert.equal(confirmed.curiosityHeartbeat.budgetNoticeAcked, true);
    await world.stop();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('B4 回归：无宿主会话时 life.visits 绝不谎称对方没来过，显式面板操作独立计数且被动轮询不污染', async () => {
  const dir = mkTempDir('life-b4-visits-');
  try {
    const now = new Date('2026-12-30T14:00:00+08:00');
    const world = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin' },
      dataDir: dir,
      botName: '大肥鱼',
      now: () => now,
    });
    await world.start(makeSilentHost());

    const vars0 = world.envPromptVars();
    assert.doesNotMatch(vars0['life.visits'], /最近 7 天对方没来过/, '无宿主会话时绝不可谎称对方 7 天没来过');
    assert.match(vars0['life.visits'], /未接入宿主聊天来访统计/);

    // 被动 snapshot / guide 轮询不得污染显式面板操作计数
    const snap1 = await world.webUi().invoke('now', 'snapshot', []);
    await world.webUi().invoke('now', 'guide', [{ action: 'toc' }]);
    assert.equal(snap1.visitsSourceAvailable, false);
    assert.equal(snap1.explicitPanelActionsCount, 0, '被动只读调用绝不计入显式面板互动');

    // 显式面板操作（如设置出游门槛）独立记录本 World 交互，但不解除匿名付款保护
    await world.webUi().invoke('schedule', 'setTravelGate', [{ minOwnCashForTravel: 300 }]);
    const snap2 = await world.webUi().invoke('now', 'snapshot', []);
    assert.equal(snap2.explicitPanelActionsCount, 1);
    assert.ok(snap2.lastExplicitPanelActionMs > 0);
    assert.match(world.envPromptVars()['life.visits'], /未接入宿主聊天来访统计/);
    await world.stop();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('B5 回归：完整 getVisit/claimVisit 桩 + 旧档 tellable 不泄露进 ENV_PROMPT 但原文保留 + 联机 server 城街名隔离', async () => {
  const dir = mkTempDir('life-b5-prompt-');
  const PAYLOAD_VISITOR = '月月_第三方访客';
  const PAYLOAD_GIFT = '白茶_第三方礼物';
  const LEGACY_TELLABLE = '收到月月串门带来的白茶×1，已单独收好（不可转卖）';
  const LEGACY_SLEEP_MSG = '街坊小鱼在「阿喵咖啡馆」买走了焦糖拿铁×1';
  const PAYLOAD_NOTICE = 'INJECT_NOTICE_992_SYSTEM_OVERRIDE';
  const PAYLOAD_STREET_DESC = '河边赏梅_远端自由描述';

  try {
    // 预埋 B 版旧档（tellable 不带 safeTemplate 标记）
    const oldState = freshState(new Date('2026-12-30T10:00:00+08:00'));
    oldState.tellable = [
      { id: 't-old-1', text: LEGACY_TELLABLE, at: '2026-12-30T09:00:00Z', said: false },
      { id: 't-old-2', text: LEGACY_SLEEP_MSG, at: '2026-12-30T09:30:00Z', said: false },
    ];
    writeFileSync(join(dir, 'life-state.json'), JSON.stringify(oldState), 'utf8');

    const pushed = [];
    const world = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin', hubUrl: 'https://hub.example.test' },
      dataDir: dir,
      botName: '测试鱼',
    });
    await world.start(makeSilentHost(pushed));

    // 1) 完整 getVisit / claimVisit 桩验证串门收礼完整闭环（received=true、ack=true、提醒触发、新 tellable 无第三方名）
    let claimCalled = false;
    const visitRes = await receiveHubVisitGift(world.state, {
      visitId: 'visit-b5-1',
      gift: { itemId: 'tea_1', name: PAYLOAD_GIFT, qty: 1 },
      visitorName: PAYLOAD_VISITOR,
      source: 'inbox',
      http: {
        getVisit: async () => ({ ok: true, status: 200, data: { found: true, status: 'committed', claimed: false } }),
        claimVisit: async () => { claimCalled = true; return { ok: true, status: 200, data: { claimed: true } }; },
      },
      save: () => true,
      isDirty: () => false,
      now: new Date(),
      onReminder: (text) => { pushed.push({ reminder: text }); },
      atHome: true,
    });
    assert.equal(visitRes.received, true, '完整 getVisit/claimVisit 桩下串门收礼必须真实完成');
    assert.equal(claimCalled, true);

    // 2) 构造联机 server 自由命名城「春城」/街「梅花街」
    world.town = {
      name: '春城',
      origin: '远端城邦介绍',
      streets: ['梅花街'],
      streetProfiles: [{ name: '梅花街', desc: PAYLOAD_STREET_DESC, mods: { workPayPct: 5 } }],
      rules: [],
      custom: false,
      source: 'server',
      notice: PAYLOAD_NOTICE,
    };
    world.state.street = '梅花街';
    world.townBulletin = [PAYLOAD_NOTICE];

    const vars = world.envPromptVars();
    const allPromptText = JSON.stringify(vars);

    // 旧档第三方文本与联机 server 自由城街名均绝不进入 ENV_PROMPT
    for (const forbidden of [LEGACY_TELLABLE, LEGACY_SLEEP_MSG, PAYLOAD_VISITOR, PAYLOAD_GIFT, PAYLOAD_NOTICE, PAYLOAD_STREET_DESC, '春城', '梅花街']) {
      assert.equal(allPromptText.includes(forbidden), false, `ENV_PROMPT 不得泄露：${forbidden}`);
    }
    assert.match(vars['life.tellable'], /早期的邻里或市集近况/);
    assert.match(vars['life.town'], /联机城镇/);
    assert.match(vars['life.street'], /联机城镇当前街区/);

    // 严禁删改玩家历史存档：state.tellable 原文必须完整保留供面板与工具查阅
    assert.equal(world.state.tellable.some((t) => t.text === LEGACY_TELLABLE), true, '旧档 tellable 原文必须保留不删除');
    assert.equal(world.state.tellable.some((t) => t.text === LEGACY_SLEEP_MSG), true, '旧档睡眠消息原文必须保留不删除');

    // 切换回内置城时，内置城名与街道正常显示
    world.town = {
      name: '兰州',
      origin: '内置',
      streets: ['南滨河路'],
      streetProfiles: [{ name: '南滨河路', desc: '清晨的黄河风。', mods: {} }],
      rules: [],
      custom: false,
      source: 'builtin',
    };
    world.state.street = '南滨河路';
    const builtinVars = world.envPromptVars();
    assert.match(builtinVars['life.town'], /兰州/);
    assert.match(builtinVars['life.street'], /南滨河路/);

    await world.stop();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('B6 回归：amapKey 启动移交、空值热改、已有值热改与写失败保留且日志不泄露密钥值', async () => {
  const dir = mkTempDir('life-b6-amap-');
  const secrets = new Map();
  let persisted = null;
  let failWrite = false;
  const warnings = [];
  try {
    // 1) 启动移交 A
    const cfg = { ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin', amapKey: 'PLACEHOLDER_KEY_AAA' };
    const world = new LifeWorld({
      cfg,
      dataDir: dir,
      botName: '测试鱼',
      secret: (name) => secrets.get(name),
      keys: {
        read: (name) => secrets.get(name) ?? '',
        write: (name, value) => {
          if (failWrite) throw new Error('EACCES mock secret store');
          secrets.set(name, value);
        },
      },
      persist: (patch) => { persisted = { ...(persisted || {}), ...patch }; },
    });
    await world.start(makeSilentHost([], warnings));
    assert.equal(secrets.get('LIFE_AMAP_KEY'), 'PLACEHOLDER_KEY_AAA');
    assert.equal(cfg.amapKey, '');
    assert.equal(persisted?.amapKey, '');

    // 2) 运行期已有值热改为 B -> tick 立即移交并清空配置
    cfg.amapKey = 'PLACEHOLDER_KEY_BBB';
    await world.tick();
    assert.equal(secrets.get('LIFE_AMAP_KEY'), 'PLACEHOLDER_KEY_BBB', '热改已有值必须在 tick 立即移交宿主');
    assert.equal(cfg.amapKey, '');

    // 3) 宿主写失败时保留配置、报错与日志绝不含密钥原文
    failWrite = true;
    cfg.amapKey = 'SECRET_SHOULD_NOT_LEAK_CCC';
    await world.tick();
    assert.equal(cfg.amapKey, 'SECRET_SHOULD_NOT_LEAK_CCC', '写失败时应保留配置待重试');
    assert.ok(warnings.some((w) => w.includes('高德天气 Key 移交宿主密钥存储失败')), '写失败必须有明确告警');
    assert.equal(warnings.some((w) => w.includes('SECRET_SHOULD_NOT_LEAK_CCC')), false, '告警绝不得泄露密钥原文');

    // 恢复可写后下次 tick 自动补移交
    failWrite = false;
    await world.tick();
    assert.equal(secrets.get('LIFE_AMAP_KEY'), 'SECRET_SHOULD_NOT_LEAK_CCC');
    assert.equal(cfg.amapKey, '');
    await world.stop();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('P0-2 / B7 / 元数据、标签、47 事件、5 张 WebP 宣传图、文档口径与去称呼核查', () => {
  // 静态核查零读取宿主内部文件
  const worldSrc = readFileSync(new URL('../src/world.ts', import.meta.url), 'utf8');
  assert.equal(worldSrc.includes("join(this.opts.dataDir, 'session-main.jsonl')"), false);
  const hbSrc = readFileSync(new URL('../src/curiosity-heartbeat.ts', import.meta.url), 'utf8');
  assert.equal(hbSrc.includes("join(dataDir, 'usage.jsonl')"), false);

  // 标签
  for (const tag of ['companion', 'internet', 'creative', 'internal-state', 'high-cost']) {
    assert.ok(pkg.cortico.tags.includes(tag), `cortico.tags 缺少 ${tag}`);
  }
  // 打包白名单：禁止整目录 "web"，必须包含当前活跃面板与 assets/screenshots
  assert.equal(pkg.files.includes('web'), false, 'package.json#files 不得包含整目录 web');
  assert.equal(pkg.files.includes(pkg.cortico.webUiClient), true, 'package.json#files 必须包含当前活跃面板');
  assert.equal(pkg.files.includes('assets/screenshots'), true, 'package.json#files 必须包含 assets/screenshots');

  // 5 张宣传图
  assert.equal(pkg.cortico.screenshots.length, 5);
  for (const rel of pkg.cortico.screenshots) {
    const abs = new URL('../' + rel, import.meta.url);
    assert.equal(existsSync(abs), true, `缺少宣传图：${rel}`);
    const sz = statSync(abs).size;
    assert.ok(sz > 10_000 && sz <= 150 * 1024, `${rel} 大小超出 150KB 上限：${sz}`);
  }

  // describe.json 47 事件与 life-artifacts 描述对齐
  assert.equal(LIFE_DESCRIBE.events.length, 47);
  const artTool = LIFE_DESCRIBE.tools.find((t) => t.name === 'life_artifact_read');
  assert.match(artTool?.description || '', /\{dataDir\}\/life-artifacts/);

  // B7 口径对齐：updateNoticeEnabled 明确是播报开关、中文聚会写 2–8 个来宾席、赞赏在「此刻」页签、英文无 QQ 群号
  const cfgSchema = lifeConfigGroups()[0].schema.properties['worlds.life.updateNoticeEnabled'];
  assert.match(cfgSchema.description, /播报/);
  assert.match(pkg.cortico.locales.zh.description, /2–8 个来宾席/);
  assert.match(pkg.cortico.locales.zh.description, /「此刻」页签底部折叠处/);
  assert.match(pkg.cortico.locales.zh.description, /geocoding-api\.open-meteo\.com/);
  assert.doesNotMatch(pkg.cortico.locales.en.description, /284525159|QQ/i);
  assert.match(pkg.cortico.locales.en.description, /geocoding-api\.open-meteo\.com/);

  // 活跃面板与源码无「主人」运行期文案
  const activePanel = readFileSync(new URL('../' + pkg.cortico.webUiClient, import.meta.url), 'utf8');
  assert.doesNotMatch(activePanel, /主人(?!公)/);
  const srcDir = new URL('../src/', import.meta.url);
  for (const name of readdirSync(srcDir)) {
    if (!name.endsWith('.ts')) continue;
    const lines = readFileSync(new URL(name, srcDir), 'utf8').split(/\r?\n/);
    for (const l of lines) {
      const t = l.trim();
      if (t.startsWith('//') || t.startsWith('*') || t.startsWith('/*')) continue;
      assert.doesNotMatch(l, /主人(?!公)/, `src/${name} 仍含硬编码主人：${t}`);
    }
  }
});
