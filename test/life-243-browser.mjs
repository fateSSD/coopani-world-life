// 离线真面板 → LifeWorld → 回环 HTTP 生图服务。可用 PLAYWRIGHT_CORE_ENTRY 指定本地模块。
import assert from 'node:assert/strict';
import pkg from '../package.json' with { type: 'json' };
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { dressingFixture } from './life-243-fixture.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_CORE_ENTRY || 'playwright-core');
const panel = readFileSync(new URL('../' + pkg.cortico.webUiClient, import.meta.url), 'utf8');
const out = process.env.LIFE_DRESS_SHOTS || mkdtempSync(join(tmpdir(), 'life-dress-shots-'));
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: [
  '--disable-background-networking', '--disable-sync', '--disable-component-update', '--no-proxy-server',
  '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1',
] });
const env = await dressingFixture();
const errors = [], shutterCalls = [], layouts = [];
const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' });
const tile = key => page.locator('[data-dress-item="' + key + '"]');
const shelf = id => page.locator('[data-dress-shelf="' + id + '"]').click();
const btn = name => page.getByRole('button', { name, exact: true });
const tab = id => page.locator('[data-lib-tabs] [data-sub-tab="' + id + '"]');
const board = page.locator('.lf-dress-board');
const shutter = page.locator('.lf-shutter');
const selected = page.locator('.lf-dress-chosen');
const capture = (name, locator = page) => locator.screenshot({ path: join(out, name + '.png') });
const shotCount = () => env.world.photoBook.list().length;
const hash = url => createHash('sha256').update(Buffer.from(url.split(',')[1], 'base64')).digest('hex').slice(0, 16);
const tick = () => page.evaluate(() => window.runSync());
const checkWidth = async label => {
  const info = await page.evaluate(() => ({ width: innerWidth, scroll: document.documentElement.scrollWidth,
    overflow: [...document.querySelectorAll('.lf-dress,.lf-dress-layout,.lf-dress-board,.lf-dress-shelf,.lf-dress-tile,.lf-modal-sheet,.lf-photo-body')]
      .filter(n => n.clientWidth && n.scrollWidth > n.clientWidth + 1).map(n => [n.className, n.scrollWidth, n.clientWidth]) }));
  layouts.push({ label, ...info });
  assert.equal(info.scroll, info.width, label + ' ' + JSON.stringify(info));
  assert.deepEqual(info.overflow, [], label);
};
try {
  console.log('Chrome', browser.version(), 'Node', process.version, out);
  page.setDefaultTimeout(6000);
  page.on('pageerror', e => { errors.push(e.message); console.error(e); });
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.hostname !== '127.0.0.1') { errors.push('unexpected host'); return route.abort(); }
    return url.pathname === '/panel.js'
      ? route.fulfill({ contentType: 'text/javascript', body: panel })
      : route.fulfill({ contentType: 'text/html', body: '<!DOCTYPE html><meta charset="utf-8"><style>body{margin:0;background:var(--bg-canvas)}</style><main></main>' });
  });
  await page.goto('http://127.0.0.1/');
  // 仅测试夹具使用这些本地小图，不用生成服务或真实存档。
  const icons = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 144;
    const ctx = canvas.getContext('2d');
    return ['🐳', '👕', '🧢', '🎀', '👓', '🍊', '🌅', '🧥', '📸', '👟', '👜', '👗', '👖', '🌻'].map((icon, i) => {
      ctx.fillStyle = 'hsl(' + i * 42 + ',60%,91%)';
      ctx.fillRect(0, 0, 144, 144);
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.font = '78px "Segoe UI Emoji"';
      ctx.fillText(icon, 72, 74);
      return canvas.toDataURL();
    });
  });
  const typed = '晴 <蓝> & "海"';
  const { add, control, calls } = env;
  add('characters', 'blue', '圆圆', undefined, icons[0], '鲸蓝配色');
  add('outfits', 'blue', '海盐条纹衫', 'top', icons[1], '宝蓝横纹');
  add('outfits', 'aaa', '周末头饰', 'headwear', icons[2], '浅蓝棒球帽');
  add('outfits', 'bbb', '周末头饰', 'headwear', icons[3], '丝绒蝴蝶结');
  add('outfits', 'round', '金丝眼镜', 'glasses', icons[4], '金丝细框');
  add('props', 'orange', '小橘子', undefined, icons[5]);
  add('scenes', 'sun', typed, undefined, icons[6]);
  add('outfits', 'vintage', '旧档夹克', undefined, icons[7]);
  add('outfits', 'sneakers', '运动鞋', 'shoes', icons[9]);
  add('outfits', 'tote', '帆布包', 'bag', icons[10]);
  add('outfits', 'dress', '春风连衣裙', 'set', icons[11]);
  add('outfits', 'jeans', '牛仔裤', 'bottom', icons[12]);
  control.image = icons[8];
  env.world.cfg.imageProtocol = 'gemini';
  let holdSnapshot;
  await page.exposeFunction('invokeLife', async (method, args) => {
    if (method === 'dressingShoot') shutterCalls.push(args[0]);
    const result = await env.world.webUi().invoke('extensions', method, args);
    if (holdSnapshot && method === 'snapshot' && args?.[0]?.passive) {
      holdSnapshot.captured();
      await holdSnapshot.wait;
    }
    return result;
  });
  const mount = async () => {
    await page.reload();
    await page.evaluate(async () => {
      const mod = await import('/panel.js');
      const timers = new Map();
      let serial = 0;
      window.runSync = async () => {
        const timer = [...timers.values()].find(t => t.ms === 20000);
        if (!timer) throw new Error('未安排 20 秒刷新');
        timers.delete(timer.id);
        timer.fn();
        const deadline = Date.now() + 10000;
        while (![...timers.values()].some(t => t.ms === 20000)) {
          if (Date.now() > deadline) throw new Error('刷新未重新排队');
          await new Promise(r => setTimeout(r, 10));
        }
      };
      window.dispose = await mod.default.panels.extensions.mount({
        root: document.querySelector('main'), language: 'zh', invoke: window.invokeLife,
        timeout(fn, ms) { const id = ++serial; timers.set(id, { fn, ms, id }); return id; },
        clearTimeout: id => timers.delete(id),
      });
    });
  };
  await mount();
  const guide = page.locator('[data-feature-guide-trigger]');
  await guide.click();
  await capture('guide');
  await page.locator('[data-guide-jump="extensions:library_rules"]').click();
  assert.ok(await shutter.isVisible());
  const help = page.locator('[data-help-drawer-trigger]');
  const modal = page.locator('[data-modal-viewer]');
  assert.equal(await help.count(), 1);
  for (const close of ['button', 'backdrop', 'esc']) {
    await help.click();
    await page.locator('[data-help-dir-item="ext_ref_library"]').click();
    await page.locator('[data-help-modal-key="ext_ref_library"]').waitFor();
    if (close === 'button') { await capture('help'); await btn('关闭 ✕').click(); }
    if (close === 'backdrop') await page.mouse.click(4, 4);
    if (close === 'esc') await page.keyboard.press('Escape');
    assert.ok(await modal.isHidden());
    assert.ok(await help.evaluate(b => document.activeElement === b), close + ' 关闭后焦点');
  }
  console.log('PASS 新玩法直达、唯一分区帮助、按钮/遮罩/Esc 关闭与焦点');
  await tile('characters/blue').click();
  await shelf('unsorted');
  const old = env.world.library.getForDressing('outfits', 'vintage');
  await tile('outfits/vintage').click();
  const tools = page.locator('.lf-dress-tools');
  await tools.locator('select').first().selectOption('outerwear');
  await capture('organize', tools);
  await btn('保存素材').click();
  await tile('outfits/vintage').waitFor();
  const organized = env.world.library.getForDressing('outfits', 'vintage');
  assert.equal(organized.slot, 'outerwear');
  for (const key of ['id', 'images', 'aliases', 'tags', 'imagePreviews']) assert.deepEqual(old[key], organized[key]);
  await tile('outfits/blue').click();
  await tile('outfits/jeans').click();
  await tile('outfits/dress').click();
  assert.doesNotMatch(await selected.textContent(), /海盐|牛仔/);
  await tile('outfits/blue').click();
  assert.doesNotMatch(await selected.textContent(), /连衣裙/);
  await shelf('jewelry');
  await tile('outfits/aaa').click();
  await tile('outfits/round').click();
  await tile('outfits/bbb').click();
  assert.equal(await tile('outfits/aaa').getAttribute('aria-pressed'), 'false');
  assert.equal(await tile('outfits/round').getAttribute('aria-pressed'), 'true');
  await btn('不戴').first().click();
  assert.match(await selected.textContent(), /不戴发饰/);
  await tile('outfits/bbb').click();
  assert.doesNotMatch(await selected.textContent(), /不戴发饰/);
  await shelf('props');
  await tile('props/orange').click();
  await shelf('scenes');
  await tile('scenes/sun').click();
  assert.ok((await selected.textContent()).includes(typed));
  await shelf('bag');
  await tile('outfits/tote').click();
  assert.ok(await shutter.isDisabled());
  assert.match(await board.textContent(), /超过上限 6 张/);
  await capture('limit');
  await tile('outfits/tote').click();
  await shelf('shoes');
  await tile('outfits/sneakers').click();
  await selected.getByRole('button', { name: /移除鞋子/ }).click();
  assert.ok(await shutter.isEnabled());
  assert.equal(calls.length, 0);
  await board.locator('summary').click();
  await board.locator('input').fill(typed);
  await tick();
  assert.equal(await board.locator('input').inputValue(), typed);
  await btn('保存套装').click();
  await btn('恢复').waitFor();
  await env.reload();
  await mount();
  await tab('library_rules').click();
  await board.locator('summary').click();
  await btn('恢复').click();
  assert.ok((await selected.textContent()).includes(typed));
  await shelf('jewelry');
  console.log('PASS 旧档原图、分类整理、互斥、叠搭、显式不戴、超限、套装重启恢复、纯文本与刷新');
  for (const width of [1280, 900, 640, 380]) {
    for (const mode of ['light', 'dark']) {
      await page.setViewportSize({ width, height: 920 });
      await page.evaluate(mode => {
        document.documentElement.setAttribute('data-color-mode', mode);
        document.documentElement.style.colorScheme = mode;
        scrollTo(0, 0);
      }, mode);
      const label = mode + '-' + width;
      await tile('outfits/aaa').click();
      await tile('outfits/bbb').click();
      assert.ok((await selected.textContent()).includes(typed));
      await page.evaluate(() => scrollTo(0, 0));
      await checkWidth(label);
      await capture(label, page.locator('.lf-dress'));
      await help.click();
      await page.locator('[data-help-dir-item="ext_ref_library"]').click();
      await checkWidth('help-' + label);
      await page.keyboard.press('Escape');
      assert.ok(await help.evaluate(b => document.activeElement === b));
      await tools.locator('summary').first().click();
      await checkWidth('tools-' + label);
      await tools.locator('summary').first().click();
    }
  }
  console.log('PASS 四档宽度 × 双主题、换装间/抽屉/整理无横溢');
  const expected = [0, 1, 3, 4, 6, 5].map(i => icons[i]);
  control.wait = new Promise(r => { control.release = r; });
  let releaseSync;
  const captured = new Promise(captured => {
    holdSnapshot = { captured, wait: new Promise(r => { releaseSync = r; }) };
  });
  const pendingSync = tick();
  pendingSync.catch(() => {}); // 测试中途断言失败时由 finally 关闭浏览器，保留原始失败。
  await captured;
  await shutter.evaluate(b => { b.click(); b.click(); });
  await page.waitForFunction(() => document.querySelector('.lf-shutter').disabled);
  await tile('outfits/aaa').click();
  await btn('不戴').last().click();
  assert.match(await selected.textContent(), /不戴眼镜/);
  await page.waitForFunction(() => document.querySelector('.lf-shutter').textContent.includes('冲印'));
  await capture('in-flight', page.locator('.lf-dress'));
  assert.equal(shutterCalls.length, 1);
  assert.equal(calls.length, 1);
  const parts = calls[0].contents[0].parts;
  assert.deepEqual(parts.slice(0, -1).map(p => 'data:' + p.inlineData.mimeType + ';base64,' + p.inlineData.data), expected);
  const prompt = parts.at(-1).text;
  for (const anchor of ['参考图1 · 出镜伙伴', '鲸蓝配色', '参考图2 · 上衣', '宝蓝横纹', '参考图4 · 眼镜', '金丝细框',
    '参考图3 · 发饰/帽子', '丝绒蝴蝶结', '参考图6 · 手边小物', '小橘子', '参考图5 · 背景取景地', typed]) assert.ok(prompt.includes(anchor), anchor);
  assert.doesNotMatch(prompt, /浅蓝棒球帽|居家服|针织开衫/);
  control.release();
  await btn('同套再拍一张').waitFor();
  releaseSync(); await pendingSync;
  holdSnapshot = null;
  assert.match(await selected.textContent(), /不戴眼镜/);
  assert.ok((await board.locator('.lf-dress-print').textContent()).includes('金丝眼镜'));
  assert.equal(shotCount(), 1);
  await btn('同套再拍一张').click();
  await board.getByText('已存入生活相册。').waitFor();
  assert.equal(shotCount(), 2);
  assert.deepEqual(calls[1], calls[0]);
  assert.match(await selected.textContent(), /不戴眼镜/);
  const rec = env.world.photoBook.list()[0];
  assert.equal(rec.prompt, prompt);
  assert.deepEqual(rec.promptMeta.referenceHashes, expected.map(hash));
  assert.deepEqual(rec.promptMeta.dressing, shutterCalls[0].items);
  assert.equal(env.world.photoBook.readImageDataUrl(rec.id), icons[8]);
  assert.equal(env.world.state.currentOutfit, undefined);
  await page.setViewportSize({ width: 900, height: 940 });
  await page.evaluate(() => scrollTo(0, 0));
  await capture('result');
  await tab('album').click();
  await page.locator('.lf-photo-card img').first().waitFor();
  await checkWidth('album');
  await capture('album');
  await btn('在换装间恢复搭配').first().click();
  assert.match(await selected.textContent(), /金丝眼镜/);
  console.log('PASS 连点、在途改选、迟到刷新、正文和六张图、成片、相册、同套再拍与回填');
  control.status = 400;
  await shutter.click();
  await board.getByText(/未拍成/).waitFor();
  assert.match(await board.textContent(), /未自动重试/);
  assert.deepEqual(calls[2], calls[0]);
  assert.equal(calls.length, 3);
  assert.ok(await shutter.isEnabled());
  await capture('failure', board);
  control.status = 200;
  control.wait = new Promise(r => { control.release = r; });
  await shutter.click();
  await board.getByText(/正在拍摄/).waitFor();
  await page.waitForFunction(() => document.querySelector('.lf-shutter').disabled);
  for (let n = 0; calls.length < 4 && n < 200; n++) await new Promise(r => setTimeout(r, 10));
  assert.equal(calls.length, 4);
  writeFileSync(join(env.world.library.rootDir, 'outfits', 'bbb', 'ref-1.png'), Buffer.from(icons[13].split(',')[1], 'base64'));
  control.release();
  await board.getByText('已存入生活相册。').waitFor();
  assert.equal(shotCount(), 3);
  assert.deepEqual(calls[3], calls[0]);
  assert.deepEqual(env.world.photoBook.list()[0].promptMeta.referenceHashes, expected.map(hash));
  await btn('同套再拍一张').click();
  await board.getByText(/已变更或移除/).waitFor();
  await tick();
  assert.ok(await shutter.isDisabled());
  assert.match(await board.textContent(), /请重新选择或移除/);
  assert.equal(calls.length, 4);
  await capture('changed', board);
  await tile('outfits/bbb').click();
  assert.ok(await shutter.isEnabled());
  env.world.library.upsert({ category: 'outfits', id: 'bbb', name: '周末头饰', slot: 'headwear', appearance: '丝绒蝴蝶结', clearImages: true });
  await shutter.click();
  await board.getByText(/已变更或移除/).waitFor();
  await tick();
  assert.equal(calls.length, 4);
  assert.ok(await shutter.isDisabled());
  await tile('outfits/bbb').click();
  await tools.locator('input[type=file]').setInputFiles({
    name: 'rose.png', mimeType: 'image/png', buffer: Buffer.from(icons[13].split(',')[1], 'base64'),
  });
  await btn('保存素材').click();
  await tile('outfits/bbb').waitFor();
  assert.equal(await tile('outfits/bbb').getAttribute('aria-pressed'), 'true', '补回同名同内容首图可恢复选中');
  await btn('不戴').last().click();
  await shutter.click();
  await board.getByText('已存入生活相册。').waitFor();
  const last = calls.at(-1).contents[0].parts;
  assert.match(last.at(-1).text, /明确不戴：眼镜/);
  assert.deepEqual(last.slice(0, -1).map(p => hash('data:image/png;base64,' + p.inlineData.data)), [0, 1, 13, 6, 5].map(i => hash(icons[i])));
  assert.equal(shotCount(), 4);
  await btn('删除套装').click();
  await btn('确认删除套装').click();
  await btn('恢复').waitFor({ state: 'detached' });
  assert.equal((await env.invoke('snapshot')).dressingSets.sets.length, 0);
  await mount();
  await tab('album').click();
  await btn('同套再拍一张').first().click();
  await board.getByText('已存入生活相册。').waitFor();
  assert.deepEqual(calls[5], calls[4]);
  assert.equal(shotCount(), 5);
  assert.match(await selected.textContent(), /先选一位/);
  assert.match(await board.locator('.lf-dress-print').textContent(), /不戴眼镜/);
  console.log('PASS 面板重载后相册一键再拍同套，旧选择与不戴记录仍准确');
  assert.deepEqual(errors, []);
  console.log('PASS 拒图不降级、改图前快照、改图后拒拍、缺图拒拍、上传恢复、明确不戴传输及删套装');
  writeFileSync(join(out, 'mock-requests.json'), JSON.stringify({ calls, shutterCalls, album: env.world.photoBook.list() }, null, 2));
} finally {
  writeFileSync(join(out, 'layouts.json'), JSON.stringify({ errors, layouts }, null, 2));
  await env.close();
  await browser.close();
}
