// 与跨年窄屏回归同一入口，PLAYWRIGHT_CORE_ENTRY 可指向已有本地安装。
import assert from 'node:assert/strict';
import pkg from '../package.json' with { type: 'json' };
import { mkdtempSync, readFileSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LifeWorld, LIFE_DEFAULTS } from 'coopani-world-life';
const { chromium } = await import(process.env.PLAYWRIGHT_CORE_ENTRY || 'playwright-core');
const code = readFileSync(new URL('../' + pkg.cortico.webUiClient, import.meta.url), 'utf8');
const out = process.env.BLUEPRINT_EVIDENCE || mkdtempSync(join(tmpdir(), 'blueprint-shots-'));
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true,
  args: ['--disable-background-networking', '--disable-component-update', '--disable-sync', '--no-first-run'],
});
console.log('Chrome', browser.version(), out);
const root = mkdtempSync(join(tmpdir(), 'bp-ui-'));
try {
  for (const width of [380, 640, 900, 1280]) for (const theme of ['dark', 'light']) {
    const tag = `${width}-${theme}`;
    const page = await browser.newPage({ viewport: { width, height: 850 }, colorScheme: theme });
    const errors = [], calls = [];
    page.on('pageerror', e => errors.push(e.message));
    page.setDefaultTimeout(4500);
    let now = new Date('2026-12-15T10:00:00+08:00');
    await page.clock.setFixedTime(now);
    const world = new LifeWorld({
      dataDir: mkdtempSync(join(root, 'data-')), botName: '小鱼', now: () => now, rnd: () => .99,
      cfg: { ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin', townUrl: '', hubUrl: '' },
    });
    const invoke = (method, args) => world.webUi().invoke('extensions', method, args);
    let failSave = true;
    await page.exposeFunction('invoke', async (method, args) => {
      calls.push(method);
      if (args !== undefined) assert.ok(Array.isArray(args));
      if (method === 'blueprintSave' && failSave) {
        failSave = false;
        throw new Error('simulated temporary failure');
      }
      return invoke(method, args);
    });
    await page.route('**/*', route => {
      const url = route.request().url();
      if (url === 'http://localhost/panel.js') return route.fulfill({ contentType: 'text/javascript', body: code });
      if (url !== 'http://localhost/') { errors.push(url); return route.abort(); }
      return route.fulfill({ contentType: 'text/html', body: `<html data-color-mode="${theme}"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><style>body{margin:0;font:14px "Microsoft YaHei";background:var(--bg-canvas)}</style><body><div id="root"></div></body></html>` });
    });
    try {
      await page.goto('http://localhost/');
      await page.evaluate(async () => {
        const { default: ext } = await import('/panel.js');
        window.timers = new Map();
        let i = 0;
        window.unmount = await ext.panels.extensions.mount({
          root: document.querySelector('#root'), language: 'zh', invoke: window.invoke,
          timeout(fn, delay) { const id = ++i; if (delay === 20000) window.timers.set(id, fn); return id; },
          clearTimeout(id) { window.timers.delete(id); },
        });
      });
      const click = name => page.getByRole('button', { name, exact: true }).click();
      const refresh = () => page.evaluate(() => {
        const [id, tick] = [...window.timers].at(-1);
        window.timers.delete(id);
        tick();
      });
      const field = label => page.getByLabel(label, { exact: true });
      const dialog = page.getByRole('dialog');
      const check = async kind => {
        const extents = await page.evaluate(() => [document.documentElement.scrollWidth - innerWidth,
          ...[...document.querySelectorAll('.lf-modal-sheet,.lf-blueprint,.lf-bp-cols,.lf-bp-col,.lf-bp-pair,.lf-bp-field')]
            .filter(n => n.offsetWidth).map(n => n.scrollWidth - n.clientWidth)]);
        assert.ok(Math.max(...extents) <= 1, `${tag} ${kind} width ${extents}`);
        await page.screenshot({ path: join(out, `${tag}-${kind}.png`), fullPage: true });
      };
      await page.getByText('✨ 新玩法', { exact: true }).first().click();
      assert.match(await dialog.innerText(), /扩展 → 创意工坊 → 自创图纸/);
      assert.equal(await dialog.locator('[data-guide-jump]').count(), 7);
      assert.equal(await dialog.locator('[data-guide-jump="extensions:library_rules"]').count(), 1);
      assert.equal(await dialog.locator('.lf-guide-item').count(), 7);
      await dialog.locator('[data-guide-jump="extensions:workshop"][data-guide-studio="blueprints"]').click();
      assert.ok(await dialog.isHidden());
      assert.ok(await page.locator('[data-sub-tab="blueprints"][data-on="1"]').isVisible());
      assert.ok(await page.getByText('＋ 新建图纸', { exact: true }).isVisible());
      await page.locator('[data-help-drawer-trigger="ext_workshop"]').click();
      assert.match(await dialog.innerText(), /图纸/);
      await dialog.getByText('关闭 ✕').click();
      await click('＋ 新建图纸');
      const qualityHelp = dialog.getByText('配点、品质与制作说明', { exact: true });
      await qualityHelp.click();
      assert.match(await dialog.innerText(), /未标品质的旧库存按普通计算/);
      await qualityHelp.click();
      await field('名称').fill('稻香&春');
      await field('小记（选填）').fill('甜 & 清爽「饭」');
      await field('辅材 1').selectOption('egg');
      await field('辅材 1最低品质').selectOption('good');
      await field('工艺垫资').selectOption('refined');
      await field('暖胃缓耗').fill('2');
      await dialog.getByText(/耗精 6/).waitFor();
      await check('kitchen');
      await click('保存图纸');
      await dialog.getByText(/暂时无法确认/).waitFor();
      assert.equal(await field('名称').inputValue(), '稻香&春');
      await dialog.getByRole('button', { name: '保存图纸' }).evaluate(el => { el.click(); el.click(); });
      await dialog.waitFor({ state: 'hidden' });
      assert.equal(calls.filter(m => m === 'blueprintSave').length, 2);
      assert.equal(world.state.customBlueprints.length, 1);
      assert.match(await page.locator('body').innerText(), /稻香&春/);
      await click('编辑');
      assert.equal(await field('小记（选填）').inputValue(), '甜 & 清爽「饭」');
      await field('名称').fill('稻香&春改');
      world.state.pantry = [{ id: 'one', name: '稻米', itemId: 'rice', qty: 1, kind: 'starch', origin: 'home-grown', freshVeg: true, unitCost: 3, acquiredAt: '2026-12-15T01:00:00Z' }];
      await refresh();
      await page.waitForFunction(() => document.querySelector('[aria-label="主材"] option[value="rice"]')?.textContent.includes('存1'));
      assert.equal(await field('名称').inputValue(), '稻香&春改');
      assert.equal(await field('暖胃缓耗').inputValue(), '2');
      await click('保存图纸');
      await dialog.waitFor({ state: 'hidden' });
      await click('＋ 新建图纸');
      await click('自创手作');
      await field('主材').selectOption('mat_linen_silk');
      await field('辅材 1').selectOption('mat_brass_cord');
      await field('名称').fill('麦穗&绸带');
      await field('小记（选填）').fill('风吹 & 丝带「春」');
      await field('筋骨减负').fill('1');
      await field('可选代价').selectOption('fragile_home');
      await dialog.getByText(/还剩 3 \/ 4 点/).waitFor();
      assert.equal(await dialog.getByRole('checkbox').isChecked(), false);
      await check('workshop');
      await click('保存图纸');
      await dialog.waitFor({ state: 'hidden' });
      const text = await page.locator('body').innerText();
      assert.match(text, /稻香&春改/);
      assert.match(text, /麦穗&绸带/);
      assert.doesNotMatch(text, /&amp;|_[a-z]+|她|主人|一键制作|立即开工|直接购买|聚会大份/);
      assert.equal(world.state.customBlueprints.length, 2);
      assert.equal(world.state.money.spent, 0);
      assert.equal(world.state.activity, null);
      await check('cards');
      await page.locator('[data-sub-tab="installed"]').click();
      assert.equal(await page.getByText('＋ 新建图纸', { exact: true }).isVisible(), false);
      await page.locator('[data-sub-tab="blueprints"]').click();
      // 以下从工具模拟桌宠的选择，面板始终没有购买或开工权限。
      const tool = async (name, args) => (await world.tools().find(t => t.name === name).handler(args)).text;
      const make = recipe => tool('life_cook', { action: 'workbench', recipe });
      world.state.gear.push('sewing');
      world.state.vitals.energy = 90;
      const b = world.state.customBlueprints[1];
      for (const id of ['mat_linen_silk', 'mat_brass_cord']) assert.match(await make(`底材:${id}:普通`), /已入储物篮/);
      await refresh();
      await page.getByText('材料齐备', { exact: true }).waitFor();
      assert.match(await make(`图纸:${b.id}:${b.version}`), /已开工/);
      await refresh();
      await page.getByText(/制作中 · 麦穗&绸带/).waitFor();
      await check('pending');
      await page.getByRole('button', { name: '删除', exact: true }).last().click();
      await click('确认删除');
      await page.getByText(/已删除图纸/).waitFor();
      assert.equal(world.state.customBlueprints.length, 1);
      now = new Date(+now + 31 * 60000);
      await world.settleBeforeTool(now);
      await page.clock.setFixedTime(now);
      assert.equal(world.state.workOutputs.length, 1);
      await refresh();
      await page.getByText(/本地成品与收藏/).click();
      await page.getByText(/已收好.*风吹 & 丝带「春」/).waitFor();
      world.state.homeDecor.ownedIds = ['lr_cabinet_honor'];
      await tool('life_item_use', { mode: 'cabinet', item_id: world.state.workOutputs[0].id });
      await refresh();
      await page.waitForFunction(() => document.querySelector('.lf-blueprint details')?.textContent.includes('已入柜'));
      if (!(await page.locator('.lf-blueprint details').first().evaluate(el => el.open))) await page.getByText(/本地成品与收藏/).click();
      await page.getByText(/已入柜.*风吹 & 丝带「春」/).waitFor();
      await check('collection');
      assert.deepEqual(errors, []);
      assert.ok(calls.every(m => ['snapshot', 'blueprintPreview', 'blueprintSave', 'blueprintDelete'].includes(m)));
      console.log('PASS', tag, 'save/retry, edit, refresh, text, both tracks, stock, pending, delete, collection, no overflow', calls.length);
    } catch (error) {
      console.log(tag, errors, calls, (await page.locator('body').innerText()).slice(-950));
      await page.screenshot({ path: join(out, `${tag}-error.png`), fullPage: true });
      throw error;
    } finally { await page.close(); }
  }
} finally {
  await browser.close();
  rmSync(root, { recursive: true, force: true });
}
