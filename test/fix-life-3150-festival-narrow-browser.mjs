/**
 * Life 3.15.0 跨年窄屏真浏览器回归（外部可选脚本，需 playwright-core + 本机 Chrome）。
 * 运行：node --import tsx test/fix-life-3150-festival-narrow-browser.mjs
 * 如 playwright-core 不在本目录 node_modules，可用 PLAYWRIGHT_CORE_ENTRY 指定其 index.mjs 的 file URL。
 */
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LifeWorld } from '../src/world.ts';
import { LIFE_DEFAULTS } from '../src/config.ts';

const { chromium } = await import(process.env.PLAYWRIGHT_CORE_ENTRY || 'playwright-core');
const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const panelCode = readFileSync(fileURLToPath(new URL(`../${pkg.cortico.webUiClient}`, import.meta.url)), 'utf8');

async function buildSnaps(day, withIngredients) {
  const now = new Date(`${day}T12:00:00+08:00`);
  const dir = mkdtempSync(join(tmpdir(), 'life-315-browser-'));
  const world = new LifeWorld({
    cfg: { ...LIFE_DEFAULTS(), enabled: true, townUrl: '', weatherMode: 'builtin' },
    dataDir: dir, botName: '测试鱼', now: () => new Date(now),
  });
  await world.start({
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    pushEvent: async (e) => e, pushDeferred() {}, store: {}, drainPendingEvents: async () => [],
  });
  Object.assign(world.state.money, { cash: 500, ownCash: 500, allowanceCash: 0 });
  world.state.vitals.energy = 90;
  world.state.pantry = withIngredients
    ? ['grape', 'mint'].map((itemId, i) => ({
        itemId, id: `p${i}`, name: ['巨峰紫葡萄', '清凉薄荷'][i], qty: 2,
        origin: 'home-grown', kind: i === 0 ? 'fruit' : 'herb', unitCost: 3, acquiredAt: `${day}T01:00:00Z`,
      }))
    : [];
  const nowSnap = world.panelSnapshot(now);
  const careerSnap = await world.panelInvoke('career', 'snapshot');
  await world.stop();
  rmSync(dir, { recursive: true, force: true });
  return { nowSnap, careerSnap };
}

const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  const cases = [
    {
      label: '2026-12-27 空仓预告',
      day: '2026-12-27', ingredients: false,
      expectNowPreview: true,
      expectCareer: ['主节日：跨年夜', '组内开放窗口 12-30～01-02', '窗口未开 · 距节日本日 4 天', '距节日本日 4 天'],
      forbidCareer: ['当前可做', '距今'],
    },
    {
      label: '2027-01-02 空仓开放窗口缺料',
      day: '2027-01-02', ingredients: false,
      expectNowPreview: false,
      expectCareer: ['主节日：跨年夜', '组内开放窗口 12-30～01-02', '组内菜谱窗口开放中', '缺料待备'],
      forbidCareer: ['当前可做', '距今', '363 天', '材料齐·可做'],
    },
    {
      label: '2027-01-02 材料齐备',
      day: '2027-01-02', ingredients: true,
      expectNowPreview: false,
      expectCareer: ['主节日：跨年夜', '组内开放窗口 12-30～01-02', '组内菜谱窗口开放中', '材料齐·可做', '缺料待备'],
      forbidCareer: ['当前可做', '距今', '363 天'],
    },
    {
      label: '2027-02-06 春节窗口内小年/除夕组',
      day: '2027-02-06', ingredients: false,
      expectNowPreview: false,
      expectCareer: ['主节日：北方小年', '组内开放窗口 01-29～02-01 / 02-03～02-14', '主节日：除夕', '组内菜谱窗口开放中', '缺料待备'],
      forbidCareer: ['当前可做', '距今'],
    },
  ];
  for (const kase of cases) {
    const snaps = await buildSnaps(kase.day, kase.ingredients);
    const page = await browser.newPage({ viewport: { width: 320, height: 720 }, isMobile: true, hasTouch: true });
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route('**/*', (route) => route.fulfill(route.request().url().endsWith('.js')
      ? { contentType: 'text/javascript', body: panelCode }
      : { contentType: 'text/html', body: '<meta name="viewport" content="width=device-width"><div id="root"></div>' }));
    await page.goto('http://localhost/');

    await page.evaluate(async (snap) => {
      const m = await import('/panel-3.17.1-cdcaefce3fb7.js');
      await m.default.panels.now.mount({
        root: document.querySelector('#root'), language: 'zh',
        invoke: async () => snap,
        onSelectTab: (...args) => { window.jumpArgs = args; },
      });
    }, snaps.nowSnap);
    if (kase.expectNowPreview) {
      const jumpBtn = page.locator('[data-fest-jump-cook]');
      await jumpBtn.tap();
      const jumped = await page.evaluate(() => window.jumpArgs);
      assert.deepEqual(jumped, ['career', { initialSubTab: 'workbenches', initialStudioTab: 'cooking' }], `${kase.label} 此刻看菜谱应回调到生计菜谱工坊`);
    }

    await page.evaluate(async (careerSnap) => {
      document.querySelector('#root').innerHTML = '';
      const m = await import('/panel-3.17.1-cdcaefce3fb7.js');
      await m.default.panels.career.mount({
        root: document.querySelector('#root'), language: 'zh',
        invoke: async () => careerSnap,
      });
    }, snaps.careerSnap);
    await page.getByText('🛠️ 菜谱工坊', { exact: true }).tap();
    const fold = page.locator('summary').filter({ hasText: '全年节庆菜谱图鉴' });
    assert.equal(await fold.evaluate((el) => el.parentElement.open), false, `${kase.label} 图鉴默认应折叠`);
    await fold.tap();
    assert.equal(await fold.evaluate((el) => el.parentElement.open), true, `${kase.label} 点击后应展开图鉴`);
    const text = await page.evaluate(() => document.body.innerText);
    for (const c of kase.expectCareer) assert.ok(text.includes(c), `${kase.label} 缺少「${c}」`);
    for (const c of kase.forbidCareer) assert.equal(text.includes(c), false, `${kase.label} 不应出现「${c}」`);
    const widths = await page.evaluate(() => [innerWidth, document.documentElement.scrollWidth]);
    assert.ok(widths[1] <= 320, `${kase.label} 320 窄屏不应横向溢出：${widths}`);
    await fold.tap();
    assert.equal(await fold.evaluate((el) => el.parentElement.open), false, `${kase.label} 再次点击应收起图鉴`);
    assert.deepEqual(errors, [], `${kase.label} 页面不应有脚本异常：${errors.join('; ')}`);
    console.log('OK', kase.label, widths);
    await page.close();
  }
} finally {
  await browser.close();
}
