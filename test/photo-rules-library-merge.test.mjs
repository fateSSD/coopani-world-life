import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LIFE_DEFAULTS } from '../src/config.ts';
import { ImageLibrary } from '../src/library.ts';
import {
  compileLifePhotoPrompt, defaultLifeModuleDocument, LifePromptModuleService,
} from '../src/prompt-modules.ts';
import { LifeWorld } from '../src/world.ts';

const NOW = new Date('2026-12-18T10:00:00+08:00');
const SEED_APPEARANCE = '蓝白配色的可爱二次元少女大肥鱼，眼神灵动，带着标志性鱼尾发饰';
const LOCKED_IDS = ['identityCore', 'anatomyCore', 'characterRenderStyle'];
const EXAMPLE = new URL('./fixtures/ipc1', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const REL = 'rel_00000000-0000-4000-8000-000000000001';

function sha256(text) {
  return createHash('sha256').update(text).digest('hex');
}

function makeHost(warns = []) {
  return {
    log: {
      trace() {}, debug() {}, info() {}, error() {},
      warn: (msg) => { warns.push(String(msg)); },
    },
    pushEvent: async (e) => e,
    pushDeferred() {},
    store: {},
    drainPendingEvents: async () => [],
    broadcastState() {},
  };
}

function makeWorld(dir, extraCfg = {}) {
  return new LifeWorld({
    cfg: { ...LIFE_DEFAULTS(), enabled: true, homeCity: '兰州', weatherMode: 'builtin', ...extraCfg },
    dataDir: dir,
    botName: '大肥鱼',
    now: () => NOW,
  });
}

function identityModule(id, prompt, extra = {}) {
  return {
    id,
    name: extra.name ?? '自定义形象',
    category: 'identity',
    scope: 'character',
    mode: 'fixed',
    priority: 0,
    enabled: true,
    prompt,
    candidates: [],
    ...extra,
  };
}

function writePromptDoc(dir, extraModules = [], mutate = null) {
  const doc = defaultLifeModuleDocument();
  doc.enabled = true;
  if (extraModules.length) doc.modules.push(...extraModules);
  if (mutate) mutate(doc);
  writeFileSync(join(dir, 'life-prompt-modules.json'), JSON.stringify(doc, null, 2), 'utf8');
  return doc;
}

function readMarker(dir) {
  return JSON.parse(readFileSync(join(dir, 'life-identity-migration.json'), 'utf8'));
}

function charEntry(dir, id = 'big-fish') {
  const file = join(dir, 'image-library', 'characters', id, 'entry.json');
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;
}

function assertDefaultCores(doc) {
  const def = defaultLifeModuleDocument();
  for (const id of LOCKED_IDS) {
    const got = doc?.modules?.find((m) => m.id === id);
    const want = def.modules.find((m) => m.id === id);
    assert.ok(got, `缺少固定核心 ${id}`);
    assert.equal(got.prompt, want.prompt, `${id} 应恢复默认 prompt`);
    assert.equal(got.name, want.name, `${id} 应保留默认 name`);
    assert.equal(got.enabled, true, `${id} 应启用`);
    assert.equal(got.locked, true, `${id} 应保持 locked`);
  }
}

test('判据1夹具A：老档自定义 identity 迁到 seed 占位、清理提示词文档、标记幂等不重跑', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-mig-a-'));
  try {
    new ImageLibrary(dir); // 播撒 seed big-fish
    writePromptDoc(dir, [identityModule('my-look', '银发绿眼，常穿米色风衣')]);
    const w = makeWorld(dir);
    await w.start(makeHost([]));

    const fish = w.library.list('characters').find((e) => e.id === 'big-fish');
    assert.equal(fish?.appearance, '银发绿眼，常穿米色风衣');
    assert.equal(fish?.origin, 'migration');
    const marker = readMarker(dir);
    assert.equal(marker.version, 1);
    assert.equal(marker.status, 'migrated');
    assert.equal(marker.sourceText, '银发绿眼，常穿米色风衣');
    assert.equal(marker.sourceHash, sha256('银发绿眼，常穿米色风衣'));
    assert.equal(marker.targetEntryId, 'big-fish');
    assert.equal(marker.targetOriginBefore, 'seed');
    assert.equal(typeof marker.migratedAtMs, 'number');

    const saved = w.promptModules.loadSaved();
    assert.ok(saved);
    assert.equal(saved.modules.some((m) => m.id === 'my-look'), false, '非 builtin identity 应被清理');
    assertDefaultCores(saved);
    assert.equal(saved.modules.length, 20, '其余合法模块应保留');

    // 迁移后 saved document 能通过校验并保存
    const st = w.promptModules.loadState();
    assert.doesNotThrow(() => w.promptModules.saveModules({ document: st.document, revision: st.revision }));
    await w.stop();

    // 标记存在时重启不重跑、不覆盖用户后续修改
    w.library.upsert({
      id: 'big-fish', category: 'characters', name: '大肥鱼', aliases: ['肥鱼', '小鱼'], tags: ['主角'],
      appearance: '迁移后的新用户文案',
    });
    const markerBefore = readFileSync(join(dir, 'life-identity-migration.json'), 'utf8');
    const w2 = makeWorld(dir);
    await w2.start(makeHost([]));
    const fish2 = w2.library.list('characters').find((e) => e.id === 'big-fish');
    assert.equal(fish2?.appearance, '迁移后的新用户文案');
    assert.equal(fish2?.origin, 'user');
    assert.equal(readFileSync(join(dir, 'life-identity-migration.json'), 'utf8'), markerBefore);
    await w2.stop();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('判据1夹具B：user 非空 / user 空串 / 历史无 origin 非 seed / migration 均不覆盖并备份 sourceText', async () => {
  const variants = [
    {
      name: 'user 非空',
      setup(dir) {
        new ImageLibrary(dir).upsert({
          id: 'big-fish', category: 'characters', name: '大肥鱼', aliases: ['肥鱼', '小鱼'], tags: ['主角'],
          appearance: '用户自录形象',
        });
        return { appearance: '用户自录形象', origin: 'user', before: 'user' };
      },
    },
    {
      name: 'user 空串',
      setup(dir) {
        new ImageLibrary(dir).upsert({
          id: 'big-fish', category: 'characters', name: '大肥鱼', aliases: ['肥鱼', '小鱼'], tags: ['主角'],
          appearance: '',
        });
        return { appearance: '', origin: 'user', before: 'user' };
      },
    },
    {
      name: '历史无 origin 非 seed',
      setup(dir) {
        new ImageLibrary(dir);
        const file = join(dir, 'image-library', 'characters', 'big-fish', 'entry.json');
        const raw = JSON.parse(readFileSync(file, 'utf8'));
        delete raw.origin;
        raw.appearance = '历史用户自填形象';
        writeFileSync(file, JSON.stringify(raw, null, 2), 'utf8');
        return { appearance: '历史用户自填形象', origin: undefined, before: 'user' };
      },
    },
    {
      name: 'migration 既有',
      setup(dir) {
        new ImageLibrary(dir);
        const file = join(dir, 'image-library', 'characters', 'big-fish', 'entry.json');
        const raw = JSON.parse(readFileSync(file, 'utf8'));
        raw.appearance = '已有迁移文案';
        raw.origin = 'migration';
        writeFileSync(file, JSON.stringify(raw, null, 2), 'utf8');
        return { appearance: '已有迁移文案', origin: 'migration', before: 'migration' };
      },
    },
  ];

  for (const v of variants) {
    const dir = mkdtempSync(join(tmpdir(), 'life-mig-b-'));
    try {
      const expect = v.setup(dir);
      const source = `旧档身份备份-${v.name}`;
      writePromptDoc(dir, [identityModule('legacy-look', source)]);
      const w = makeWorld(dir);
      await w.start(makeHost([]));

      const fish = w.library.list('characters').find((e) => e.id === 'big-fish');
      assert.equal(fish?.appearance, expect.appearance, `${v.name}: 不得覆盖`);
      if (expect.origin === undefined) {
        assert.equal(charEntry(dir).origin, undefined, `${v.name}: 历史条目不应凭空写 origin`);
      } else {
        assert.equal(fish?.origin, expect.origin, `${v.name}: origin 应保持`);
      }
      const marker = readMarker(dir);
      assert.equal(marker.status, 'skipped_user_content', `${v.name}: 应记 skipped_user_content`);
      assert.equal(marker.sourceText, source, `${v.name}: 应完整备份 sourceText`);
      assert.equal(marker.sourceHash, sha256(source));
      assert.equal(marker.targetOriginBefore, expect.before);
      const saved = w.promptModules.loadSaved();
      assert.ok(saved);
      assert.equal(saved.modules.some((m) => m.id === 'legacy-look'), false, `${v.name}: 提示词文档仍应清理`);
      assertDefaultCores(saved);
      await w.stop();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

test('判据1夹具C：仅改 identityCore / 仅 cfg.imageCast 正确迁移；无来源（含草稿模板不扫）记 no_source', async () => {
  // C1 仅修改 identityCore
  {
    const dir = mkdtempSync(join(tmpdir(), 'life-mig-c1-'));
    try {
      new ImageLibrary(dir);
      writePromptDoc(dir, [], (doc) => {
        const core = doc.modules.find((m) => m.id === 'identityCore');
        core.prompt = '核心被用户改过的银发绿眼形象';
      });
      const w = makeWorld(dir);
      await w.start(makeHost([]));
      const fish = w.library.list('characters').find((e) => e.id === 'big-fish');
      assert.equal(fish?.appearance, '核心被用户改过的银发绿眼形象');
      assert.equal(fish?.origin, 'migration');
      const marker = readMarker(dir);
      assert.equal(marker.status, 'migrated');
      assert.equal(marker.sourceText, '核心被用户改过的银发绿眼形象');
      assert.equal(marker.targetOriginBefore, 'seed');
      const saved = w.promptModules.loadSaved();
      assertDefaultCores(saved);
      await w.stop();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  // C2 仅 cfg.imageCast；imageStyle / imageStyleCast 属画风不迁移
  {
    const dir = mkdtempSync(join(tmpdir(), 'life-mig-c2-'));
    try {
      new ImageLibrary(dir);
      const w = makeWorld(dir, {
        imageCast: '风衣与绿眼（cfg.imageCast）',
        imageStyle: '油画风格（不迁移）',
        imageStyleCast: '赛博画风（不迁移）',
      });
      await w.start(makeHost([]));
      const fish = w.library.list('characters').find((e) => e.id === 'big-fish');
      assert.equal(fish?.appearance, '风衣与绿眼（cfg.imageCast）');
      assert.equal(fish?.origin, 'migration');
      const marker = readMarker(dir);
      assert.equal(marker.status, 'migrated');
      assert.equal(marker.sourceText, '风衣与绿眼（cfg.imageCast）');
      assert.equal(marker.sourceHash, sha256('风衣与绿眼（cfg.imageCast）'));
      assert.equal(existsSync(join(dir, 'life-prompt-modules.json')), false, '无已保存文档不应凭空创建');
      await w.stop();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  // C3 无任何来源，且草稿/模板里的 identity 不扫描
  {
    const dir = mkdtempSync(join(tmpdir(), 'life-mig-c3-'));
    try {
      const lib = new ImageLibrary(dir);
      const base = defaultLifeModuleDocument();
      const draftDoc = { ...base, modules: [...base.modules, identityModule('draft-look', '草稿里的形象')] };
      writeFileSync(join(dir, 'life-prompt-module-draft.json'), JSON.stringify({ base: null, document: draftDoc }, null, 2), 'utf8');
      writeFileSync(join(dir, 'life-module-templates.json'), JSON.stringify({
        旧模板: { ...base, modules: [...base.modules, identityModule('tpl-look', '模板里的形象')] },
      }, null, 2), 'utf8');
      const w = makeWorld(dir, { imageCast: '', imageStyle: '油画（不迁移）', imageStyleCast: '赛博（不迁移）' });
      await w.start(makeHost([]));
      const fish = w.library.list('characters').find((e) => e.id === 'big-fish');
      assert.equal(fish?.appearance, SEED_APPEARANCE, '无来源不改素材库');
      assert.equal(fish?.origin, 'seed');
      const marker = readMarker(dir);
      assert.equal(marker.status, 'no_source');
      assert.equal(marker.sourceText, '');
      assert.equal(marker.sourceHash, sha256(''));
      assert.equal(lib.list('characters').length, 1);
      await w.stop();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

test('判据1夹具D：写失败不写标记且不改提示词文档/素材库，恢复可写后重启重试成功', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-mig-d-'));
  try {
    new ImageLibrary(dir);
    const entryFile = join(dir, 'image-library', 'characters', 'big-fish', 'entry.json');
    rmSync(entryFile, { force: true });
    mkdirSync(entryFile, { recursive: true });
    writeFileSync(join(entryFile, 'blocker.txt'), 'x', 'utf8');
    const source = '失败后重试的形象';
    writePromptDoc(dir, [identityModule('fail-look', source)]);
    const promptBefore = readFileSync(join(dir, 'life-prompt-modules.json'), 'utf8');

    const warns = [];
    const w = makeWorld(dir);
    await w.start(makeHost(warns));
    assert.equal(existsSync(join(dir, 'life-identity-migration.json')), false, '失败不得写标记');
    assert.equal(readFileSync(join(dir, 'life-prompt-modules.json'), 'utf8'), promptBefore, '失败不得改提示词文档');
    assert.equal(existsSync(join(entryFile, 'blocker.txt')), true, '素材库目标未被改写');
    assert.deepEqual(readdirSync(dir).filter((n) => n.includes('.tmp-')), [], '失败不得遗留 tmp');
    assert.ok(warns.some((m) => /身份迁移|identity/.test(m)), `失败应有 warn 日志：${JSON.stringify(warns)}`);
    await w.stop();

    // 恢复可写后重启重试成功
    rmSync(entryFile, { recursive: true, force: true });
    const w2 = makeWorld(dir);
    await w2.start(makeHost([]));
    const fish = w2.library.list('characters').find((e) => e.id === 'big-fish');
    assert.equal(fish?.appearance, source);
    assert.equal(fish?.origin, 'migration');
    const marker = readMarker(dir);
    assert.equal(marker.status, 'migrated');
    assert.equal(marker.sourceText, source);
    assert.equal(marker.targetEntryId, 'big-fish');
    assert.equal(marker.targetOriginBefore, 'none');
    const saved = w2.promptModules.loadSaved();
    assert.equal(saved.modules.some((m) => m.id === 'fail-look'), false);
    assertDefaultCores(saved);
    await w2.stop();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('判据1/2：编译强制三条固定核心默认规则、忽略手改/自定义 identity；saveModules 拒绝锁定改动', () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-locked-core-'));
  try {
    const svc = new LifePromptModuleService(dir);
    const def = defaultLifeModuleDocument();
    const hacked = structuredClone(def);
    hacked.enabled = true;
    const core = hacked.modules.find((m) => m.id === 'identityCore');
    core.prompt = 'HACKED_IDENTITY_CORE';
    core.enabled = false;
    hacked.modules.push(identityModule('rogue-identity', 'HACKED_ROGUE_IDENTITY'));

    const compiled = compileLifePhotoPrompt({
      document: hacked,
      scene: {
        city: '兰州', place: '阳台', weather: '晴', season: '春', activity: '喝茶', mood: '惬意',
        date: '2026-12-18', time: '10:00', subject: 'home', outfit: '', room: '客厅', decor: '书桌',
      },
      cast: true,
      facialReference: false,
      seed: 'locked-seed',
      legacy: { imageStyle: 'x' },
      libraryHint: '',
    });
    assert.equal(compiled.mode, 'modules');
    assert.ok(compiled.prompt.includes("Keep the companion character's core facial identity"));
    assert.ok(compiled.prompt.includes('Maintain coherent body proportions'));
    assert.ok(compiled.prompt.includes('one cohesive 2D anime illustration style'));
    assert.doesNotMatch(compiled.prompt, /HACKED_IDENTITY_CORE|HACKED_ROGUE_IDENTITY/);
    for (const id of LOCKED_IDS) assert.ok(compiled.used.includes(id), `used 应含 ${id}`);
    assert.equal(compiled.used.includes('rogue-identity'), false, '自定义 identity 不参与编译');

    const base = { ...def, enabled: true };
    const badDocs = [
      { ...base, modules: structuredClone(base.modules).map((m) => (m.id === 'identityCore' ? { ...m, prompt: 'X' } : m)) },
      { ...base, modules: structuredClone(base.modules).map((m) => (m.id === 'anatomyCore' ? { ...m, name: '改名' } : m)) },
      { ...base, modules: structuredClone(base.modules).map((m) => (m.id === 'characterRenderStyle' ? { ...m, enabled: false } : m)) },
      { ...base, modules: structuredClone(base.modules).filter((m) => m.id !== 'identityCore') },
    ];
    for (const doc of badDocs) {
      assert.throws(() => svc.saveModules({ document: doc, revision: null }), /固定核心规则不可修改/);
    }

    // 旧档无 locked 字段仍可读、可保存
    const oldDoc = { ...def, modules: def.modules.map(({ locked: _locked, ...rest }) => rest) };
    writeFileSync(join(dir, 'life-prompt-modules.json'), JSON.stringify(oldDoc, null, 2), 'utf8');
    const svc2 = new LifePromptModuleService(dir);
    const loaded = svc2.loadSaved();
    assert.ok(loaded, '旧档无 locked 应可读');
    assert.equal(loaded.modules.find((m) => m.id === 'identityCore')?.locked, true);
    const rev = svc2.readModules().revision;
    assert.doesNotThrow(() => svc2.saveModules({ document: loaded, revision: rev }));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('判据2：builtin / combined × 有人物+服饰 / 无人物 / excludeShoes 六组合编译矩阵', async () => {
  const CHAR_APPEARANCE = '银发绿眼，常穿米色风衣';
  const TOP_TEXT = '挺括纯棉白衬衫';
  const BOTTOM_TEXT = '及膝深蓝羊毛百褶裙';
  const OUTFIT_INPUT = '白衬衫配深蓝百褶裙，棕色乐福鞋';
  const scene = {
    city: '兰州', place: '阳台', weather: '晴', season: '春', activity: '喝茶', mood: '惬意',
    date: '2026-12-18', time: '10:00', subject: 'home', outfit: OUTFIT_INPUT, room: '客厅', decor: '书桌',
  };

  for (const strategy of ['modules', 'combined']) {
    const dir = mkdtempSync(join(tmpdir(), `life-matrix-${strategy}-`));
    try {
      const w = makeWorld(dir, { imageEnabled: true });
      await w.start(makeHost([]));
      w.library.upsert({
        id: 'big-fish', category: 'characters', name: '大肥鱼', aliases: ['肥鱼', '小鱼'], tags: ['主角'],
        appearance: CHAR_APPEARANCE,
      });
      w.library.upsert({ id: 'top-white', category: 'outfits', slot: 'top', name: '白衬衫', appearance: TOP_TEXT });
      w.library.upsert({ id: 'bottom-skirt', category: 'outfits', slot: 'bottom', name: '深蓝百褶裙', appearance: BOTTOM_TEXT });
      w.library.upsert({ id: 'shoes-loafer', category: 'outfits', slot: 'shoes', name: '棕色乐福鞋', appearance: '复古低跟棕皮乐福鞋' });

      const compile = (libraryHint, legacy) => compileLifePhotoPrompt({
        document: { ...defaultLifeModuleDocument(), enabled: true, strategy },
        scene,
        cast: true,
        facialReference: false,
        seed: `matrix-${strategy}`,
        legacy,
        libraryHint,
        shotDirection: 'warm afternoon',
      });

      // 1) 有人物 + 服饰
      {
        const ctx = w.resolvePhotoLibraryContext(NOW, {
          scene, castOn: true, explicitOutfit: OUTFIT_INPUT, useLiveActivity: false,
        });
        assert.match(ctx.libraryHint, new RegExp(`人物：大肥鱼（${CHAR_APPEARANCE}）`));
        assert.ok(ctx.libraryHint.includes(TOP_TEXT));
        assert.ok(ctx.libraryHint.includes(BOTTOM_TEXT));
        const legacy = strategy === 'combined'
          ? { imageStyle: 'soft watercolor', imageStyleCast: 'LEGACY_CAST_STYLE', imageCast: 'LEGACY_CAST_LOOK' }
          : { imageStyle: 'soft watercolor', imageStyleCast: 'LEGACY_STYLE_NOT_USED', imageCast: 'LEGACY_CAST_NOT_USED' };
        const out = compile(ctx.libraryHint, legacy);
        assert.equal(out.mode, 'modules');
        for (const frag of [
          "Keep the companion character's core facial identity",
          'Maintain coherent body proportions',
          'one cohesive 2D anime illustration style',
        ]) assert.ok(out.prompt.includes(frag), `${strategy} 有人物缺固定核心：${frag}`);
        assert.ok(out.prompt.includes(`人物：大肥鱼（${CHAR_APPEARANCE}）`), `${strategy} 缺人物行`);
        assert.ok(out.prompt.includes(TOP_TEXT), `${strategy} 缺上装`);
        assert.ok(out.prompt.includes(BOTTOM_TEXT), `${strategy} 缺下装`);
        if (strategy === 'combined') {
          assert.ok(out.prompt.includes('LEGACY_CAST_STYLE'));
          assert.ok(out.prompt.includes('LEGACY_CAST_LOOK'));
          assert.ok(out.prompt.includes('Visual reference notes:'));
        } else {
          assert.equal(out.prompt.includes('LEGACY_CAST_NOT_USED'), false, 'builtin 不得走 legacy.imageCast');
        }
      }

      // 2) excludeShoes:true 赠礼照配置
      {
        const sceneNoShoes = {
          ...scene,
          outfit: w.library.formatOutfitText(OUTFIT_INPUT, { excludeShoes: true }),
        };
        assert.equal(/鞋|乐福/i.test(sceneNoShoes.outfit), false);
        const ctx = w.resolvePhotoLibraryContext(NOW, {
          scene: sceneNoShoes, castOn: true, explicitOutfit: sceneNoShoes.outfit, useLiveActivity: false, excludeShoes: true,
        });
        assert.equal(/鞋|乐福|shoes|sneaker|loafer/i.test(ctx.libraryHint), false, `libraryHint 不得含鞋履：${ctx.libraryHint}`);
        assert.ok(ctx.libraryHint.includes(TOP_TEXT), 'excludeShoes 保留上装');
        assert.ok(ctx.libraryHint.includes(BOTTOM_TEXT), 'excludeShoes 保留下装');
        const legacy = strategy === 'combined'
          ? { imageStyle: 'soft watercolor', imageStyleCast: 'LEGACY_CAST_STYLE', imageCast: 'LEGACY_CAST_LOOK' }
          : {};
        const out = compileLifePhotoPrompt({
          document: { ...defaultLifeModuleDocument(), enabled: true, strategy },
          scene: sceneNoShoes,
          cast: true,
          facialReference: false,
          seed: `matrix-${strategy}`,
          legacy,
          libraryHint: ctx.libraryHint,
          shotDirection: 'warm afternoon',
        });
        assert.equal(/鞋|乐福|shoes|sneaker|loafer/i.test(out.prompt), false, `excludeShoes 输出不得含鞋履：${out.prompt}`);
        assert.ok(out.prompt.includes(TOP_TEXT));
        assert.ok(out.prompt.includes(BOTTOM_TEXT));
        for (const frag of [
          "Keep the companion character's core facial identity",
          'Maintain coherent body proportions',
          'one cohesive 2D anime illustration style',
        ]) assert.ok(out.prompt.includes(frag), `${strategy} excludeShoes 缺固定核心`);
      }

      // 3) 无素材库人物：仍含三条固定核心、不凭空注入人物外貌或 legacy 冒充人物
      {
        w.library.remove('characters', 'big-fish');
        const ctx = w.resolvePhotoLibraryContext(NOW, {
          scene, castOn: true, explicitOutfit: OUTFIT_INPUT, useLiveActivity: false,
        });
        assert.equal(ctx.libraryHint.includes('人物：'), false, '无人物不得凭空注入人物行');
        assert.equal(ctx.libraryHint.includes(CHAR_APPEARANCE), false, '无人物不得回填旧外貌');
        const legacy = strategy === 'combined'
          ? { imageStyle: 'soft watercolor', imageStyleCast: 'LEGACY_PLAIN_STYLE', imageCast: '' }
          : { imageStyle: 'soft watercolor', imageCast: 'LEGACY_CAST_NOT_USED', imageStyleCast: 'LEGACY_STYLE_NOT_USED' };
        const out = compile(ctx.libraryHint, legacy);
        assert.equal(out.prompt.includes('人物：'), false, `${strategy} 无人物不得含人物行`);
        assert.equal(out.prompt.includes(CHAR_APPEARANCE), false, `${strategy} 无人物不得含外貌`);
        assert.equal(out.prompt.includes('LEGACY_CAST_NOT_USED'), false);
        for (const frag of [
          "Keep the companion character's core facial identity",
          'Maintain coherent body proportions',
          'one cohesive 2D anime illustration style',
        ]) assert.ok(out.prompt.includes(frag), `${strategy} 无人物缺固定核心：${frag}`);
      }

      await w.stop();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

test('复验返修R2：cast:false 空镜 builtin/combined 不注入角色固定核心，cast:true 仍强制三条默认核心', async () => {
  const CHAR_APPEARANCE = '银发绿眼，常穿米色风衣';
  const scene = {
    city: '兰州', place: '阳台', weather: '晴', season: '春', activity: '喝茶', mood: '惬意',
    date: '2026-12-18', time: '10:00', subject: 'home', outfit: '白衬衫配深蓝百褶裙，棕色乐福鞋', room: '客厅', decor: '书桌',
  };
  const CORE_FRAGS = [
    "Keep the companion character's core facial identity",
    'Maintain coherent body proportions',
    'one cohesive 2D anime illustration style',
  ];
  for (const strategy of ['modules', 'combined']) {
    const dir = mkdtempSync(join(tmpdir(), `life-cast-false-${strategy}-`));
    try {
      const w = makeWorld(dir, { imageEnabled: true });
      await w.start(makeHost([]));
      w.library.upsert({
        id: 'big-fish', category: 'characters', name: '大肥鱼', aliases: ['肥鱼', '小鱼'], tags: ['主角'],
        appearance: CHAR_APPEARANCE,
      });
      w.library.upsert({ id: 'top-white', category: 'outfits', slot: 'top', name: '白衬衫', appearance: '挺括纯棉白衬衫' });

      const ctx = w.resolvePhotoLibraryContext(NOW, {
        scene, castOn: false, explicitOutfit: scene.outfit, useLiveActivity: false,
      });
      assert.equal(ctx.libraryHint.includes('人物：'), false, `${strategy} 空镜 libraryHint 不得含人物行`);
      assert.equal(ctx.libraryHint.includes(CHAR_APPEARANCE), false, `${strategy} 空镜 libraryHint 不得含人物外貌`);
      assert.equal(ctx.libraryHint.includes('穿着：'), false, `${strategy} 空镜 libraryHint 不得含穿着行`);
      const legacy = strategy === 'combined'
        ? { imageStyle: 'soft watercolor', imageStyleCast: 'LEGACY_STYLE_CAST_NOT_USED', imageCast: 'LEGACY_CAST_NOT_USED' }
        : { imageStyle: 'soft watercolor', imageCast: 'LEGACY_CAST_NOT_USED', imageStyleCast: 'LEGACY_STYLE_CAST_NOT_USED' };
      const out = compileLifePhotoPrompt({
        document: { ...defaultLifeModuleDocument(), enabled: true, strategy },
        scene,
        cast: false,
        facialReference: false,
        seed: `cast-false-${strategy}`,
        legacy,
        libraryHint: ctx.libraryHint,
        shotDirection: 'quiet balcony still life',
      });
      assert.equal(out.mode, 'modules');
      for (const id of LOCKED_IDS) {
        assert.equal(out.used.includes(id), false, `${strategy} cast:false used 不应含 ${id}：${out.used.join(',')}`);
      }
      for (const frag of CORE_FRAGS) {
        assert.equal(out.prompt.includes(frag), false, `${strategy} cast:false 不得含角色核心：${frag}`);
      }
      assert.equal(out.prompt.includes('The main character appears naturally'), false);
      assert.equal(out.prompt.includes('人物：'), false);
      assert.equal(out.prompt.includes(CHAR_APPEARANCE), false);
      assert.equal(out.prompt.includes('LEGACY_CAST_NOT_USED'), false);
      assert.equal(out.prompt.includes('LEGACY_STYLE_CAST_NOT_USED'), false);
      assert.ok(out.prompt.includes('Frame the slice-of-life environment without the main character or featured portrait subject.'));

      // cast:true 仍含三条固定核心
      const castCtx = w.resolvePhotoLibraryContext(NOW, {
        scene, castOn: true, explicitOutfit: scene.outfit, useLiveActivity: false,
      });
      const castOut = compileLifePhotoPrompt({
        document: { ...defaultLifeModuleDocument(), enabled: true, strategy },
        scene,
        cast: true,
        facialReference: false,
        seed: `cast-true-${strategy}`,
        legacy,
        libraryHint: castCtx.libraryHint,
      });
      for (const id of LOCKED_IDS) assert.ok(castOut.used.includes(id), `${strategy} cast:true 应含 ${id}`);
      for (const frag of CORE_FRAGS) assert.ok(castOut.prompt.includes(frag), `${strategy} cast:true 应含固定核心：${frag}`);

      // 手改文档强制默认三条（cast:true）/ 空镜不注入（cast:false）不回归
      const hacked = defaultLifeModuleDocument();
      hacked.enabled = true;
      hacked.strategy = strategy;
      const core = hacked.modules.find((m) => m.id === 'identityCore');
      core.prompt = 'HACKED_CAST_FALSE_CORE';
      core.enabled = false;
      hacked.modules.push(identityModule('rogue-identity', 'HACKED_ROGUE_CAST_FALSE'));
      const hackedCast = compileLifePhotoPrompt({
        document: hacked, scene, cast: true, facialReference: false, seed: `hacked-true-${strategy}`,
        legacy, libraryHint: '',
      });
      for (const id of LOCKED_IDS) assert.ok(hackedCast.used.includes(id), `${strategy} 手改文档 cast:true 仍应含 ${id}`);
      for (const frag of CORE_FRAGS) assert.ok(hackedCast.prompt.includes(frag), `${strategy} 手改文档 cast:true 应强制默认核心`);
      assert.doesNotMatch(hackedCast.prompt, /HACKED_CAST_FALSE_CORE|HACKED_ROGUE_CAST_FALSE/);
      const hackedEmpty = compileLifePhotoPrompt({
        document: hacked, scene, cast: false, facialReference: false, seed: `hacked-false-${strategy}`,
        legacy, libraryHint: '',
      });
      for (const id of LOCKED_IDS) assert.equal(hackedEmpty.used.includes(id), false, `${strategy} 手改文档 cast:false 不得含 ${id}`);
      for (const frag of CORE_FRAGS) assert.equal(hackedEmpty.prompt.includes(frag), false, `${strategy} 手改文档 cast:false 不得含默认核心`);
      assert.doesNotMatch(hackedEmpty.prompt, /HACKED_CAST_FALSE_CORE|HACKED_ROGUE_CAST_FALSE/);

      await w.stop();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

test('复验返修R1：旧素材库入口指引清理，list_library 回执/工具/变量/describe 指向新 3 胶囊口径', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-r1-copy-'));
  try {
    const w = makeWorld(dir, { imageEnabled: true, allowModelManageMedia: true });
    await w.start(makeHost([]));
    const photoTool = w.tools().find((t) => t.name === 'life_photo');
    const libTool = w.tools().find((t) => t.name === 'life_library');
    assert.ok(photoTool && libTool);
    const res = await photoTool.handler({ action: 'list_library' });
    assert.ok(res.text.includes('本目录只读'));
    assert.ok(res.text.includes('扩展 → 生图与素材 → 🎨 换装间与提示词'), `list_library 回执应指向新胶囊：${res.text.split('\n').pop()}`);
    assert.ok(res.text.includes('换装间与提示词 → 整理'));
    for (const old of ['四分类素材库', '四分类参考素材库', '🧩 提示词规则']) {
      assert.equal(res.text.includes(old), false, `list_library 回执不得残留旧入口：${old}`);
    }
    assert.equal(/四分类/.test(libTool.description), false, `life_library 工具描述不得含旧名：${libTool.description}`);
    assert.ok(libTool.description.includes('形象衣柜素材库'), `life_library 描述应采用新口径：${libTool.description}`);
    const desc = JSON.parse(readFileSync(new URL('../describe.json', import.meta.url), 'utf8'));
    const descLib = desc.tools.find((t) => t.name === 'life_library');
    assert.equal(descLib.description, libTool.description, 'describe.json life_library description 须与源码同步');
    assert.equal(/四分类/.test(descLib.summary.zh), false, `describe.json life_library 摘要不得含旧名：${descLib.summary.zh}`);
    assert.ok(descLib.summary.zh.includes('形象衣柜'), `describe.json 摘要应采用新口径：${descLib.summary.zh}`);
    assert.equal(/4-category/i.test(descLib.summary.en), false, `describe.json en summary 不得沿用旧口径：${descLib.summary.en}`);
    const varDesc = w.webUi().promptDocs.flatMap((p) => p.vars || []).find((v) => v.name === 'life.library');
    assert.ok(varDesc, '缺少 life.library 变量描述');
    assert.equal(/四分类/.test(varDesc.description), false, `life.library 变量描述不得含旧名：${varDesc.description}`);
    assert.ok(varDesc.description.includes('形象衣柜'), `life.library 变量描述应采用新口径：${varDesc.description}`);

    const activeTexts = [
      ['src/world.ts', new URL('../src/world.ts', import.meta.url)],
      ['src/config.ts', new URL('../src/config.ts', import.meta.url)],
      ['src/library.ts', new URL('../src/library.ts', import.meta.url)],
      ['src/prompt-modules.ts', new URL('../src/prompt-modules.ts', import.meta.url)],
      ['describe.json', new URL('../describe.json', import.meta.url)],
      ['ENV_PROMPT.md', new URL('../ENV_PROMPT.md', import.meta.url)],
      ['web/panel-3.17.1-cdcaefce3fb7.js', new URL('../web/panel-3.17.1-cdcaefce3fb7.js', import.meta.url)],
    ].map(([label, url]) => [label, readFileSync(url, 'utf8')]);
    for (const [label, text] of activeTexts) {
      assert.equal(text.includes('四分类'), false, `${label} 仍残留旧口径「四分类」`);
      assert.equal(text.includes('「素材库与留影」'), false, `${label} 仍残留旧入口「素材库与留影」`);
      assert.equal(text.includes('🧩 提示词规则'), false, `${label} 仍残留旧入口「🧩 提示词规则」`);
      assert.equal(text.includes('🗂️ 四分类素材库'), false, `${label} 仍残留旧入口「🗂️ 四分类素材库」`);
    }
    const panelText = activeTexts.find(([label]) => label === 'web/panel-3.17.1-cdcaefce3fb7.js')[1];
    assert.equal(panelText.includes('「扩展 → 生图与素材」将照片'), false, '照片墙引导应指向具体相册胶囊');
    assert.ok(panelText.includes('扩展 → 📷 生图与素材 → 🖼️ 相册与拍照'), '相册/拍照引导应采用新 3 胶囊口径');
    await w.stop();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

function makeNode(tag) {
  const attrs = {};
  const node = {
    tagName: String(tag).toUpperCase(),
    attrs,
    children: [],
    style: {},
    className: '',
    id: '',
    hidden: false,
    disabled: false,
    value: '',
    checked: false,
    type: '',
    placeholder: '',
    src: '',
    alt: '',
    title: '',
    min: '',
    max: '',
    listeners: {},
    _text: '',
    append(...items) {
      for (const it of items) {
        if (typeof it === 'string') {
          this.children.push({ tagName: '#text', children: [], textContent: it });
        } else if (it) {
          this.children.push(it);
        }
      }
    },
    prepend(...items) {
      for (const it of [...items].reverse()) {
        if (typeof it === 'string') this.children.unshift({ tagName: '#text', children: [], textContent: it });
        else if (it) this.children.unshift(it);
      }
    },
    addEventListener(ev, fn) { (this.listeners[ev] ||= []).push(fn); },
    click() { for (const fn of (this.listeners.click || [])) fn(); },
    setAttribute(k, v) { attrs[k] = String(v); },
    getAttribute(k) { return attrs[k] ?? null; },
    get innerHTML() { return ''; },
    set innerHTML(v) { if (!v) this.children = []; this._text = ''; },
    get textContent() {
      if (this.tagName === '#text') return this._text ?? '';
      const own = this._text || '';
      return own + this.children.map((c) => c.textContent || '').join('');
    },
    set textContent(v) { this.children = []; this._text = String(v ?? ''); },
  };
  return node;
}

function makeDom() {
  const doc = {
    head: makeNode('head'),
    body: makeNode('body'),
    createElement: makeNode,
    createTextNode(txt) { return { tagName: '#text', children: [], textContent: String(txt ?? '') }; },
    getElementById: () => null,
  };
  return doc;
}

function walk(root, pred, out = []) {
  if (!root) return out;
  if (pred(root)) out.push(root);
  for (const c of (root.children || [])) walk(c, pred, out);
  return out;
}

function seedCenter(dir) {
  mkdirSync(join(dir, 'journey-prompt-editor', 'v2', 'published'), { recursive: true });
  copyFileSync(join(EXAMPLE, 'active.json'), join(dir, 'journey-prompt-editor', 'v2', 'active.json'));
  copyFileSync(join(EXAMPLE, 'published', `${REL}.json`), join(dir, 'journey-prompt-editor', 'v2', 'published', `${REL}.json`));
}

test('判据3：无头 DOM 3 胶囊契约、旧值归一化、固定核心只读、center 锁定与只读预览导出、素材库可用', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-merge-dom-'));
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  try {
    seedCenter(dir);
    const w = makeWorld(dir, { imagePromptSource: 'center', imageEnabled: true });
    await w.start(makeHost([]));
    const doc = makeDom();
    globalThis.document = doc;
    globalThis.window = { document: doc };
    const mod = await import(`../web/panel-3.17.1-cdcaefce3fb7.js?merge=${Date.now()}`);
    const panels = mod.default.panels;

    for (const legacyTab of ['refs', 'rules']) {
      const root = makeNode('div');
      await panels.extensions.mount({
        root,
        language: 'zh',
        initialSubTab: legacyTab,
        invoke: (m, a) => w.panelInvoke('extensions', m, a),
        timeout: () => 0,
      });
      const txt = root.textContent;
      const tabsWrap = walk(root, (n) => n.attrs && n.attrs['data-lib-tabs'] === '1')[0];
      assert.ok(tabsWrap, `${legacyTab}: 缺少 data-lib-tabs`);
      const tabBtns = walk(tabsWrap, (n) => n.tagName === 'BUTTON' && n.attrs && n.attrs['data-sub-tab'] !== undefined);
      assert.deepEqual(tabBtns.map((b) => b.attrs['data-sub-tab']), ['settings', 'library_rules', 'album']);
      assert.deepEqual(tabBtns.map((b) => b.textContent), ['⚙️ 生图设置', '🎨 换装间与提示词', '🖼️ 相册与拍照']);
      const active = tabBtns.filter((b) => b.attrs['data-on'] === '1');
      assert.equal(active.length, 1, `${legacyTab}: 应恰有 1 个激活胶囊`);
      assert.equal(active[0].attrs['data-sub-tab'], 'library_rules', `${legacyTab}: 旧 initialSubTab 应归一化到 library_rules`);
      assert.ok(!txt.includes('🧩 提示词规则'), '页面不得出现旧「提示词规则」入口');
      assert.ok(!txt.includes('🗂️ 四分类素材库'), '页面不得出现旧「四分类素材库」入口');
      assert.ok(!txt.includes('从环游世界导入身份模块'), '页面不得出现导入身份模块入口');
      const refsSec = walk(root, (n) => n.attrs && n.attrs['data-lib-refs-sec'] === '1')[0];
      const rulesSec = walk(root, (n) => n.attrs && n.attrs['data-lib-rules-sec'] === '1')[0];
      assert.ok(refsSec && rulesSec, 'library_rules 应含上下两区');
      assert.equal(refsSec.hidden, false);
      assert.equal(rulesSec.hidden, false);
      assert.ok(txt.includes('场景与画风提示词规则 + 提示词中心'));
      const lockedCards = walk(root, (n) => n.attrs && n.attrs['data-locked-core'] !== undefined);
      assert.deepEqual(lockedCards.map((n) => n.attrs['data-locked-core']).sort(), ['anatomyCore', 'characterRenderStyle', 'identityCore']);
      for (const card of lockedCards) {
        assert.equal(walk(card, (n) => ['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON'].includes(n.tagName)).length, 0, '固定核心卡不得含编辑/删除/禁用控件');
        assert.ok(card.textContent.includes('固定核心'));
      }
      assert.equal(walk(root, (n) => n.tagName === 'BUTTON' && /核心身份|新增.*身份|删除.*身份|禁用.*身份/.test(n.textContent)).length, 0, '不得提供身份模块手工编辑/新增入口');
      const ipcCard = walk(root, (n) => n.attrs && n.attrs['data-ipc-card'] === '1')[0];
      assert.ok(ipcCard, '缺少 data-ipc-card');
      const banner = walk(ipcCard, (n) => n.attrs && n.attrs['data-ipc-lock-banner'] === '1')[0];
      assert.ok(banner && banner.hidden === false, 'center 锁定横幅应可见');
      assert.match(banner.textContent, /外部「生图提示词中心」/);
      const saveModBtn = walk(root, (n) => n.tagName === 'BUTTON' && n.textContent === '保存提示词模块')[0];
      assert.ok(saveModBtn && saveModBtn.disabled === true, 'center 模式保存提示词模块应禁用');
      const previewBtn = walk(root, (n) => n.attrs && n.attrs['data-ipc-preview-btn'] === '1')[0];
      assert.ok(previewBtn && /只读预览中心提示词/.test(previewBtn.textContent));
      const exportBtn = walk(root, (n) => n.attrs && n.attrs['data-ipc-export-btn'] === '1')[0];
      assert.ok(exportBtn && /导出旧版提示词 JSON/.test(exportBtn.textContent));
      const copyBtn = walk(root, (n) => n.attrs && n.attrs['data-ipc-copy-btn'] === '1')[0];
      assert.ok(copyBtn && /复制导出 JSON/.test(copyBtn.textContent));

      if (legacyTab === 'refs') {
        // 上半区素材库可用：分类/编辑/新增入口存在且切换分类生效
        assert.equal(walk(refsSec, (n) => n.attrs && n.attrs['data-lib-cat'] !== undefined).length, 4);
        assert.ok(refsSec.textContent.includes('新增参考素材'));
        assert.ok(walk(refsSec, (n) => n.tagName === 'BUTTON' && n.textContent === '保存素材').length >= 1);
        assert.ok(walk(refsSec, (n) => n.tagName === 'BUTTON' && n.textContent === '编辑').length >= 1);
        const outfitsBtn = walk(refsSec, (n) => n.attrs && n.attrs['data-lib-cat'] === 'outfits')[0];
        outfitsBtn.click();
        assert.equal(walk(refsSec, (n) => n.attrs && n.attrs['data-lib-cat'] === 'outfits' && n.attrs['data-on'] === '1').length, 1, '素材库分类切换应生效');
        // center 只读预览与导出
        previewBtn.click();
        await new Promise((r) => setTimeout(r, 30));
        assert.match(root.textContent, /Room:/, '只读预览应输出中心发布内容');
        exportBtn.click();
        await new Promise((r) => setTimeout(r, 30));
        assert.match(root.textContent, /"world"\s*:\s*"life"|sourceHash/, '导出应产出旧版 JSON');
      }
    }
    await w.stop();
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
    rmSync(dir, { recursive: true, force: true });
  }
});
