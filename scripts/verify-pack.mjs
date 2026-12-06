#!/usr/bin/env node
/**
 * 创意工坊 V1 —— 独立零依赖审包 CLI。
 *
 * 用法：
 *   node scripts/verify-pack.mjs <packDirOrZip> [--json]
 *
 * 行为：
 *   - 支持解压目录或 .zip 压缩包；
 *   - 校验存在 error 时返回退出码 1；通过（ok 或仅有 warn）返回退出码 0；
 *   - --json 输出结构化 PackVerifyReport，供 GitHub Actions 自动构建 catalog.json。
 */
import { existsSync, lstatSync } from 'node:fs';
import { resolve } from 'node:path';
import { verifyPackDir, verifyPackZip } from '../src/workshop-schema.ts';

function main() {
  const args = process.argv.slice(2);
  const jsonMode = args.includes('--json');
  let expectedModId;
  let targetArg;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--json') continue;
    if (a.startsWith('--expected-mod-id=')) {
      expectedModId = a.slice('--expected-mod-id='.length).trim() || undefined;
    } else if (a === '--expected-mod-id' && i + 1 < args.length) {
      expectedModId = String(args[++i]).trim() || undefined;
    } else if (!a.startsWith('--') && !targetArg) {
      targetArg = a;
    }
  }

  if (!targetArg) {
    const msg = '用法：node scripts/verify-pack.mjs <packDirOrZip> [--json] [--expected-mod-id <id>]';
    if (jsonMode) {
      console.log(JSON.stringify({ status: 'error', errors: [msg], warnings: [] }, null, 2));
    } else {
      console.error(msg);
    }
    process.exitCode = 1;
    return;
  }

  const target = resolve(targetArg);
  if (!existsSync(target)) {
    const msg = `目标路径不存在：${target}`;
    if (jsonMode) {
      console.log(JSON.stringify({ status: 'error', errors: [msg], warnings: [] }, null, 2));
    } else {
      console.error(`[ERROR] ${msg}`);
    }
    process.exitCode = 1;
    return;
  }

  const st = lstatSync(target);
  const isZip = !st.isDirectory() && target.toLowerCase().endsWith('.zip');
  const report = isZip
    ? verifyPackZip(target, expectedModId ? { expectedModId } : undefined)
    : verifyPackDir(target, expectedModId ? { expectedModId } : undefined);

  if (jsonMode) {
    const out = {
      status: report.status,
      modId: report.modId,
      manifest: report.manifest,
      summary: report.summary,
      fileCount: report.fileCount,
      sizeBytes: report.sizeBytes,
      sha256: report.sha256,
      warnings: report.warnings,
      errors: report.errors,
    };
    console.log(JSON.stringify(out, null, 2));
  } else {
    const badge = report.status === 'ok' ? 'PASS' : report.status === 'warn' ? 'WARN' : 'FAIL';
    const title = report.manifest ? `${report.manifest.name} (${report.modId} v${report.manifest.version})` : report.modId;
    console.log(`[${badge}] ${title}`);
    console.log(
      `  收录：${report.summary.cities} 城 · ${report.summary.jobs} 职 · ${report.summary.recipes} 配方 · ${report.summary.furniture} 家具 · ${report.summary.photos} 照片 ｜ +${report.summary.tokenImpact} tok`,
    );
    console.log(`  体积：${report.fileCount} 个文件 / ${report.sizeBytes} 字节 ｜ sha256: ${report.sha256 || '-'}`);
    if (report.warnings.length > 0) {
      console.log(`  告警（${report.warnings.length}）：`);
      for (const w of report.warnings) console.log(`    - [WARN] ${w}`);
    }
    if (report.errors.length > 0) {
      console.log(`  错误（${report.errors.length}）：`);
      for (const e of report.errors) console.log(`    - [ERR]  ${e}`);
    }
  }

  process.exitCode = report.status === 'error' ? 1 : 0;
}

main();
