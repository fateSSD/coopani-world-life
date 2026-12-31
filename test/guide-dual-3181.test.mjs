import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LifeWorld } from '../src/world.ts';
import { LIFE_DEFAULTS } from '../src/config.ts';
import {
  GUIDE_CHAPTERS,
  GUIDE_VERSION,
  getHumanGuidePayload,
  getHumanGuideToc,
  getHumanGuideChapter,
  formatFishGuideQuery,
} from '../src/guide-data.ts';
import pkg from '../package.json' with { type: 'json' };

const FORBIDDEN_PRONOUN_OR_LEGACY = /她|\b(she|her|hers)\b|芦花塘|芦花木|\u{1FA99}|[一二三]期\s*·?\s*只读/iu;
const FORBIDDEN_HUMAN_CODE = /\blife_[a-z0-9_]+\b|ownCash|allowanceCash|lastFeatureGuideVer|bundleItemId|clamp\(|\bbps\b|money\.spent|\[旧无品质\]|fishActions/i;

const VALID_SUBTABS = Object.freeze({
  now: new Set(['overview', 'schedule']),
  home: new Set(['rooms', 'display', 'market', 'farm', 'move']),
  career: new Set(['jobs', 'workbenches', 'stalls', 'ad_plaza', 'shop']),
  growth: new Set(['knowledge', 'ledger', 'journal', 'social', 'hobby']),
  mail: new Set([]),
  extensions: new Set(['library', 'workshop', 'official', 'prefs', 'library_rules']),
});

function mkWorld(extraCfg = {}, nowIso = '2026-12-31T10:00:00+08:00') {
  const dir = mkdtempSync(join(tmpdir(), 'life-guide-3181-'));
  const pushed = [];
  const host = {
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    config: {},
    store: {},
    drainPendingEvents: async () => [],
    pushEvent: async (ev) => { pushed.push({ kind: 'event', ev }); return { ok: true }; },
    pushDeferred: (item, opts) => {
      const rendered = typeof item.render === 'function' ? item.render() : null;
      pushed.push({ kind: 'deferred', item, opts, rendered });
    },
  };
  const world = new LifeWorld({
    dataDir: dir,
    botName: '测试鱼',
    cfg: { ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin', ...extraCfg },
    now: () => new Date(nowIso),
  });
  return { world, host, pushed, dir };
}

test('3.18.1 攻略单源结构完整、全部跳转与当前面板 Tab/SubTab 100% 对齐、人类侧零泄漏零禁词', () => {
  assert.equal(GUIDE_VERSION, '3.18.1');
  assert.equal(GUIDE_CHAPTERS.length, 10);

  const expectedIds = [
    'quickstart', 'vitals-sleep', 'money-bank', 'work-leave', 'certs-academy',
    'farm-cook-craft', 'market-shop-ads', 'home-decor-pets', 'town-social-mayor', 'linkage-faq',
  ];
  assert.deepEqual(GUIDE_CHAPTERS.map((c) => c.id), expectedIds);
  assert.deepEqual(GUIDE_CHAPTERS.map((c) => c.num), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);

  // 核对当前冻结面板中的真实子页集合，确保所有 nav 跳转零死链
  const panelSrc = readFileSync(new URL('../' + pkg.cortico.webUiClient, import.meta.url), 'utf8');
  assert.match(panelSrc, /PANEL_VALID_CAREER_SUBS = new Set\(\['jobs', 'workbenches', 'stalls', 'ad_plaza', 'shop'\]\)/);
  assert.match(panelSrc, /PANEL_VALID_HOME_SUBS = new Set\(\['rooms', 'display', 'market', 'farm', 'move'\]\)/);
  assert.match(panelSrc, /PANEL_VALID_GROWTH_SUBS = new Set\(\['knowledge', 'ledger', 'journal', 'social', 'hobby'\]\)/);
  assert.match(panelSrc, /PANEL_VALID_EXT_SUBS = new Set\(\['library', 'workshop', 'official', 'prefs'\]\)/);

  for (const ch of GUIDE_CHAPTERS) {
    assert.ok(ch.title.length >= 4);
    assert.ok(ch.summary.length >= 10);
    assert.ok(ch.keywords.length >= 5, `${ch.id} 关键词过少`);
    assert.ok(ch.points.length >= 3, `${ch.id} 要点过少`);
    assert.ok(ch.roles.userCan.length >= 10 && ch.roles.petDecides.length >= 10);
    assert.ok(ch.sayExamples.length >= 2);
    assert.ok(ch.nav.length >= 1);
    assert.ok(ch.fishActions.length >= 1);
    for (const link of ch.nav) {
      assert.ok(link.panel in VALID_SUBTABS, `${ch.id} 无效一级面板 ${link.panel}`);
      if (link.subTab) {
        assert.ok(VALID_SUBTABS[link.panel].has(link.subTab), `${ch.id} 无效二级子页 ${link.panel}:${link.subTab}`);
      }
    }
  }

  // 人类侧全量/目录/单章导出严格剥离 fishActions 且零工程味/零禁词
  const full = getHumanGuidePayload();
  assert.equal(full.ok, true);
  assert.equal(full.version, '3.18.1');
  assert.equal(full.chapterCount, 10);
  assert.equal(full.chapters.length, 10);
  for (const ch of full.chapters) {
    assert.equal('fishActions' in ch, false, `${ch.id} 不得向人类侧泄漏 fishActions`);
  }
  const fullJson = JSON.stringify(full);
  assert.doesNotMatch(fullJson, FORBIDDEN_PRONOUN_OR_LEGACY);
  assert.doesNotMatch(fullJson, FORBIDDEN_HUMAN_CODE);

  const toc = getHumanGuideToc();
  assert.equal(toc.ok, true);
  assert.equal(toc.chapters.length, 10);
  assert.doesNotMatch(JSON.stringify(toc), FORBIDDEN_PRONOUN_OR_LEGACY);
  assert.doesNotMatch(JSON.stringify(toc), FORBIDDEN_HUMAN_CODE);

  const single = getHumanGuideChapter('work-leave');
  assert.equal(single.ok, true);
  assert.equal(single.chapter.num, 4);
  assert.equal('fishActions' in single.chapter, false);
  assert.doesNotMatch(JSON.stringify(single), FORBIDDEN_HUMAN_CODE);

  const missing = getHumanGuideChapter('not-a-chapter');
  assert.equal(missing.ok, false);
  assert.equal(missing.chapters.length, 10);

  // 模型侧全文同样零禁用代词/旧地名/硬币/分期角标
  for (let i = 1; i <= 10; i++) {
    const out = formatFishGuideQuery(String(i));
    assert.doesNotMatch(out, FORBIDDEN_PRONOUN_OR_LEGACY);
    assert.match(out, /【工具与参数速查】/);
  }
});

test('3.18.1 life_status 空参 100% 兼容，guide 查询覆盖目录/章号/id/关键词/多章/零命中/超长畸形输入且零状态修改', async () => {
  const { world, host, dir } = mkWorld();
  try {
    await world.start(host);
    const statusTool = world.tools().find((t) => t.name === 'life_status');
    assert.ok(statusTool);
    assert.equal(statusTool.parameters.additionalProperties, false);
    assert.equal(statusTool.parameters.properties.guide.type, 'string');

    // 空参兼容：返回常规五维状态，而非攻略目录
    const normal = await statusTool.handler({});
    assert.match(normal.text, /饱腹|精力|心情/);
    assert.doesNotMatch(normal.text, /全玩法攻略目录/);

    // 冻结状态快照与 persistState 哨兵
    const stateBefore = JSON.stringify(world.state);
    const stateFile = join(dir, 'life-state.json');
    const diskBefore = existsSync(stateFile) ? readFileSync(stateFile, 'utf8') : null;
    let persistCalls = 0;
    const origPersist = world.persistState.bind(world);
    world.persistState = (...args) => {
      persistCalls += 1;
      return origPersist(...args);
    };

    // 1) 目录别名
    for (const q of ['toc', 'TOC', '目录', 'list', 'all', '攻略']) {
      const r = await statusTool.handler({ guide: q });
      assert.match(r.text, /全玩法攻略目录（共 10 章/);
      assert.match(r.text, /\[1\] 新手起步与权责分工/);
      assert.match(r.text, /\[10\] 环游世界联动/);
    }

    // 2) 章号 / 第N章 / 中文数字 / chN / id / 标题
    for (const q of ['4', '第4章', '第四章', 'ch4', 'CH4', 'work-leave', '打工赚钱、完班直发鲸、周期奖与月度带薪休假']) {
      const r = await statusTool.handler({ guide: q });
      assert.match(r.text, /【第 4 章 · 打工赚钱/);
      assert.match(r.text, /【工具与参数速查】/);
      assert.match(r.text, /life_work/);
      assert.match(r.text, /上一章 guide="3"/);
      assert.match(r.text, /下一章 guide="5"/);
    }

    // 3) 关键词高分单章命中
    assert.match((await statusTool.handler({ guide: '带薪假' })).text, /【第 4 章 · 打工赚钱/);
    assert.match((await statusTool.handler({ guide: '照片墙' })).text, /【第 8 章 · 家园搬家/);
    assert.match((await statusTool.handler({ guide: '续证' })).text, /【第 5 章 · 考证、手动续证/);
    assert.match((await statusTool.handler({ guide: '奈良' })).text, /【第 10 章 · 环游世界联动/);

    // 4) 多章命中（返回前 3 章摘要与 guide="章号" 提示）
    const multi = await statusTool.handler({ guide: '加成' });
    assert.match(multi.text, /攻略检索「加成」：共命中 \d+ 章/);
    assert.match(multi.text, /life_status\(guide="章号"\)/);

    // 5) 零命中诚实兜底 + 目录
    const miss = await statusTool.handler({ guide: '火星殖民基地' });
    assert.match(miss.text, /未在《模拟鱼生》全玩法攻略中找到与「火星殖民基地」直接对应的词条/);
    assert.match(miss.text, /全玩法攻略目录（共 10 章/);

    // 6) 超长与畸形输入安全截断
    const huge = await statusTool.handler({ guide: '  ' + '<script>alert(1)</script>'.repeat(100) });
    assert.match(huge.text, /未在《模拟鱼生》全玩法攻略中找到/);
    assert.ok(huge.text.length < 2500);

    // 全程零状态修改、零落盘
    assert.equal(persistCalls, 0, 'life_status(guide=...) 不得触发 persistState');
    assert.equal(JSON.stringify(world.state), stateBefore, 'life_status(guide=...) 不得修改内存状态');
    const diskAfter = existsSync(stateFile) ? readFileSync(stateFile, 'utf8') : null;
    assert.equal(diskAfter, diskBefore, 'life_status(guide=...) 不得改动磁盘存档');
  } finally {
    await world.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('3.18.1 全部 6 面板 panelInvoke("guide") 剥离 fishActions 且 6 面板 snapshot 零攻略膨胀', async () => {
  const { world, host, dir } = mkWorld();
  try {
    await world.start(host);
    const panelIds = ['now', 'home', 'career', 'growth', 'mail', 'extensions'];

    for (const p of panelIds) {
      const full = await world.panelInvoke(p, 'guide', [{ action: 'full' }]);
      assert.equal(full.ok, true, `${p} guide full 应返回 ok:true`);
      assert.equal(full.version, '3.18.1');
      assert.equal(full.chapterCount, 10);
      assert.equal(full.chapters.length, 10);
      assert.doesNotMatch(JSON.stringify(full), FORBIDDEN_HUMAN_CODE, `${p} guide 载荷不得泄漏工具名或内部字段`);
      assert.doesNotMatch(JSON.stringify(full), FORBIDDEN_PRONOUN_OR_LEGACY);

      const toc = await world.panelInvoke(p, 'guide', [{ action: 'toc' }]);
      assert.equal(toc.ok, true);
      assert.equal(toc.chapters.length, 10);

      const ch8 = await world.panelInvoke(p, 'guide', [{ action: 'chapter', id: '8' }]);
      assert.equal(ch8.ok, true);
      assert.equal(ch8.chapter.id, 'home-decor-pets');
      assert.equal('fishActions' in ch8.chapter, false);

      // 验证各面板 20 秒常规 snapshot 不含攻略章节正文（零膨胀）
      const snap = await world.panelInvoke(p, 'snapshot', [{ passive: true }]);
      const snapJson = JSON.stringify(snap);
      assert.equal(snapJson.includes('Q1–Q5 资金、核价、续证、加点与工坊排雷'), false, `${p} snapshot 不得包含攻略正文`);
      assert.equal(snapJson.includes('开局第一天最稳节奏'), false, `${p} snapshot 不得包含攻略正文`);
    }
  } finally {
    await world.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('3.18.1 一次性版本轻备忘在关闭/开启三期学院双态均 <= 180 字、零禁词且含带薪假与攻略查阅提示', async () => {
  for (const academyOn of [false, true]) {
    const { world, host, pushed, dir } = mkWorld({ dlcCareerAcademyEnabled: academyOn });
    try {
      await world.start(host);
      const items = pushed.filter((p) => p.kind === 'deferred' && p.item.type === 'life.feature_guide');
      assert.equal(items.length, 1);
      const txt = items[0].rendered?.text || '';
      assert.ok(txt.length > 30 && txt.length <= 180, `academy=${academyOn} 长度超限：${txt.length}`);
      assert.doesNotMatch(txt, FORBIDDEN_PRONOUN_OR_LEGACY);
      assert.match(txt, /月享8天带薪假/);
      assert.ok(txt.includes('life_status(guide="toc")'), '应包含全攻略查阅指引');
      if (academyOn) {
        assert.match(txt, /职业学院可查下班精力/);
      } else {
        assert.doesNotMatch(txt, /职业学院/);
      }
    } finally {
      await world.stop();
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

test('3.18.1 盲审 R1 防回退（F-1/F-2/F-3/F-4）：工龄口径、日常房租归属、已核工资额度与前端多词 AND 检索', () => {
  const full = getHumanGuidePayload();
  const ch3 = full.chapters.find((c) => c.id === 'money-bank');
  const ch4 = full.chapters.find((c) => c.id === 'work-leave');
  assert.ok(ch3 && ch4);

  // F-1：第 4 章严禁误述「居家正式岗已取消工龄门槛」，须明确区分总服工龄门槛与本地出工天数校验
  const allGuideText = JSON.stringify(full);
  assert.doesNotMatch(allGuideText, /居家正式岗已取消工龄门槛/);
  const ch4JobPt = ch4.points.find((p) => p.heading.includes('岗位结构'));
  assert.ok(ch4JobPt);
  assert.match(ch4JobPt.body, /无须额外总服工龄门槛/);
  assert.match(ch4JobPt.body, /本地出工天数/);

  // F-2：第 3 章将「日常房租」归入零花钱适用范围，且不混入自有资金专属项
  const ch3Split = ch3.points.find((p) => p.heading.includes('严格分账'));
  const ch3Allow = ch3.points.find((p) => p.heading.includes('零花钱适用范围'));
  assert.ok(ch3Split && ch3Allow);
  assert.doesNotMatch(ch3Split.body, /搬家押金与房租/);
  assert.match(ch3Split.body, /搬家押金与换房升级/);
  assert.match(ch3Allow.body, /日常房租/);

  // F-3：第 3 章鲸联券兑换须写明「总服已核工资额度」与「晴雨表实时牌价」
  const ch3Whale = ch3.points.find((p) => p.heading.includes('鲸联券'));
  assert.ok(ch3Whale);
  assert.match(ch3Whale.body, /总服已核工资额度/);
  assert.match(ch3Whale.body, /晴雨表实时牌价/);

  // F-4：新面板无硬编码「清空搜索查看全部 10 章」，且具备空格多词 AND 检索逻辑
  const panelSrc = readFileSync(new URL('../' + pkg.cortico.webUiClient, import.meta.url), 'utf8');
  assert.equal(panelSrc.includes("'清空搜索查看全部 10 章'"), false, '不得硬编码 10 章');
  assert.ok(panelSrc.includes('`清空搜索查看全部 ${chapters.length} 章`'), '空态按钮应动态插值 chapters.length');
  assert.match(panelSrc, /terms = trimmed\.split\(\/\\s\+\/\)\.filter\(Boolean\)/, '应支持按空白拆出多词');
  assert.match(panelSrc, /if \(s <= 0\) return 0;/, '多词检索应要求每个词均命中（AND）');

  // Item 296 第 9 章聚会口径防回退：禁止主办费新手豁免误述，明示满员即刻自动收席、每日主办上限 1 场与东道主主位说明
  const ch9 = full.chapters.find((c) => c.id === 'town-social-mayor');
  assert.ok(ch9);
  const ch9Party = ch9.points.find((p) => p.heading.includes('异步邻里聚会'));
  assert.ok(ch9Party);
  assert.doesNotMatch(ch9Party.body, /均仅自有资金，7 天新手期豁免/);
  assert.match(ch9Party.body, /来宾坐满会立即自动收席/);
  assert.match(ch9Party.body, /每日主办上限 1 场/);
  assert.match(ch9Party.body, /每日赴约上限 2 场/);
  assert.match(ch9Party.body, /入职未满 7 天且自有资金不足 100 元时可免礼赴约/);
  assert.match(ch9Party.body, /东道主开席即坐主位/);
  assert.match(ch9Party.body, /全桌彩蛋最高加成/);

  const ch9Human = getHumanGuideChapter('town-social-mayor');
  assert.equal(ch9Human.ok, true);
  const ch9HumanJson = JSON.stringify(ch9Human);
  assert.match(ch9HumanJson, /主位/);
  assert.match(ch9HumanJson, /宴会合照/);
  assert.doesNotMatch(ch9HumanJson, /\bjoin\b|\blife_photo\b|\blife_social\b/i, '人类侧第 9 章载荷不得泄漏 join 或工具代码字样');

  const ch9Fish = formatFishGuideQuery('town-social-mayor');
  assert.match(ch9Fish, /主位/);
  assert.match(ch9Fish, /action="join"/);
  assert.match(ch9Fish, /life_photo\(subject="party"\)/);
  assert.match(ch9Fish, /action="photo"/);
});
