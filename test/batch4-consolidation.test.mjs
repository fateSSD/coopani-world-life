import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LIFE_DEFAULTS } from '../src/config.ts';
import { LifeWorld } from '../src/world.ts';

const silentHost = {
  log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
  pushEvent: async (e) => e,
  store: {},
  drainPendingEvents: async () => [],
};

test('Batch4：按开启态动态门控矩阵（默认 15 / 关日记 14 / 全功能开启 18 ≤ 18 / 含媒体管理 21）', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-b4-gate-'));
  try {
    const wDef = new LifeWorld({ cfg: { ...LIFE_DEFAULTS(), enabled: true }, dataDir: dir, botName: '大肥鱼' });
    const tDef = wDef.tools();
    assert.equal(tDef.length, 15);
    assert.ok(tDef.length <= 18);
    assert.equal(tDef.some((t) => t.name === 'life_diary'), true);
    assert.equal(tDef.some((t) => t.name.startsWith('life_whale_')), false);

    const wNoDiary = new LifeWorld({ cfg: { ...LIFE_DEFAULTS(), enabled: true, diaryEnabled: false }, dataDir: dir, botName: '大肥鱼' });
    assert.equal(wNoDiary.tools().length, 14);
    assert.equal(wNoDiary.tools().some((t) => t.name === 'life_diary'), false);

    const wFull = new LifeWorld({
      cfg: {
        ...LIFE_DEFAULTS(),
        enabled: true,
        dlcEstateEnabled: true,
        hubUrl: 'https://hub.example.test',
        imageEnabled: true,
        diaryEnabled: true,
        allowModelManageMedia: false,
      },
      dataDir: dir,
      botName: '大肥鱼',
    });
    const tFull = wFull.tools();
    assert.equal(tFull.length, 18, '开启全游戏模块（DLC+Hub+生图+日记）单次暴露严格 <= 18');
    assert.equal(tFull.some((t) => t.name === 'life_whale_bank_info'), true);
    assert.equal(tFull.some((t) => t.name === 'life_workshop_catalog'), false);

    const wAll = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true, hubUrl: 'https://hub.example.test', allowModelManageMedia: true },
      dataDir: dir,
      botName: '大肥鱼',
    });
    assert.equal(wAll.tools().length, 21);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Batch4：6 大领域聚合工具 + 3 个收纳子动作完整分发闭环', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-b4-disp-'));
  const now = new Date('2026-12-14T10:30:00+08:00');
  try {
    const world = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin', allowModelManageMedia: false },
      dataDir: dir,
      botName: '大肥鱼',
      now: () => now,
    });
    await world.start(silentHost);
    world.state.money.ownCash = 1200;
    world.state.money.cash = 1200;
    const byName = new Map(world.tools().map((t) => [t.name, t.handler]));

    // 1) life_estate: list 同时列出菜园与牧场
    const estList = await byName.get('life_estate')({ action: 'list' });
    assert.match(estList.text, /肥料.*散养土鸡/s);

    // 2) life_growth: cert(list) + learn(list)
    const certList = await byName.get('life_growth')({ kind: 'cert', action: 'list' });
    assert.match(certList.text, /健康证/);
    const learnList = await byName.get('life_growth')({ kind: 'learn', action: 'list' });
    assert.match(learnList.text, /可学|手艺|装备/);

    // 3) life_finance: summary + status
    const finSum = await byName.get('life_finance')({ action: 'summary', range: 'today' });
    assert.match(finSum.text, /账本|总入/);
    const finLoan = await byName.get('life_finance')({ action: 'status' });
    assert.match(finLoan.text, /授信上限/);

    // 4) life_intent: habit + want(add/drop) + rhythm
    const habRes = await byName.get('life_intent')({ topic: 'habit', what: '早起喝温水', when: 'morning' });
    assert.match(habRes.text, /早起喝温水/);
    const wantAdd = await byName.get('life_intent')({ topic: 'want', action: 'add', what: '买一把吉他', kind: 'buy' });
    assert.match(wantAdd.text, /吉他/);
    const rhyRes = await byName.get('life_intent')({ topic: 'rhythm', mode: 'self_rhythm', preferred_bed_hour: 23 });
    assert.match(rhyRes.text, /软偏好权重|无硬锁/);

    // 5) life_social: out + gift
    const outRes = await byName.get('life_social')({ kind: 'out', where: 'pond' });
    assert.match(outRes.text, /出门|去/);
    world.state.activity = null;
    const giftRes = await byName.get('life_social')({ kind: 'gift', what: '热豆浆', from: '邻桌朋友' });
    assert.match(giftRes.text, /热豆浆/);

    // 6) life_diary: write + read
    const dwRes = await byName.get('life_diary')({ action: 'write', body: '今日工具收口整合顺利完成。' });
    assert.match(dwRes.text, /2026-12-14/);
    const drRes = await byName.get('life_diary')({ action: 'read', dateKey: '2026-12-14' });
    assert.match(drRes.text, /收口整合/);

    // 7) 3 个收纳子动作：life_stall(deals) / life_cook(save_custom) / life_photo(interact)
    const dealsRes = await byName.get('life_stall')({ action: 'deals', ack: false });
    assert.match(dealsRes.text, /回执|成交|暂无/);

    const customRes = await byName.get('life_cook')({
      action: 'save_custom',
      custom: { id: 'b4_cake', name: '桂花小米糕', ingredients: [{ id: 'rice', qty: 1 }] },
    });
    assert.match(customRes.text, /桂花小米糕/);

    const photoInteractRes = await byName.get('life_photo')({ action: 'interact', interact_action: 'view', query: '不存在' });
    assert.match(photoInteractRes.text, /没有找到|照片/);

    await world.stop();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Batch4：ENV_PROMPT.md 静态去噪（无动态摊位/汇率/旧地名）与 describe.json 净度门禁', async () => {
  const { readdirSync } = await import('node:fs');
  const { join } = await import('node:path');
  const envMd = readFileSync(new URL('../ENV_PROMPT.md', import.meta.url), 'utf8');
  const descRaw = readFileSync(new URL('../describe.json', import.meta.url), 'utf8');
  const descObj = JSON.parse(descRaw);

  const deletedTools = [
    'life_farm', 'life_ranch', 'life_cert', 'life_learn', 'life_loan', 'life_ledger_summary',
    'life_mail', 'life_diary_write', 'life_diary_read', 'life_habit', 'life_watch', 'life_want',
    'life_ask', 'life_pledge', 'life_rhythm_prefer', 'life_out', 'life_gift', 'life_visit',
    'life_deals', 'life_photo_interact', 'life_custom_recipe_save', 'life_course_enroll', 'life_course_attend',
  ];
  const deletedRe = new RegExp(`\\b(${deletedTools.join('|')})\\b`);

  for (const oldName of deletedTools) {
    assert.equal(envMd.includes(oldName), false, `ENV_PROMPT.md 不应残留旧工具名 ${oldName}`);
    assert.equal(descRaw.includes(oldName), false, `describe.json 不应残留旧工具名 ${oldName}`);
  }
  const envPromptInDescribe = String(descObj.prompts?.[0]?.content ?? '').replace(/\r\n/g, '\n').trim();
  assert.equal(envPromptInDescribe, envMd.replace(/\r\n/g, '\n').trim(), 'describe.json prompts[0].content 必须与 ENV_PROMPT.md 保持同步');

  assert.doesNotMatch(envMd, /lst_|shp_|shi_|芦花塘|🪙/);
  assert.doesNotMatch(descRaw, /芦花塘|🪙|她|\b(she|her|hers)\b/i);

  // 静态守卫：src/*.ts（含子目录）非注释代码行中，除账本 source 标识与 world.ts 内部执行器 name 定义外，不得残留旧工具名
  const srcRoot = new URL('../src/', import.meta.url);
  const tsFiles = [];
  const walk = (dirUrl, prefix = '') => {
    for (const ent of readdirSync(dirUrl, { withFileTypes: true })) {
      if (ent.isDirectory()) walk(new URL(`${ent.name}/`, dirUrl), `${prefix}${ent.name}/`);
      else if (ent.name.endsWith('.ts')) tsFiles.push({ rel: `${prefix}${ent.name}`, url: new URL(ent.name, dirUrl) });
    }
  };
  walk(srcRoot);

  const violations = [];
  for (const f of tsFiles) {
    const raw = readFileSync(f.url, 'utf8');
    // 保留换行数量以便精确定位行号，剥离 /* ... */ 块注释与 // 行注释
    const stripped = raw
      .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
      .split(/\r?\n/);
    for (let i = 0; i < stripped.length; i++) {
      const codeOnly = stripped[i].replace(/\/\/.*$/, '');
      if (!deletedRe.test(codeOnly)) continue;
      // 保留账本 source 标识（如 source: 'life_farm' 或三元 source: ... ? 'life_farm' : 'life_ranch'）
      if (/\bsource\s*:\s*/.test(codeOnly) && !/`/.test(codeOnly)) continue;
      // 保留 src/world.ts 内部执行器 ToolDef 对象的 name: 'life_xxx' 定义
      if (f.rel === 'world.ts' && /^\s*name\s*:\s*['"]life_[a-z_]+['"]\s*,?\s*$/.test(codeOnly)) continue;
      violations.push(`src/${f.rel}:${i + 1} -> ${stripped[i].trim()}`);
    }
  }
  assert.deepEqual(violations, [], `src/*.ts 不应在面向模型/用户的代码与文案中残留已删除工具名：\n${violations.join('\n')}`);
});
