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
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { LifeWorld, LIFE_DESCRIBE } from '../src/world.ts';
import { LIFE_DEFAULTS, lifeConfigGroups } from '../src/config.ts';
import { listArtifacts, readArtifact, writeArtifact } from '../src/artifacts.ts';
import { loadWorkshopCatalog, modsRootDir, PERSONAL_NOTEBOOK_MOD_ID, resolveModsRoot, savePersonalNotebookRecipe } from '../src/workshop.ts';
import { appendGuardrailAudit, GUARDRAIL_AUDIT_FILE } from '../src/curiosity-guardrails.ts';
import { appendCuriosityShadowLog, freshCuriosityHeartbeatState, readLocalDailyUsageUsd, SHADOW_LOG_FILE } from '../src/curiosity-heartbeat.ts';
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

function deepMergeConfig(base, override) {
  if (!override || typeof override !== 'object' || Array.isArray(override)) return override ?? base;
  const out = Array.isArray(base) ? [...base] : { ...(base || {}) };
  for (const [k, v] of Object.entries(override)) {
    if (v && typeof v === 'object' && !Array.isArray(v) && out[k] && typeof out[k] === 'object' && !Array.isArray(out[k])) {
      out[k] = deepMergeConfig(out[k], v);
    } else if (v !== undefined) {
      out[k] = v;
    }
  }
  return out;
}

async function acquireExclusiveFileLock(filePath) {
  if (process.platform !== 'win32') {
    const fd = openSync(filePath, 'r');
    return {
      release: async () => { try { closeSync(fd); } catch {} },
    };
  }
  const psScript = [
    '$ErrorActionPreference = "Stop"',
    `$fs = [System.IO.File]::Open('${filePath.replace(/'/g, "''")}', [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, [System.IO.FileShare]::None)`,
    '[Console]::Out.WriteLine("LOCKED")',
    '[Console]::Out.Flush()',
    '[void][Console]::In.ReadLine()',
    '$fs.Close()',
  ].join('; ');
  const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psScript], {
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  });
  await new Promise((resolve, reject) => {
    let buf = '';
    let errBuf = '';
    const timer = setTimeout(() => reject(new Error(`exclusive lock timeout: ${errBuf}`)), 10_000);
    child.stdout.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      if (buf.includes('LOCKED')) {
        clearTimeout(timer);
        resolve();
      }
    });
    child.stderr.on('data', (chunk) => { errBuf += chunk.toString('utf8'); });
    child.on('exit', (code) => {
      if (!buf.includes('LOCKED')) {
        clearTimeout(timer);
        reject(new Error(`lock helper exited ${code}: ${errBuf}`));
      }
    });
  });
  return {
    release: async () => {
      if (child.exitCode !== null) return;
      await new Promise((resolve) => {
        const t = setTimeout(() => { try { child.kill(); } catch {} resolve(); }, 5_000);
        child.once('exit', () => { clearTimeout(t); resolve(); });
        try { child.stdin.write('unlock\n'); child.stdin.end(); } catch { try { child.kill(); } catch {} }
      });
    },
  };
}

function makeMiniDom() {
  class FakeNode {
    constructor(tag) {
      this.tagName = String(tag || 'DIV').toUpperCase();
      this.children = [];
      this.attrs = {};
      this.style = {};
      this.className = '';
      this.hidden = false;
      this.disabled = false;
      this.type = '';
      this.value = '';
      this.title = '';
      this._text = '';
      this.listeners = new Map();
      this.classList = {
        add: (...cls) => {
          const cur = new Set(String(this.className || '').split(/\s+/).filter(Boolean));
          for (const c of cls) if (c) cur.add(c);
          this.className = [...cur].join(' ');
        },
        remove: (...cls) => {
          const cur = new Set(String(this.className || '').split(/\s+/).filter(Boolean));
          for (const c of cls) cur.delete(c);
          this.className = [...cur].join(' ');
        },
        toggle: (c, force) => {
          const cur = new Set(String(this.className || '').split(/\s+/).filter(Boolean));
          const has = cur.has(c);
          const next = force === undefined ? !has : Boolean(force);
          if (next) cur.add(c); else cur.delete(c);
          this.className = [...cur].join(' ');
        },
        contains: (c) => String(this.className || '').split(/\s+/).includes(c),
      };
    }
    set textContent(v) { this._text = v == null ? '' : String(v); this.children = []; }
    get textContent() { return this._text + this.children.map((c) => (typeof c === 'string' ? c : c.textContent)).join(''); }
    set innerHTML(v) { this._text = ''; this.children = []; if (v) this._text = String(v); }
    get innerHTML() { return this.textContent; }
    append(...nodes) {
      for (const n of nodes) {
        if (n == null || n === false) continue;
        this.children.push(typeof n === 'string' || typeof n === 'number' ? String(n) : n);
      }
    }
    appendChild(n) { this.append(n); return n; }
    replaceChildren(...nodes) { this._text = ''; this.children = []; this.append(...nodes); }
    setAttribute(k, v) { this.attrs[k] = String(v); if (k === 'class') this.className = String(v); }
    getAttribute(k) { return this.attrs[k] ?? null; }
    removeAttribute(k) { delete this.attrs[k]; }
    addEventListener(ev, fn) {
      if (!this.listeners.has(ev)) this.listeners.set(ev, []);
      this.listeners.get(ev).push(fn);
    }
    removeEventListener(ev, fn) {
      const list = this.listeners.get(ev);
      if (list) this.listeners.set(ev, list.filter((x) => x !== fn));
    }
    querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
    querySelectorAll(sel) {
      const out = [];
      const attrMatch = /^\[([^=\]]+)(?:="([^"]*)")?\]$/.exec(sel.trim());
      const walk = (n) => {
        if (!n || typeof n === 'string') return;
        for (const c of n.children) {
          if (typeof c === 'string') continue;
          if (attrMatch) {
            const [, k, v] = attrMatch;
            if (k in c.attrs && (v === undefined || c.attrs[k] === v)) out.push(c);
          } else if (sel.startsWith('.')) {
            if (c.classList.contains(sel.slice(1))) out.push(c);
          } else if (c.tagName === sel.toUpperCase()) {
            out.push(c);
          }
          walk(c);
        }
      };
      walk(this);
      return out;
    }
    click() {
      for (const fn of this.listeners.get('click') || []) fn({ target: this, currentTarget: this, preventDefault() {}, stopPropagation() {} });
    }
  }
  const head = new FakeNode('HEAD');
  const body = new FakeNode('BODY');
  const doc = {
    head,
    body,
    createElement: (tag) => new FakeNode(tag),
    createTextNode: (txt) => String(txt),
    createDocumentFragment: () => new FakeNode('#fragment'),
    getElementById: () => null,
    querySelector: () => null,
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  return { doc, FakeNode };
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

  // 2) R4 B1 回归：双根分叉 7 次连续 resolveModsRoot 与独立重启幂等稳定 3 条 + 隔日新增第 4 道稳定 4 条 + 同编号改名不误合并 + 39/40 上限防写爆
  const dir2 = mkTempDir('life-b1-dual-r4-');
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
        { id: 'soup_shared', kind: 'dish', name: '萝卜暖汤', tier: 'simple', ingredients: [{ itemId: 'radish', qty: 1 }], materialCostOwnCash: 5, baseSellPrice: 15, effects: { hunger: 24, cozy: 3 } },
        { id: 'soup_clear', kind: 'dish', name: '萝卜清汤', tier: 'simple', ingredients: [{ itemId: 'radish', qty: 1 }], materialCostOwnCash: 5, baseSellPrice: 16, effects: { hunger: 24, cozy: 3 } },
      ],
    }), 'utf8');
    writeFileSync(join(dir2, 'life-mods', PERSONAL_NOTEBOOK_MOD_ID, 'recipes.json'), JSON.stringify({
      schemaVersion: 1,
      modId: PERSONAL_NOTEBOOK_MOD_ID,
      recipes: [
        { id: 'soup_shared', kind: 'dish', name: '萝卜热汤', tier: 'simple', ingredients: [{ itemId: 'radish', qty: 1 }], materialCostOwnCash: 5, baseSellPrice: 18, effects: { hunger: 24, cozy: 3 } },
      ],
    }), 'utf8');

    // 连续 7 次 resolveModsRoot + 独立重启，始终稳定 3 条（绝不滚雪球复制）
    for (let round = 1; round <= 7; round++) {
      const res = resolveModsRoot(dir2);
      assert.equal(res.status, 'dual_root');
      const w = new LifeWorld({
        cfg: { ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin' },
        dataDir: dir2,
        botName: '大肥鱼',
        now: () => new Date(`2026-12-30T10:0${round}:00+08:00`),
      });
      await w.start(makeSilentHost());
      const cat = loadWorkshopCatalog(dir2);
      assert.equal(cat.recipes.length, 3, `第 ${round} 次重启后应稳定 3 条，实际 ${cat.recipes.length}`);
      assert.equal(cat.installedPacks.some((p) => p.modId === PERSONAL_NOTEBOOK_MOD_ID && p.status === 'error'), false, `第 ${round} 次重启个人笔记本绝不得报错`);
      await w.stop();
    }

    const mergedAfter7 = JSON.parse(readFileSync(join(dir2, 'life-mods', PERSONAL_NOTEBOOK_MOD_ID, 'recipes.json'), 'utf8')).recipes;
    const byId = new Map(mergedAfter7.map((r) => [r.id, r]));
    assert.equal(byId.get('soup_shared')?.name, '萝卜热汤', '新目录已有同 ID 条目不得被静默覆盖');
    assert.equal(byId.get('soup_clear')?.name, '萝卜清汤', '旧目录独有配方必须无损并入');
    assert.ok(byId.has('soup_shared_legacy_copy'), '旧目录冲突版本必须保留为可辨副本');

    // 隔日新增第 4 道不同名菜谱（不与已有菜谱误合并），再重启稳定 4 条
    const day2 = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin' },
      dataDir: dir2,
      botName: '大肥鱼',
      now: () => new Date('2026-12-31T10:00:00+08:00'),
    });
    await day2.start(makeSilentHost());
    const cook2 = day2.tools().find((t) => t.name === 'life_cook');
    const r4 = await cook2.handler({
      action: 'save_custom',
      custom: {
        id: 'soup_winter',
        name: '冬日浓汤',
        ingredients: [{ itemId: 'radish', qty: 1 }],
        material_cost: 5,
        sell_price: 18,
      },
    });
    assert.match(r4.text, /冬日浓汤/);
    await day2.stop();

    const day2Restart = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin' },
      dataDir: dir2,
      botName: '大肥鱼',
      now: () => new Date('2026-12-31T11:00:00+08:00'),
    });
    await day2Restart.start(makeSilentHost());
    const cat4 = loadWorkshopCatalog(dir2);
    assert.equal(cat4.recipes.length, 4, '新增第 4 道菜重启后必须稳定为 4 条');
    // 同编号真实改写：保留最新改写版本，且不破坏旧本副本
    const upd = savePersonalNotebookRecipe({
      dataDir: dir2,
      botName: '大肥鱼',
      recipe: {
        id: 'soup_shared',
        kind: 'dish',
        name: '萝卜热汤升级版',
        tier: 'simple',
        ingredients: [{ itemId: 'radish', qty: 1 }],
        materialCostOwnCash: 6,
        baseSellPrice: 20,
        effects: { hunger: 26, cozy: 4 },
      },
    });
    assert.equal(upd.ok, true);
    assert.equal(upd.saved?.name, '萝卜热汤升级版');
    const catAfterUpd = loadWorkshopCatalog(dir2);
    assert.equal(catAfterUpd.recipes.length, 4, '同编号真实改写后仍为 4 条且不重复派生副本');
    assert.equal(catAfterUpd.recipes.find((x) => x.id === 'soup_shared')?.name, '萝卜热汤升级版');
    await day2Restart.stop();
  } finally {
    rmSync(dir2, { recursive: true, force: true });
  }

  // 3) 39/40 上限保护：新本满 40 条时再遇旧根冲突，绝不写爆整本导致拒载
  const dirCap = mkTempDir('life-b1-cap40-');
  try {
    mkdirSync(join(dirCap, 'mods', PERSONAL_NOTEBOOK_MOD_ID), { recursive: true });
    mkdirSync(join(dirCap, 'life-mods', PERSONAL_NOTEBOOK_MOD_ID), { recursive: true });
    const manifest = JSON.stringify({ schemaVersion: 1, modId: PERSONAL_NOTEBOOK_MOD_ID, name: '个人自创私房笔记本', version: '1.0.0', author: '大肥鱼' });
    writeFileSync(join(dirCap, 'mods', PERSONAL_NOTEBOOK_MOD_ID, 'manifest.json'), manifest, 'utf8');
    writeFileSync(join(dirCap, 'life-mods', PERSONAL_NOTEBOOK_MOD_ID, 'manifest.json'), manifest, 'utf8');
    const mkDish = (id, name, price) => ({
      id, kind: 'dish', name, tier: 'simple',
      ingredients: [{ itemId: 'radish', qty: 1 }],
      materialCostOwnCash: 5, baseSellPrice: price, effects: { hunger: 24, cozy: 3 },
    });
    const new39 = Array.from({ length: 39 }, (_, i) => mkDish(`dish_${i + 1}`, `私房菜${i + 1}`, 15));
    writeFileSync(join(dirCap, 'life-mods', PERSONAL_NOTEBOOK_MOD_ID, 'recipes.json'), JSON.stringify({
      schemaVersion: 1, modId: PERSONAL_NOTEBOOK_MOD_ID, recipes: new39,
    }), 'utf8');
    writeFileSync(join(dirCap, 'mods', PERSONAL_NOTEBOOK_MOD_ID, 'recipes.json'), JSON.stringify({
      schemaVersion: 1, modId: PERSONAL_NOTEBOOK_MOD_ID, recipes: [
        mkDish('legacy_40', '旧本第四十道', 16),
        mkDish('legacy_41', '旧本超限菜', 17),
        mkDish('dish_1', '旧本冲突一号', 19),
      ],
    }), 'utf8');

    const resCap = resolveModsRoot(dirCap);
    assert.ok(resCap.warnings.some((w) => w.includes('40 条上限')), '触及 40 条上限必须显式告警');
    const catCap = loadWorkshopCatalog(dirCap);
    assert.equal(catCap.installedPacks.some((p) => p.modId === PERSONAL_NOTEBOOK_MOD_ID && p.status === 'error'), false, '上限保护生效后整本必须可正常载入');
    assert.equal(catCap.recipes.length, 40, '39 条并入 1 条后严格封顶 40 条，不撑爆整本');
    assert.equal(catCap.recipes.some((r) => r.id === 'legacy_40'), true);
    assert.equal(catCap.recipes.some((r) => r.id === 'legacy_41'), false);
  } finally {
    rmSync(dirCap, { recursive: true, force: true });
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

  // 4) R4 B2 回归：非空 life-mods（2 道自创菜谱 + enabled.json）下真 FileShare.None 独占旧 mods/sample_chengdu_pack/manifest.json
  const dirDualLock = mkTempDir('life-b2-duallock-');
  let exclusiveLock = null;
  try {
    const samplePackSrc = new URL('../examples/sample_chengdu_pack', import.meta.url);
    mkdirSync(join(dirDualLock, 'mods'), { recursive: true });
    cpSync(samplePackSrc, join(dirDualLock, 'mods', 'sample_chengdu_pack'), { recursive: true });
    writeFileSync(join(dirDualLock, 'mods', 'enabled.json'), JSON.stringify({
      schemaVersion: 1,
      packs: { sample_chengdu_pack: { enabled: true, updatedAtMs: Date.now() - 10_000 } },
    }), 'utf8');

    // 非空 life-mods：含 2 道自创菜谱与自己的 enabled.json
    mkdirSync(join(dirDualLock, 'life-mods', PERSONAL_NOTEBOOK_MOD_ID), { recursive: true });
    writeFileSync(join(dirDualLock, 'life-mods', PERSONAL_NOTEBOOK_MOD_ID, 'manifest.json'), JSON.stringify({
      schemaVersion: 1, modId: PERSONAL_NOTEBOOK_MOD_ID, name: '个人自创私房笔记本', version: '1.0.0', author: '大肥鱼',
    }), 'utf8');
    writeFileSync(join(dirDualLock, 'life-mods', PERSONAL_NOTEBOOK_MOD_ID, 'recipes.json'), JSON.stringify({
      schemaVersion: 1,
      modId: PERSONAL_NOTEBOOK_MOD_ID,
      recipes: [
        { id: 'nb_1', kind: 'dish', name: '家常萝卜汤', tier: 'simple', ingredients: [{ itemId: 'radish', qty: 1 }], materialCostOwnCash: 5, baseSellPrice: 15, effects: { hunger: 24, cozy: 3 } },
        { id: 'nb_2', kind: 'dish', name: '青菜蛋花汤', tier: 'simple', ingredients: [{ itemId: 'radish', qty: 1 }], materialCostOwnCash: 5, baseSellPrice: 16, effects: { hunger: 24, cozy: 3 } },
      ],
    }), 'utf8');
    writeFileSync(join(dirDualLock, 'life-mods', 'enabled.json'), JSON.stringify({
      schemaVersion: 1,
      packs: { [PERSONAL_NOTEBOOK_MOD_ID]: { enabled: true, updatedAtMs: Date.now() } },
    }), 'utf8');

    const baseState = freshState(new Date('2026-12-30T10:00:00+08:00'));
    baseState.workshopTownId = 'mod:sample_chengdu_pack:chengdu';
    baseState.job = { id: 'mod:sample_chengdu_pack:cd_teahouse_apprentice', what: '茶馆茶艺学徒', daily: 128, lastAt: '' };
    baseState.homeDecor = { ...(baseState.homeDecor || {}), photoWallIds: ['mod:sample_chengdu_pack:cd_teahouse_afternoon'] };
    writeFileSync(join(dirDualLock, 'life-state.json'), JSON.stringify(baseState), 'utf8');

    // 以真 FileShare.None 独占旧包 manifest.json
    exclusiveLock = await acquireExclusiveFileLock(join(dirDualLock, 'mods', 'sample_chengdu_pack', 'manifest.json'));
    const wLocked = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin' },
      dataDir: dirDualLock,
      botName: '大肥鱼',
      now: () => new Date('2026-12-30T10:05:00+08:00'),
    });
    await wLocked.start(makeSilentHost());
    // 占锁期间绝不能留下半包，绝不能清空城/岗/照片墙，绝不能发停用通知
    if (process.platform === 'win32') {
      assert.equal(existsSync(join(dirDualLock, 'life-mods', 'sample_chengdu_pack')), false, '占锁期间严禁往正式目录留下半包');
      assert.equal(existsSync(join(dirDualLock, 'life-mods', '.staging')), false, '失败暂存目录必须清干净');
    }
    assert.equal(wLocked.state.workshopTownId, 'mod:sample_chengdu_pack:chengdu', '占锁期绝不回迁兰州');
    assert.equal(wLocked.state.job.id, 'mod:sample_chengdu_pack:cd_teahouse_apprentice', '占锁期绝不清空岗位');
    assert.deepEqual(wLocked.state.homeDecor.photoWallIds, ['mod:sample_chengdu_pack:cd_teahouse_afternoon'], '占锁期绝不清空照片墙');
    assert.equal(
      (wLocked.state.noticeBoard || []).filter((n) => String(n.text || '').includes('已移除') || String(n.text || '').includes('停用')).length,
      0,
      '占锁期绝不发停用通知',
    );
    // 改出游门槛 670 并停止
    await wLocked.webUi().invoke('schedule', 'setTravelGate', [{ minOwnCashForTravel: 670 }]);
    await wLocked.stop();

    // 解锁后连续重启两次：整包 6 文件完整迁入、三项进度 + 2 道自创菜谱 + 门槛 670 全部完好、零临时文件残留
    await exclusiveLock.release();
    exclusiveLock = null;
    for (let restart = 1; restart <= 2; restart++) {
      const wOk = new LifeWorld({
        cfg: { ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin' },
        dataDir: dirDualLock,
        botName: '大肥鱼',
        now: () => new Date(`2026-12-30T10:1${restart}:00+08:00`),
      });
      await wOk.start(makeSilentHost());
      assert.equal(wOk.state.workshopTownId, 'mod:sample_chengdu_pack:chengdu');
      assert.equal(wOk.state.job.id, 'mod:sample_chengdu_pack:cd_teahouse_apprentice');
      assert.deepEqual(wOk.state.homeDecor.photoWallIds, ['mod:sample_chengdu_pack:cd_teahouse_afternoon']);
      assert.equal(wOk.state.schedule?.minOwnCashForTravel, 670, '门槛 670 必须完整保留');
      assert.equal(
        (wOk.state.noticeBoard || []).filter((n) => String(n.text || '').includes('已移除') || String(n.text || '').includes('停用')).length,
        0,
        '解锁重启后绝无误停用通知',
      );
      await wOk.stop();
    }

    // 统计 life-mods/sample_chengdu_pack 完整文件数（与源目录一致，6 文件）且无临时文件残留
    const countFiles = (root) => {
      let n = 0;
      for (const ent of readdirSync(root, { withFileTypes: true })) {
        const p = join(root, ent.name);
        if (ent.isDirectory()) n += countFiles(p);
        else if (ent.isFile()) n++;
      }
      return n;
    };
    const expectedCount = countFiles(fileURLToPath(new URL('../examples/sample_chengdu_pack', import.meta.url)));
    assert.equal(countFiles(join(dirDualLock, 'life-mods', 'sample_chengdu_pack')), expectedCount, '解锁后整包所有文件必须完整迁入');
    assert.equal(existsSync(join(dirDualLock, 'life-mods', '.staging')), false, '解锁后不得残留 .staging');
    const leftoverTmp = readdirSync(join(dirDualLock, 'life-mods')).filter((n) => n.includes('.tmp-'));
    assert.deepEqual(leftoverTmp, [], 'life-mods 不得残留临时文件');
    const catAfter = loadWorkshopCatalog(dirDualLock);
    assert.equal(catAfter.recipes.filter((r) => r.id === 'nb_1' || r.id === 'nb_2').length, 2, '原有 2 道自创菜谱必须完好');
  } finally {
    if (exclusiveLock) await exclusiveLock.release();
    rmSync(dirDualLock, { recursive: true, force: true });
  }
});

test('B3 回归：deepMerge 4 组矩阵（省略预算键 / 显式 0.35 / 显式 0 / shadow）且费用始终 unavailable', async () => {
  const clock = new Date('2026-12-27T15:00:00+08:00');
  const setupEligible = (world) => {
    world.state.vitals = { food: 82, energy: 85, clean: 80, fun: 52, social: 55 };
    world.state.job.lastAt = '2026-12-27';
    world.state.wants = [{ id: 'w-b3', what: '整理一本手账', scale: 'small', kind: 'thing', since: new Date(clock.getTime() - 10 * 3_600_000).toISOString(), note: '' }];
  };

  // 1) 旧主动档省略 curiosityDailyBudgetUsd（经 deepMerge 继承旧默认 0.35）-> 必须暂停；面板确认后恢复并跨重启保留
  const dirOmit = mkTempDir('life-b3-omit-');
  try {
    const usage = readLocalDailyUsageUsd(dirOmit, '2026-12-31');
    assert.equal(usage.available, false);
    assert.equal(usage.totalCostUsd, null);
    assert.equal(usage.budgetCheckStatus, 'unavailable');

    const persistedPatches = [];
    const mergedCfg = deepMergeConfig(LIFE_DEFAULTS(), { enabled: true, weatherMode: 'builtin', curiosityHeartbeatMode: 'active' });
    assert.equal(mergedCfg.curiosityDailyBudgetUsd, 0.35, '默认预算必须保持 0.35 兼容触发值以拦截省略键的旧主动档');
    const pushed1 = [];
    const w1 = new LifeWorld({
      cfg: mergedCfg,
      dataDir: dirOmit,
      botName: '大肥鱼',
      now: () => clock,
      persist: (patch) => { persistedPatches.push(patch); },
    });
    await w1.start(makeSilentHost(pushed1));
    setupEligible(w1);
    await w1.tick();
    assert.equal(pushed1.filter((x) => x.deferred?.type === 'life.curiosity').length, 0, '省略预算键的旧主动档未确认前必须暂停');
    assert.equal(w1.state.curiosityHeartbeat?.lastEval?.decision, 'legacy_budget_paused');
    assert.equal(w1.state.curiosityHeartbeat?.lastEval?.dailyUsdSpent, null);
    const snap1 = await w1.webUi().invoke('extensions', 'snapshot', []);
    assert.equal(snap1.curiosityHeartbeat.available, false);
    assert.equal(snap1.curiosityHeartbeat.totalCostUsd, null);
    assert.equal(snap1.curiosityHeartbeat.budgetCheckStatus, 'unavailable');
    assert.equal(snap1.curiosityHeartbeat.legacyBudgetMigrationPaused, true);

    const confirmed = await w1.webUi().invoke('extensions', 'confirmCuriosityCapMode', []);
    assert.equal(confirmed.ok, true);
    assert.equal(confirmed.curiosityHeartbeat.legacyBudgetMigrationPaused, false);
    assert.equal(confirmed.curiosityHeartbeat.budgetNoticeAcked, true);
    assert.ok(persistedPatches.some((p) => p.curiosityDailyBudgetUsd === 0));
    await w1.stop();

    // 跨重启保持已确认状态（即使重新加载配置省略该键，状态里的 budgetNoticeAcked=true 依然放行）
    const pushed2 = [];
    const w2 = new LifeWorld({
      cfg: deepMergeConfig(LIFE_DEFAULTS(), { enabled: true, weatherMode: 'builtin', curiosityHeartbeatMode: 'active' }),
      dataDir: dirOmit,
      botName: '大肥鱼',
      now: () => new Date(clock.getTime() + 60_000),
    });
    await w2.start(makeSilentHost(pushed2));
    await w2.tick();
    assert.equal(w2.state.curiosityHeartbeat?.budgetNoticeAcked, true);
    assert.equal(w2.state.curiosityHeartbeat?.lastEval?.decision, 'active_queued', '确认后跨重启必须恢复按日次数主动唤醒');
    assert.equal(w2.state.curiosityHeartbeat?.lastEval?.dailyUsdSpent, null);
    assert.equal(pushed2.filter((x) => x.deferred?.type === 'life.curiosity').length, 1);
    await w2.stop();
  } finally {
    rmSync(dirOmit, { recursive: true, force: true });
  }

  // 2) 旧主动档显式 0.35 -> 暂停
  const dir035 = mkTempDir('life-b3-035-');
  try {
    const pushed = [];
    const w = new LifeWorld({
      cfg: deepMergeConfig(LIFE_DEFAULTS(), { enabled: true, weatherMode: 'builtin', curiosityHeartbeatMode: 'active', curiosityDailyBudgetUsd: 0.35 }),
      dataDir: dir035,
      botName: '大肥鱼',
      now: () => clock,
    });
    await w.start(makeSilentHost(pushed));
    setupEligible(w);
    await w.tick();
    assert.equal(pushed.filter((x) => x.deferred?.type === 'life.curiosity').length, 0);
    assert.equal(w.state.curiosityHeartbeat?.lastEval?.decision, 'legacy_budget_paused');
    assert.equal(w.state.curiosityHeartbeat?.lastEval?.dailyUsdSpent, null);
    await w.stop();
  } finally {
    rmSync(dir035, { recursive: true, force: true });
  }

  // 3) 旧主动档显式 0 -> 不误暂停、直接按日次数上限控制
  const dirZero = mkTempDir('life-b3-zero-');
  try {
    const pushed = [];
    const w = new LifeWorld({
      cfg: deepMergeConfig(LIFE_DEFAULTS(), { enabled: true, weatherMode: 'builtin', curiosityHeartbeatMode: 'active', curiosityDailyBudgetUsd: 0 }),
      dataDir: dirZero,
      botName: '大肥鱼',
      now: () => clock,
    });
    await w.start(makeSilentHost(pushed));
    setupEligible(w);
    await w.tick();
    assert.equal(w.state.curiosityHeartbeat?.lastEval?.decision, 'active_queued', '显式设置 0 必须按日次数放行不误暂停');
    assert.equal(w.state.curiosityHeartbeat?.lastEval?.dailyUsdSpent, null);
    assert.equal(pushed.filter((x) => x.deferred?.type === 'life.curiosity').length, 1);
    await w.stop();
  } finally {
    rmSync(dirZero, { recursive: true, force: true });
  }

  // 4) 新默认 shadow -> 0 唤醒、费用 unavailable
  const dirShadow = mkTempDir('life-b3-shadow-');
  try {
    const pushed = [];
    const w = new LifeWorld({
      cfg: deepMergeConfig(LIFE_DEFAULTS(), { enabled: true, weatherMode: 'builtin' }),
      dataDir: dirShadow,
      botName: '大肥鱼',
      now: () => clock,
    });
    await w.start(makeSilentHost(pushed));
    setupEligible(w);
    await w.tick();
    assert.equal(pushed.filter((x) => x.deferred?.type === 'life.curiosity').length, 0);
    assert.equal(w.state.curiosityHeartbeat?.lastEval?.dailyUsdSpent, null);
    const snap = await w.webUi().invoke('extensions', 'snapshot', [{ passive: true }]);
    assert.equal(snap.curiosityHeartbeat.available, false);
    assert.equal(snap.curiosityHeartbeat.totalCostUsd, null);
    assert.equal(snap.curiosityHeartbeat.budgetCheckStatus, 'unavailable');
    await w.stop();
  } finally {
    rmSync(dirShadow, { recursive: true, force: true });
  }
});

test('B4 回归：家园转发不重复计次、7 面板 passive 轮询不推迟主动心跳、成长页无 0 天假文案且按 7 日窗口过滤历史', async () => {
  const dir = mkTempDir('life-b4-visits-r4-');
  try {
    let clock = new Date('2026-12-30T14:00:00+08:00');
    const pushed = [];
    const world = new LifeWorld({
      cfg: {
        ...LIFE_DEFAULTS(),
        enabled: true,
        weatherMode: 'builtin',
        curiosityHeartbeatMode: 'active',
        curiosityDailyBudgetUsd: 0,
      },
      dataDir: dir,
      botName: '大肥鱼',
      now: () => clock,
    });
    await world.start(makeSilentHost(pushed));
    // 准备一块可种可浇的农田与充裕现金，并写入 7 日内外历史 presence
    world.state.cash = 500;
    world.state.farm = { ...(world.state.farm || {}), leased: true, plots: [] };
    world.state.presence = ['2026-12-10', '2026-12-23', '2026-12-28', '2026-12-29'];

    const vars0 = world.envPromptVars();
    assert.doesNotMatch(vars0['life.visits'], /最近 7 天对方没来过/, '无宿主会话时绝不可谎称对方 7 天没来过');
    assert.match(vars0['life.visits'], /未接入宿主聊天来访统计/);

    // 1) 精确验证家园操作计次序列：home.plant->1, home.water->2, now.scheduleSnapshot->2, guide->2, schedule.setTravelGate->3
    const plantRes = await world.webUi().invoke('home', 'plant', [{ seed: 'radish' }]);
    assert.equal(plantRes.ok, true, `home.plant 应成功：${plantRes.reason || ''}`);
    assert.equal(world.explicitPanelActionsCount, 1, 'home.plant 经 career 转发只计 1 次');

    const waterRes = await world.webUi().invoke('home', 'water', [{}]);
    assert.equal(waterRes.ok, true, `home.water 应成功：${waterRes.reason || ''}`);
    assert.equal(world.explicitPanelActionsCount, 2, 'home.water 经 career 转发累计只计 2 次');

    await world.webUi().invoke('now', 'scheduleSnapshot', [{ passive: true }]);
    assert.equal(world.explicitPanelActionsCount, 2, 'now.scheduleSnapshot 只读不计次');

    await world.webUi().invoke('now', 'guide', [{ action: 'toc' }]);
    assert.equal(world.explicitPanelActionsCount, 2, 'guide 只读不计次');

    // 付款来源保护绝不被显式面板操作误解除：模拟处于闲暇激活回合中，执行显式面板操作后 lastDirectInputMs 不变，spendProvenanceIdle 仍为 true
    const idleStart = clock.getTime() - 2 * 60_000;
    world.state.curiosityHeartbeat = {
      ...freshCuriosityHeartbeatState('2026-12-30'),
      ...(world.state.curiosityHeartbeat || {}),
      lastDeliveredAtMs: idleStart,
    };
    world.curiosityIdleTurnActive = true;
    world.curiosityIdleTurnStartedMs = idleStart;
    await world.webUi().invoke('schedule', 'setTravelGate', [{ minOwnCashForTravel: 300 }]);
    assert.equal(world.explicitPanelActionsCount, 3, 'schedule.setTravelGate 计入第 3 次');
    assert.equal(world.lastDirectInputMs, 0, '显式面板操作绝不得冒充宿主真人聊天输入写入 lastDirectInputMs');
    assert.equal(world.spendProvenanceIdle(clock), true, '面板操作绝不得解除闲暇自主消费护栏');
    world.curiosityIdleTurnActive = false;
    world.curiosityIdleTurnStartedMs = 0;
    world.state.curiosityHeartbeat.lastDeliveredAtMs = 0;

    // 2) 全部 7 个面板多轮 passive 轮询均不得刷新 lastToolInteractionMs 或推迟主动心跳
    clock = new Date('2026-12-30T15:00:00+08:00');
    world.lastToolInteractionMs = clock.getTime() - 30 * 60_000; // 30 分钟前（已过 10 分钟冷却）
    world.lastExplicitPanelActionMs = clock.getTime() - 30 * 60_000;
    world.state.vitals = { food: 84, energy: 86, clean: 82, fun: 50, social: 54 };
    world.state.job.lastAt = '2026-12-30';
    world.state.wants = [{ id: 'w-b4', what: '晒一晒被子', scale: 'small', kind: 'thing', since: new Date(clock.getTime() - 10 * 3_600_000).toISOString(), note: '' }];
    const savedToolMs = world.lastToolInteractionMs;
    const allSevenPanels = ['now', 'schedule', 'home', 'career', 'growth', 'mail', 'extensions'];
    for (let round = 0; round < 2; round++) {
      for (const p of allSevenPanels) {
        await world.webUi().invoke(p, 'snapshot', [{ passive: true }]);
      }
    }
    assert.equal(world.lastToolInteractionMs, savedToolMs, '7 个面板多轮 passive 轮询均绝不得刷新 lastToolInteractionMs');
    await world.tick();
    assert.equal(world.state.curiosityHeartbeat?.lastEval?.decision, 'active_queued', 'passive 轮询后主动心跳仍应按期触发不被推迟');

    // 真实显式操作仍触发互动冷却避让
    clock = new Date('2026-12-30T15:05:00+08:00');
    await world.webUi().invoke('schedule', 'setTravelGate', [{ minOwnCashForTravel: 320 }]);
    world.state.curiosityHeartbeat.lastPushMs = 0;
    world.state.curiosityHeartbeat.pushedToday = 0;
    await world.tick();
    assert.equal(world.state.curiosityHeartbeat?.lastEval?.decision, 'silent', '真实面板操作后必须正常触发避让冷却');
    assert.match(world.state.curiosityHeartbeat?.lastEval?.reason || '', /距上次互动不足 10 分钟/, '避让原因必须是 10 分钟互动冷却');

    // 3) 挂载活跃面板 growth DOM 核验：无「陪伴天数（近 7 天 0 天）」/「近 7 天暂无来访记录」，7 日窗口精准筛选历史日期
    const { doc } = makeMiniDom();
    const prevDoc = globalThis.document;
    const prevWin = globalThis.window;
    try {
      globalThis.document = doc;
      globalThis.window = { document: doc };
      const panelMod = await import(`../${pkg.cortico.webUiClient}?b4dom=${Date.now()}`);
      const growthRoot = doc.createElement('div');
      await panelMod.default.panels.growth.mount({
        root: growthRoot,
        language: 'zh',
        invoke: (m, a) => world.webUi().invoke('growth', m, a ?? []),
        timeout: () => 0,
      });
      const txt = growthRoot.textContent;
      assert.match(txt, /未接入聊天来访统计/);
      assert.doesNotMatch(txt, /陪伴天数（近 7 天 0 天）/);
      assert.doesNotMatch(txt, /近 7 天暂无来访记录/);
      assert.match(txt, /历史 2026-12-28/);
      assert.match(txt, /历史 2026-12-29/);
      assert.doesNotMatch(txt, /历史 2026-12-10/, '7 日窗口外的旧历史日期必须过滤');
      assert.doesNotMatch(txt, /历史 2026-12-23/, '超过 7 日（2026-12-23 对 12-30）必须过滤');
      assert.match(txt, /本轮显式手账面板操作：4 次/);
    } finally {
      globalThis.document = prevDoc;
      globalThis.window = prevWin;
    }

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
