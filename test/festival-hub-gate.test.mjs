import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  BASE_HUB_GUIDE_COUNT,
  HubGateError,
  resolveHubEnv,
  verifyHubGit,
  parseHubGuideTables,
  validateGuideDataset,
  verifyHubDistSync,
  verifyHubBuildCompleteness,
  rebuildAndCompareHubDist,
  verifyCandidateHub,
} from '../scripts/verify-candidate-hub.mjs';
import {
  OLD_29_FESTIVAL_IDS,
  buildFestivalManifestPayload,
  serializeManifest,
  verifyManifestText,
  loadManifestFile,
} from '../scripts/export-festival-guides-manifest.mjs';
import { FESTIVAL_RECIPES } from '../src/festival-recipes.ts';

const LOADER_URL = 'file:///E:/Coopanion/resources/app/node_modules/tsx/dist/loader.mjs';
const REPO_ROOT = resolve(new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const GATE_SCRIPT = join(REPO_ROOT, 'scripts/verify-candidate-hub.mjs');
const EXPORT_SCRIPT = join(REPO_ROOT, 'scripts/export-festival-guides-manifest.mjs');

function cleanEnv(extra = {}) {
  const env = { ...process.env };
  for (const k of Object.keys(env)) {
    if (/^(HUB_ROOT|LLFE_DIR|EXPECT_HUB_SHA|FESTIVAL_GUIDES_MANIFEST)$/i.test(k)) delete env[k];
  }
  return { ...env, ...extra };
}

function spawnGate(env) {
  return spawnSync(process.execPath, ['--import', LOADER_URL, GATE_SCRIPT], {
    cwd: REPO_ROOT,
    env,
    encoding: 'utf8',
  });
}

function assertGateErrorCode(fn, code) {
  assert.throws(fn, (e) => e instanceof HubGateError && e.code === code);
}

// Hub 的构建约定为 src/**/*.ts -> dist/**/*.js。期望集只从指定提交读取，不信任工作树或 dist。
function expectedHubFiles(root, sha) {
  const paths = execFileSync('git', ['-C',root,'ls-tree','-rz','--name-only',sha,'--','src'], {encoding:'utf8'});
  const files = paths.split('\0').filter(p=>p.endsWith('.ts') && !p.endsWith('.d.ts'))
    .map(p=>p.slice('src/'.length,-3)+'.js').sort();
  for (const required of ['app.js','index.js','routes/market.js','services/item-guides.js','services/item-guides-extra.js']) {
    assert.ok(files.includes(required), '锁定提交缺少 '+required+' 的源码');
  }
  const place=sha==='ef535ea75be3cd9a989c61024cdd51c0e00ea042';
  const exchange=sha==='00d0bf8273e29a82e35d5a911dbc185e3b342bff' || sha==='72a99475e984bf15e7ec5e0a834f33872b7ca582';
  if (exchange) {
    assert.equal(files.length,48);
    for (const path of ['services/town-heritage.js','routes/exchange-ui.js','services/exchange-sources.js','services/town-exchanges.js']) {
      assert.ok(files.includes(path),path);
    }
    for (const [path,hash] of [
      ['sql/034_town_journey_place.sql','1D87DCC9D13AF1C928E51596E56A1D98B6AC578AC7D9A13C8B3BC086BCCBF727'],
      ['sql/035_town_exchanges.sql','A76733C640CC9A74888A2A83205EE0A9B8C7F6775005A4839504D1676D2BF4FF'],
    ]) {
      const blob=execFileSync('git',['-C',root,'show',sha+':'+path]);
      assert.equal(createHash('sha256').update(blob).digest('hex').toUpperCase(),hash,path);
    }
  }
  if (place || sha==='53bcd7bb82597a30b327884ea551791aee901967') {
    assert.equal(files.length,45);
    assert.ok(files.includes('services/town-heritage.js'));
  }
  if (place || exchange) {
    for (const path of ['db/migrate.js','db/seed-data.js','db/seed.js','index.js','routes/towns.js','services/mayor.js']) {
      assert.ok(files.includes(path),path);
    }
    const migration='sql/034_town_journey_place.sql';
    assert.equal(execFileSync('git',['-C',root,'ls-tree','--name-only',sha,'--',migration],{encoding:'utf8'}).trim(),migration);
  }
  return files;
}

function assertHubBuild(root, sha, check) {
  assert.equal(execFileSync('git',['-C',root,'rev-parse','HEAD'],{encoding:'utf8'}).trim(),sha);
  assert.equal(check.rebuiltSha,sha);
  const expected=expectedHubFiles(root,sha);
  const dist=join(root,'dist');
  const actual=readdirSync(dist,{recursive:true,withFileTypes:true}).filter(ent=>!ent.isDirectory()).map(ent=>{
    assert.ok(ent.isFile(),'产物必须是普通文件');
    return relative(dist,join(ent.parentPath,ent.name)).replaceAll('\\','/');
  }).sort();
  assert.deepEqual(actual,expected);
  assert.equal(check.rebuiltFiles,expected.length,'同 SHA 隔离重建须逐字节校验每个产物');
  return expected;
}

/** 从 Hub 历史提交离线导出并 tsc 编译，得到一份真实配套的旧源码 + 旧产物（供隐藏源码/产物负例使用）。 */
function compileHistoricalHubCommit(cloneDir, commit, nodeModulesDir) {
  const workDir = mkdtempSync(join(tmpdir(), 'life-hub-old-commit-'));
  try {
    const archive = execFileSync('git', ['-C', cloneDir, 'archive', '--format=tar', commit], { maxBuffer: 128 * 1024 * 1024 });
    const tar = spawnSync('tar', ['-xf', '-', '-C', workDir], { input: archive, maxBuffer: 16 * 1024 * 1024 });
    assert.equal(tar.status, 0, `历史 Hub 提交 ${commit.slice(0, 7)} 解包失败`);
    symlinkSync(nodeModulesDir, join(workDir, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');
    const tsc = join(nodeModulesDir, 'typescript', 'bin', 'tsc');
    execFileSync(process.execPath, [tsc, '-p', join(workDir, 'tsconfig.json')], {
      cwd: workDir,
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: 16 * 1024 * 1024,
    });
    return {
      oldSource: readFileSync(join(workDir, 'src/routes/market.ts')),
      oldJs: readFileSync(join(workDir, 'dist/routes/market.js')),
    };
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}

function makeTempGitRepo({ dirty = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'life-hub-gate-repo-'));
  execFileSync('git', ['init', '-q'], { cwd: dir });
  execFileSync('git', ['config', 'user.email', 'test@example.test'], { cwd: dir });
  execFileSync('git', ['config', 'user.name', 'test'], { cwd: dir });
  writeFileSync(join(dir, 'README.md'), 'fixture\n', 'utf8');
  execFileSync('git', ['add', 'README.md'], { cwd: dir });
  execFileSync('git', ['commit', '-q', '-m', 'init'], { cwd: dir });
  const sha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: dir, encoding: 'utf8' }).trim();
  if (dirty) writeFileSync(join(dir, 'dirty.txt'), 'dirty\n', 'utf8');
  return { dir, sha, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

const THIRD_FIELD_TABLES = new Set([
  'WORKSHOP_GUIDES', 'SPECIALTY_GUIDES', 'NORDIC_SPECIALTY_GUIDES', 'JOB_OUTPUT_GUIDES', 'ARTS_OUTPUT_GUIDES',
]);
const MAIN_TABLES = ['RAW_GUIDES', 'RAW_ALIASES', 'WORKSHOP_GUIDES', 'DISH_GUIDES', 'SPECIALTY_GUIDES', 'NORDIC_SPECIALTY_GUIDES', 'JOB_OUTPUT_GUIDES', 'ARTS_OUTPUT_GUIDES'];

function renderGuideTableSource(tableName, entries) {
  const rows = entries.map((e) => {
    const third = THIRD_FIELD_TABLES.has(tableName) ? `, ${JSON.stringify(e.category)}` : '';
    return `  [${JSON.stringify(e.name)}, ${e.price}${third}],`;
  });
  return `const ${tableName} = [\n${rows.join('\n')}\n];`;
}

function buildGuideModuleSource(parsed, { omitNewDishNames = new Set() } = {}) {
  const tableSource = (name) => renderGuideTableSource(
    name,
    parsed.tables.find((t) => t.name === name).entries.filter((e) => !omitNewDishNames.has(e.name)),
  );
  const main = [
    ...MAIN_TABLES.map(tableSource),
    `const OFFICIAL_GUIDE_MAP = new Map();`,
    `for (const [name, price] of RAW_GUIDES) OFFICIAL_GUIDE_MAP.set(name, { price, category: 'produce', kind: 'raw' });`,
    `for (const [name, price] of RAW_ALIASES) OFFICIAL_GUIDE_MAP.set(name, { price, category: 'produce', kind: 'raw' });`,
    `for (const [name, price, category] of WORKSHOP_GUIDES) OFFICIAL_GUIDE_MAP.set(name, { price, category, kind: 'workshop' });`,
    `for (const [name, price] of DISH_GUIDES) OFFICIAL_GUIDE_MAP.set(name, { price, category: 'food', kind: 'dish' });`,
    `// 旧名与现行菜名同价：清蒸芦花肥鳜鱼 → 清蒸鲜肥鳜鱼（68）。`,
    `OFFICIAL_GUIDE_MAP.set('清蒸芦花肥鳜鱼', { price: 68, category: 'food', kind: 'dish' });`,
    `for (const [name, price, category] of SPECIALTY_GUIDES) OFFICIAL_GUIDE_MAP.set(name, { price, category, kind: 'specialty' });`,
    `for (const [name, price, category] of NORDIC_SPECIALTY_GUIDES) OFFICIAL_GUIDE_MAP.set(name, { price, category, kind: 'specialty' });`,
    `for (const [name, price, category] of JOB_OUTPUT_GUIDES) OFFICIAL_GUIDE_MAP.set(name, { price, category, kind: 'job_output' });`,
    `for (const [name, price, category] of ARTS_OUTPUT_GUIDES) OFFICIAL_GUIDE_MAP.set(name, { price, category, kind: 'arts_output' });`,
    `export function lookupOfficialGuide(itemName) { return OFFICIAL_GUIDE_MAP.get(itemName) ?? null; }`,
    `export function lookupOfficialGuidePrice(itemName) { return OFFICIAL_GUIDE_MAP.get(itemName)?.price ?? 1; }`,
    `export function officialGuideStockCap(itemName, category) { const entry = OFFICIAL_GUIDE_MAP.get(itemName); if (entry) return entry.kind === 'raw' ? 99 : 50; return category === 'produce' ? 99 : 50; }`,
    `export function officialGuideEntryCount() { return OFFICIAL_GUIDE_MAP.size; }`,
    '',
  ].join('\n');
  const extra = [
    `export ${tableSource('NORDIC_SPECIALTY_GUIDES')}`,
    `export ${tableSource('JOB_OUTPUT_GUIDES')}`,
    `export ${tableSource('ARTS_OUTPUT_GUIDES')}`,
    '',
  ].join('\n');
  return { main, extra };
}

/** 生成干净旧 913 Hub 夹具（git 仓库 + 完整 dist），用于 oldClean/unmapped CLI 回归。 */
function makeOldCleanHubFixture(parsedPost, manifest) {
  const dir = mkdtempSync(join(tmpdir(), 'life-hub-old-clean-'));
  const newNames = new Set(manifest.toAddToDishGuides.map((d) => d.name));
  const { main, extra } = buildGuideModuleSource(parsedPost, { omitNewDishNames: newNames });
  const appSource = 'export const app = true;\nexport const index = true;\n';
  const writeBoth = (relNoExt, content) => {
    const tsPath = join(dir, 'src', `${relNoExt}.ts`);
    const jsPath = join(dir, 'dist', `${relNoExt}.js`);
    mkdirSync(resolve(tsPath, '..'), { recursive: true });
    mkdirSync(resolve(jsPath, '..'), { recursive: true });
    writeFileSync(tsPath, content, 'utf8');
    writeFileSync(jsPath, content, 'utf8');
  };
  writeBoth('services/item-guides', main);
  writeBoth('services/item-guides-extra', extra);
  writeBoth('app', appSource);
  writeBoth('index', appSource);
  execFileSync('git', ['init', '-q'], { cwd: dir });
  execFileSync('git', ['config', 'user.email', 'test@example.test'], { cwd: dir });
  execFileSync('git', ['config', 'user.name', 'test'], { cwd: dir });
  execFileSync('git', ['add', '-A'], { cwd: dir });
  execFileSync('git', ['commit', '-q', '-m', 'old 913 clean fixture'], { cwd: dir });
  const sha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: dir, encoding: 'utf8' }).trim();
  return { dir, sha, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

test('① 门禁环境解析与 CLI：缺 HUB_ROOT / 缺 EXPECT_HUB_SHA / 双设冲突 / 目录不存在 / 错 SHA / 脏树 一律 FAIL', () => {
  assertGateErrorCode(() => resolveHubEnv({}), 'ENV_MISSING_HUB');
  assertGateErrorCode(() => resolveHubEnv({ HUB_ROOT: 'D:/coopanion/llfe' }), 'ENV_MISSING_SHA');
  assertGateErrorCode(() => resolveHubEnv({ HUB_ROOT: 'D:/coopanion/llfe', EXPECT_HUB_SHA: 'abc' }), 'ENV_BAD_SHA');
  assertGateErrorCode(() => resolveHubEnv({ HUB_ROOT: 'D:/a', LLFE_DIR: 'D:/b', EXPECT_HUB_SHA: 'a'.repeat(40) }), 'ENV_CONFLICT');
  const same = resolveHubEnv({ HUB_ROOT: 'D:/coopanion/llfe', LLFE_DIR: 'd:\\coopanion\\llfe\\', EXPECT_HUB_SHA: 'A'.repeat(40) });
  assert.equal(same.expectSha, 'a'.repeat(40));
  const byLlfe = resolveHubEnv({ LLFE_DIR: 'D:/coopanion/llfe', EXPECT_HUB_SHA: 'a'.repeat(40) });
  assert.equal(byLlfe.hubRoot.toLowerCase(), resolve('D:/coopanion/llfe').toLowerCase());

  let r = spawnGate(cleanEnv());
  assert.notEqual(r.status, 0, '缺环境变量必须非零退出');
  assert.match(r.stderr, /ENV_MISSING_HUB/);
  r = spawnGate(cleanEnv({ HUB_ROOT: 'D:/coopanion/llfe' }));
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /ENV_MISSING_SHA/);
  r = spawnGate(cleanEnv({ HUB_ROOT: 'D:/coopanion/llfe', LLFE_DIR: 'D:/coopanion/other', EXPECT_HUB_SHA: 'a'.repeat(40) }));
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /ENV_CONFLICT/);
  r = spawnGate(cleanEnv({ HUB_ROOT: join(tmpdir(), 'life-hub-gate-no-such-dir-xyz'), EXPECT_HUB_SHA: 'a'.repeat(40) }));
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /HUB_MISSING/);

  const clean = makeTempGitRepo();
  const dirty = makeTempGitRepo({ dirty: true });
  try {
    r = spawnGate(cleanEnv({ HUB_ROOT: clean.dir, EXPECT_HUB_SHA: 'b'.repeat(40), FESTIVAL_GUIDES_MANIFEST: join(clean.dir, 'missing.json') }));
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /HUB_SHA_MISMATCH/);
    r = spawnGate(cleanEnv({
      HUB_ROOT: dirty.dir,
      EXPECT_HUB_SHA: dirty.sha,
      FESTIVAL_GUIDES_MANIFEST: join(dirty.dir, 'missing.json'),
      GIT_CONFIG_COUNT: '1',
      GIT_CONFIG_KEY_0: 'status.showUntrackedFiles',
      GIT_CONFIG_VALUE_0: 'no',
    }));
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /HUB_DIRTY/);
    assertGateErrorCode(() => verifyHubGit({ hubRoot: dirty.dir, expectSha: dirty.sha }), 'HUB_DIRTY');
    r = spawnGate(cleanEnv({ HUB_ROOT: clean.dir, EXPECT_HUB_SHA: clean.sha, FESTIVAL_GUIDES_MANIFEST: join(clean.dir, 'missing.json') }));
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /清单文件不存在/);
  } finally {
    clean.cleanup();
    dirty.cleanup();
  }
});

test('② 强制候选门禁只接受 post：真实 gannet 候选（1033/120/120/0）通过，清单与三字段/价格/库存上限产物契约一致', async () => {
  const envInfo = resolveHubEnv(); // 未提供 HUB_ROOT/EXPECT_HUB_SHA 时这里直接 FAIL（绝不静默跳过）
  const summary = await verifyCandidateHub();
  assert.equal(summary.ok, true);
  assert.equal(summary.mode, 'post', '强制候选必须为 post 模式，旧 pre 不再允许通过');
  assert.equal(summary.preflightOnly, false);
  assert.equal(summary.hubSha, envInfo.expectSha);
  assert.equal(summary.hubRoot.toLowerCase(), envInfo.hubRoot.toLowerCase());
  assert.equal(summary.expectSha.toLowerCase(), envInfo.expectSha);
  assert.equal(summary.allFestivalDishes, 149);
  assert.equal(summary.addedUniqueNameCount, 120);
  assert.equal(summary.oldVerified, 29);
  assert.equal(summary.addedCount, 120);
  assert.equal(summary.addedVerified, 120, '新增 120 道必须全部可查');
  assert.equal(summary.toAddPending, 0, 'post 模式不得再有待追加项');
  assert.equal(summary.hubEntryCount, 913 + 120);
  assert.equal(summary.srcCount, 913 + 120);
  assert.equal(summary.distCount, 913 + 120);
  assert.equal(summary.priceCapVerified, true);
  const files = assertHubBuild(envInfo.hubRoot,envInfo.expectSha,summary);
  assert.equal(summary.distFilesVerified,files.length);
  assert.equal(summary.manualAliasPrice, 68);

  const { manifest, sha256 } = loadManifestFile(envInfo.manifestPath);
  assert.equal(summary.manifestSha256, sha256);
  assert.equal(manifest.allFestivalDishes.length, 149);
  assert.equal(manifest.toAddToDishGuides.length, 120);
  assert.equal(manifest.addedUniqueNameCount, 120);
  assert.equal(manifest.baselineSha, execFileSync('git', ['merge-base', 'HEAD', 'main'], { cwd: REPO_ROOT, encoding: 'utf8' }).trim().toLowerCase());
  assert.equal(manifest.lifeCommitSha, execFileSync('git', ['rev-parse', 'HEAD'], { cwd: REPO_ROOT, encoding: 'utf8' }).trim().toLowerCase());
  const manifestText = readFileSync(envInfo.manifestPath);
  assert.notEqual(manifestText[0], 0xef, '清单必须 UTF-8 无 BOM');
  assert.doesNotMatch(manifestText.toString('utf8'), /\r\n|\r/, '清单必须 LF 换行');
  assert.ok(manifestText.toString('utf8').endsWith('\n'), '清单以 LF 结尾');
  const toAddByName = new Map(manifest.toAddToDishGuides.map((d) => [d.name, d.price]));
  assert.equal(toAddByName.get('冬至白菜豆腐羊肉暖锅'), FESTIVAL_RECIPES.find((r) => r.name === '冬至白菜豆腐羊肉暖锅')?.suggestedPrice);
  assert.equal(toAddByName.get('江南鲜肉汤圆'), FESTIVAL_RECIPES.find((r) => r.name === '江南鲜肉汤圆')?.suggestedPrice);
  assert.equal(new Set(manifest.toAddToDishGuides.map((d) => d.name)).size, 120);
  for (const oldId of OLD_29_FESTIVAL_IDS) {
    const d = manifest.allFestivalDishes.find((x) => x.id === oldId);
    assert.ok(d, `清单缺少旧 29 道：${oldId}`);
    assert.equal(toAddByName.has(d.name), false, `旧 29 道不应出现在 toAddToDishGuides：${d.name}`);
  }

  // 真实 llfe 三字段 / 价格 / 库存上限查询：旧 29 与新增 120 全部精确命中
  const itemGuidesUrl = pathToFileURL(join(envInfo.hubRoot, 'src/services/item-guides.ts')).href;
  const hubMod = await import(`${itemGuidesUrl}?hubtest=${Date.now()}`);
  assert.equal(hubMod.officialGuideEntryCount(), 1033);
  for (const oldId of OLD_29_FESTIVAL_IDS) {
    const d = manifest.allFestivalDishes.find((x) => x.id === oldId);
    assert.deepEqual(hubMod.lookupOfficialGuide(d.name), { category: 'food', kind: 'dish', price: d.suggestedPrice }, `旧节庆菜查询不一致：${d.name}`);
  }
  for (const [name, price] of toAddByName) {
    assert.deepEqual(hubMod.lookupOfficialGuide(name), { category: 'food', kind: 'dish', price }, `新增节庆菜查询不一致：${name}`);
  }
  assert.deepEqual(hubMod.lookupOfficialGuide('清蒸芦花肥鳜鱼'), { category: 'food', kind: 'dish', price: 68 });
  assert.equal(hubMod.lookupOfficialGuidePrice('清蒸芦花肥鳜鱼'), 68, '产物价格函数必须与源码一致');
  assert.equal(hubMod.officialGuideStockCap('香葱与罗勒'), 99, 'raw 类库存上限 99');
  assert.equal(hubMod.officialGuideStockCap('炭烤红薯'), 50, '非 raw 类库存上限 50');

  const cli = spawnGate(cleanEnv({ ...process.env }));
  assert.equal(cli.status, 0, `候选 Hub 门禁 CLI 应通过：${cli.stderr}`);
  const cliOut = JSON.parse(cli.stdout);
  assert.equal(cliOut.ok, true);
  assert.equal(cliOut.mode, 'post');
  assert.equal(cliOut.hubEntryCount, 1033);
  assert.equal(cliOut.addedVerified, 120);
  assert.equal(cliOut.toAddPending, 0);
  assert.equal(cliOut.manifestSha256, sha256);

  const tmpOut = join(mkdtempSync(join(tmpdir(), 'life-manifest-reexport-')), 'reexport.json');
  const re = spawnSync(process.execPath, ['--import', LOADER_URL, EXPORT_SCRIPT, '--out', tmpOut], {
    cwd: REPO_ROOT,
    env: cleanEnv({ ...process.env }),
    encoding: 'utf8',
  });
  try {
    assert.equal(re.status, 0, `干净树重导出失败：${re.stderr}`);
    assert.equal(readFileSync(tmpOut, 'utf8'), manifestText.toString('utf8'), '重导出清单必须逐字节一致');
  } finally {
    rmSync(resolve(tmpOut, '..'), { recursive: true, force: true });
  }
});

test('③ 负例：新菜实际存在校验（漏菜/错价/同价异 kind）、旧 29 与手工别名、后表覆盖、dist 价格/库存行为不同步、清单摘要不符', async () => {
  const envInfo = resolveHubEnv();
  const { manifest } = loadManifestFile(envInfo.manifestPath);
  const parsed = parseHubGuideTables(envInfo.hubRoot);
  const srcMod = await import(`${pathToFileURL(join(envInfo.hubRoot, 'src/services/item-guides.ts')).href}?neg=${Date.now()}`);
  const srcLookup = (name) => srcMod.lookupOfficialGuide(name);
  const baseSummary = validateGuideDataset({ parsed, lookup: srcLookup, manifest });
  assert.equal(baseSummary.mode, 'post');
  assert.equal(baseSummary.addedVerified, 120);
  assert.equal(baseSummary.toAddPending, 0);

  const cloneParsed = () => ({
    ...parsed,
    ordered: new Map(parsed.ordered),
    tables: parsed.tables.map((t) => ({ ...t, entries: [...t.entries] })),
    overrides: parsed.overrides.map((o) => ({ ...o, previous: o.previous ? { ...o.previous } : o.previous, next: { ...o.next } })),
    manualAliases: parsed.manualAliases.map((m) => ({ ...m })),
  });
  const oldDish = manifest.allFestivalDishes.find((d) => d.name === '八宝暖心腊八粥');
  const newDish = manifest.allFestivalDishes.find((d) => d.name === '冬至白菜豆腐羊肉暖锅');
  assert.ok(oldDish && newDish);

  // 新菜：漏查询、同价异 kind、错价（必须强制新增 120 道真实存在）
  {
    const missingLookup = (name) => (name === newDish.name ? null : srcLookup(name));
    assertGateErrorCode(() => validateGuideDataset({ parsed: cloneParsed(), lookup: missingLookup, manifest }), 'NEW_DISH_MISSING_DISH');
    const badKind = (name) => (name === newDish.name
      ? { category: 'food', kind: 'specialty', price: newDish.suggestedPrice }
      : srcLookup(name));
    assertGateErrorCode(() => validateGuideDataset({ parsed: cloneParsed(), lookup: badKind, manifest }), 'NEW_DISH_KIND_MISMATCH');
    const badPrice = (name) => (name === newDish.name
      ? { category: 'food', kind: 'dish', price: newDish.suggestedPrice + 1 }
      : srcLookup(name));
    assertGateErrorCode(() => validateGuideDataset({ parsed: cloneParsed(), lookup: badPrice, manifest }), 'NEW_DISH_PRICE_MISMATCH');
    const p = cloneParsed();
    p.ordered.set(newDish.name, { ...p.ordered.get(newDish.name), price: newDish.suggestedPrice + 1 });
    assertGateErrorCode(() => validateGuideDataset({ parsed: p, lookup: srcLookup, manifest }), 'NEW_DISH_PRICE_MISMATCH');
  }
  // 旧 29 道：同价异 kind、漏菜、错价
  {
    const badLookup = (name) => (name === oldDish.name
      ? { category: 'food', kind: 'specialty', price: oldDish.suggestedPrice }
      : srcLookup(name));
    assertGateErrorCode(() => validateGuideDataset({ parsed: cloneParsed(), lookup: badLookup, manifest }), 'OLD_DISH_KIND_MISMATCH');
    const p = cloneParsed();
    p.ordered.delete(oldDish.name);
    const missingLookup = (name) => (name === oldDish.name ? null : srcLookup(name));
    assertGateErrorCode(() => validateGuideDataset({ parsed: p, lookup: missingLookup, manifest }), 'MISSING_DISH');
    const p2 = cloneParsed();
    p2.ordered.set(oldDish.name, { ...p2.ordered.get(oldDish.name), price: oldDish.suggestedPrice + 1 });
    const wrongPrice = (name) => (name === oldDish.name
      ? { category: 'food', kind: 'dish', price: oldDish.suggestedPrice + 1 }
      : srcLookup(name));
    assertGateErrorCode(() => validateGuideDataset({ parsed: p2, lookup: wrongPrice, manifest }), 'PRICE_MISMATCH');
  }
  // 后表覆盖：DISH_GUIDES 条目被移到 SPECIALTY_GUIDES；以及跨表重名记录
  {
    const p = cloneParsed();
    p.ordered.set(newDish.name, { ...p.ordered.get(newDish.name), table: 'SPECIALTY_GUIDES' });
    assertGateErrorCode(() => validateGuideDataset({ parsed: p, lookup: srcLookup, manifest }), 'TABLE_OVERRIDE');
    const p2 = cloneParsed();
    p2.overrides.push({
      name: newDish.name,
      previous: { ...p2.ordered.get(newDish.name) },
      next: { ...p2.ordered.get(newDish.name), table: 'SPECIALTY_GUIDES' },
    });
    assertGateErrorCode(() => validateGuideDataset({ parsed: p2, lookup: srcLookup, manifest }), 'TABLE_OVERRIDE');
  }
  // 旧名手工别名错价 / 同价异 kind
  {
    const aliasLookup = (name) => (name === '清蒸芦花肥鳜鱼'
      ? { category: 'food', kind: 'dish', price: 67 }
      : srcLookup(name));
    assertGateErrorCode(() => validateGuideDataset({ parsed: cloneParsed(), lookup: aliasLookup, manifest }), 'MANUAL_ALIAS_PRICE_MISMATCH');
    const aliasKind = (name) => (name === '清蒸芦花肥鳜鱼'
      ? { category: 'food', kind: 'specialty', price: 68 }
      : srcLookup(name));
    assertGateErrorCode(() => validateGuideDataset({ parsed: cloneParsed(), lookup: aliasKind, manifest }), 'MANUAL_ALIAS_KIND_MISMATCH');
  }
  // dist 产物行为校验：漏条目、条目数、lookupOfficialGuidePrice 与源码不一致、officialGuideStockCap 与源码不一致
  {
    const distMod = await import(`${pathToFileURL(join(envInfo.hubRoot, 'dist/services/item-guides.js')).href}?negdist=${Date.now()}`);
    const fakeDistMissing = {
      officialGuideEntryCount: () => distMod.officialGuideEntryCount(),
      lookupOfficialGuide: (name) => (name === newDish.name ? null : distMod.lookupOfficialGuide(name)),
      lookupOfficialGuidePrice: (name) => distMod.lookupOfficialGuidePrice(name),
      officialGuideStockCap: (name, cat) => distMod.officialGuideStockCap(name, cat),
    };
    assertGateErrorCode(() => verifyHubDistSync({ hubRoot: envInfo.hubRoot, parsed, srcMod, distMod: fakeDistMissing, manifest }), 'HUB_DIST_MISSING_DISH');
    const fakeDistCount = {
      officialGuideEntryCount: () => distMod.officialGuideEntryCount() - 1,
      lookupOfficialGuide: (name) => distMod.lookupOfficialGuide(name),
      lookupOfficialGuidePrice: (name) => distMod.lookupOfficialGuidePrice(name),
      officialGuideStockCap: (name, cat) => distMod.officialGuideStockCap(name, cat),
    };
    assertGateErrorCode(() => verifyHubDistSync({ hubRoot: envInfo.hubRoot, parsed, srcMod, distMod: fakeDistCount, manifest }), 'HUB_DIST_OUT_OF_SYNC');
    const fakeDistPrice = {
      officialGuideEntryCount: () => distMod.officialGuideEntryCount(),
      lookupOfficialGuide: (name) => distMod.lookupOfficialGuide(name),
      lookupOfficialGuidePrice: (name) => (name === '清蒸芦花肥鳜鱼' ? 1 : distMod.lookupOfficialGuidePrice(name)),
      officialGuideStockCap: (name, cat) => distMod.officialGuideStockCap(name, cat),
    };
    assertGateErrorCode(() => verifyHubDistSync({ hubRoot: envInfo.hubRoot, parsed, srcMod, distMod: fakeDistPrice, manifest }), 'HUB_DIST_PRICE_OUT_OF_SYNC');
    const fakeDistCap = {
      officialGuideEntryCount: () => distMod.officialGuideEntryCount(),
      lookupOfficialGuide: (name) => distMod.lookupOfficialGuide(name),
      lookupOfficialGuidePrice: (name) => distMod.lookupOfficialGuidePrice(name),
      officialGuideStockCap: () => 99,
    };
    assertGateErrorCode(() => verifyHubDistSync({ hubRoot: envInfo.hubRoot, parsed, srcMod, distMod: fakeDistCap, manifest }), 'HUB_DIST_STOCKCAP_OUT_OF_SYNC');
    const fakeDistExtraField = {
      officialGuideEntryCount: () => distMod.officialGuideEntryCount(),
      lookupOfficialGuide: (name) => (name === newDish.name
        ? { category: 'food', kind: 'dish', price: newDish.suggestedPrice, other: true }
        : distMod.lookupOfficialGuide(name)),
      lookupOfficialGuidePrice: (name) => distMod.lookupOfficialGuidePrice(name),
      officialGuideStockCap: (name, cat) => distMod.officialGuideStockCap(name, cat),
    };
    assertGateErrorCode(() => verifyHubDistSync({ hubRoot: envInfo.hubRoot, parsed, srcMod, distMod: fakeDistExtraField, manifest }), 'HUB_DIST_BAD_SHAPE');
  }
  // 产物缺失：dist/app.js 缺失或整个 dist 缺失必须 FAIL
  {
    const tmp = mkdtempSync(join(tmpdir(), 'life-hub-dist-check-'));
    try {
      cpSync(join(envInfo.hubRoot, 'src'), join(tmp, 'src'), { recursive: true });
      mkdirSync(join(tmp, 'dist', 'services'), { recursive: true });
      cpSync(join(envInfo.hubRoot, 'dist', 'services', 'item-guides.js'), join(tmp, 'dist', 'services', 'item-guides.js'));
      assertGateErrorCode(() => verifyHubBuildCompleteness(tmp), 'HUB_DIST_INCOMPLETE');
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
    const tmp2 = mkdtempSync(join(tmpdir(), 'life-hub-dist-missing-'));
    try {
      mkdirSync(join(tmp2, 'src'), { recursive: true });
      writeFileSync(join(tmp2, 'src', 'app.ts'), 'export const x = 1;\n', 'utf8');
      assertGateErrorCode(() => verifyHubBuildCompleteness(tmp2), 'HUB_DIST_MISSING');
    } finally {
      rmSync(tmp2, { recursive: true, force: true });
    }
  }
  // 同 SHA 隔离重建逐文件比对：非空过期路由、错误入口、产物同价重复行均必须 FAIL
  {
    const cloneDir = mkdtempSync(join(tmpdir(), 'life-hub-dist-rebuild-'));
    const prevNm = process.env.HUB_NODE_MODULES;
    try {
      execFileSync('git', ['clone', '--quiet', '--no-hardlinks', envInfo.hubRoot, cloneDir]);
      execFileSync('git', ['checkout', '--quiet', '--detach', envInfo.expectSha], { cwd: cloneDir });
      cpSync(join(envInfo.hubRoot, 'dist'), join(cloneDir, 'dist'), { recursive: true });
      process.env.HUB_NODE_MODULES = join(envInfo.hubRoot, 'node_modules');
      const cleanRebuild = rebuildAndCompareHubDist(cloneDir, envInfo.expectSha);
      const files = assertHubBuild(cloneDir,envInfo.expectSha,cleanRebuild);

      // 仅在临时克隆做缺件、多件、同数量换名。有效内容换了位置也必须报文件集不符。
      const dist=join(cloneDir,'dist');
      const victim=join(dist,files.includes('routes/mayor.js')?'routes/mayor.js':'routes/market.js');
      const extra=join(dist,'unexpected.js');
      const original=readFileSync(victim);
      const rejectSet=()=>assertGateErrorCode(()=>rebuildAndCompareHubDist(cloneDir,envInfo.expectSha),'HUB_DIST_FILE_SET_MISMATCH');
      unlinkSync(victim);
      rejectSet();
      writeFileSync(extra,original);
      rejectSet();
      writeFileSync(victim,original);
      rejectSet();
      unlinkSync(extra);

      if (files.includes('services/town-heritage.js')) {
        const heritage=join(dist,'services/town-heritage.js');
        const content=readFileSync(heritage);
        unlinkSync(heritage);
        rejectSet();
        writeFileSync(extra,content);
        rejectSet();
        unlinkSync(extra);
        writeFileSync(heritage,original);
        assertGateErrorCode(()=>rebuildAndCompareHubDist(cloneDir,envInfo.expectSha),'HUB_DIST_CONTENT_MISMATCH');
        writeFileSync(heritage,content);
      }

      const routePath = join(cloneDir, 'dist', 'routes', 'market.js');
      const origRoute = readFileSync(routePath);
      writeFileSync(routePath, `${origRoute.toString('utf8')}\n// stale-route-fixture\n`, 'utf8');
      assertGateErrorCode(() => rebuildAndCompareHubDist(cloneDir, envInfo.expectSha), 'HUB_DIST_CONTENT_MISMATCH');
      writeFileSync(routePath, origRoute);

      const appPath = join(cloneDir, 'dist', 'app.js');
      const origApp = readFileSync(appPath);
      writeFileSync(appPath, 'export const unrelated = 1;\n', 'utf8');
      assertGateErrorCode(() => rebuildAndCompareHubDist(cloneDir, envInfo.expectSha), 'HUB_DIST_CONTENT_MISMATCH');
      writeFileSync(appPath, origApp);

      const guidePath = join(cloneDir, 'dist', 'services', 'item-guides.js');
      const origGuide = readFileSync(guidePath, 'utf8');
      const rowText = `["${newDish.name}", ${newDish.suggestedPrice ?? newDish.price}],`;
      assert.ok(origGuide.includes(rowText), `编译产物应包含新增菜同价行用于重复行故障注入：${rowText}`);
      writeFileSync(guidePath, origGuide.replace(rowText, `${rowText}\n    ${rowText}`), 'utf8');
      assertGateErrorCode(() => rebuildAndCompareHubDist(cloneDir, envInfo.expectSha), 'HUB_DIST_CONTENT_MISMATCH');
      writeFileSync(guidePath, origGuide);

      // 重建函数只从锁定 SHA 的 Git 对象取内容：只传旧提交 SHA 但目录仍是干净 gannet 必须失败
      const prior='544eb24e06fc20f5ac5bb0a7b2074dcfc0ca3bd3';
      const samePaths=expectedHubFiles(cloneDir,prior).join('\0')===files.join('\0');
      assertGateErrorCode(() => rebuildAndCompareHubDist(cloneDir,prior),
        samePaths ? 'HUB_DIST_CONTENT_MISMATCH' : 'HUB_DIST_FILE_SET_MISMATCH');

      // assume-unchanged / skip-worktree 隐藏已跟踪旧源码：无论配套旧产物还是保留正确产物，只要工作树源码与锁定提交不一致就必须拒绝
      const oldCommit = '3fe4cc3945fb4e6774b3e6cf02893e5bc2fe67db';
      const oldPair = compileHistoricalHubCommit(cloneDir, oldCommit, process.env.HUB_NODE_MODULES || join(envInfo.hubRoot, 'node_modules'));
      const marketSrcRel = 'src/routes/market.ts';
      const marketJsRel = 'dist/routes/market.js';
      const marketSrcPath = join(cloneDir, 'src', 'routes', 'market.ts');
      const marketJsPath = join(cloneDir, 'dist', 'routes', 'market.js');
      const origMarketSrc = readFileSync(marketSrcPath);
      const origMarketJs = readFileSync(marketJsPath);
      assert.notDeepEqual(oldPair.oldSource, origMarketSrc, '历史旧源码必须与锁定提交源码不同');
      assert.notDeepEqual(oldPair.oldJs, origMarketJs, '历史旧产物必须与锁定提交产物不同');
      for (const flag of ['assume-unchanged', 'skip-worktree']) {
        try {
          // 仅隐藏旧源码 + 锁定提交正确产物（正是上轮漏过的组合）
          writeFileSync(marketSrcPath, oldPair.oldSource);
          execFileSync('git', ['-C', cloneDir, 'update-index', `--${flag}`, '--', marketSrcRel]);
          try {
            const hiddenStatus = execFileSync('git', ['-C', cloneDir, 'status', '--porcelain', '--untracked-files=all'], { encoding: 'utf8' }).trim();
            assert.equal(hiddenStatus, '', `夹具应验证 ${flag} 隐藏已跟踪源码改动`);
            assert.equal(readFileSync(marketJsPath).equals(origMarketJs), true, '此时 dist 仍为锁定提交的正确产物');
            await assert.rejects(
              () => verifyCandidateHub({
                env: { ...process.env, HUB_ROOT: cloneDir, EXPECT_HUB_SHA: envInfo.expectSha, HUB_NODE_MODULES: process.env.HUB_NODE_MODULES || join(envInfo.hubRoot, 'node_modules') },
                manifestPath: envInfo.manifestPath,
              }),
              (e) => e instanceof HubGateError && e.code === 'HUB_HIDDEN_TRACKED_MISMATCH',
            );
            const cliHidden = spawnGate(cleanEnv({
              ...process.env,
              HUB_ROOT: cloneDir,
              EXPECT_HUB_SHA: envInfo.expectSha,
              HUB_NODE_MODULES: process.env.HUB_NODE_MODULES || join(envInfo.hubRoot, 'node_modules'),
            }));
            assert.notEqual(cliHidden.status, 0, `${flag} 仅隐藏旧源码 + 正确产物时 CLI 必须非零退出`);
            assert.match(cliHidden.stderr, /HUB_HIDDEN_TRACKED_MISMATCH/);

            // 隐藏配套旧 TS + 旧 JS（旧源码与历史提交离线编译产物成对）也必须拒绝
            writeFileSync(marketJsPath, oldPair.oldJs);
            await assert.rejects(
              () => verifyCandidateHub({
                env: { ...process.env, HUB_ROOT: cloneDir, EXPECT_HUB_SHA: envInfo.expectSha, HUB_NODE_MODULES: process.env.HUB_NODE_MODULES || join(envInfo.hubRoot, 'node_modules') },
                manifestPath: envInfo.manifestPath,
              }),
              (e) => e instanceof HubGateError && e.code === 'HUB_HIDDEN_TRACKED_MISMATCH',
            );
            const cliPaired = spawnGate(cleanEnv({
              ...process.env,
              HUB_ROOT: cloneDir,
              EXPECT_HUB_SHA: envInfo.expectSha,
              HUB_NODE_MODULES: process.env.HUB_NODE_MODULES || join(envInfo.hubRoot, 'node_modules'),
            }));
            assert.notEqual(cliPaired.status, 0, `${flag} 隐藏配套旧 TS+JS 时 CLI 必须非零退出`);
            assert.match(cliPaired.stderr, /HUB_HIDDEN_TRACKED_MISMATCH/);
          } finally {
            execFileSync('git', ['-C', cloneDir, 'update-index', `--no-${flag}`, '--', marketSrcRel]);
          }
        } finally {
          writeFileSync(marketSrcPath, origMarketSrc);
          writeFileSync(marketJsPath, origMarketJs);
        }
      }
      // 正常无隐藏标记的干净候选仍可通过完整门禁（恢复后）
      {
        const cleanStatus = execFileSync('git', ['-C', cloneDir, 'status', '--porcelain', '--untracked-files=all'], { encoding: 'utf8' }).trim();
        assert.equal(cleanStatus, '');
      }
    } finally {
      if (prevNm === undefined) delete process.env.HUB_NODE_MODULES;
      else process.env.HUB_NODE_MODULES = prevNm;
      rmSync(cloneDir, { recursive: true, force: true });
    }
  }
  // 清单摘要不符：篡改 manifestSha256、篡改内容、加 BOM、非规范格式
  {
    const payload = buildFestivalManifestPayload(FESTIVAL_RECIPES, {
      baselineSha: manifest.baselineSha,
      lifeCommitSha: manifest.lifeCommitSha,
    });
    const text = serializeManifest(payload);
    const originalSha = verifyManifestText(text).sha256;
    const tamperedSha = text.replace(originalSha, '0'.repeat(64));
    assert.throws(() => verifyManifestText(tamperedSha), /清单摘要不符/);
    const obj = JSON.parse(text);
    obj.allFestivalDishes[0].suggestedPrice += 1;
    const tamperedBody = `${JSON.stringify(obj, null, 2)}\n`;
    assert.throws(() => verifyManifestText(tamperedBody), /清单摘要不符/);
    assert.throws(() => verifyManifestText(`\uFEFF${text}`), /BOM/);
    assert.throws(() => verifyManifestText(text.replace(/\n/g, '\r\n')), /非规范格式/);
  }
  // 清单自校验 SHA 正常，但内容与当前源码不一致（清单过期/摘要不符）
  {
    const staleDishes = FESTIVAL_RECIPES.map((r) => (r.name === '冬至赤豆甜粥' ? { ...r, suggestedPrice: r.suggestedPrice + 1 } : r));
    const stalePayload = buildFestivalManifestPayload(staleDishes, {
      baselineSha: manifest.baselineSha,
      lifeCommitSha: manifest.lifeCommitSha,
    });
    const tmpDir = mkdtempSync(join(tmpdir(), 'life-stale-manifest-'));
    const stalePath = join(tmpDir, 'festival-dish-guides.json');
    writeFileSync(stalePath, serializeManifest(stalePayload), 'utf8');
    try {
      await assert.rejects(
        () => verifyCandidateHub({ env: { ...process.env }, manifestPath: stalePath }),
        (e) => e instanceof HubGateError && e.code === 'MANIFEST_STALE_OR_MISMATCH',
      );
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  }
});

test('④ 源码逐条枚举唯一性：表达式重复行/普通重复行/非法条目必须报错；干净旧 913 表默认 post 拒绝且仅显式 old-preflight 可用', async () => {
  const envInfo = resolveHubEnv();
  const { manifest } = loadManifestFile(envInfo.manifestPath);
  const parsedPost = parseHubGuideTables(envInfo.hubRoot);
  const newDish = manifest.toAddToDishGuides[0];
  assert.ok(newDish);

  // 合成带表达式重复行的源码（["...", 21 as const]）：必须逐条枚举并检出重复
  const mainSrc = readFileSync(join(envInfo.hubRoot, 'src/services/item-guides.ts'), 'utf8');
  const extraSrc = readFileSync(join(envInfo.hubRoot, 'src/services/item-guides-extra.ts'), 'utf8');
  const tmp = mkdtempSync(join(tmpdir(), 'life-hub-parse-neg-'));
  try {
    const svcDir = join(tmp, 'src', 'services');
    mkdirSync(svcDir, { recursive: true });
    const dupLine = `  [${JSON.stringify(newDish.name)}, ${newDish.price} as const],\n`;
    const dupSrc = mainSrc.replace(/(const DISH_GUIDES[^\n]*= \[\r?\n)/, `$1${dupLine}`);
    writeFileSync(join(svcDir, 'item-guides.ts'), dupSrc, 'utf8');
    writeFileSync(join(svcDir, 'item-guides-extra.ts'), extraSrc, 'utf8');
    const parsedDup = parseHubGuideTables(tmp);
    assert.equal(parsedDup.overrides.length, 1, '表达式重复行必须被枚举并识别为重复');
    assert.equal(parsedDup.overrides[0].name, newDish.name);
    const srcMod = await import(`${pathToFileURL(join(envInfo.hubRoot, 'src/services/item-guides.ts')).href}?parse=${Date.now()}`);
    assertGateErrorCode(() => validateGuideDataset({ parsed: parsedDup, lookup: srcMod.lookupOfficialGuide, manifest }), 'TABLE_OVERRIDE');

    // 普通重复行同样报错
    const dupPlain = mainSrc.replace(/(const DISH_GUIDES[^\n]*= \[\r?\n)/, `$1  [${JSON.stringify(newDish.name)}, ${newDish.price}],\n`);
    writeFileSync(join(svcDir, 'item-guides.ts'), dupPlain, 'utf8');
    const parsedPlain = parseHubGuideTables(tmp);
    assert.equal(parsedPlain.overrides.length, 1);
    assertGateErrorCode(() => validateGuideDataset({ parsed: parsedPlain, lookup: srcMod.lookupOfficialGuide, manifest }), 'TABLE_OVERRIDE');

    // 无法解析的条目必须显式报错而不是漏读
    const badSrc = mainSrc.replace(/(const DISH_GUIDES[^\n]*= \[\r?\n)/, `$1  ["坏条目", 1 + 2],\n`);
    writeFileSync(join(svcDir, 'item-guides.ts'), badSrc, 'utf8');
    assert.throws(
      () => parseHubGuideTables(tmp),
      (e) => e instanceof HubGateError && (e.code === 'HUB_TABLE_UNPARSEABLE' || e.code === 'HUB_SOURCE_UNPARSEABLE'),
    );

    // 非字面量手工覆盖（const aliasName = '...'; OFFICIAL_GUIDE_MAP.set(aliasName, ...)）必须报错
    const namedOverride = mainSrc
      + `\nconst aliasName = ${JSON.stringify(newDish.name)};\n`
      + `OFFICIAL_GUIDE_MAP.set(aliasName, { price: ${newDish.price}, category: 'food', kind: 'dish' });\n`;
    writeFileSync(join(svcDir, 'item-guides.ts'), namedOverride, 'utf8');
    assertGateErrorCode(() => parseHubGuideTables(tmp), 'HUB_MANUAL_ALIAS_UNPARSEABLE');

    // 字面量重复手工覆盖仍应被枚举并判重
    const literalOverride = mainSrc
      + `\nOFFICIAL_GUIDE_MAP.set(${JSON.stringify(newDish.name)}, { price: ${newDish.price}, category: 'food', kind: 'dish' });\n`;
    writeFileSync(join(svcDir, 'item-guides.ts'), literalOverride, 'utf8');
    const parsedLiteral = parseHubGuideTables(tmp);
    assert.equal(parsedLiteral.overrides.length, 1);
    assertGateErrorCode(() => validateGuideDataset({ parsed: parsedLiteral, lookup: srcMod.lookupOfficialGuide, manifest }), 'TABLE_OVERRIDE');
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }

  // 干净旧 913 表（独立夹具 + 真实 CLI）：默认强制候选入口必须 FAIL，显式 old-preflight 才通过
  const oldHub = makeOldCleanHubFixture(parsedPost, manifest);
  try {
    const oldParsed = parseHubGuideTables(oldHub.dir);
    assert.equal(oldParsed.ordered.size, BASE_HUB_GUIDE_COUNT);
    const oldSrcMod = await import(`${pathToFileURL(join(oldHub.dir, 'src/services/item-guides.ts')).href}?old=${Date.now()}`);
    assertGateErrorCode(
      () => validateGuideDataset({ parsed: oldParsed, lookup: oldSrcMod.lookupOfficialGuide, manifest }),
      'MODE_NOT_POST',
    );
    const preflight = validateGuideDataset({ parsed: oldParsed, lookup: oldSrcMod.lookupOfficialGuide, manifest, mode: 'old-preflight' });
    assert.equal(preflight.mode, 'old-preflight');
    assert.equal(preflight.preflightOnly, true);
    assert.equal(preflight.hubEntryCount, 913);
    assert.equal(preflight.addedVerified, 0);
    assert.equal(preflight.toAddPending, 120);

    const r = spawnGate(cleanEnv({
      HUB_ROOT: oldHub.dir,
      EXPECT_HUB_SHA: oldHub.sha,
      FESTIVAL_GUIDES_MANIFEST: envInfo.manifestPath,
    }));
    assert.notEqual(r.status, 0, '干净旧 913 表绝不能通过强制候选门禁');
    assert.match(r.stderr, /MODE_NOT_POST|旧 913 条基线指导价表/);
    assert.doesNotMatch(r.stdout, /"ok":true/);
  } finally {
    oldHub.cleanup();
  }

  // 旧表 lookup 对新菜全为 null（unmapped）也绝不能通过
  const envSrcMod = await import(`${pathToFileURL(join(envInfo.hubRoot, 'src/services/item-guides.ts')).href}?unmapped=${Date.now()}`);
  const unmappedLookup = (name) => {
    if (manifest.toAddToDishGuides.some((d) => d.name === name)) return null;
    return envSrcMod.lookupOfficialGuide(name);
  };
  assertGateErrorCode(() => validateGuideDataset({ parsed: parsedPost, lookup: unmappedLookup, manifest }), 'NEW_DISH_MISSING_DISH');
});

test('⑤ Life 来源门禁：未跟踪脏文件与缺少 main 基线一律 FAIL；错误 baseline 清单 FAIL', async () => {
  const envInfo = resolveHubEnv();
  const { manifest } = loadManifestFile(envInfo.manifestPath);
  const cloneDir = mkdtempSync(join(tmpdir(), 'life-hub-life-clone-'));
  try {
    execFileSync('git', ['clone', '--quiet', '--no-hardlinks', REPO_ROOT, cloneDir]);
    execFileSync('git', ['checkout', '--quiet', '--detach', manifest.lifeCommitSha], { cwd: cloneDir });
    execFileSync('git', ['update-ref', 'refs/heads/main', manifest.baselineSha], { cwd: cloneDir });

    // 仅未跟踪文件：Life 脏目录必须 FAIL（含 git status.showUntrackedFiles=no 配置也不得掩盖）
    writeFileSync(join(cloneDir, 'untracked-dirty.txt'), 'dirty\n', 'utf8');
    await assert.rejects(
      () => verifyCandidateHub({
        env: { ...process.env },
        manifestPath: envInfo.manifestPath,
        lifeRepoRoot: cloneDir,
      }),
      (e) => e instanceof HubGateError && e.code === 'LIFE_DIRTY',
    );
    const prevConfig = {
      count: process.env.GIT_CONFIG_COUNT,
      k0: process.env.GIT_CONFIG_KEY_0,
      v0: process.env.GIT_CONFIG_VALUE_0,
    };
    process.env.GIT_CONFIG_COUNT = '1';
    process.env.GIT_CONFIG_KEY_0 = 'status.showUntrackedFiles';
    process.env.GIT_CONFIG_VALUE_0 = 'no';
    try {
      const hiddenList = execFileSync('git', ['status', '--porcelain'], { cwd: cloneDir, encoding: 'utf8' }).trim();
      assert.equal(hiddenList, '', '夹具应模拟 showUntrackedFiles=no 隐藏未跟踪文件');
      await assert.rejects(
        () => verifyCandidateHub({
          env: { ...process.env },
          manifestPath: envInfo.manifestPath,
          lifeRepoRoot: cloneDir,
        }),
        (e) => e instanceof HubGateError && e.code === 'LIFE_DIRTY',
      );
    } finally {
      if (prevConfig.count === undefined) delete process.env.GIT_CONFIG_COUNT; else process.env.GIT_CONFIG_COUNT = prevConfig.count;
      if (prevConfig.k0 === undefined) delete process.env.GIT_CONFIG_KEY_0; else process.env.GIT_CONFIG_KEY_0 = prevConfig.k0;
      if (prevConfig.v0 === undefined) delete process.env.GIT_CONFIG_VALUE_0; else process.env.GIT_CONFIG_VALUE_0 = prevConfig.v0;
    }
    rmSync(join(cloneDir, 'untracked-dirty.txt'));

    // assume-unchanged / skip-worktree 隐藏已跟踪源码改动：git status 为空，但工作树与锁定 HEAD 不一致必须 FAIL
    const hiddenLifeRel = 'src/festival-recipes.ts';
    const hiddenLifePath = join(cloneDir, 'src', 'festival-recipes.ts');
    const origLifeSrc = readFileSync(hiddenLifePath);
    for (const flag of ['assume-unchanged', 'skip-worktree']) {
      writeFileSync(hiddenLifePath, Buffer.concat([origLifeSrc, Buffer.from('\n// hidden stale source\n', 'utf8')]));
      execFileSync('git', ['-C', cloneDir, 'update-index', `--${flag}`, '--', hiddenLifeRel]);
      try {
        const hiddenStatus = execFileSync('git', ['-C', cloneDir, 'status', '--porcelain', '--untracked-files=all'], { encoding: 'utf8' }).trim();
        assert.equal(hiddenStatus, '', `夹具应验证 Life ${flag} 隐藏已跟踪源码改动`);
        await assert.rejects(
          () => verifyCandidateHub({
            env: { ...process.env },
            manifestPath: envInfo.manifestPath,
            lifeRepoRoot: cloneDir,
          }),
          (e) => e instanceof HubGateError && e.code === 'LIFE_HIDDEN_TRACKED_MISMATCH',
        );
      } finally {
        execFileSync('git', ['-C', cloneDir, 'update-index', `--no-${flag}`, '--', hiddenLifeRel]);
        writeFileSync(hiddenLifePath, origLifeSrc);
      }
    }

    // 删除 main 引用：merge-base 基线来源缺失必须 FAIL（不得回退信任清单 baselineSha）
    execFileSync('git', ['update-ref', '-d', 'refs/heads/main'], { cwd: cloneDir });
    await assert.rejects(
      () => verifyCandidateHub({
        env: { ...process.env },
        manifestPath: envInfo.manifestPath,
        lifeRepoRoot: cloneDir,
      }),
      (e) => e instanceof HubGateError && e.code === 'LIFE_BASELINE_MISSING',
    );
  } finally {
    rmSync(cloneDir, { recursive: true, force: true });
  }

  // 存在 main 但清单 baselineSha 被改成 40 个 a 并重算摘要：必须 FAIL
  {
    const payload = buildFestivalManifestPayload(FESTIVAL_RECIPES, {
      baselineSha: 'a'.repeat(40),
      lifeCommitSha: manifest.lifeCommitSha,
    });
    const tmpDir = mkdtempSync(join(tmpdir(), 'life-bad-baseline-manifest-'));
    const badPath = join(tmpDir, 'festival-dish-guides.json');
    writeFileSync(badPath, serializeManifest(payload), 'utf8');
    try {
      await assert.rejects(
        () => verifyCandidateHub({ env: { ...process.env }, manifestPath: badPath }),
        (e) => e instanceof HubGateError && e.code === 'MANIFEST_BASELINE_MISMATCH',
      );
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  }
});
