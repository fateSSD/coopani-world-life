import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';
import { LIFE_DEFAULTS } from '../src/config.ts';
import { computeHomePassiveBonuses, HOME_GLOBAL_CAPS } from '../src/home-decor.ts';
import { computeEffectivePassives, MERGED_GLOBAL_CAPS } from '../src/item-effects.ts';
import { jobCycleSpecOf, JOBS } from '../src/jobs.ts';
import { RECIPES, WORKBENCH_RECIPES } from '../src/recipes.ts';
import { advance, applyWork, freshState, snapshot } from '../src/state.ts';
import {
  buildCoreIngredientRegistry,
  createZipBuffer,
  parseZipSafe,
  validateModContent,
  verifyPackDir,
  verifyPackZip,
} from '../src/workshop-schema.ts';
import {
  archiveMissingModReferences,
  fetchWorkshopCatalog,
  getMergedRecipes,
  installFromWorkshopCatalog,
  installWorkshopZip,
  loadWorkshopCatalog,
  PERSONAL_NOTEBOOK_MOD_ID,
} from '../src/workshop.ts';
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

function collectFilesForZip(rootDir) {
  const out = [];
  const walk = (dir) => {
    for (const ent of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const full = join(dir, ent.name);
      if (ent.isDirectory()) walk(full);
      else if (ent.isFile()) {
        out.push({ path: relative(rootDir, full).split(sep).join('/'), data: readFileSync(full) });
      }
    }
  };
  walk(rootDir);
  return out;
}

function makeFakeHost() {
  return {
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    pushEvent: async (e) => e,
    store: {},
    drainPendingEvents: async () => [],
    broadcastState: () => {},
  };
}

function makeDom() {
  class Node {
    constructor(tag = 'div') {
      this.tagName = String(tag).toUpperCase();
      this.children = [];
      this.parentNode = null;
      this.attrs = {};
      this.style = { cssText: '' };
      this.className = '';
      this.id = '';
      this.hidden = false;
      this.disabled = false;
      this.open = false;
      this.checked = false;
      this.value = '';
      this.type = '';
      this.title = '';
      this.src = '';
      this.alt = '';
      this._text = '';
      this.listeners = {};
      this.ownerDocument = null;
    }
    setAttribute(k, v) { this.attrs[k] = String(v); if (k === 'id') this.id = String(v); }
    getAttribute(k) { return this.attrs[k] ?? null; }
    append(...nodes) {
      for (const n of nodes) {
        if (n === null || n === undefined) continue;
        if (typeof n === 'string' || typeof n === 'number') {
          const t = new Node('#text');
          t._text = String(n);
          this.children.push(t);
        } else {
          n.parentNode = this;
          this.children.push(n);
        }
      }
    }
    prepend(...nodes) {
      for (const n of [...nodes].reverse()) {
        if (!n) continue;
        if (typeof n === 'string' || typeof n === 'number') {
          const t = new Node('#text');
          t._text = String(n);
          this.children.unshift(t);
        } else {
          n.parentNode = this;
          this.children.unshift(n);
        }
      }
    }
    addEventListener(ev, fn) { (this.listeners[ev] ??= []).push(fn); }
    click() { for (const fn of this.listeners.click || []) fn({ target: this }); }
    set innerHTML(v) { this.children = []; this._text = ''; if (v) this._text = String(v); }
    get innerHTML() { return this.textContent; }
    set textContent(v) { this.children = []; this._text = String(v ?? ''); }
    get textContent() { return this._text + this.children.map((c) => c.textContent).join(''); }
  }
  const doc = {
    head: new Node('head'),
    body: new Node('body'),
    createElement(t) { const n = new Node(t); n.ownerDocument = doc; return n; },
    createTextNode(txt) { const n = new Node('#text'); n._text = String(txt ?? ''); return n; },
    getElementById(id) {
      const find = (node) => {
        if (!node) return null;
        if (node.id === id) return node;
        for (const c of node.children || []) {
          const hit = find(c);
          if (hit) return hit;
        }
        return null;
      };
      return find(doc.head) || find(doc.body);
    },
    execCommand() { return true; },
  };
  doc.head.ownerDocument = doc;
  doc.body.ownerDocument = doc;
  return { doc };
}

function findAll(node, pred, out = []) {
  if (!node) return out;
  if (pred(node)) out.push(node);
  for (const ch of node.children || []) findAll(ch, pred, out);
  return out;
}

test('1. 安全与物理白名单：脚本文件、路径穿越、符号链接与超大图片整包拒载', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'ws-sec-'));
  try {
    // (a) 混入 .js / .mjs / .ps1 脚本文件
    for (const badExt of ['evil.js', 'hook.mjs', 'run.ps1']) {
      const pDir = join(tmp, `bad_${badExt.replace('.', '_')}`);
      mkdirSync(pDir, { recursive: true });
      writeFileSync(join(pDir, 'manifest.json'), JSON.stringify({
        schemaVersion: 2, modId: 'bad_pack', name: '恶意包', version: '1.0.0',
      }));
      writeFileSync(join(pDir, badExt), 'console.log(1);');
      const rep = verifyPackDir(pDir);
      assert.equal(rep.status, 'error', `${badExt} 必须整包拒载`);
      assert.ok(rep.errors.some((e) => e.includes('零代码白名单')));
    }

    // (b) .zip 含 ../evil.json 路径穿越
    const evilZip = createZipBuffer([
      { path: 'manifest.json', data: JSON.stringify({ schemaVersion: 2, modId: 'zip_evil', name: '穿越包', version: '1.0.0' }) },
      { path: '../evil.json', data: '{}' },
    ]);
    const zipRep = verifyPackZip(evilZip);
    assert.equal(zipRep.status, 'error');
    assert.match(zipRep.errors[0], /路径穿越/);

    // (c) .zip 含 Unix 符号链接属性 (S_IFLNK = 0o120000)
    const symlinkZip = createZipBuffer([
      { path: 'manifest.json', data: JSON.stringify({ schemaVersion: 2, modId: 'sym_pack', name: '软链包', version: '1.0.0' }) },
    ]);
    // 修改中央目录 external file attributes 高 16 位为 0o120777
    const cdSigIdx = symlinkZip.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
    assert.ok(cdSigIdx > 0);
    symlinkZip.writeUInt32LE((0o120777 << 16) >>> 0, cdSigIdx + 38);
    const symParsed = parseZipSafe(symlinkZip);
    assert.equal(symParsed.ok, false);
    assert.match(symParsed.error, /符号链接/);

    // (d) 超 2 MB 图片被拦截
    const bigImgDir = join(tmp, 'big_img_pack');
    mkdirSync(join(bigImgDir, 'assets'), { recursive: true });
    writeFileSync(join(bigImgDir, 'manifest.json'), JSON.stringify({
      schemaVersion: 2, modId: 'big_img_pack', name: '大图包', version: '1.0.0',
    }));
    writeFileSync(join(bigImgDir, 'assets', 'huge.png'), Buffer.alloc(2 * 1024 * 1024 + 64, 0x41));
    const bigRep = verifyPackDir(bigImgDir);
    assert.equal(bigRep.status, 'error');
    assert.ok(bigRep.errors.some((e) => e.includes('超出上限')));
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('2. 五类 Schema 平衡护栏：超价折算、零成本拦截、零水产红线、全屋上限与禁改内置城', () => {
  const { knownIds, priceLookup } = buildCoreIngredientRegistry();

  // (a) 覆盖内置主城 lanzhou 报 error 拒载
  const hijack = validateModContent({
    modId: 'hijack_city',
    cities: [{
      id: 'lanzhou', name: '兰州', archetype: 'historic', climateBand: 'dry_north',
      intro: '冒名顶替', streets: ['街一', '街二'], specialties: [],
    }],
    knownIngredientIds: knownIds,
    ingredientPriceLookup: priceLookup,
  });
  assert.ok(hijack.errors.some((e) => e.includes('冒名覆盖核心内置主城')));

  // (b) 超价菜谱、空原料刷钱、情绪/饱腹超限、植物含鱼字面、高数值家具与超标职业
  const guard = validateModContent({
    modId: 'guard_pack',
    cities: [{
      id: 'dali', name: '大理', archetype: 'watertown', climateBand: 'subtropical',
      intro: '苍山洱海边的慢生活小城', streets: ['古城东门', '喜洲稻田边'], specialties: [],
    }],
    jobs: [
      { id: 'overpaid_odd', name: '高薪散工', domain: 'social', dailyPay: 300, materialCost: 85, load: 99, cityId: 'dali' },
    ],
    recipes: [
      {
        id: 'overpriced_dish', name: '金箔拌面', kind: 'dish',
        ingredients: [{ id: 'rice', qty: 1 }], materialCostOwnCash: 0, baseSellPrice: 999,
        effects: { hunger: 99, cozy: 15, focus: 15, pride: 10 },
      },
      { id: 'free_money', name: '凭空变钱菜', kind: 'dish', ingredients: [], materialCostOwnCash: 0, baseSellPrice: 120 },
      { id: 'agro_fish', name: '鱼肥花土', kind: 'workbench', station: 'agro', ingredients: [{ id: 'mint', qty: 1 }] },
    ],
    furniture: [
      {
        id: 'god_sofa', room: 'living_room', slot: 'furniture', name: '全能神沙发',
        tier: 'collector', price: 9999, comfort: 99, energyBoost: 50,
        bonuses: { decayRelief: 0.9, loadRelief: 0.9, knowledgeEfficiency: 0.9, craftQualityBonus: 0.9 },
      },
      {
        id: 'god_lamp', room: 'living_room', slot: 'appliance', name: '全能神灯',
        tier: 'collector', price: 3000, comfort: 20,
        bonuses: { decayRelief: 0.2, loadRelief: 0.2, knowledgeEfficiency: 0.15, craftQualityBonus: 0.12 },
      },
    ],
    photos: [
      { id: 'ph_op', title: '超心情卡', moodHint: { cozy: 5, focus: 5, pride: 5 }, assetFile: 'assets/nope.png' },
    ],
    knownIngredientIds: knownIds,
    ingredientPriceLookup: priceLookup,
  });

  assert.equal(guard.errors.length, 0);
  // 职业护栏：无证无高学识日薪钳制 160，垫资 <= 160*0.45 = 72
  assert.equal(guard.validated.jobs[0].pay, 160);
  assert.equal(guard.validated.jobs[0].materialCost, 72);
  // 菜谱护栏：空原料零垫资与植物含鱼均被拦截，仅保留 overpriced_dish 且折算售价/钳制情绪饱腹
  assert.equal(guard.validated.recipes.length, 1);
  const dish = guard.validated.recipes[0];
  assert.ok(dish.baseSellPrice <= 260 && dish.baseSellPrice < 999);
  assert.equal(dish.effects.hunger, 45);
  assert.ok(dish.effects.cozy + dish.effects.focus + dish.effects.pride <= 10);
  // 照片护栏：moodHint 总和 <= 4，缺图降级纯文字卡
  assert.ok((guard.validated.photos[0].moodHint.cozy + guard.validated.photos[0].moodHint.focus + guard.validated.photos[0].moodHint.pride) <= 4);
  assert.equal(guard.validated.photos[0].assetAvailable, false);
  // 家具叠加上限验证：即使多件高数值工坊家具 + 满额 Buff，仍被 MERGED_GLOBAL_CAPS 封顶
  const decor = {
    ownedIds: ['god_sofa', 'god_lamp'].map((x) => `mod:guard_pack:${x}`),
    placed: {
      'living_room.furniture': 'mod:guard_pack:god_sofa',
      'living_room.appliance': 'mod:guard_pack:god_lamp',
    },
    honorCabinet: [],
    photoWallIds: [],
  };
  const nowMs = Date.now();
  const passives = computeEffectivePassives(decor, [{
    buffId: 'b1', itemId: 'i1', itemName: 'b1', slot: 'aroma_drink', quality: 'exquisite',
    appliedAtMs: nowMs, expiresAtMs: nowMs + 3600_000,
    modifiers: { decayRelief: 0.3, loadRelief: 0.3, knowledgeEfficiency: 0.2, craftQualityBonus: 0.2 },
    summary: 'test',
  }], nowMs, guard.validated.furniture);
  assert.ok(passives.decayRelief <= MERGED_GLOBAL_CAPS.decayRelief);
  assert.ok(passives.loadRelief <= MERGED_GLOBAL_CAPS.loadRelief);
  assert.ok(passives.knowledgeEfficiency <= MERGED_GLOBAL_CAPS.knowledgeEfficiency);
  assert.ok(passives.craftQualityBonus <= MERGED_GLOBAL_CAPS.craftQualityBonus);
});

test('3. CLI 一致性：verify-pack.mjs 对示范包退出码 0，对恶意包退出码 1', () => {
  const repoRoot = join(import.meta.dirname, '..');
  const cliPath = join(repoRoot, 'scripts', 'verify-pack.mjs');
  const sampleDir = join(repoRoot, 'examples', 'sample_chengdu_pack');

  const outStr = execFileSync(process.execPath, [cliPath, sampleDir, '--json'], { encoding: 'utf8' });
  const parsed = JSON.parse(outStr);
  assert.equal(parsed.status, 'ok');
  assert.equal(parsed.modId, 'sample_chengdu_pack');
  assert.deepEqual(parsed.summary, {
    cities: 1, jobs: 2, recipes: 2, furniture: 2, photos: 1, tokenImpact: 0,
  });

  const tmp = mkdtempSync(join(tmpdir(), 'ws-cli-bad-'));
  try {
    writeFileSync(join(tmp, 'manifest.json'), JSON.stringify({
      schemaVersion: 2, modId: 'cli_bad', name: '坏包', version: '1.0.0',
    }));
    writeFileSync(join(tmp, 'exploit.js'), 'process.exit(0);');
    let failed = false;
    try {
      execFileSync(process.execPath, [cliPath, tmp, '--json'], { encoding: 'utf8' });
    } catch (err) {
      failed = true;
      assert.equal(err.status, 1);
      const errJson = JSON.parse(err.stdout);
      assert.equal(errJson.status, 'error');
    }
    assert.equal(failed, true);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('4. 原子安装、本地自制包保护与在线工坊 SHA-256 校验', async () => {
  const repoRoot = join(import.meta.dirname, '..');
  const sampleDir = join(repoRoot, 'examples', 'sample_chengdu_pack');
  const zipBuf = createZipBuffer(collectFilesForZip(sampleDir));
  const zipSha = createHash('sha256').update(zipBuf).digest('hex');

  const tmp = mkdtempSync(join(tmpdir(), 'ws-install-'));
  try {
    // (a) 本地手工编写的同名包（不含 .workshop-meta.json）禁止自动覆盖
    const localPackDir = join(tmp, 'life-mods', 'sample_chengdu_pack');
    cpSync(sampleDir, localPackDir, { recursive: true });
    const blocked = installWorkshopZip({
      dataDir: tmp,
      buffer: zipBuf,
      fileName: 'sample_chengdu_pack.zip',
      source: 'zip',
    });
    assert.equal(blocked.ok, false);
    assert.equal(blocked.localProtected, true);
    assert.match(blocked.reason, /保护私有创作|本地手工编写/);

    // (b) 移除手工目录后导入 .zip 成功，写入 .workshop-meta.json 与 enabled.json
    rmSync(localPackDir, { recursive: true, force: true });
    const installed = installWorkshopZip({
      dataDir: tmp,
      buffer: zipBuf,
      fileName: 'sample_chengdu_pack.zip',
      source: 'zip',
    });
    assert.equal(installed.ok, true);
    assert.equal(installed.modId, 'sample_chengdu_pack');
    assert.equal(existsSync(join(localPackDir, '.workshop-meta.json')), true);
    assert.equal(existsSync(join(tmp, 'life-mods', 'enabled.json')), true);

    // (c) 在线拉取缓存与断网降级 + SHA-256 校验
    const catalogObj = {
      schemaVersion: 1,
      generatedAt: '2026-12-06T09:00:00Z',
      packs: [{
        modId: 'sample_chengdu_pack',
        name: '锦城茶馆风物包',
        version: '1.0.1',
        author: 'fateSSD',
        description: '在线更新版',
        tags: ['city', 'job', 'recipe', 'furniture', 'photo'],
        tokenImpact: 0,
        summary: { cities: 1, jobs: 2, recipes: 2, furniture: 2, photos: 1, tokenImpact: 0 },
        sizeBytes: zipBuf.length,
        sha256: zipSha,
        downloadUrl: 'https://example.invalid/sample_chengdu_pack-1.0.1.zip',
      }],
    };
    const onlineRes = await fetchWorkshopCatalog({
      dataDir: tmp,
      catalogUrl: 'https://example.invalid/catalog.json',
      fetchImpl: async () => new Response(JSON.stringify(catalogObj), { status: 200 }),
    });
    assert.equal(onlineRes.ok, true);
    assert.equal(onlineRes.packs.length, 1);

    // 断网自动回退 catalog-cache.json
    const offlineRes = await fetchWorkshopCatalog({
      dataDir: tmp,
      catalogUrl: 'https://example.invalid/catalog.json',
      fetchImpl: async () => { throw new Error('ECONNREFUSED'); },
    });
    assert.equal(offlineRes.ok, false);
    assert.equal(offlineRes.offline, true);
    assert.equal(offlineRes.fromCache, true);
    assert.equal(offlineRes.packs.length, 1);

    // 篡改 ZIP 字节导致 SHA-256 不匹配被拦截
    const tamperedBuf = Buffer.concat([zipBuf, Buffer.from([0x00])]);
    const badDl = await installFromWorkshopCatalog({
      dataDir: tmp,
      catalogUrl: 'https://example.invalid/catalog.json',
      modId: 'sample_chengdu_pack',
      fetchImpl: async (u) => String(u).includes('catalog.json')
        ? new Response(JSON.stringify(catalogObj), { status: 200 })
        : new Response(tamperedBuf, { status: 200 }),
    });
    assert.equal(badDl.ok, false);
    assert.match(badDl.reason, /SHA-256 校验失败/);

    // 正常 SHA-256 校验通过覆盖升级带 .workshop-meta.json 的已装包
    const goodDl = await installFromWorkshopCatalog({
      dataDir: tmp,
      catalogUrl: 'https://example.invalid/catalog.json',
      modId: 'sample_chengdu_pack',
      fetchImpl: async (u) => String(u).includes('catalog.json')
        ? new Response(JSON.stringify(catalogObj), { status: 200 })
        : new Response(zipBuf, { status: 200 }),
    });
    assert.equal(goodDl.ok, true);
    const meta = JSON.parse(readFileSync(join(localPackDir, '.workshop-meta.json'), 'utf8'));
    assert.equal(meta.source, 'catalog');
    assert.equal(meta.checksum, zipSha);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('5. 运行时融合、双账户 ownCash 锁定、零坏档降级与 +0 Token 回归', async () => {
  const repoRoot = join(import.meta.dirname, '..');
  const sampleDir = join(repoRoot, 'examples', 'sample_chengdu_pack');
  const zipB64 = createZipBuffer(collectFilesForZip(sampleDir)).toString('base64');

  const dirBase = mkdtempSync(join(tmpdir(), 'ws-tok0-'));
  const dirMod = mkdtempSync(join(tmpdir(), 'ws-run-'));
  try {
    // 启用工坊包前后的精确 Token 对比（同一实例、同一条街、同一时刻，严格验纯增量 = 0）
    let curTime = new Date('2026-12-06T11:00:00+08:00');
    const w = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true, dlcCompanionEnabled: false, weatherMode: 'builtin', workshopCatalogUrl: '', allowModelManageMedia: true },
      dataDir: dirMod,
      botName: '大肥鱼',
      now: () => curTime,
    });
    await w.start(makeFakeHost());
    const t0 = w.tools();
    const p0 = JSON.stringify(t0.map((t) => ({ name: t.name, description: t.description, parameters: t.parameters })));
    const envMd = readFileSync(join(repoRoot, 'ENV_PROMPT.md'), 'utf8');
    const v0 = w.envPromptVars() || {};
    const r0 = envMd.replace(/\{\{([^}]+)\}\}/g, (_, k) => String(v0[k.trim()] ?? ''));

    // 通过面板 importZip 导入示范包
    const imp = await w.panelInvoke('extensions', 'importZip', [{ base64: zipB64, fileName: 'sample_chengdu_pack.zip' }]);
    assert.equal(imp.ok, true);
    assert.equal(imp.modId, 'sample_chengdu_pack');
    assert.ok(Array.isArray(imp.workshop.blueprints.rows));
    assert.ok(Array.isArray(imp.dressingSets.sets));
    assert.ok(imp.imageConfig.dressing);

    // 验证 +0 工具、+0 常驻 Token
    const t1 = w.tools();
    assert.equal(t1.length, 18);
    assert.equal(t1.length, t0.length);
    const p1 = JSON.stringify(t1.map((t) => ({ name: t.name, description: t.description, parameters: t.parameters })));
    assert.equal(estTokens(p1), estTokens(p0), 'toolsPayload Token 必须零增长');
    const v1 = w.envPromptVars() || {};
    const r1 = envMd.replace(/\{\{([^}]+)\}\}/g, (_, k) => String(v1[k.trim()] ?? ''));
    assert.equal(estTokens(r1), estTokens(r0), '渲染后 ENV_PROMPT Token 必须零增长');
    assert.equal(r1.includes('锦城茶馆风物包'), false);

    // 迁居到示范城「成都」
    const moveTool = t1.find((t) => t.name === 'life_move');
    const workTool = t1.find((t) => t.name === 'life_work');
    const cookTool = t1.find((t) => t.name === 'life_cook');
    const buyTool = t1.find((t) => t.name === 'life_buy');
    const statusTool = t1.find((t) => t.name === 'life_status');
    const wsTool = t1.find((t) => t.name === 'life_workshop_catalog');

    const mvRes = await moveTool.handler({ town: 'chengdu' });
    assert.match(mvRes.text, /成都/);
    const stRes = await statusTool.handler({});
    assert.match(stRes.text, /成都/);

    // 特色职业可见并可接单
    const wList = await workTool.handler({ action: 'list' });
    assert.match(wList.text, /茶馆茶艺学徒/);
    w.state.money.ownCash = 100;
    w.state.money.allowanceCash = 5000;
    w.state.money.cash = 5100;
    const wDo = await workTool.handler({ what: '茶馆茶艺学徒' });
    assert.match(wDo.text, /茶馆茶艺学徒/);
    // 垫资 8 元只能扣 ownCash，绝不动用 allowanceCash
    assert.equal(w.state.money.ownCash, 92);
    assert.equal(w.state.money.allowanceCash, 5000);

    // 取消打工释放状态以便测试下厨与买家具
    w.state.activity = null;

    // 特产购入 & 菜谱可见
    const spBuy = await buyTool.handler({ action: 'buy_specialty', stall_id: '郫县红油豆瓣酱' });
    assert.match(spBuy.text, /郫县红油豆瓣酱/);
    const spBuyTea = await buyTool.handler({ action: 'buy_specialty', stall_id: '盖碗茉莉花茶包' });
    assert.match(spBuyTea.text, /盖碗茉莉花茶包/);
    assert.equal(w.state.money.allowanceCash, 5000);
    w.state.pantry.push({
      itemId: 'soybean',
      name: '黄豆',
      kind: 'veg',
      qty: 2,
      freshVeg: true,
      origin: 'farm',
      unitCost: 4,
      acquiredAt: curTime.toISOString(),
    });
    const ckMenu = await cookTool.handler({ action: 'menu' });
    assert.match(ckMenu.text, /家常麻婆豆腐/);
    assert.match(ckMenu.text, /竹韵盖碗茉莉花茶包/);

    // 双账户防洗白：ownCash 仅 74 元但 allowanceCash 有 5000 元，买 480 元家具必须被拒绝
    const failFurn = await moveTool.handler({ action: 'buy_home_item', item: '川西竹编矮茶几' });
    assert.match(failFurn.text, /自有资金/);
    assert.equal(w.state.money.allowanceCash, 5000);

    // 补充自有资金购入家具，严格只扣 ownCash
    w.state.money.ownCash = 600;
    w.state.money.cash = 5600;
    const buyFurn = await moveTool.handler({ action: 'buy_home_item', item: '川西竹编矮茶几' });
    assert.match(buyFurn.text, /川西竹编矮茶几/);
    assert.equal(w.state.money.ownCash, 120);
    assert.equal(w.state.money.allowanceCash, 5000);
    assert.equal(w.state.homeDecor.placed['living_room.furniture'], 'mod:sample_chengdu_pack:cd_bamboo_table');

    // 验证 life_workshop_catalog 返回 5 类计数
    const wsOut = await wsTool.handler({ kind: 'all' });
    assert.match(wsOut.text, /1城\/2职\/2配方\/2家具\/1照片/);

    // 预先挂一条展柜与待保底收购摆摊记录
    w.state.homeDecor.honorCabinet.push({
      id: 'mod:sample_chengdu_pack:cd_teahouse_afternoon',
      kind: 'souvenir',
      title: '鹤鸣茶社竹椅午后',
    });
    w.state.stallRecords.push({
      id: 'st-mod-buyback',
      item: '竹韵盖碗茉莉花茶包',
      category: 'food',
      unitPrice: 52,
      qty: 1,
      cashCost: 8,
      unitCost: 8,
      totalCost: 8,
      cashUnitCost: 8,
      energyCost: 0,
      postedAt: curTime.toISOString(),
      listedAtMs: curTime.getTime(),
      stock: 1,
    });

    // 停用正在居住的成都示范包 → 平滑迁回「兰州」、写公告栏去重提醒、家具槽位空出但保留仓库与纪念记录
    const togOff = await w.panelInvoke('extensions', 'togglePack', [{ modId: 'sample_chengdu_pack', enabled: false }]);
    assert.equal(togOff.ok, true);
    assert.equal(togOff.fellBackCity, true);
    assert.equal(w.state.workshopTownId, '');
    assert.equal(w.town.name, '兰州');
    assert.ok(w.state.noticeBoard.some((n) => n.dedupeKey === 'workshop_city_fallback_mod:sample_chengdu_pack:chengdu'));
    assert.equal(w.state.homeDecor.placed['living_room.furniture'], undefined);
    assert.ok(w.state.homeDecor.ownedIds.includes('mod:sample_chengdu_pack:cd_bamboo_table'));
    assert.ok(w.state.homeDecor.archivedOwnedMeta['mod:sample_chengdu_pack:cd_bamboo_table']);
    assert.equal(w.state.homeDecor.honorCabinet[0].archived, true);

    // 推进 73 小时验证已移除风物包商品在售摊位按成本 + 净利润 20% 收购（8 + round((52 - 8) * 0.2) = 17）
    curTime = new Date(curTime.getTime() + 73 * 3_600_000);
    await statusTool.handler({});
    assert.equal(w.state.money.ownCash, 120 + 17);

    // 重新启用风物包 → 家具自动恢复可摆放、展柜归档标记解除
    const togOn = await w.panelInvoke('extensions', 'togglePack', [{ modId: 'sample_chengdu_pack', enabled: true }]);
    assert.equal(togOn.ok, true);
    const placeRes = await moveTool.handler({ action: 'place_home_item', item: '川西竹编矮茶几' });
    assert.match(placeRes.text, /川西竹编矮茶几/);
    assert.equal(w.state.homeDecor.honorCabinet[0].archived, false);

    // personal_notebook 禁止卸载
    const nbUn = await w.panelInvoke('extensions', 'uninstallPack', [{ modId: PERSONAL_NOTEBOOK_MOD_ID }]);
    assert.equal(nbUn.ok, false);

    // 卸载外部风物包零坏档
    const unRes = await w.panelInvoke('extensions', 'uninstallPack', [{ modId: 'sample_chengdu_pack' }]);
    assert.equal(unRes.ok, true);
    assert.equal(existsSync(join(dirMod, 'mods', 'sample_chengdu_pack')), false);

    await w.stop();
  } finally {
    rmSync(dirBase, { recursive: true, force: true });
    rmSync(dirMod, { recursive: true, force: true });
  }
});

test('6. 面板 UI 稳态与无「芦花塘」/零遥控按钮审计', async () => {
  const repoRoot = join(import.meta.dirname, '..');
  const sampleDir = join(repoRoot, 'examples', 'sample_chengdu_pack');
  const zipB64 = createZipBuffer(collectFilesForZip(sampleDir)).toString('base64');
  const tmp = mkdtempSync(join(tmpdir(), 'ws-ui-'));
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;

  try {
    const w = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin', workshopCatalogUrl: '', allowModelManageMedia: true },
      dataDir: tmp,
      botName: 'Chloe',
    });
    await w.start(makeFakeHost());
    await w.panelInvoke('extensions', 'importZip', [{ base64: zipB64, fileName: 'sample_chengdu_pack.zip' }]);

    const uiDecl = w.webUi();
    assert.deepEqual(uiDecl.panels.map((p) => p.id), ['now', 'home', 'career', 'growth', 'mail', 'extensions']);

    const { doc } = makeDom();
    globalThis.document = doc;
    globalThis.window = { document: doc };
    const panelMod = await import(`../web/panel-3.17.1-cdcaefce3fb7.js?ws=${Date.now()}`);
    const panels = panelMod.default.panels;

    const extRoot = doc.createElement('div');
    const snap = await w.panelInvoke('extensions', 'snapshot', []);
    await panels.extensions.mount({
      root: extRoot,
      language: 'zh',
      initialSubTab: 'workshop',
      invoke: (method, args) => w.panelInvoke('extensions', method, args),
      timeout: () => 0,
    });

    const txt = extRoot.textContent;
    assert.match(txt, /零额外词元（纯 JSON 数据包）/);
    assert.match(txt, /锦城茶馆风物包/);
    assert.match(txt, /导入本地 \.zip/);
    assert.match(txt, /打开工坊目录/);
    assert.match(txt, /已装风物包/);
    assert.match(txt, /工坊市场/);
    assert.doesNotMatch(txt, /一键吃饭|替她上班|替她考证|立即去做菜/);
    // 创意工坊区文案禁止出现「芦花塘」
    const wsCardTexts = findAll(extRoot, (n) => n.className.includes('lf-card') && n.textContent.includes('创意工坊')).map((n) => n.textContent).join('\n');
    assert.ok(wsCardTexts.length > 0);
    assert.equal(wsCardTexts.includes('芦花塘'), false, '创意工坊新增 UI 文案不得出现「芦花塘」');

    // 切换至「工坊市场」子胶囊触发离线友好提示卡
    const marketBtn = findAll(extRoot, (n) => n.tagName === 'BUTTON' && n.textContent.includes('工坊市场'))[0];
    assert.ok(marketBtn);
    marketBtn.click();
    await new Promise((r) => setTimeout(r, 20));
    assert.match(extRoot.textContent, /纯离线模式|离线/);

    await w.stop();
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('7. 二审 P0/P1/P2 回归：内置 101 职业完整结算、安全边界、经济护栏与状态归档', async () => {
  const core = buildCoreIngredientRegistry();

  // P0-1: advance() 传入空 extraJobs: [] 时，内置职业完工必须正常结算技能熟练度与周期奖励
  const t0 = new Date('2026-12-06T08:00:00+08:00');
  const stJob = freshState(t0);
  const certJob = JOBS.find((j) => jobCycleSpecOf(j) && !j.days && !j.knowledgeReq && (!j.cities || j.cities.length === 0));
  assert.ok(certJob);
  const cycleSpec = jobCycleSpecOf(certJob);
  assert.ok(cycleSpec);
  if (certJob.cert) stJob.job.certs = [certJob.cert];
  if (certJob.equip) stJob.gear = [certJob.equip];
  stJob.vitals = { energy: 90, clean: 90, fun: 80, social: 70, food: 85 };
  const wrk = applyWork(stJob, certJob.id, t0, 'home', '兰州', []);
  assert.equal(wrk.ok, true);
  assert.equal(stJob.activity?.kind, 'work');
  const tEnd = new Date(t0.getTime() + 10 * 3_600_000);
  advance(stJob, tEnd, { phase: 'home', currentCity: '兰州', extraJobs: [] });
  assert.equal(stJob.activity, null);
  assert.ok((stJob.skills[certJob.domain] ?? 0) > 0, 'extraJobs=[] 不得导致内置职业结算 skill/variance 失效');
  assert.equal(stJob.jobCycleProgress?.[cycleSpec.groupKey]?.shiftsDone, 1, 'extraJobs=[] 不得导致内置职业周期班次计数失效');

  // P0-2 / P1-9: version path traversal, minCoreVersion range rejection, prototype keys, Infinity NaN, 酸菜鱼 vs 鱼肥花土/屠宰词
  const badVerRes = validateModContent({
    modId: 'bad_ver_pack',
    cities: [{
      id: 'c1',
      name: '市',
      archetype: 'town',
      climateBand: 'temperate',
      intro: '测试',
      streets: ['A街', 'B街'],
    }],
    knownIngredientIds: core.knownIds,
    ingredientPriceLookup: core.priceLookup,
  });
  assert.ok(badVerRes.errors.some((e) => e.includes('规范化后为空')));

  const secSchema = validateModContent({
    modId: 'sec_schema_pack',
    cities: [{
      id: 'sec_city',
      name: '星城',
      archetype: 'town',
      climateBand: 'temperate',
      intro: '经济护栏验证城市',
      streets: ['东街', '西街'],
      specialties: [
        { id: 'fake_rice', name: '伪大米', category: 'pantry_dry', pantryId: 'rice', price: 180, charges: 5 },
      ],
    }],
    recipes: [
      { id: 'bad_eq', name: '青椒炒蛋', ingredients: [{ id: 'rice', qty: 1 }], requireEquipment: 'oven', baseSellPrice: 12 },
      { id: 'pickled_fish', name: '川味酸菜鱼', ingredients: [{ id: 'fresh_fish', qty: 1 }], baseSellPrice: 28, effects: { hunger: 25, cozy: 1e309, focus: 5 } },
      { id: 'fish_fert', name: '鱼肥花土', station: 'agro', kind: 'workbench', ingredients: [{ id: 'fresh_fish', qty: 1 }], materialCostOwnCash: 2, baseSellPrice: 15 },
      { id: 'slaughter_dish', name: '现场活杀鲤鱼锅', ingredients: [{ id: 'fresh_fish', qty: 1 }], baseSellPrice: 30 },
    ],
    furniture: [
      { id: 'proto_room', name: '越权桌', room: 'toString', slot: 'furniture', tier: 'starter', price: 200, comfort: 5 },
      { id: 'good_chair', name: '竹编椅', room: 'living_room', slot: 'furniture', tier: 'starter', price: 300, comfort: 6, bonuses: { moodRecoveryBonus: 0.99 } },
    ],
    knownIngredientIds: core.knownIds,
    ingredientPriceLookup: core.priceLookup,
  });
  assert.equal(secSchema.validated.specialties[0].pantryId?.startsWith('mod:'), true, '特产不得覆盖内置 rice pantryId');
  assert.ok(secSchema.validated.recipes.some((r) => r.id === 'pickled_fish'), '合法淡水鱼菜「川味酸菜鱼」不应被 PLANT_HINT_RE 误杀');
  assert.equal(secSchema.validated.recipes.some((r) => r.id === 'fish_fert'), false, '鱼肥花土必须继续拦截');
  assert.equal(secSchema.validated.recipes.some((r) => r.id === 'slaughter_dish'), false, '屠宰/活杀文案必须拦截');
  const fishDish = secSchema.validated.recipes.find((r) => r.id === 'pickled_fish');
  assert.ok(Number.isFinite(fishDish.effects.cozy) && Number.isFinite(fishDish.effects.focus), '1e309 不得污染出 NaN');
  const badEqDish = secSchema.validated.recipes.find((r) => r.id === 'bad_eq');
  assert.equal(badEqDish.requireEquipment, undefined, '非数组 requireEquipment 不得透传');
  assert.equal(secSchema.validated.furniture.some((f) => f.id === 'mod:sec_schema_pack:proto_room'), false, 'toString 原型键必须拦截');
  assert.equal(secSchema.validated.furniture[0].bonuses.moodRecoveryBonus, 0.08, 'starter 家具 moodRecoveryBonus 单件上限应随 tier 钳制');

  // getMergedRecipes 遇到上述合法包不应抛 TypeError
  const mergedSafe = getMergedRecipes(RECIPES, WORKBENCH_RECIPES, {
    mods: [],
    installedPacks: [],
    cities: [],
    specialties: [],
    jobs: [],
    recipes: secSchema.validated.recipes,
    furniture: [],
    photos: [],
    warnings: [],
  });
  assert.ok(mergedSafe.dishes.length > RECIPES.length);

  // P0-2: version path traversal via verifyPackZip
  const badVerZip = createZipBuffer([
    { path: 'manifest.json', data: Buffer.from(JSON.stringify({ schemaVersion: 1, modId: 'trav_pack', name: 'x', version: '../../evil' }), 'utf8') },
  ]);
  const badVerRep = verifyPackZip(badVerZip);
  assert.equal(badVerRep.status, 'error');
  assert.ok(badVerRep.errors.some((e) => e.includes('semver')));

  // P1-6: home-decor 5 项新全局硬封顶
  const maxFurn = Array.from({ length: 15 }, (_, idx) => ({
    id: `mod:cap:f${idx}`,
    room: (['living_room', 'bedroom', 'study', 'kitchen', 'balcony'][idx % 5]),
    slot: (['furniture', 'appliance', 'decor'][Math.floor(idx / 5)]),
    name: `满配家具${idx}`,
    tier: 'collector',
    price: 2000,
    comfort: 20,
    effectText: 'test',
    bonuses: {
      moodRecoveryBonus: 0.20,
      foodEfficiencyBonus: 0.15,
      cookTimeRelief: 0.15,
      feastPriceBonus: 0.12,
      pantryFreshnessBonus: 0.50,
    },
  }));
  const placedAll = {};
  maxFurn.forEach((f) => { placedAll[`${f.room}.${f.slot}`] = f.id; });
  const capped = computeHomePassiveBonuses({
    ownedIds: maxFurn.map((f) => f.id),
    placed: placedAll,
    honorCabinet: [],
    photoWallIds: [],
  }, maxFurn);
  assert.ok(capped.moodRecoveryBonus <= HOME_GLOBAL_CAPS.moodRecoveryBonus);
  assert.ok(capped.cookTimeRelief <= HOME_GLOBAL_CAPS.cookTimeRelief);
  assert.ok(capped.feastPriceBonus <= HOME_GLOBAL_CAPS.feastPriceBonus);

  // P0-4 / P1-4 / P1-2 / P1-10: SSRF, expectedModId, importZip filePath rejection, libraryPayload, WorkOutputItem.jobId archival
  const tmp = mkdtempSync(join(tmpdir(), 'ws-r2-'));
  try {
    const httpCat = await fetchWorkshopCatalog({
      dataDir: tmp,
      catalogUrl: 'http://127.0.0.1:8080/catalog.json',
      fetchImpl: async () => new Response('{}', { status: 200 }),
    });
    assert.equal(httpCat.ok, false);
    assert.match(httpCat.reason || '', /https|回环|内网/);

    const redirectCat = await fetchWorkshopCatalog({
      dataDir: tmp,
      catalogUrl: 'https://example.invalid/catalog.json',
      fetchImpl: async () => new Response(null, { status: 302, headers: { location: 'http://169.254.169.254/latest/meta-data' } }),
    });
    assert.equal(redirectCat.ok, false);
    assert.match(redirectCat.reason || '', /https|回环|内网/);

    // expectedModId mismatch on installFromWorkshopCatalog
    const repoRoot = join(import.meta.dirname, '..');
    const sampleDir = join(repoRoot, 'examples', 'sample_chengdu_pack');
    const sampleZip = createZipBuffer(collectFilesForZip(sampleDir));
    const sampleSha = createHash('sha256').update(sampleZip).digest('hex');
    const wrongTargetRes = await installFromWorkshopCatalog({
      dataDir: tmp,
      catalogUrl: 'https://example.invalid/catalog.json',
      modId: 'other_pack',
      fetchImpl: async (url) => {
        if (String(url).endsWith('catalog.json')) {
          return new Response(JSON.stringify({
            schemaVersion: 1,
            packs: [{
              modId: 'other_pack',
              name: '冒名包',
              version: '1.0.0',
              sha256: sampleSha,
              downloadUrl: 'https://example.invalid/other_pack-1.0.0.zip',
            }],
          }), { status: 200 });
        }
        return new Response(sampleZip, { status: 200 });
      },
    });
    assert.equal(wrongTargetRes.ok, false);
    assert.match(wrongTargetRes.reason || '', /modId|不一致/);

    // LifeWorld: importZip rejects raw.filePath; togglePack preserves libraryPayload & clears ghost mod job + archives WorkOutputItem.jobId
    const w = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin', workshopCatalogUrl: '', allowModelManageMedia: true },
      dataDir: tmp,
      botName: 'Chloe',
    });
    await w.start(makeFakeHost());
    const fpBlocked = await w.panelInvoke('extensions', 'importZip', [{ filePath: join(sampleDir, 'manifest.json') }]);
    assert.equal(fpBlocked.ok, false);
    assert.match(fpBlocked.reason || '', /压缩包/);

    const okImp = await w.panelInvoke('extensions', 'importZip', [{ base64: sampleZip.toString('base64'), fileName: 'sample.zip' }]);
    assert.equal(okImp.ok, true);
    assert.ok(Array.isArray(okImp.photos), 'importZip 必须保留 libraryPayload().photos');
    assert.ok(Array.isArray(okImp.entries), 'importZip 必须保留 libraryPayload().entries');

    w.state.job = { id: 'mod:sample_chengdu_pack:cd_bamboo_craft_tutor', what: '竹编文创助教', daily: 195, lastAt: '', days: 10, certs: [] };
    w.state.workOutputs = [{
      id: 'wo-mod-1',
      jobId: 'mod:sample_chengdu_pack:cd_bamboo_craft_tutor',
      jobName: '竹编文创助教',
      domain: 'craft',
      name: '竹编团扇',
      quality: 'fine',
      qualityLabel: '精品',
      value: 66,
      count: 1,
      createdAt: t0.toISOString(),
    }];
    const togOff = await w.panelInvoke('extensions', 'togglePack', [{ modId: 'sample_chengdu_pack', enabled: false }]);
    assert.equal(togOff.ok, true);
    assert.ok(Array.isArray(togOff.photos), 'togglePack 必须保留 libraryPayload().photos');
    assert.equal(w.state.job.id, '', '停用包时失效的 mod: 常做岗位必须清理');
    assert.equal(w.state.workOutputs[0].archived, true, 'WorkOutputItem.jobId 为 mod: 时停用必须归档');

    const togOn = await w.panelInvoke('extensions', 'togglePack', [{ modId: 'sample_chengdu_pack', enabled: true }]);
    assert.equal(togOn.ok, true);
    assert.equal(w.state.workOutputs[0].archived, false, '重启用包时 WorkOutputItem 应解除归档');

    await w.stop();
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
