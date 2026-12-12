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
    assert.equal(tools.length, 36, `默认配置工具数应为 36，实际：${tools.length}`);
    assert.equal(names.has('life_library'), false, '默认应不注册 life_library');
    assert.equal(names.has('life_prompt_modules'), false, '默认应不注册 life_prompt_modules');
    assert.equal(names.has('life_photo'), true, '默认必须保留 life_photo');

    const payload = JSON.stringify(tools.map((t) => ({ name: t.name, description: t.description, parameters: t.parameters })));
    const toolsTok = estTokens(payload);
    // 只给新三件工具和 life_buy 定稿增加字符额度，原有工具和总 Token 上限不变。
    const rest = tools.filter(t => !t.name.startsWith('life_whale_') && t.name !== 'life_buy');
    assert.ok(JSON.stringify(rest.map(({ name, description, parameters }) => ({ name, description, parameters }))).length <= 17_000);
    assert.ok(payload.length <= 19_000, `toolsPayload 字符数超标：${payload.length}`);
    assert.ok(toolsTok <= 6_600, `toolsPayload 估算 Token 超标：${toolsTok}`);

    const envMd = readFileSync(new URL('../ENV_PROMPT.md', import.meta.url), 'utf8');
    const envTok = estTokens(envMd);
    assert.ok(envMd.length <= 3_200, `ENV_PROMPT.md 字符数超标：${envMd.length}`);
    assert.ok(envTok <= 1_550, `ENV_PROMPT.md 估算 Token 超标：${envTok}`);

    const vars = world.envPromptVars() || {};
    const rendered = envMd.replace(/\{\{([^}]+)\}\}/g, (_, k) => String(vars[k.trim()] ?? ''));
    const renTok = estTokens(rendered);
    assert.ok(renTok <= 1_800, `渲染后 ENV_PROMPT 估算 Token 超标：${renTok}`);
    assert.ok(toolsTok + renTok <= 8_400, `life 默认合计估算 Token 超标：${toolsTok + renTok}`);

    // 严禁第三人称
    const descRaw = readFileSync(new URL('../describe.json', import.meta.url), 'utf8');
    assert.doesNotMatch(descRaw, /她|\b(she|her|hers)\b/i);
    assert.doesNotMatch(envMd, /她|\b(she|her|hers)\b/i);

    // 开关关闭时面板素材库与提示词模块仍 100% 可用
    const libSnap = await world.panelInvoke('library', 'list');
    assert.ok(Array.isArray(libSnap.entries) && libSnap.entries.length > 0, '关闭开关时面板 library list 应可用');
    const modSnap = await world.panelInvoke('library', 'moduleLoad');
    assert.ok(modSnap && modSnap.document && modSnap.reviewRevision, '关闭开关时面板 moduleLoad 应可用');

    // 查询回执完备性：cert(list) / farm(list) / ranch(list) / work({})
    const certRes = await tools.find((t) => t.name === 'life_cert').handler({ action: 'list' });
    for (const c of CERTS) {
      assert.ok(certRes.text.includes(c.name) && certRes.text.includes(`¥${c.price}`), `life_cert(list) 缺少 ${c.name}`);
    }
    const farmRes = await tools.find((t) => t.name === 'life_farm').handler({ action: 'list' });
    assert.match(farmRes.text, /肥料.*种子单.*红薯/s);
    const ranchRes = await tools.find((t) => t.name === 'life_ranch').handler({ action: 'list' });
    assert.match(ranchRes.text, /特种精料.*可养品类.*散养土鸡/s);
    const workRes = await tools.find((t) => t.name === 'life_work').handler({});
    assert.match(workRes.text, /【当前可接.*【暂不可接/s);
    assert.ok(JOBS.some((j) => j.tier === 'odd' && workRes.text.includes(j.name)), 'life_work({}) 应列出可接零工');

    await world.stop();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }

  // 开启 allowModelManageMedia: true 时恢复 38 工具
  const dir2 = mkdtempSync(join(tmpdir(), 'life-tok-on-'));
  try {
    const worldOn = new LifeWorld({ cfg: { ...LIFE_DEFAULTS(), enabled: true, allowModelManageMedia: true }, dataDir: dir2, botName: '大肥鱼' });
    const onTools = worldOn.tools();
    const onNames = new Set(onTools.map((t) => t.name));
    assert.equal(onTools.length, 38, `开启后工具数应为 38，实际：${onTools.length}`);
    assert.equal(onNames.has('life_library'), true);
    assert.equal(onNames.has('life_prompt_modules'), true);
  } finally {
    rmSync(dir2, { recursive: true, force: true });
  }
});
