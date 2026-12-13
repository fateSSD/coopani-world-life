import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { freshState, delistStallRecord } from '../src/state.ts';
import { evaluateStallPlan, consumePantry, addPantryItem } from '../src/farm.ts';
import { LifeWorld } from '../src/world.ts';
import { LIFE_DEFAULTS } from '../src/config.ts';
import { SCENE_KEYS, defaultLifeModuleDocument } from '../src/prompt-modules.ts';
import { VARIABLES, validateRules } from '../src/image-prompt-center/runtime/schema.mjs';
import { compileImagePrompt } from '../src/image-prompt-center/runtime/compile.mjs';
import { readJourney } from '../src/bridge.ts';

const PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

function makeHost() {
  return {
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    pushEvent: async (e) => ({ ...e, blobs: [] }),
    store: {},
    drainPendingEvents: async () => [],
  };
}

test('produce 摊位正确计入并扣除自产 craft_mat 原料（珍珠/羊毛/兔绒/蜂蜡）及百花蜜', () => {
  const t0 = new Date('2026-12-10T10:00:00.000+08:00');
  const cases = [
    { item: '淡水小珍珠', itemId: 'pearl', kind: 'craft_mat', qty: 20, price: 15, expectEdibleOnly: false },
    { item: '软绵羊毛', itemId: 'wool', kind: 'craft_mat', qty: 5, price: 16, expectEdibleOnly: false },
    { item: '细软兔绒', itemId: 'rabbit_fur', kind: 'craft_mat', qty: 4, price: 18, expectEdibleOnly: false },
    { item: '天然蜂蜡', itemId: 'beeswax', kind: 'craft_mat', qty: 3, price: 14, expectEdibleOnly: false },
    { item: '百花蜜', itemId: 'honey', kind: 'herb', qty: 4, price: 12, expectEdibleOnly: true },
  ];

  for (const c of cases) {
    const s = freshState(t0);
    s.money.ownCash = 500;
    s.money.cash = 500;
    s.vitals.energy = 80;
    addPantryItem(s.pantry, {
      itemId: c.itemId,
      kind: c.kind,
      name: c.item,
      qty: c.qty,
      unitCost: 4,
      origin: 'ranch',
      acquiredAt: t0.toISOString(),
    });

    const plan = evaluateStallPlan(s, { item: c.item, price: c.price, stock: c.qty, freshVeg: false });
    assert.equal(plan.ok, true, `${c.item} 有足额自产存货应允许挂摊：${plan.reason}`);
    assert.equal(plan.category, 'produce');
    assert.equal(plan.pantryUsed, c.qty, `${c.item} 应全部算自产消耗`);
    assert.equal(plan.cashCost, 3, `${c.item} 只应扣 3 元打包费，不应静默早市现批`);
    assert.equal(plan.pantryEdibleOnly, c.expectEdibleOnly);

    const consumed = consumePantry(s.pantry, plan.pantryUsed, {
      homeOnly: true,
      edibleOnly: plan.pantryEdibleOnly ?? true,
      resellableOnly: true,
      ingredientIds: plan.pantryIngredientIds,
    });
    assert.equal(consumed.consumed, c.qty, `${c.item} 实际应从储物篮扣完 ${c.qty} 份`);
    assert.equal(consumed.items.length, 1);
    assert.equal(consumed.items[0].qty, c.qty);
    assert.equal(s.pantry.find((x) => x.itemId === c.itemId)?.qty ?? 0, 0);
  }
});

test('craft_mat 存货不足时不静默早市现批扣钱；泛称鲜蔬仍拒绝 craft_mat 顶数', () => {
  const t0 = new Date('2026-12-10T10:00:00.000+08:00');
  const s = freshState(t0);
  s.money.ownCash = 500;
  s.money.cash = 500;
  s.vitals.energy = 80;
  addPantryItem(s.pantry, {
    itemId: 'pearl',
    kind: 'craft_mat',
    name: '淡水小珍珠',
    qty: 5,
    unitCost: 4,
    origin: 'ranch',
    acquiredAt: t0.toISOString(),
  });

  // 即使单价 <= 20 且未显式传 category/freshVeg，存货不足也不得走早市现批
  const shortPlan = evaluateStallPlan(s, { item: '淡水小珍珠', price: 15, stock: 20, freshVeg: false });
  assert.equal(shortPlan.ok, false, '淡水小珍珠自产不足应明确拒绝，不得静默扣款早市进货');
  assert.match(shortPlan.reason ?? '', /储备不足|不支持早市现批/);

  const zeroWool = evaluateStallPlan(s, { item: '软绵羊毛', price: 15, stock: 5, freshVeg: false });
  assert.equal(zeroWool.ok, false);
  assert.match(zeroWool.reason ?? '', /储备不足|不支持早市现批/);

  // 泛称鲜蔬摊不得把珍珠当菜卖
  const genericVeg = evaluateStallPlan(s, { item: '自产鲜蔬篮', price: 15, stock: 2, freshVeg: true, category: 'produce' });
  assert.equal(genericVeg.ok, false);
});

test('联机纯早市现批（鸡蛋 0 自产）标明现批提醒并记 freshMade:true，下架不虚构退库', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-wholesale-delist-'));
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = String(input instanceof URL ? input : input?.url ?? input);
    const json = (o) => ({ ok: true, status: 200, json: async () => o });
    if (url.includes('/town/stalls/cancel')) return json({ ok: true });
    if (url.includes('/town/stalls')) {
      if ((init?.method ?? 'GET').toUpperCase() === 'POST') {
        const body = JSON.parse(String(init?.body ?? '{}'));
        return json({ ok: true, id: 'st-egg-wholesale', item: body.item, price: body.price, stock: body.stock });
      }
      return json({ ok: true, stalls: [], bulletin: '' });
    }
    return json({ ok: true });
  };
  try {
    const now = new Date('2026-12-10T11:00:00+08:00');
    const world = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true, townUrl: 'https://town.test', weatherMode: 'builtin' },
      dataDir: dir,
      botName: '大肥鱼',
      now: () => now,
    });
    await world.start(makeHost());
    world.state.money.ownCash = 500;
    world.state.money.cash = 500;
    world.state.vitals.energy = 80;
    world.state.pantry = [];

    const stallTool = world.tools().find((t) => t.name === 'life_stall');
    const posted = await stallTool.handler({ action: 'post', item: '鸡蛋', price: 8, stock: 5 });
    assert.equal(posted.isError, undefined, posted.text);
    assert.match(posted.text, /早市现批/);
    assert.match(posted.text, /下架不会退回这批现批货/);

    const rec = world.state.stallRecords.find((r) => r.id === 'st-egg-wholesale');
    assert.ok(rec);
    assert.equal(rec.freshMade, true, '纯现批挂摊必须标 freshMade:true');
    assert.equal(rec.returnItems?.length ?? 0, 0);

    const delisted = delistStallRecord(world.state, 'st-egg-wholesale', now);
    assert.equal(delisted.returned, 0);
    assert.equal(delisted.unreturnable, 5);
    assert.equal(world.state.pantry.length, 0, '下架纯现批摊不得凭空往储物篮塞鸡蛋');
    await world.stop?.();
  } finally {
    globalThis.fetch = realFetch;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Life {{outfit}} 变量：模块/Center 支持 outfit，拍照持久化并在空闲时广播及读取 Journey 更新穿搭', async () => {
  assert.ok(SCENE_KEYS.includes('outfit'));
  assert.ok(VARIABLES.includes('outfit'));

  const dir = mkdtempSync(join(tmpdir(), 'life-outfit-sync-'));
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (input) => {
    const u = String(input);
    if (u.includes('images/generations')) {
      return new Response(JSON.stringify({ data: [{ b64_json: PNG_B64 }] }), {
        status: 200, headers: { 'content-type': 'application/json' },
      });
    }
    return new Response('{}', { status: 404 });
  };
  let now = new Date('2026-12-05T14:00:00+08:00');
  try {
    const libDir = join(dir, 'image-library');
    mkdirSync(join(libDir, 'outfits', 'knit-top'), { recursive: true });
    writeFileSync(join(libDir, 'outfits', 'knit-top', 'entry.json'), JSON.stringify({
      id: 'knit-top',
      category: 'outfits',
      slot: 'top',
      name: '米白针织衫',
      aliases: [],
      tags: [],
      appearance: '软糯米白绞花针织衫',
      images: [],
      updatedAt: '2026-12-05T04:00:00.000Z',
    }));

    const world = new LifeWorld({
      cfg: {
        ...LIFE_DEFAULTS(),
        enabled: true,
        weatherMode: 'builtin',
        imageEnabled: true,
        imageProtocol: 'openai',
        imageApi: 'https://img.test/v1',
        imageKey: 'sk-test',
        imageModel: 'gpt-image-1',
      },
      dataDir: dir,
      botName: '大肥鱼',
      now: () => now,
    });
    await world.start(makeHost());
    world.state.activity = null;

    // 1) 开启模块并调用 takeLifePhoto 显式传入 outfit
    const modDoc = { ...defaultLifeModuleDocument(), enabled: true };
    world.promptModules.saveModules({ document: modDoc, revision: null });

    const shot = await world.takeLifePhoto({
      title: '午后客厅',
      outfit: '米白针织衫、格纹半裙',
      cast: true,
      force: true,
    });
    assert.equal(shot.ok, true, shot.reason);
    assert.equal(world.state.currentOutfit?.hint, '米白针织衫、格纹半裙');
    assert.match(shot.photo?.outfit ?? '', /软糯米白绞花针织衫/);
    assert.match(shot.photo?.outfit ?? '', /格纹半裙/);

    // 2) 空闲期 life-public.json 顶层必须同步广播 outfit 与 outfitHint
    const pub = JSON.parse(readFileSync(join(dir, 'life-public.json'), 'utf8'));
    assert.equal(pub.activity, null);
    assert.equal(pub.outfitHint, '米白针织衫、格纹半裙');
    assert.equal(pub.outfit?.hint, '米白针织衫、格纹半裙');
    assert.equal(pub.outfit?.source, 'manual');
    assert.match(pub.outfit?.text ?? '', /软糯米白绞花针织衫/);

    // 3) 同一天再次预览（未传 outfit），模块与经典模式均应沿用当日穿搭
    const prevMod = await world.takeLifePhoto({ previewing: true, cast: true });
    assert.equal(prevMod.ok, true);
    assert.match(prevMod.preview.scene.outfit, /软糯米白绞花针织衫/);
    assert.match(prevMod.preview.prompt, /outfit: .*软糯米白绞花针织衫/);
    assert.match(prevMod.preview.prompt, /软糯米白绞花针织衫/);

    // 4) Center 编译直接消费 {{outfit}}
    const docCenter = validateRules({
      schemaVersion: 2,
      commonModules: [
        {
          id: 'outfitMod',
          name: '穿搭',
          category: 'variation',
          channel: 'positive',
          scope: 'character',
          mode: 'scene',
          enabled: true,
          priority: 0,
          prompt: 'Wear {{outfit}}.',
          candidates: [],
        },
      ],
      profiles: [
        {
          id: 'life-photo',
          target: { world: 'life', purpose: 'photo' },
          modules: [],
          modelOverrides: [],
          referencePolicy: { character: 'none', outfit: 'auto', scene: 'auto', props: 'auto', maxImages: 2 },
          requiredFeatures: [],
        },
      ],
    });
    const centerCompiled = compileImagePrompt({
      document: docCenter,
      world: 'life',
      purpose: 'photo',
      scene: { city: '兰州', place: '家里', outfit: prevMod.preview.scene.outfit, life: { room: '客厅', decor: '书桌' } },
      cast: true,
      moduleSeed: 's1',
    });
    assert.match(centerCompiled.positive, /Wear 米白针织衫（软糯米白绞花针织衫）＋格纹半裙\./);

    // 5) Journey 写来更新的当日 outfit -> Life 读到并优先采用
    now = new Date('2026-12-05T14:10:00+08:00');
    writeFileSync(join(dir, 'journey-public.json'), JSON.stringify({
      schema: 1,
      updatedAt: now.toISOString(),
      phase: 'home',
      city: { id: 'lanzhou', name: '兰州', timezone: 'Asia/Shanghai' },
      outfit: {
        hint: '藏蓝风衣配贝雷帽',
        text: '藏蓝风衣配贝雷帽',
        dateKey: '2026-12-05',
        updatedAt: '2026-12-05T06:08:00.000Z',
      },
    }));
    world.journey = readJourney(dir, now);
    const prevAfterJourney = await world.takeLifePhoto({ previewing: true, cast: true });
    assert.equal(prevAfterJourney.ok, true);
    assert.equal(prevAfterJourney.preview.scene.outfit, '藏蓝风衣配贝雷帽');
    assert.equal(existsSync(join(dir, 'life-state.json')), true);

    await world.stop?.();
  } finally {
    globalThis.fetch = realFetch;
    rmSync(dir, { recursive: true, force: true });
  }
});
