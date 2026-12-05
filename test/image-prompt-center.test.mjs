import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { LIFE_DEFAULTS } from '../src/config.ts';
import { LifeWorld } from '../src/world.ts';
import { prepareComfyPayload } from '../src/photo-gen.ts';
import { LifePhotoBook } from '../src/photo-book.ts';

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
      ['moduleImportIdentity', [{ apply: true }]],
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
