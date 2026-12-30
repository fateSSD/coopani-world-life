import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { LIFE_DEFAULTS } from '../src/config.ts';
import { LifeWorld } from '../src/world.ts';
import { prepareComfyPayload, probeComfyNegativeNode, shootLifePhotoCloud } from '../src/photo-gen.ts';
import { LifePhotoBook } from '../src/photo-book.ts';
import { compileImagePrompt } from '../src/image-prompt-center/runtime/compile.mjs';

const EXAMPLE = new URL('./fixtures/ipc1', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const REL = 'rel_00000000-0000-4000-8000-000000000001';

function seedCenter(dir) {
  mkdirSync(join(dir, 'journey-prompt-editor', 'v2', 'published'), { recursive: true });
  copyFileSync(join(EXAMPLE, 'active.json'), join(dir, 'journey-prompt-editor', 'v2', 'active.json'));
  copyFileSync(join(EXAMPLE, 'published', `${REL}.json`), join(dir, 'journey-prompt-editor', 'v2', 'published', `${REL}.json`));
}

function makeHost() {
  return {
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    pushEvent: async (e) => e,
    store: {},
    drainPendingEvents: async () => [],
  };
}

async function makeWorld(dir, extra = {}) {
  const now = new Date('2026-12-05T14:00:00+08:00');
  const world = new LifeWorld({
    cfg: { ...LIFE_DEFAULTS(), enabled: true, homeCity: '兰州', ...extra },
    dataDir: dir,
    botName: '大肥鱼',
    now: () => now,
  });
  await world.start(makeHost());
  return world;
}

test('1. 默认 builtin：不读中心，模块保存照常', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-ipc-builtin-'));
  try {
    seedCenter(dir);
    const w = await makeWorld(dir);
    const cap = await w.panelInvoke('extensions', 'imagePromptCapabilities');
    assert.equal(cap.mode, 'builtin');
    assert.equal(cap.status, 'builtin');
    const shot = await w.takeLifePhoto({ previewing: true, cast: true });
    assert.equal(shot.ok, true);
    assert.notEqual(shot.preview.mode, 'center');
    await w.stop();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('2. center：能力发现、只读预览、版本回执与负向', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-ipc-center-'));
  try {
    seedCenter(dir);
    const w = await makeWorld(dir, { imagePromptSource: 'center' });
    const cap = await w.panelInvoke('extensions', 'imagePromptCapabilities');
    assert.equal(cap.status, 'current');
    assert.equal(cap.activeRevision, REL);
    assert.equal(cap.rpc.testGenerate, false);
    assert.equal(cap.coverage.cover, 'unavailable');

    const prev = await w.panelInvoke('extensions', 'imagePromptPreview', [{ cast: true }]);
    assert.equal(prev.ok, true);
    assert.match(prev.positive, /Room:/);
    assert.equal(prev.negative, 'Avoid blur.');
    assert.equal(prev.negativeAction, 'unsupported'); // 云端不发负向字段
    assert.equal(prev.source, 'center');
    assert.equal(prev.revision, REL);
    assert.equal(prev.previewToken, null);

    const shot = await w.takeLifePhoto({ previewing: true, cast: true });
    assert.equal(shot.preview.mode, 'center');
    assert.equal(shot.preview.revision, REL);
    assert.match(shot.preview.prompt, /Room:/);
    await w.stop();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('3. 发布损坏 -> 只用 LKG，并明确 cached；无 LKG 时收费前失败', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-ipc-lkg-'));
  try {
    seedCenter(dir);
    const w = await makeWorld(dir, { imagePromptSource: 'center' });
    // 先成功编译一次，写入 LKG
    assert.equal((await w.takeLifePhoto({ previewing: true, cast: true })).ok, true);
    writeFileSync(join(dir, 'journey-prompt-editor', 'v2', 'active.json'), '{"protocol":"broken"}', 'utf8');
    const prev = await w.panelInvoke('extensions', 'imagePromptPreview', [{ cast: true }]);
    assert.equal(prev.ok, true);
    assert.equal(prev.source, 'cached');
    assert.equal(prev.revision, REL);
    assert.ok(prev.warnings.length > 0);
    const cap = await w.panelInvoke('extensions', 'imagePromptCapabilities');
    assert.equal(cap.status, 'cached');
    assert.equal(cap.lastGoodRevision, REL);
    await w.stop();

    // 换一个干净目录：没有发布、没有 LKG -> 必须在调用图片接口前失败
    const dir2 = mkdtempSync(join(tmpdir(), 'life-ipc-blocked-'));
    try {
      const w2 = await makeWorld(dir2, { imagePromptSource: 'center' });
      const shot = await w2.takeLifePhoto({ previewing: false, force: true, cast: true });
      assert.equal(shot.ok, false);
      assert.match(shot.reason, /NO_PUBLISHED_RULES|还没有发布规则/);
      const cap2 = await w2.panelInvoke('extensions', 'imagePromptCapabilities');
      assert.equal(cap2.status, 'blocked');
      await w2.stop();
    } finally {
      rmSync(dir2, { recursive: true, force: true });
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('4. center 模式服务端拦截本地提示词写通道', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-ipc-gate-'));
  try {
    seedCenter(dir);
    const w = await makeWorld(dir, { imagePromptSource: 'center', allowModelManageMedia: true });
    for (const [method, args] of [
      ['moduleSave', [{ document: {}, revision: null }]],
      ['moduleDiscardPending', [{}]],
      ['moduleTemplate', [{ name: 'x' }]],
      ['modulePreview', [{}]],
      ['moduleTest', [{}]],
    ]) {
      const res = await w.panelInvoke('extensions', method, args);
      assert.equal(res.ok, false, method);
      assert.equal(res.code, 'PROMPT_MANAGED_EXTERNALLY', method);
    }
    const stage = await w.tools().find((t) => t.name === 'life_prompt_modules').handler({ action: 'stage', changes: [] });
    assert.match(stage.text, /外部.*中心/);
    await w.stop();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('5. 导出只给提示词白名单，不夹带密钥/工作流', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-ipc-export-'));
  try {
    seedCenter(dir);
    const w = await makeWorld(dir, { imagePromptSource: 'center', imageKey: 'secret-key', imageWorkflow: '{"1":{}}' });
    const exp = await w.panelInvoke('extensions', 'imagePromptExportLegacy');
    assert.equal(exp.world, 'life');
    assert.ok(exp.sourceHash);
    const text = JSON.stringify(exp);
    assert.doesNotMatch(text, /secret-key/);
    assert.doesNotMatch(text, /imageWorkflow/);
    assert.ok(exp.warnings.length > 0);
    await w.stop();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('6. ComfyUI 负向：替换 / 清空 / 无节点明确报错 / builtin 不传', () => {
  const wf = {
    1: { class_type: 'CLIPTextEncode', inputs: { text: 'old pos' } },
    2: { class_type: 'CLIPTextEncode', inputs: { text: 'old neg' } },
    3: { class_type: 'KSampler', inputs: { positive: ['1', 0], negative: ['2', 0], seed: 1 } },
  };
  const replace = prepareComfyPayload({ api: 'http://x', workflow: JSON.stringify(wf), prompt: 'P', negative: 'N' });
  assert.equal(replace['1'].inputs.text, 'P');
  assert.equal(replace['2'].inputs.text, 'N');
  const clear = prepareComfyPayload({ api: 'http://x', workflow: JSON.stringify(wf), prompt: 'P', negative: '' });
  assert.equal(clear['2'].inputs.text, '');
  const builtin = prepareComfyPayload({ api: 'http://x', workflow: JSON.stringify(wf), prompt: 'P' });
  assert.equal(builtin['2'].inputs.text, 'old neg');
  const noNode = { 1: { class_type: 'CLIPTextEncode', inputs: { text: 'p' } } };
  assert.throws(
    () => prepareComfyPayload({ api: 'http://x', workflow: JSON.stringify(noNode), prompt: 'P', negative: 'N' }),
    /负向提示词节点/,
  );
  assert.doesNotThrow(() => prepareComfyPayload({ api: 'http://x', workflow: JSON.stringify(noNode), prompt: 'P', negative: '' }));
});

test('7. promptMeta 落盘后重载不丢字段', () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-ipc-meta-'));
  try {
    const book = new LifePhotoBook(dir);
    book.add({
      id: 'p-1', handle: 'life:p-1', takenAt: '2026-12-05T14:00:00.000Z', dateKey: '2026-12-05',
      city: '兰州', place: '客厅', subject: 'daily', title: 't', caption: 'c', storyText: 's',
      prompt: 'P', model: 'm', refs: [], file: 'a.png', mime: 'image/png', pinnedToWall: false, auto: false,
      promptMeta: {
        protocolVersion: 1, revision: REL, releaseHash: 'a'.repeat(64), engineId: 'ipc-template/1',
        mode: 'center', source: 'center', sceneSnapshot: { place: 'x', life: { room: 'r' } },
        moduleSeed: 'seed', usedModuleIds: ['a', 'b'], positive: 'P', negative: 'N',
        negativeAction: 'replace', referenceIds: ['角色:她'], referenceHashes: ['h1'],
        backendFingerprint: 'fp', warnings: ['w'],
      },
    });
    const got = new LifePhotoBook(dir).list()[0];
    assert.equal(got.promptMeta.revision, REL);
    assert.equal(got.promptMeta.sceneSnapshot.life.room, 'r');
    assert.deepEqual(got.promptMeta.usedModuleIds, ['a', 'b']);
    assert.equal(got.promptMeta.negativeAction, 'replace');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('8. draftDocument 预览、builtin 切换前预览不落 LKG 与协议/用途校验', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-ipc-draft-'));
  try {
    seedCenter(dir);
    const w = await makeWorld(dir, { imagePromptSource: 'builtin' });
    const pre = await w.panelInvoke('extensions', 'imagePromptPreview', [{ cast: true }]);
    assert.equal(pre.ok, true);
    assert.equal(pre.revision, REL);
    assert.equal(pre.previewToken, null);
    assert.equal((await w.panelInvoke('extensions', 'imagePromptCapabilities')).status, 'builtin');

    const badProto = await w.panelInvoke('extensions', 'imagePromptPreview', [{ protocolVersion: 2 }]);
    assert.equal(badProto.ok, false);
    assert.equal(badProto.error.code, 'UNSUPPORTED_PROTOCOL');

    const badPurpose = await w.panelInvoke('extensions', 'imagePromptPreview', [{ purpose: 'cover' }]);
    assert.equal(badPurpose.ok, false);
    assert.equal(badPurpose.error.code, 'PROFILE_NOT_FOUND');

    const draftDoc = JSON.parse(readFileSync(join(EXAMPLE, 'published', `${REL}.json`), 'utf8')).document;
    const draftPrev = await w.panelInvoke('extensions', 'imagePromptPreview', [{ cast: true, draftDocument: draftDoc }]);
    assert.equal(draftPrev.ok, true);
    assert.equal(draftPrev.source, 'draft');
    assert.equal(draftPrev.revision, null);
    assert.equal(draftPrev.previewToken, null);
    assert.match(draftPrev.positive, /Room:/);
    await w.stop();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('9. 动态 coverage、后端能力上限（qwen/useRefs）与 ComfyUI 节点探测/冲突', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-ipc-caps-'));
  try {
    seedCenter(dir);
    const wOff = await makeWorld(dir, { imagePromptSource: 'builtin', imageEnabled: false });
    const cOff = await wOff.panelInvoke('extensions', 'imagePromptCapabilities');
    assert.equal(cOff.coverage.tool, 'builtin');
    assert.equal(cOff.coverage.auto, 'disabled');
    await wOff.stop();

    const wQwen = await makeWorld(dir, { imagePromptSource: 'center', imageEnabled: true, imageProtocol: 'qwen', imagePreset: 'qwen', imageUseRefs: true });
    const cQwen = await wQwen.panelInvoke('extensions', 'imagePromptCapabilities');
    assert.equal(cQwen.coverage.tool, 'supported');
    assert.equal(cQwen.coverage.auto, 'supported');
    const qwenSnap = (await wQwen.panelInvoke('extensions', 'snapshot', [])).imageConfig;
    assert.equal(qwenSnap.backendCaps.maxRefs, 3);
    await wQwen.stop();

    const wNoRefs = await makeWorld(dir, { imagePromptSource: 'center', imageUseRefs: false });
    const noRefSnap = (await wNoRefs.panelInvoke('extensions', 'snapshot', [])).imageConfig;
    assert.equal(noRefSnap.backendCaps.maxRefs, 0);
    await wNoRefs.stop();

    const wfSame = {
      1: { class_type: 'CLIPTextEncode', inputs: { text: 'pos' } },
      2: { class_type: 'KSampler', inputs: { positive: ['1', 0], negative: ['1', 0], seed: 1 } },
    };
    const probe = probeComfyNegativeNode(JSON.stringify(wfSame), '1', '1');
    assert.equal(probe.ok, false);
    assert.match(probe.reason, /冲突/);
    assert.throws(
      () => prepareComfyPayload({ api: 'http://x', workflow: JSON.stringify(wfSame), prompt: 'P', promptNode: '1', negativeNode: '1', negative: 'N' }),
      /相同/,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('10. allowDropRefs=false 时中心模式禁止参考图被拒后静默无参考重试', async () => {
  const prevFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    return new Response(JSON.stringify({ error: { message: 'invalid image parameter' } }), {
      status: 400,
      headers: { 'content-type': 'application/json' },
    });
  };
  try {
    const tinyPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    await assert.rejects(
      () => shootLifePhotoCloud({
        protocol: 'openai',
        api: 'https://api.example.com/v1',
        key: 'k',
        model: 'doubao-seedream',
        prompt: 'test',
        size: '2048x2048',
        refs: [tinyPng],
        allowDropRefs: false,
      }),
      /HTTP 400/,
    );
    assert.equal(calls, 1);
  } finally {
    globalThis.fetch = prevFetch;
  }
});

test('11. saveImageConfig L7 门禁在 center 下拒绝改写经典提示词字段', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-ipc-l7-'));
  try {
    seedCenter(dir);
    const w = await makeWorld(dir, { imagePromptSource: 'center', imageStyle: 'orig' });
    const blocked = await w.panelInvoke('extensions', 'saveImageConfig', [{ style: 'hack' }]);
    assert.equal(blocked.ok, false);
    assert.equal(blocked.code, 'PROMPT_MANAGED_EXTERNALLY');
    const back = await w.panelInvoke('extensions', 'saveImageConfig', [{ promptSource: 'builtin', style: 'new-style' }]);
    assert.equal(back.ok, true);
    assert.equal(back.imageConfig.style, 'new-style');
    await w.stop();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('12. regenLifePhoto：center 缺 sceneSnapshot 拒拍，recorded/current 重拍更新并留存 generations', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-ipc-regen-'));
  const prevFetch = globalThis.fetch;
  let seq = 0;
  globalThis.fetch = async () => {
    seq += 1;
    const b64 = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
      'base64',
    );
    return new Response(JSON.stringify({ data: [{ b64_json: b64.toString('base64') }] }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };
  try {
    seedCenter(dir);
    const w = await makeWorld(dir, {
      imagePromptSource: 'center',
      imageEnabled: true,
      imageApi: 'https://api.example.com/v1',
      imageKey: 'k',
      imageModel: 'm',
    });
    const book = new LifePhotoBook(dir);
    writeFileSync(join(dir, 'life-photos', 'old.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64'));
    book.add({
      id: 'old-no-snap', handle: 'life:old-no-snap', takenAt: '2026-12-01T10:00:00.000Z', dateKey: '2026-12-01',
      city: '兰州', place: '老屋', subject: 'daily', title: '无快照老照', caption: 'c', storyText: 's',
      prompt: 'OLD PROMPT', model: 'm', refs: [], file: 'old.png', mime: 'image/png', pinnedToWall: false, auto: false,
    });
    const refused = await w.panelInvoke('extensions', 'photoRegen', [{ id: 'old-no-snap', mode: 'current' }]);
    assert.equal(refused.ok, false);
    assert.match(refused.reason, /sceneSnapshot|原记录/);

    const shot = await w.panelInvoke('extensions', 'photoShoot', [{ title: '今日留影', subject: 'home' }]);
    assert.equal(shot.ok, true);
    const pid = shot.photos[0].id;
    const regen = await w.panelInvoke('extensions', 'photoRegen', [{ id: pid, mode: 'current' }]);
    assert.equal(regen.ok, true);
    assert.ok(Array.isArray(regen.photos[0].generations) && regen.photos[0].generations.length === 1);
    assert.equal(regen.photos[0].generations[0].prompt, shot.photos[0].prompt);
    await w.stop();
  } finally {
    globalThis.fetch = prevFetch;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('13. 黄金用例 cases.json（life 相关条目）与编译引擎完全对齐', () => {
  const rel = JSON.parse(readFileSync(join(EXAMPLE, 'published', `${REL}.json`), 'utf8'));
  const cases = JSON.parse(readFileSync(join(EXAMPLE, 'cases.json'), 'utf8'));
  for (const c of cases.filter((x) => x.input?.world === 'life')) {
    if (c.error) {
      assert.throws(
        () => compileImagePrompt({
          release: rel,
          world: 'life',
          purpose: 'photo',
          scene: c.input.scene,
          cast: c.input.cast,
          moduleSeed: 'golden-seed',
          backendCaps: c.input.backendCaps,
        }),
        (e) => e && e.code === c.error,
        c.name,
      );
    } else {
      const out = compileImagePrompt({
        release: rel,
        world: 'life',
        purpose: 'photo',
        scene: c.input.scene,
        cast: c.input.cast,
        moduleSeed: 'golden-seed',
        backendCaps: c.input.backendCaps,
      });
      assert.equal(out.positive, c.expected.positive, c.name);
      assert.equal(out.negative, c.expected.negative, c.name);
      assert.equal(out.negativeAction, c.expected.negativeAction, c.name);
      assert.deepEqual(out.usedModuleIds, c.expected.usedModuleIds, c.name);
    }
  }
});

test('14. UI 整合：成长 6 张只读预览条 + 扩展 3 胶囊 / center 只读锁定 / 双模式重拍', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'life-ipc-ui-'));
  const makeNode = (tag) => {
    const attrs = {};
    const node = {
      tagName: String(tag).toUpperCase(),
      attrs,
      children: [],
      style: {},
      className: '',
      hidden: false,
      disabled: false,
      value: '',
      checked: false,
      type: '',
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
  };
  const walk = (root, pred, acc = []) => {
    if (!root) return acc;
    if (pred(root)) acc.push(root);
    for (const c of (root.children || [])) walk(c, pred, acc);
    return acc;
  };
  const doc = { head: makeNode('head'), body: makeNode('body'), createElement: makeNode, getElementById: () => null };
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  globalThis.document = doc;
  globalThis.window = { document: doc };
  let w;
  try {
    seedCenter(dir);
    // 只替代图片服务，预览、相册和重拍均走真实面板调用。
    t.mock.method(globalThis, 'fetch', async (url) => {
      if (!String(url).startsWith('https://image.test/')) return new Response(null, { status: 404 });
      return Response.json({
        data: [{ b64_json: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=' }],
      });
    });
    w = await makeWorld(dir, {
      imagePromptSource: 'center', imageEnabled: true,
      imageApi: 'https://image.test/v1', imageKey: 'test', imageModel: 'm',
    });
    const mod = await import(`../web/panel-3.17.1-cdcaefce3fb7.js?ipcui=${Date.now()}`);
    const panels = mod.default.panels;

    // growth 最多展示 6 张只读预览卡 + 指引到相册与拍照
    const gSnap = await w.panelInvoke('growth', 'snapshot', []);
    const eightPhotos = Array.from({ length: 8 }, (_, i) => ({
      id: `p-${i}`, handle: `life:p-${i}`, title: `照片${i}`, caption: `说明${i}`, dateKey: '2026-12-05', city: '兰州',
    }));
    gSnap.photos = eightPhotos;
    gSnap.uiV2 = { ...(gSnap.uiV2 || {}), artifactsGallery: { articles: [], photos: eightPhotos } };
    const gRoot = makeNode('div');
    await panels.growth.mount({ root: gRoot, language: 'zh', initialSubTab: 'journal', invoke: async () => gSnap, timeout: () => 0 });
    const gCards = walk(gRoot, (n) => typeof n.className === 'string' && n.className.includes('lf-photo-card'));
    assert.equal(gCards.length, 6);
    assert.match(gRoot.textContent, /相册与拍照/);

    // extensions -> 生图与素材 3 胶囊 + center 锁定 + 预览/导出
    const shot = await w.panelInvoke('extensions', 'photoShoot', [{ title: '重拍测试', subject: 'home' }]);
    assert.equal(shot.ok, true, shot.reason);
    const extRoot = makeNode('div');
    let preview;
    const retakes = [];
    await panels.extensions.mount({
      root: extRoot,
      language: 'zh',
      initialSubTab: 'library_rules',
      invoke: (m, a) => {
        const result = w.panelInvoke('extensions', m, a);
        if (m === 'imagePromptPreview') preview = result;
        if (m === 'photoRegen') retakes.push({ args: a, result });
        return result;
      },
      timeout: () => 0,
    });
    const txt = extRoot.textContent;
    for (const lab of ['⚙️ 生图设置', '🎨 换装间与提示词', '🖼️ 相册与拍照']) {
      assert.ok(txt.includes(lab), `缺少轻胶囊: ${lab}`);
    }
    assert.ok(!txt.includes('🧩 提示词规则'), '旧独立入口「提示词规则」不应出现');
    assert.ok(!txt.includes('🗂️ 四分类素材库'), '旧独立入口「四分类素材库」不应出现');
    const tabsBar = walk(extRoot, (n) => n.attrs && n.attrs['data-lib-tabs'] === '1')[0];
    assert.ok(tabsBar, '缺少 data-lib-tabs 胶囊容器');
    const tabBtns = walk(tabsBar, (n) => n.tagName === 'BUTTON' && n.attrs && n.attrs['data-sub-tab']);
    assert.deepEqual(tabBtns.map((b) => b.attrs['data-sub-tab']), ['settings', 'library_rules', 'album']);
    assert.equal(tabBtns.filter((b) => b.attrs['data-on'] === '1').length, 1);
    assert.equal(tabBtns.find((b) => b.attrs['data-on'] === '1')?.attrs['data-sub-tab'], 'library_rules');
    assert.ok(!txt.includes('从环游世界导入身份模块'), '导入身份模块入口应移除');
    const lockedCards = walk(extRoot, (n) => n.attrs && n.attrs['data-locked-core']);
    assert.deepEqual(lockedCards.map((n) => n.attrs['data-locked-core']).sort(), ['anatomyCore', 'characterRenderStyle', 'identityCore']);
    for (const card of lockedCards) {
      assert.equal(walk(card, (n) => ['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON'].includes(n.tagName)).length, 0, '固定核心卡不得含编辑/删除/禁用控件');
    }
    const center = walk(extRoot, (n) => n.attrs?.['data-ipc-card'] === '1')[0];
    assert.equal(center.hidden, false);
    const banner = walk(center, (n) => n.attrs?.['data-ipc-lock-banner'] === '1')[0];
    assert.equal(banner.hidden, false);
    assert.match(banner.textContent, /当前提示词来源为外部「生图提示词中心」：下方本地模块化编辑已锁定，仅可只读预览发布包/);
    assert.match(center.textContent, /当前提示词来源：外部中心 · 已接入/);
    const saveModBtn = walk(extRoot, (n) => n.tagName === 'BUTTON' && n.textContent === '保存提示词模块')[0];
    assert.equal(saveModBtn.disabled, true);
    const prevBtn = walk(extRoot, (n) => n.tagName === 'BUTTON' && n.attrs && n.attrs['data-ipc-preview-btn'] === '1')[0];
    assert.ok(prevBtn);
    assert.match(prevBtn.textContent, /只读预览中心提示词/);
    prevBtn.click();
    assert.equal((await preview).source, 'center');
    assert.match(center.textContent, /只读预览已更新/);
    assert.match(center.textContent, /\[来源\] 外部中心/);
    assert.match(extRoot.textContent, /Room:/);
    assert.equal(saveModBtn.disabled, true);

    tabBtns.find((b) => b.attrs['data-sub-tab'] === 'album').click();
    for (const [label, mode] of [['按当前规则重拍', 'current'], ['按原记录重拍', 'recorded']]) {
      const btn = walk(extRoot, (n) => n.tagName === 'BUTTON' && n.textContent === label)[0];
      assert.equal(btn.disabled, false);
      const count = retakes.length;
      btn.click();
      assert.equal(retakes.length, count + 1);
      assert.deepEqual(retakes[count].args, [{ id: shot.photos[0].id, mode }]);
      const res = await retakes[count].result;
      assert.equal(res.ok, true, res.reason);
      assert.equal(res.photo.id, shot.photos[0].id);
      assert.equal(res.photo.generations.length, count + 1);
      assert.ok(extRoot.textContent.includes(`已${label} ✓`));
    }
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
    await w?.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('15. center 模式下夜班工作隐藏默认客厅仍兜底 life.room 且不抛 SCENE_REQUIRED', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-ipc-work-'));
  try {
    seedCenter(dir);
    const w = await makeWorld(dir, { imagePromptSource: 'center', imageEnabled: true });
    w.state.home.tier = 'old';
    w.state.job.certs.push('护工证');
    w.state.job.days = 10;
    w.library.upsert({
      id: 'scrub-top',
      category: 'outfits',
      slot: 'set',
      name: '浅色理疗洗手衣',
      tags: ['社区理疗康复师工作服'],
      appearance: 'Light sage physical therapist scrub',
    });
    await w.tools().find((t) => t.name === 'life_work').handler({ what: '社区理疗康复师' });
    const prev = await w.panelInvoke('extensions', 'imagePromptPreview', [{ cast: true }]);
    assert.equal(prev.ok, true);
    assert.equal(prev.sceneSnapshot.subject, 'work');
    assert.equal(prev.sceneSnapshot.decor, '');
    assert.doesNotMatch(prev.positive, /老小区 · 客厅|日常温馨居家陈设/);
    assert.match(prev.positive, /Room: 兰州/);
    await w.stop();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
