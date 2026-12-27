import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { deflateSync } from 'node:zlib';
import { LIFE_DEFAULTS } from '../src/config.ts';
import {
  adoptLifeImageKey,
  liftToMinPixels,
  resolveImageBackend,
  resolveLifeImageKey,
} from '../src/image-backend.ts';
import {
  cropPngBottom,
  isNoWatermarkLifeBackend,
  prepareComfyPayload,
  shouldCropLifeWatermark,
} from '../src/photo-gen.ts';
import {
  compileLifePhotoPrompt,
  defaultLifeModuleDocument,
  lifeModuleRevision,
  LifePromptModuleService,
} from '../src/prompt-modules.ts';
import { LifeWorld } from '../src/world.ts';

function makeTinyPng(width = 20, height = 20) {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    crcTable[n] = c >>> 0;
  }
  const crc32 = (buf) => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i += 1) c = (crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8)) >>> 0;
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0);
    out.write(type, 4, 4, 'ascii');
    data.copy(out, 8);
    out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
    return out;
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const raw = Buffer.alloc(height * (width * 4 + 1));
  for (let y = 0; y < height; y += 1) {
    raw[y * (width * 4 + 1)] = 0;
    for (let x = 0; x < width; x += 1) {
      const p = y * (width * 4 + 1) + 1 + x * 4;
      raw[p] = 120; raw[p + 1] = 180; raw[p + 2] = 240; raw[p + 3] = 255;
    }
  }
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

function pngHeight(buf) {
  return Buffer.from(buf).readUInt32BE(20);
}

describe('coopani-world-life 生图后端、模块化提示词与生活相册链路', () => {
  it('后端解析、Doubao 最低像素抬升与双扩展密钥回退优先序', () => {
    const lifted = liftToMinPixels('1024x1024', 3_686_400);
    assert.equal(lifted.lifted, true);
    const [w, h] = lifted.size.split('x').map(Number);
    assert.ok(w * h >= 3_686_400);

    const b = resolveImageBackend({ imageProtocol: 'openai', imagePreset: 'doubao', imageSize: '1024x1024' });
    assert.equal(b.protocol, 'openai');
    assert.equal(b.model, 'doubao-seedream-5-0-260128');
    assert.ok(b.sizeNote.includes('抬升'));

    const q = resolveImageBackend({ imageProtocol: 'openai', imagePreset: 'qwen', imageApi: 'https://ark.cn-beijing.volces.com/api/v3' });
    assert.equal(q.protocol, 'qwen');
    assert.equal(q.api, 'https://dashscope.aliyuncs.com');

    const mem = new Map([['JOURNEY_IMAGE_KEY', 'sk-journey-shared']]);
    const ports = {
      read: (k) => mem.get(k) ?? '',
      write: (k, v) => mem.set(k, v),
    };
    assert.deepEqual(resolveLifeImageKey(ports, ''), { key: 'sk-journey-shared', source: 'journey' });
    assert.deepEqual(resolveLifeImageKey(ports, 'Bearer sk-typed'), { key: 'sk-typed', source: 'config' });

    const remaining = adoptLifeImageKey(ports, 'sk-life-owned');
    assert.equal(remaining, '');
    assert.equal(mem.get('LIFE_IMAGE_KEY'), 'sk-life-owned');
    assert.deepEqual(resolveLifeImageKey(ports, ''), { key: 'sk-life-owned', source: 'life' });

    // 水印裁切应按能力判：豆包方舟与千问自带关水印能力，auto 不应误裁
    assert.equal(shouldCropLifeWatermark('auto', 'openai', isNoWatermarkLifeBackend({ api: 'https://ark.cn-beijing.volces.com/api/v3', model: 'doubao-seedream-5-0-260128', protocol: 'openai' }, 'doubao')), false);
    assert.equal(shouldCropLifeWatermark('auto', 'qwen', isNoWatermarkLifeBackend({ api: 'https://dashscope.aliyuncs.com', model: 'qwen-image-3.0-pro', protocol: 'qwen' }, 'qwen')), false);
    assert.equal(shouldCropLifeWatermark('auto', 'openai', isNoWatermarkLifeBackend({ api: 'https://custom-proxy.example.com/v1', model: 'flux-pro', protocol: 'openai' }, 'custom')), true);
    assert.equal(shouldCropLifeWatermark('auto', 'comfyui', false), false);
    assert.equal(shouldCropLifeWatermark('crop', 'openai', true), true);
    assert.equal(shouldCropLifeWatermark('off', 'openai', false), false);
  });

  it('ComfyUI 工作流节点自动定位与正向提示词注入', () => {
    const wf = JSON.stringify({
      3: { class_type: 'KSampler', inputs: { positive: ['6', 0], negative: ['7', 0], width: 512, height: 512 } },
      6: { class_type: 'CLIPTextEncode', inputs: { text: 'old positive' } },
      7: { class_type: 'CLIPTextEncode', inputs: { text: 'bad hands' } },
      9: { class_type: 'EmptyLatentImage', inputs: { width: 512, height: 512, batch_size: 1 } },
    });
    const out = prepareComfyPayload({
      workflow: wf,
      prompt: 'sunny reedpond balcony tea time',
      size: '1024x768',
    });
    assert.equal(out['6'].inputs.text, 'sunny reedpond balcony tea time');
    assert.equal(out['9'].inputs.width, 1024);
    assert.equal(out['9'].inputs.height, 768);
  });

  it('模块化提示词（frost77r 20 模块、11 场景键、固定核心锁定、草稿乐观锁、模板）', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'life-mod-'));
    try {
      const svc = new LifePromptModuleService(tmp);
      const def = defaultLifeModuleDocument();
      assert.equal(def.modules.length, 20);
      const lockedIds = ['identityCore', 'anatomyCore', 'characterRenderStyle'];
      for (const id of lockedIds) {
        assert.equal(def.modules.find((m) => m.id === id)?.locked, true, `${id} 应标记 locked`);
      }
      assert.equal(def.modules.filter((m) => m.locked).length, 3, '仅三条固定核心 locked');

      // 固定核心不可改 prompt / name / enabled / 删除
      for (const patch of [{ prompt: 'HACK_CORE' }, { name: '改名核心' }, { enabled: false }]) {
        const bad = {
          ...def,
          enabled: true,
          modules: def.modules.map((m) => (m.id === 'identityCore' ? { ...m, ...patch } : m)),
        };
        assert.throws(() => svc.saveModules({ document: bad, revision: null }), /固定核心规则不可修改/);
      }
      const removed = {
        ...def,
        enabled: true,
        modules: def.modules.filter((m) => m.id !== 'anatomyCore'),
      };
      assert.throws(() => svc.saveModules({ document: removed, revision: null }), /固定核心规则不可修改/);

      const compiled = compileLifePhotoPrompt({
        document: { ...def, enabled: true },
        scene: {
          city: '兰州',
          place: '滨河小街 · 阳台',
          weather: '晴 18°C',
          season: '春 · 清明',
          activity: '煮花茶',
          mood: '惬意明亮',
          date: '2026-04-05',
          time: '15:00（下午）',
          subject: 'home',
          room: '新小区 · 客厅',
          decor: '暖光落地灯、香草盆栽',
        },
        cast: true,
        facialReference: true,
        seed: 'life-seed-1',
        legacy: {},
        libraryHint: '场景：阳台（阳光充足）',
        shotDirection: 'warm afternoon backlight',
      });
      assert.equal(compiled.mode, 'modules');
      assert.ok(compiled.prompt.includes("Keep the companion character's core facial identity"));
      assert.ok(compiled.prompt.includes('Maintain coherent body proportions'));
      assert.ok(compiled.prompt.includes('one cohesive 2D anime illustration style'));
      assert.ok(compiled.prompt.includes('新小区 · 客厅'));
      assert.ok(compiled.prompt.includes('暖光落地灯、香草盆栽'));
      assert.ok(compiled.prompt.includes('Shot direction: warm afternoon backlight'));
      assert.ok(compiled.prompt.includes('Use the facial reference solely'));

      // AI 草稿乐观锁与模板管理
      const read1 = svc.readModules();
      const staged = svc.stageModules({
        revision: read1.revision,
        changes: [{ id: 'sceneSetting', prompt: 'CUSTOM_BALCONY {{room}} {{decor}}' }],
      });
      assert.equal(staged.pending, true);
      assert.throws(() => svc.stageModules({ revision: 'wrong-rev', changes: [] }), /已变化/);
      const read2 = svc.readModules();
      assert.ok(read2.pending);
      const saved = svc.saveModules({
        document: read2.pending,
        revision: null,
        pendingRevision: lifeModuleRevision(read2.pending),
      });
      assert.equal(saved.document.modules.find((m) => m.id === 'sceneSetting')?.prompt, 'CUSTOM_BALCONY {{room}} {{decor}}');

      svc.manageTemplate({ name: '阳台午后', document: saved.document });
      assert.ok(svc.loadTemplates()['阳台午后']);
      svc.manageTemplate({ name: '阳台午后', remove: true });
      assert.equal(svc.loadTemplates()['阳台午后'], undefined);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('留影策略 / 冷却窗口 / 旅行在途让位 & E2E 模块化预览-实拍-面部隔离-PNG裁底-照片墙-重拍-失败回滚', async () => {
    const tmp = mkdtempSync(join(tmpdir(), 'life-e2e-'));
    const origFetch = globalThis.fetch;
    try {
      let currentNow = new Date('2026-04-05T15:00:00+08:00');
      const pngBytes = makeTinyPng(24, 24);
      const refPngBase64 = `data:image/png;base64,${pngBytes.toString('base64')}`;

      const secrets = new Map([['JOURNEY_IMAGE_KEY', 'sk-shared-secret']]);
      const world = new LifeWorld({
        cfg: {
          ...LIFE_DEFAULTS(),
          enabled: true,
          imageEnabled: true,
          imageProtocol: 'openai',
          imagePreset: 'doubao',
          imageWatermark: 'auto',
          imageUseRefs: true,
          allowModelManageMedia: true,
        },
        dataDir: tmp,
        botName: 'Chloe',
        keys: { read: (k) => secrets.get(k) ?? '', write: (k, v) => secrets.set(k, v) },
        now: () => currentNow,
      });

      const pushedEvents = [];
      await world.start({
        broadcastState: () => {},
        pushEvent: async (ev) => {
          pushedEvents.push(ev);
          return { cursor: pushedEvents.length };
        },
        log: { info: () => {}, warn: () => {}, error: () => {} },
      });

      // 分别向 characters 和 outfits 写入参考图，验证开启模块化后仅传人物面部参考图（不串穿 outfits 图）
      world.library.upsert({
        id: 'chloe-face',
        category: 'characters',
        name: '克罗艾',
        appearance: '银白长发蓝瞳',
        imageDataUrls: [refPngBase64],
      });
      world.library.upsert({
        id: 'winter-coat',
        category: 'outfits',
        name: '厚呢大衣',
        aliases: ['日常家居便服', '阳台'],
        appearance: '米色双排扣羊毛大衣',
        imageDataUrls: [refPngBase64],
      });

      // 检查策略：off / milestone / active 与冷却、以及旅行在途让位
      world.library.saveSettings({ policy: 'off', cooldownMin: 30, lastShotAt: '' });
      assert.equal(world.canAutoShootLifePhoto('milestone', currentNow).ok, false);
      world.library.saveSettings({ policy: 'milestone', cooldownMin: 30, lastShotAt: '' });
      assert.equal(world.canAutoShootLifePhoto('routine', currentNow).ok, false);
      assert.equal(world.canAutoShootLifePhoto('milestone', currentNow).ok, true);

      // 模拟环游世界旅行在途（phase: staying）-> 自动拍照让位
      writeFileSync(join(tmp, 'journey-public.json'), JSON.stringify({ phase: 'staying', city: { id: 'hangzhou', name: '杭州' }, updatedAt: currentNow.toISOString() }), 'utf8');
      assert.equal(world.canAutoShootLifePhoto('milestone', currentNow).ok, false);
      // 回到居家
      writeFileSync(join(tmp, 'journey-public.json'), JSON.stringify({ phase: 'home', updatedAt: currentNow.toISOString() }), 'utf8');
      assert.equal(world.canAutoShootLifePhoto('milestone', currentNow).ok, true);

      // 通过工具 + 面板保存并开启模块化提示词
      const tools = new Map(world.tools().map((t) => [t.name, t]));
      const modTool = tools.get('life_prompt_modules');
      const photoTool = tools.get('life_photo');
      const readRes = JSON.parse((await modTool.handler({ action: 'read' })).text);
      await modTool.handler({
        action: 'stage',
        revision: readRes.revision,
        changes: [{ id: 'hairColorSetting', prompt: 'CUSTOM_HAIR_COLOR_LOCK' }],
      });
      const libSnap = await world.panelInvoke('library', 'list');
      assert.ok(libSnap.modules.pending);
      await assert.rejects(() => world.panelInvoke('library', 'moduleSave', [{
        document: { ...libSnap.modules.pending.document, enabled: true },
        revision: libSnap.modules.revision,
        pendingRevision: libSnap.modules.pending.revision,
      }]));
      // 两步确认：先精准接纳草稿，再开启总开关
      await world.panelInvoke('library', 'moduleSave', [{
        document: libSnap.modules.pending.document,
        revision: libSnap.modules.revision,
        pendingRevision: libSnap.modules.pending.revision,
      }]);
      const afterAccept = await world.panelInvoke('library', 'moduleLoad');
      await world.panelInvoke('library', 'moduleSave', [{
        document: { ...afterAccept.document, enabled: true },
        revision: afterAccept.revision,
      }]);
      const afterEnable = await world.panelInvoke('library', 'moduleLoad');
      const lockedBad = {
        ...afterEnable.document,
        modules: afterEnable.document.modules.map((m) => (m.id === 'identityCore' ? { ...m, prompt: 'FORBIDDEN_CORE_EDIT' } : m)),
      };
      await assert.rejects(
        () => world.panelInvoke('library', 'moduleSave', [{ document: lockedBad, revision: afterEnable.revision }]),
        /固定核心规则不可修改/,
      );

      // preview 模式下应仅含人物面部参考（不含服装）、绝不调用 fetch
      let fetchCalls = 0;
      const seenPayloads = [];
      let failNextFetch = false;
      globalThis.fetch = async (_url, init) => {
        fetchCalls += 1;
        seenPayloads.push(JSON.parse(String(init?.body || '{}')));
        if (failNextFetch) {
          return new Response(JSON.stringify({ error: { message: 'mocked 500 error' } }), { status: 500 });
        }
        return new Response(JSON.stringify({
          data: [{ b64_json: pngBytes.toString('base64') }],
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      };

      const prevOut = await photoTool.handler({ action: 'preview', subject: 'home', direction: 'afternoon warm window' });
      assert.equal(fetchCalls, 0);
      assert.ok(prevOut.text.includes('modules'));
      assert.ok(prevOut.text.includes('人物:克罗艾'));
      assert.ok(!prevOut.text.includes('服饰:'));
      assert.ok(prevOut.text.includes('CUSTOM_HAIR_COLOR_LOCK'));
      assert.ok(prevOut.text.includes("Keep the companion character's core facial identity"));

      // 实拍 + 钉入客厅照片墙
      const shootOut = await photoTool.handler({
        action: 'shoot',
        title: '阳台晒太阳',
        subject: 'home',
        direction: 'afternoon sunlight',
        caption: '喝了杯热茶',
        pin_to_wall: true,
      });
      assert.equal(fetchCalls, 1);
      assert.ok(shootOut.text.includes('拍好了「阳台晒太阳」'));
      assert.ok(shootOut.text.includes('客厅照片墙'));

      // 验证发送给豆包 API 的参考图仅 1 张（仅人物面部，没带大衣图）
      assert.equal(seenPayloads[0].image.length, 1);

      // 验证豆包 auto 模式下不会白裁掉底部 8%（维持原高 24px），同时纯函数裁切仍可显式压到 22px
      const album = world.photoBook.list();
      assert.equal(album.length, 1);
      assert.equal(album[0].pinnedToWall, true);
      const savedPng = readFileSync(join(world.photoBook.rootDir, album[0].file));
      assert.equal(pngHeight(savedPng), 24);
      assert.equal(pngHeight(cropPngBottom(pngBytes, 0.08)), 22);

      // 验证 life.photo 事件附带图片 blobs 且不含「她」
      const photoEv = pushedEvents.find((e) => e.type === 'life.photo');
      assert.ok(photoEv);
      assert.equal(photoEv.blobs.length, 1);
      assert.equal(photoEv.blobs[0].mime, 'image/png');
      assert.ok(!/她/.test(photoEv.text));

      // 验证客厅照片墙纳入 life:<id> 句柄
      const snapNow = await world.panelInvoke('now', 'snapshot');
      assert.ok(snapNow.homeDecor.photoWallIds.includes(album[0].handle));

      // 冷却时间内主动留影被拦；推进 31 分钟后恢复
      assert.equal(world.canAutoShootLifePhoto('milestone', currentNow).ok, false);
      currentNow = new Date(currentNow.getTime() + 31 * 60_000);
      assert.equal(world.canAutoShootLifePhoto('milestone', currentNow).ok, true);

      // 面板重拍保持原 id 不增新条目
      const regenRes = await world.panelInvoke('library', 'photoRegen', [{ id: album[0].id }]);
      assert.equal(regenRes.ok, true);
      assert.equal(world.photoBook.list().length, 1);
      assert.equal(world.photoBook.list()[0].id, album[0].id);

      // mock 失败时不写入脏记录且不卡死 photoShooting 锁
      failNextFetch = true;
      const failRes = await photoTool.handler({ action: 'shoot', title: '失败样张' });
      assert.ok(failRes.text.includes('没拍成'));
      assert.equal(world.photoBook.list().length, 1);

      failNextFetch = false;
      const recoverRes = await photoTool.handler({ action: 'shoot', title: '恢复后补拍' });
      assert.ok(recoverRes.text.includes('拍好了「恢复后补拍」'));
      assert.equal(world.photoBook.list().length, 2);

      // 删除照片同步撤下照片墙
      assert.ok(existsSync(join(world.photoBook.rootDir, 'index.json')));
      await world.panelInvoke('library', 'photoDelete', [{ id: album[0].id }]);
      const snapAfterDel = await world.panelInvoke('now', 'snapshot');
      assert.ok(!snapAfterDel.homeDecor.photoWallIds.includes(album[0].handle));

      await world.stop();
    } finally {
      globalThis.fetch = origFetch;
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('GPT 图像模型（gpt-image-1）带参考图时走 /images/edits FormData，并在中转站不支持时优雅回退', async () => {
    const { shootLifePhotoCloud, isNoWatermarkLifeBackend } = await import('../src/photo-gen.ts');
    assert.equal(isNoWatermarkLifeBackend({ api: 'https://api.openai.com/v1', model: 'gpt-image-1', protocol: 'openai' }, 'openai'), true);

    const pngBase64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
    const dataRef = `data:image/png;base64,${pngBase64}`;
    const calls = [];
    const origFetch = globalThis.fetch;
    try {
      // 1) 单张参考图 -> 字段名 image，不带 response_format / watermark
      globalThis.fetch = async (url, init) => {
        calls.push({ url: String(url), body: init.body });
        return new Response(JSON.stringify({ data: [{ b64_json: pngBase64 }] }), { status: 200 });
      };
      const one = await shootLifePhotoCloud({
        protocol: 'openai',
        api: 'https://api.openai.com/v1',
        key: 'sk-test',
        model: 'gpt-image-1',
        prompt: 'warm morning kitchen',
        size: '1024x1024',
        refs: [dataRef],
      });
      assert.equal(one.mime, 'image/png');
      assert.equal(one.refsDropped, undefined);
      assert.equal(calls[0].url, 'https://api.openai.com/v1/images/edits');
      assert.ok(calls[0].body instanceof FormData);
      assert.equal(calls[0].body.getAll('image').length, 1);
      assert.equal(calls[0].body.get('response_format'), null);
      assert.equal(calls[0].body.get('watermark'), null);

      // 2) 多张参考图 -> 字段名 image[]
      const two = await shootLifePhotoCloud({
        protocol: 'openai',
        api: 'https://api.openai.com/v1',
        key: 'sk-test',
        model: 'chatgpt-image-latest',
        prompt: 'sunset walk',
        size: '1024x1024',
        refs: [dataRef, dataRef],
      });
      assert.equal(two.mime, 'image/png');
      assert.equal(calls[1].url, 'https://api.openai.com/v1/images/edits');
      assert.equal(calls[1].body.getAll('image[]').length, 2);

      // 3) 中转站不支持 /images/edits（404）-> 回退 /images/generations 并标记 refsDropped
      let seq = 0;
      globalThis.fetch = async (url, init) => {
        seq += 1;
        calls.push({ url: String(url), body: init.body });
        if (seq === 1) return new Response('Not Found', { status: 404 });
        return new Response(JSON.stringify({ data: [{ b64_json: pngBase64 }] }), { status: 200 });
      };
      const fb = await shootLifePhotoCloud({
        protocol: 'openai',
        api: 'https://proxy.example.com/v1',
        key: 'sk-test',
        model: 'gpt-image-1',
        prompt: 'fallback portrait',
        size: '1024x1024',
        refs: [dataRef],
      });
      assert.equal(fb.refsDropped, true);
      assert.equal(calls[2].url, 'https://proxy.example.com/v1/images/edits');
      assert.equal(calls[3].url, 'https://proxy.example.com/v1/images/generations');
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('夜班工作状态注入 subject=work、隐藏默认居家 room/decor、命中标签工作服并清理 qualityGuard 重复拼接', async () => {
    const tmp = mkdtempSync(join(tmpdir(), 'life-work-prompt-'));
    try {
      // 构造 20:00 晚间夜班工作状态（社区理疗康复师，老小区）
      const nightNow = new Date('2026-12-09T20:00:00+08:00');
      const world = new LifeWorld({
        cfg: { ...LIFE_DEFAULTS(), enabled: true, allowModelManageMedia: true },
        dataDir: tmp,
        botName: 'Chloe',
        now: () => nightNow,
      });
      await world.start({
        broadcastState: () => {},
        pushEvent: async () => ({}),
        log: { info: () => {}, warn: () => {}, error: () => {} },
      });

      // 切换到老小区并录入带「社区理疗康复师工作服」标签的洗手衣
      world.state.home.tier = 'old';
      world.state.street = '皋兰路';
      world.state.job.certs.push('护工证');
      world.state.job.days = 10;
      world.library.upsert({
        id: 'entry-mxg2zl7n-al5z',
        category: 'outfits',
        slot: 'set',
        name: '浅色理疗洗手衣',
        aliases: [],
        tags: ['社区理疗康复师工作服'],
        appearance: 'Wearing a neat light sage-green short-sleeve physical therapist scrub top and dark navy trousers.',
      });

      const workTool = world.tools().find((t) => t.name === 'life_work');
      const workRes = await workTool.handler({ what: '社区理疗康复师' });
      assert.match(workRes.text, /社区理疗康复师/);

      // 校验 life-public.json 广播的 work visualPrompt 也命中工作服
      const pubWork = JSON.parse(readFileSync(join(tmp, 'life-public.json'), 'utf8'));
      assert.equal(pubWork.activity?.kind, 'work');
      assert.match(pubWork.activity?.visualPrompt ?? '', /浅色理疗洗手衣/);

      // 模拟用户存量 life-prompt-modules.json 中 qualityGuard 误拼接脏文本
      const def = defaultLifeModuleDocument();
      const dirtyDoc = {
        ...def,
        enabled: true,
        modules: def.modules.map((m) => (
          m.id === 'qualityGuard'
            ? {
                ...m,
                prompt: 'Maintain coherent anatomy, realistic physical contact, clean materials, and no watermarks, borders, or garbled text.no watermarks, borders, garbled text, or posters/signs displaying city or street names.',
              }
            : m
        )),
      };
      writeFileSync(join(tmp, 'life-prompt-modules.json'), JSON.stringify(dirtyDoc, null, 2), 'utf8');

      // 1) 点击「实时预览生活场景提示词」(modulePreview，无 scene.subject 参数)
      const modSnap = await world.panelInvoke('extensions', 'moduleLoad');
      assert.equal(modSnap.defaultScene.subject, 'work');
      assert.equal(modSnap.defaultScene.room, '');
      assert.equal(modSnap.defaultScene.decor, '');

      const prevRes = await world.panelInvoke('extensions', 'modulePreview', [{ document: modSnap.document, direction: '' }]);
      assert.equal(prevRes.ok, true);
      const prompt = prevRes.preview.prompt;
      const firstLine = prompt.split('\n')[0];
      assert.match(firstLine, /^Current life scene: /);
      assert.match(firstLine, /\bsubject: work\b/);
      assert.doesNotMatch(firstLine, /\bsubject: daily\b/);
      assert.doesNotMatch(firstLine, /老小区\s*·\s*客厅|日常温馨居家陈设|\broom:|\bdecor:/);
      assert.match(prompt, /Visual reference notes: .*穿着：浅色理疗洗手衣（Wearing a neat light sage-green/);
      assert.doesNotMatch(prompt, /日常家居便服/);
      assert.ok(prompt.includes('Maintain coherent anatomy, realistic physical contact, clean materials, and no watermarks, borders, garbled text, or posters/signs displaying city or street names.'));
      assert.doesNotMatch(prompt, /garbled text\.no watermarks/);

      // 2) 未录入对应工作服时也不得回退「日常家居便服」
      world.library.remove('outfits', 'entry-mxg2zl7n-al5z');
      const prevNoMatch = await world.panelInvoke('extensions', 'modulePreview', [{ document: modSnap.document, direction: '' }]);
      assert.doesNotMatch(prevNoMatch.preview.prompt, /日常家居便服/);
      assert.match(prevNoMatch.preview.prompt, /穿着：与「社区理疗康复师」相符的得体工作服/);

      // 3) 恢复默认模板应保留第一部分全部调优结构并清除居家硬编码词
      const defaultsRes = await world.panelInvoke('extensions', 'moduleDefaults');
      const byId = new Map(defaultsRes.document.modules.map((m) => [m.id, m.prompt]));
      assert.match(byId.get('backgroundStyleSetting'), /keep the photographic realism strictly on the environment, not on the character/);
      assert.match(byId.get('integrationSetting'), /Mixed-media composite: keep ONLY the main character strictly in clean 2D anime cel-shaded illustration style/);
      assert.match(byId.get('cameraCompositionSetting'), /50mm.*head-to-body proportions/);
      assert.match(byId.get('expressionSetting'), /Keep eyes clear and lively.*avoid looking sleepy or fatigued/);
      assert.equal(
        byId.get('qualityGuard'),
        'Maintain coherent anatomy, realistic physical contact, clean materials, and no watermarks, borders, garbled text, or posters/signs displaying city or street names.',
      );
      for (const id of ['subjectFocusSetting', 'sceneSetting', 'storyMomentSetting', 'visibilitySetting', 'outfitSetting']) {
        const text = byId.get(id) || '';
        assert.doesNotMatch(text, /\{\{room\}\}|\{\{decor\}\}|kitchen|cooked meals|\bstudy\b/i, `${id} 不应含居家词汇`);
      }

      // 4) 空闲居家时 Shot direction 指定外部场所应动态隐藏默认 room/decor，指定厨房则切换为厨房
      world.state.activity = null;
      const cafePrev = await world.panelInvoke('extensions', 'modulePreview', [{ document: defaultsRes.document, direction: 'in a cozy coffee shop window seat' }]);
      const cafeLine = cafePrev.preview.prompt.split('\n')[0];
      assert.doesNotMatch(cafeLine, /老小区\s*·\s*客厅|日常温馨居家陈设|\broom:|\bdecor:/);
      assert.doesNotMatch(cafePrev.preview.prompt, /日常家居便服/);

      const kitchenPrev = await world.panelInvoke('extensions', 'modulePreview', [{ document: defaultsRes.document, direction: '在厨房煎蛋' }]);
      assert.match(kitchenPrev.preview.prompt.split('\n')[0], /room: 老小区 · 厨房/);
      assert.doesNotMatch(kitchenPrev.preview.prompt.split('\n')[0], /客厅|日常温馨居家陈设/);

      // 5) 多单品与泛标签防误撞：白色运动鞋不误匹配「运动」标签套装，别名包含工作服也能命中
      world.library.upsert({
        id: 'alias-scrub',
        category: 'outfits',
        slot: 'set',
        name: '薄荷绿工装',
        aliases: ['社区理疗康复师工作服'],
        tags: [],
        appearance: 'Mint scrub work uniform',
      });
      assert.equal(world.library.matchOutfitEntries('社区理疗康复师')[0]?.id, 'alias-scrub');
      assert.equal(world.library.matchOutfitEntries('白色运动鞋').some((e) => e.id === 'sportswear'), false);

      await world.stop();
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
