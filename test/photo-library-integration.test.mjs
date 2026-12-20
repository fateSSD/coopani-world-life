import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { LIFE_DEFAULTS } from '../src/config.ts';
import { ImageLibrary } from '../src/library.ts';
import { defaultLifeModuleDocument } from '../src/prompt-modules.ts';
import { LifeWorld } from '../src/world.ts';

const EXAMPLE = new URL('./fixtures/ipc1', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const REL = 'rel_00000000-0000-4000-8000-000000000001';
const DEGRADE_REASON = '参考图被后端拒绝，已降级为纯文本生图';
const TINY_PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

function seedCenter(dir) {
  mkdirSync(join(dir, 'journey-prompt-editor', 'v2', 'published'), { recursive: true });
  copyFileSync(join(EXAMPLE, 'active.json'), join(dir, 'journey-prompt-editor', 'v2', 'active.json'));
  copyFileSync(join(EXAMPLE, 'published', `${REL}.json`), join(dir, 'journey-prompt-editor', 'v2', 'published', `${REL}.json`));
}

function makeHost(warns = []) {
  return {
    broadcastState: () => {},
    pushEvent: async () => ({}),
    store: {},
    drainPendingEvents: async () => [],
    log: {
      trace() {}, debug() {}, info() {}, error() {},
      warn: (msg) => { warns.push(String(msg)); },
    },
  };
}

async function makeWorld(dir, extra = {}, host = makeHost()) {
  const now = new Date('2026-12-15T10:00:00+08:00');
  const w = new LifeWorld({
    cfg: { ...LIFE_DEFAULTS(), enabled: true, homeCity: '兰州', ...extra },
    dataDir: dir,
    botName: '大肥鱼',
    now: () => now,
  });
  await w.start(host);
  return w;
}

/** 给内置种子条目挂一张最小合法 PNG，使参考图装配链路产生真实 data URL。 */
function attachRef(world, category, id, bytes = 2048) {
  const dir = join(world.library.rootDir, category, id);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'ref.png'), Buffer.alloc(bytes, 7));
  const file = join(dir, 'entry.json');
  const raw = JSON.parse(readFileSync(file, 'utf8'));
  raw.images = ['ref.png'];
  writeFileSync(file, JSON.stringify(raw, null, 2));
}

function enableModules(world) {
  writeFileSync(
    join(world.opts.dataDir, 'life-prompt-modules.json'),
    JSON.stringify({ ...defaultLifeModuleDocument(), enabled: true }, null, 2),
    'utf8',
  );
  assert.equal(world.promptModules.loadSaved()?.enabled, true);
}

function refBytes(ref) {
  const comma = String(ref).indexOf(',');
  return Buffer.from(String(ref).slice(comma + 1), 'base64').length;
}

describe('单 12：生图提示词与素材库重新整合（判据 1-4）', () => {
  it('判据 1：allowModelManageMedia=false 下工具 ≤18、{{life.library}} 含条目名 ≤180 字，life_photo 只读可见四分类且不能写库', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'life-int-tools-'));
    try {
      const world = await makeWorld(dir, { allowModelManageMedia: false, dlcCompanionEnabled: false });
      const tools = world.tools();
      assert.ok(tools.length <= 18, `工具数 ${tools.length} 超过 18`);
      assert.equal(tools.some((t) => t.name === 'life_library'), false, '严控模式不得注册写库工具');
      assert.equal(tools.some((t) => t.name === 'life_prompt_modules'), false);
      assert.equal(tools.some((t) => t.name === 'life_workshop_catalog'), false);

      const summary = world.envPromptVars()['life.library'];
      assert.ok(summary.length <= 180, `life.library 超长：${summary.length}`);
      assert.match(summary, /人物\d+\[[^\]]*大肥鱼/);
      assert.match(summary, /服饰\d+\[[^\]]*居家服/);
      assert.match(summary, /场景\d+\[[^\]]*家里书桌旁/);
      assert.match(summary, /道具\d+\[[^\]]*手冲咖啡和书/);

      const photoTool = tools.find((t) => t.name === 'life_photo');
      assert.ok(photoTool.parameters.properties.action.enum.includes('list_library'));
      const before = world.library.list().map((e) => `${e.category}/${e.id}`).sort();
      const res = await photoTool.handler({ action: 'list_library' });
      for (const label of ['人物', '服饰', '场景', '道具']) {
        assert.ok(res.text.includes(`【${label}】`), `目录缺少分类 ${label}`);
      }
      assert.match(res.text, /大肥鱼/);
      assert.match(res.text, /别名：肥鱼、小鱼/);
      assert.match(res.text, /居家服/);
      assert.match(res.text, /别名：舒适居家服、浅色针织衫/);
      assert.match(res.text, /家里书桌旁/);
      assert.match(res.text, /手冲咖啡和书/);
      assert.match(res.text, /本目录只读/);
      assert.deepEqual(
        world.library.list().map((e) => `${e.category}/${e.id}`).sort(),
        before,
        'list_library 是只读动作，不得改动素材库',
      );
      await world.stop();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('判据 2：activeDoc.enabled=true 且三类图齐全时，collectLifeRefDataUrls 与 takeLifePhoto 均携带服饰/场景/道具且 2MiB+ 大图不因体积丢弃', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'life-int-refs-'));
    try {
      const world = await makeWorld(dir);
      enableModules(world);
      for (const [cat, id] of [
        ['characters', 'big-fish'],
        ['outfits', 'home-knit'],
        ['scenes', 'home-room'],
        ['props', 'coffee-book'],
      ]) attachRef(world, cat, id, 2 * 1024 * 1024 + 1024);

      const direct = world.collectLifeRefDataUrls({
        character: world.library.matchCharacter('大肥鱼'),
        castOn: true,
        sceneText: '客厅',
        propsText: '咖啡',
        outfitHint: '居家服',
      });
      assert.ok(direct.refLabels.some((l) => l.includes('服饰:居家服')), `缺服饰参考图：${direct.refLabels}`);
      assert.ok(direct.refLabels.some((l) => l.includes('场景:家里书桌旁')), `缺场景参考图：${direct.refLabels}`);
      assert.ok(direct.refLabels.some((l) => l.includes('道具:手冲咖啡和书')), `缺道具参考图：${direct.refLabels}`);
      assert.equal(direct.hasCharacterRef, true);
      const total = direct.refs.reduce((n, r) => n + refBytes(r), 0);
      assert.equal(direct.refs.length, 4, `4 张 2MiB+ 参考图应全部进入 refs：${direct.refLabels}`);
      assert.ok(total > 6 * 1024 * 1024, `参考图总字节 ${total} 应远超旧 1.5MiB 上限`);
      assert.deepEqual(direct.dropped, [], `不得因字节大小丢弃参考图：${direct.dropped}`);

      const shot = await world.takeLifePhoto({
        previewing: true,
        cast: true,
        subject: 'home',
        outfit: '居家服',
        scene: '客厅',
        props: '咖啡',
      });
      assert.equal(shot.ok, true, shot.reason);
      assert.ok(shot.preview.refs.some((l) => l.includes('服饰:居家服')), `预览缺服饰参考图：${shot.preview.refs}`);
      assert.ok(shot.preview.refs.some((l) => l.includes('场景:家里书桌旁')), `预览缺场景参考图：${shot.preview.refs}`);
      assert.ok(shot.preview.refs.some((l) => l.includes('道具:手冲咖啡和书')), `预览缺道具参考图：${shot.preview.refs}`);
      await world.stop();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('判据 3：composeVisualPrompt 输出命中角色 appearance、多角色按名匹配；不传 outfit/scene 默认命中 home-knit 与对应场景', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'life-int-visual-'));
    try {
      const world = await makeWorld(dir);
      world.library.upsert({
        category: 'characters', name: '小鲤', aliases: ['小鲤鱼'],
        appearance: '红色鱼尾的少女，扎双马尾',
      });
      world.library.upsert({
        category: 'characters', name: '大肥鱼', aliases: ['肥鱼'],
        appearance: '蓝白配色的二次元少女大肥鱼',
      });
      const named = world.library.composeVisualPrompt({ label: 'x', castOn: true, botName: '小鲤' });
      assert.match(named, /人物：小鲤（红色鱼尾的少女，扎双马尾）/);
      assert.doesNotMatch(named, /蓝白配色/);
      const deduped = world.library.composeVisualPrompt({ label: 'x', castOn: true, botName: '小鲤', facialReference: true });
      assert.doesNotMatch(deduped, /人物：/);

      // 默认回退词与内置种子 home-knit 已对齐；客厅关键词绕过「兰州 · 某街（做饭）· 高原净境」整串卡死。
      assert.equal(world.resolveOutfitHintWithSource(new Date('2026-12-15T10:00:00+08:00'), { useLiveActivity: false }).hint, '居家服');
      const scene = {
        city: '兰州', place: '兰州 · 东方红广场（做饭）· 高原净境', room: '客厅',
        activity: '', mood: '', date: '2026-12-15', time: '10:00', subject: 'home',
        outfit: '', decor: '', weather: '晴', season: '冬',
      };
      const ctx = world.resolvePhotoLibraryContext(new Date('2026-12-15T10:00:00+08:00'), {
        scene, castOn: true, useLiveActivity: false, shotDirection: '在客厅看书',
      });
      assert.match(ctx.libraryHint, /场景：家里书桌旁/);
      assert.match(ctx.libraryHint, /穿着：居家服（米白色宽松软糯针织开衫/);
      await world.stop();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('判据 4a：模块化/center 模式下隐藏经典 imageCast 不覆盖素材库外观；center 模板缺 reference.notes 给出 warning', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'life-int-legacy-'));
    try {
      // 先以用户内容录入主角，老档 imageCast 迁移不得覆盖用户素材库外观
      new ImageLibrary(dir).upsert({
        id: 'big-fish', category: 'characters', name: '大肥鱼', aliases: ['肥鱼', '小鱼'], tags: ['主角'],
        appearance: '蓝白配色的可爱二次元少女大肥鱼，眼神灵动，带着标志性鱼尾发饰',
      });
      const world = await makeWorld(dir, { imageCast: '邪恶女巫的暗红长袍，戴尖帽' });
      enableModules(world);
      const scene = {
        city: '兰州', place: '兰州', room: '客厅', activity: '', mood: '',
        date: '2026-12-15', time: '10:00', subject: 'home', outfit: '', decor: '', weather: '晴', season: '冬',
      };
      const ctx = world.resolvePhotoLibraryContext(new Date('2026-12-15T10:00:00+08:00'), {
        scene, castOn: true, useLiveActivity: false,
      });
      assert.match(ctx.libraryHint, /人物：大肥鱼（蓝白配色/);
      assert.doesNotMatch(ctx.libraryHint, /邪恶女巫/);
      await world.stop();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }

    const centerDir = mkdtempSync(join(tmpdir(), 'life-int-center-'));
    try {
      seedCenter(centerDir);
      const world = await makeWorld(centerDir, { imagePromptSource: 'center' });
      const shot = await world.takeLifePhoto({ previewing: true, cast: true });
      assert.equal(shot.ok, true, shot.reason);
      assert.ok(
        (shot.preview.warnings ?? []).some((w) => w.includes('素材库外观线索未进入提示词') && w.includes('reference.notes')),
        `center 缺 reference.notes 应有 warning：${JSON.stringify(shot.preview.warnings)}`,
      );
      await world.stop();
    } finally {
      rmSync(centerDir, { recursive: true, force: true });
    }
  });

  it('判据 4b：云端 400 拒参考图后降级留痕——promptMeta 显式标原因且写日志', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'life-int-degrade-'));
    const warns = [];
    const origFetch = globalThis.fetch;
    let calls = 0;
    try {
      const world = await makeWorld(dir, {
        imageEnabled: true,
        imageProtocol: 'openai',
        imagePreset: 'custom',
        imageApi: 'https://api.example.test/v1',
        imageModel: 'custom-model',
        imageKey: 'sk-test',
        imageSize: '1024x1024',
        imageCastChance: 1,
      }, makeHost(warns));
      for (const [cat, id] of [['characters', 'big-fish'], ['outfits', 'home-knit']]) attachRef(world, cat, id);

      globalThis.fetch = async () => {
        calls += 1;
        if (calls === 1) {
          return new Response(JSON.stringify({ error: { message: 'invalid image parameter: too many images' } }), {
            status: 400, headers: { 'content-type': 'application/json' },
          });
        }
        return new Response(JSON.stringify({ data: [{ b64_json: TINY_PNG }] }), {
          status: 200, headers: { 'content-type': 'application/json' },
        });
      };

      const res = await world.takeLifePhoto({ cast: true, title: '降级留痕测试', outfit: '居家服' });
      assert.equal(res.ok, true, res.reason);
      assert.ok(calls >= 2, '400 后应重试');
      assert.equal(res.photo.promptMeta.refsDropped, true);
      assert.equal(res.photo.promptMeta.degradeReason, DEGRADE_REASON);
      assert.ok(res.photo.promptMeta.warnings.includes(DEGRADE_REASON));
      assert.ok(warns.some((m) => m.includes(DEGRADE_REASON)), `日志缺少降级原因：${JSON.stringify(warns)}`);
      await world.stop();
    } finally {
      globalThis.fetch = origFetch;
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
