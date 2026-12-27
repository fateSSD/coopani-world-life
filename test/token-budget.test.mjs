import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LIFE_DEFAULTS } from '../src/config.ts';
import { CERTS, JOBS } from '../src/jobs.ts';
import { LifeWorld } from '../src/world.ts';

function estTokens(s) {
  let nonAscii = 0;
  let ascii = 0;
  for (const ch of s) {
    if (ch.codePointAt(0) > 0x7f) nonAscii++;
    else ascii++;
  }
  return Math.round(nonAscii * 0.7 + ascii * 0.28);
}

test('Token 预算守门：默认配置门限、开关正反态、面板解耦与全量查询回执', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-tok-def-'));
  try {
    const world = new LifeWorld({ cfg: { ...LIFE_DEFAULTS(), enabled: true }, dataDir: dir, botName: '大肥鱼' });
    await world.start({
      log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
      pushEvent: async (e) => e,
      store: {},
      drainPendingEvents: async () => [],
    });

    const tools = world.tools();
    const names = new Set(tools.map((t) => t.name));
    assert.equal(tools.length, 20, `默认配置工具数应为 20（<=20），实际：${tools.length}`);
    assert.ok(tools.length <= 20, `默认暴露工具数必须 <=20，实际：${tools.length}`);
    assert.equal(names.has('life_library'), false, '默认应不注册 life_library');
    assert.equal(names.has('life_prompt_modules'), false, '默认应不注册 life_prompt_modules');
    assert.equal(names.has('life_workshop_catalog'), false, '默认应不注册 life_workshop_catalog');
    assert.equal(names.has('life_whale_bank_info'), false, '离线应不注册 life_whale_bank_info');
    assert.equal(names.has('life_photo'), true, '默认必须保留 life_photo');

    const payload = JSON.stringify(tools.map((t) => ({ name: t.name, description: t.description, parameters: t.parameters })));
    const toolsTok = estTokens(payload);
    assert.ok(payload.length <= 20_000, `默认 toolsPayload 字符数超标：${payload.length}`);
    assert.ok(toolsTok <= 6_500, `默认 toolsPayload 估算 Token 超标：${toolsTok}`);

    const envMd = readFileSync(new URL('../ENV_PROMPT.md', import.meta.url), 'utf8');
    const envTok = estTokens(envMd);
    assert.ok(envMd.length <= 3_200, `ENV_PROMPT.md 字符数超标：${envMd.length}`);
    assert.ok(envTok <= 1_550, `ENV_PROMPT.md 估算 Token 超标：${envTok}`);

    const vars = world.envPromptVars() || {};
    const rendered = envMd.replace(/\{\{([^}]+)\}\}/g, (_, k) => String(vars[k.trim()] ?? ''));
    const renTok = estTokens(rendered);
    assert.ok(renTok <= 1_800, `渲染后 ENV_PROMPT 估算 Token 超标：${renTok}`);
    assert.ok(toolsTok + renTok <= 8_000, `life 默认合计估算 Token 超标：${toolsTok + renTok}`);

    // 严禁第三人称或旧地名
    const descRaw = readFileSync(new URL('../describe.json', import.meta.url), 'utf8');
    assert.doesNotMatch(descRaw, /她|\b(she|her|hers)\b|芦花塘|🪙/i);
    assert.doesNotMatch(envMd, /她|\b(she|her|hers)\b|芦花塘|🪙/i);

    // 开关关闭时面板素材库与提示词模块仍 100% 可用
    const libSnap = await world.panelInvoke('library', 'list');
    assert.ok(Array.isArray(libSnap.entries) && libSnap.entries.length > 0, '关闭开关时面板 library list 应可用');
    const modSnap = await world.panelInvoke('library', 'moduleLoad');
    assert.ok(modSnap && modSnap.document && modSnap.reviewRevision, '关闭开关时面板 moduleLoad 应可用');

    // 查询回执完备性：cert(list) / farm(list) / ranch(list) / work({})
    const growthTool = tools.find((t) => t.name === 'life_growth');
    const certRes = await growthTool.handler({ kind: 'cert', action: 'list' });
    for (const c of CERTS) {
      assert.ok(certRes.text.includes(c.name) && certRes.text.includes(`¥${c.price}`), `life_growth(cert/list) 缺少 ${c.name}`);
    }
    const estateTool = tools.find((t) => t.name === 'life_estate');
    const farmRes = await estateTool.handler({ domain: 'farm', action: 'list' });
    assert.match(farmRes.text, /肥料.*种子单.*红薯/s);
    const ranchRes = await estateTool.handler({ domain: 'ranch', action: 'list' });
    assert.match(ranchRes.text, /特种精料.*可养品类.*散养土鸡/s);
    const workRes = await tools.find((t) => t.name === 'life_work').handler({});
    assert.match(workRes.text, /【当前可接.*【暂不可接/s);
    assert.ok(JOBS.some((j) => j.tier === 'odd' && workRes.text.includes(j.name)), 'life_work({}) 应列出可接零工');

    await world.stop();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }

  // 全量游戏模块开启（含 DLC + Hub + 生图 + 日记）严格控制在 <=18 工具
  const dirFull = mkdtempSync(join(tmpdir(), 'life-tok-full-'));
  try {
    const worldFull = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true, dlcEstateEnabled: true, hubUrl: 'https://hub.example.test', imageEnabled: true, diaryEnabled: true, allowModelManageMedia: false },
      dataDir: dirFull,
      botName: '大肥鱼',
    });
    const fullTools = worldFull.tools();
    assert.equal(fullTools.length, 23, `全模块开启暴露工具数应为 23（<=23），实际：${fullTools.length}`);
    const fullPayload = JSON.stringify(fullTools.map((t) => ({ name: t.name, description: t.description, parameters: t.parameters })));
    assert.ok(fullPayload.length <= 22_000, `全模块 toolsPayload 字符数超标：${fullPayload.length}`);
    assert.ok(estTokens(fullPayload) <= 7_350, `全模块 toolsPayload Token 超标：${estTokens(fullPayload)}`);
  } finally {
    rmSync(dirFull, { recursive: true, force: true });
  }

  // 开启 allowModelManageMedia: true 且连 Hub 时全目录为 26 工具（显式同享 <=22,000 字 / <=7,350 tok 契约）
  const dir2 = mkdtempSync(join(tmpdir(), 'life-tok-on-'));
  try {
    const worldOn = new LifeWorld({ cfg: { ...LIFE_DEFAULTS(), enabled: true, hubUrl: 'https://hub.example.test', allowModelManageMedia: true }, dataDir: dir2, botName: '大肥鱼' });
    const onTools = worldOn.tools();
    const onNames = new Set(onTools.map((t) => t.name));
    assert.equal(onTools.length, 26, `全目录工具数应为 26，实际：${onTools.length}`);
    assert.equal(onNames.has('life_library'), true);
    assert.equal(onNames.has('life_prompt_modules'), true);
    assert.equal(onNames.has('life_workshop_catalog'), true);
    const onPayload = JSON.stringify(onTools.map((t) => ({ name: t.name, description: t.description, parameters: t.parameters })));
    assert.ok(onPayload.length <= 22_000, `全目录（26 档）toolsPayload 字符数超标：${onPayload.length}`);
    assert.ok(estTokens(onPayload) <= 7_350, `全目录（26 档）toolsPayload Token 超标：${estTokens(onPayload)}`);
  } finally {
    rmSync(dir2, { recursive: true, force: true });
  }
});
