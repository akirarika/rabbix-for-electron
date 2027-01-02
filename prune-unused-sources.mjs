import { existsSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { join, posix, relative, sep } from 'node:path';

// 构建期源码类型扫描器（宽容，不做引用图摇树）：
// 按 package.json 的运行时入口（main / module / browser / bin / exports 的运行时条件，
// 跳过 types / typings / source / browser / deno / bun / development 与 @ 开头的非运行时条件）判断包类型：
// - JS 包（运行时入口是 .js / .cjs / .mjs）：运行期只加载 JS，包内 .ts / .tsx / .mts / .cts 一律视为原始代码删除；
// - TS 包（运行时入口是 .ts / .tsx / .mts / .cts）：运行期只加载 TS，包内 .js / .cjs / .mjs 一律视为未使用删除；
// - 混合（运行时入口同时包含 JS 与 TS）或无法判定：不删源码文件（宽容，避免动态加载被误删）；
// - 不删除同类型源码中被认为“未被引用”的文件，不做 import/require 引用分析；
// - *.map 与 *.d.ts / *.d.mts / *.d.cts 由 pruneBundledRuntimeFiles 统一删除（始终视为不使用）；
// - .md / .markdown 文档默认删除，但 skills/ 与 assets/ 目录下的 .md 是运行时技能定义（SKILL.md 及 references），保留。

const TS_SOURCE_EXTENSIONS = new Set(['.ts', '.tsx', '.mts', '.cts']);
const JS_SOURCE_EXTENSIONS = new Set(['.js', '.cjs', '.mjs']);
const DOCUMENT_EXTENSIONS = new Set(['.md', '.markdown']);
const NON_RUNTIME_EXPORT_CONDITIONS = new Set(['types', 'typings', 'source', 'browser', 'deno', 'bun', 'development']);

function toPosix(path) {
  return path.split(sep).join('/');
}

function collectPackageDirs(buildPath) {
  const packages = [];
  const visited = new Set();
  const visitDir = (dir) => {
    if (visited.has(dir)) return;
    visited.add(dir);
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name === '.bin') continue;
      const entryPath = join(dir, entry.name);
      if (entry.name !== 'node_modules') {
        visitDir(entryPath);
        continue;
      }
      let nmEntries;
      try {
        nmEntries = readdirSync(entryPath, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const nmEntry of nmEntries) {
        if (!nmEntry.isDirectory() || nmEntry.name === '.bin') continue;
        const nmPath = join(entryPath, nmEntry.name);
        if (nmEntry.name.startsWith('@')) {
          let scopedEntries;
          try {
            scopedEntries = readdirSync(nmPath, { withFileTypes: true });
          } catch {
            continue;
          }
          for (const scopedEntry of scopedEntries) {
            if (!scopedEntry.isDirectory()) continue;
            const pkgDir = join(nmPath, scopedEntry.name);
            if (existsSync(join(pkgDir, 'package.json'))) {
              packages.push(pkgDir);
              visitDir(pkgDir);
            }
          }
        } else if (existsSync(join(nmPath, 'package.json'))) {
          packages.push(nmPath);
          visitDir(nmPath);
        }
      }
    }
  };
  visitDir(buildPath);
  return packages;
}

function collectFiles(pkgDir) {
  const files = new Set();
  const walk = (dir) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (entry.name === 'node_modules') continue;
        walk(join(dir, entry.name));
      } else if (entry.isFile()) {
        files.add(toPosix(relative(pkgDir, join(dir, entry.name))));
      }
    }
  };
  walk(pkgDir);
  return files;
}

function collectExportTargets(node, list) {
  if (typeof node === 'string') {
    // 通配子路径导出（如 ./src/*）不代表整包的主运行时类型，跳过以免误判包类型
    if (!node.includes('*')) list.push(node);
    return;
  }
  if (Array.isArray(node)) {
    for (const item of node) collectExportTargets(item, list);
    return;
  }
  if (node !== null && typeof node === 'object') {
    for (const childKey of Object.keys(node)) {
      if (childKey.startsWith('.') || childKey.startsWith('@') || NON_RUNTIME_EXPORT_CONDITIONS.has(childKey)) continue;
      collectExportTargets(node[childKey], list);
    }
  }
}

function collectTopLevelExportTargets(node, list) {
  if (typeof node === 'string' || Array.isArray(node)) {
    collectExportTargets(node, list);
    return;
  }
  if (node === null || typeof node !== 'object') return;
  for (const key of Object.keys(node)) {
    if (key.startsWith('.')) collectExportTargets(node[key], list);
    else if (!key.startsWith('@') && !NON_RUNTIME_EXPORT_CONDITIONS.has(key)) collectExportTargets(node[key], list);
  }
}

function extensionOfTarget(target) {
  const clean = target.split('?')[0].split('#')[0];
  const ext = posix.extname(clean).toLowerCase();
  if (ext === '') return '';
  return ext;
}

function isSkillDocument(file) {
  const lower = '/' + file.toLowerCase() + '/';
  return lower.includes('/skills/') || lower.includes('/assets/');
}

export function pruneUnusedPackageSources(buildPath) {
  const packageDirs = collectPackageDirs(buildPath);
  const stats = {
    packagesScanned: 0,
    jsPackages: 0,
    tsPackages: 0,
    mixedPackages: 0,
    unknownPackages: 0,
    packagesChanged: 0,
    removedTsSourceFiles: 0,
    removedJsSourceFiles: 0,
    removedSourceFiles: 0,
    removedDocumentFiles: 0,
    filesRemoved: 0,
    bytesRemoved: 0,
    tsPackageNames: [],
    mixedPackageNames: [],
  };
  for (const pkgDir of packageDirs) {
    let pkgJson;
    try {
      pkgJson = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8'));
    } catch {
      continue;
    }
    stats.packagesScanned += 1;
    const pkgName = typeof pkgJson.name === 'string' ? pkgJson.name : '';
    const files = collectFiles(pkgDir);
    const targets = [];
    if (pkgJson.exports !== undefined) collectTopLevelExportTargets(pkgJson.exports, targets);
    for (const field of ['main', 'module', 'browser']) {
      if (typeof pkgJson[field] === 'string') targets.push(pkgJson[field]);
    }
    if (typeof pkgJson.bin === 'string') targets.push(pkgJson.bin);
    else if (pkgJson.bin !== null && typeof pkgJson.bin === 'object') {
      for (const key of Object.keys(pkgJson.bin)) {
        if (typeof pkgJson.bin[key] === 'string') targets.push(pkgJson.bin[key]);
      }
    }
    let hasJsEntry = false;
    let hasTsEntry = false;
    for (const target of targets) {
      const ext = extensionOfTarget(target);
      if (JS_SOURCE_EXTENSIONS.has(ext)) hasJsEntry = true;
      else if (TS_SOURCE_EXTENSIONS.has(ext)) hasTsEntry = true;
    }
    let hasJsFile = false;
    let hasTsFile = false;
    for (const file of files) {
      const ext = posix.extname(file).toLowerCase();
      if (JS_SOURCE_EXTENSIONS.has(ext)) hasJsFile = true;
      else if (TS_SOURCE_EXTENSIONS.has(ext)) hasTsFile = true;
    }
    if (!hasJsEntry && !hasTsEntry) {
      // 入口未声明或入口无法判定类型时：有 JS 源码按 JS 包处理，否则只含 TS 时按 TS 包处理；两者都有按混合处理
      if (hasJsFile && hasTsFile) {
        stats.mixedPackages += 1;
        if (pkgName !== '') stats.mixedPackageNames.push(pkgName);
      } else if (hasTsFile) {
        hasTsEntry = true;
      } else if (hasJsFile) {
        hasJsEntry = true;
      }
    } else if (hasJsEntry && hasTsEntry) {
      stats.mixedPackages += 1;
      if (pkgName !== '') stats.mixedPackageNames.push(pkgName);
    }
    let packageKind = 'unknown';
    if (hasJsEntry && hasTsEntry) packageKind = 'mixed';
    else if (hasTsEntry) packageKind = 'ts';
    else if (hasJsEntry) packageKind = 'js';
    if (packageKind === 'js') stats.jsPackages += 1;
    else if (packageKind === 'ts') {
      stats.tsPackages += 1;
      if (pkgName !== '') stats.tsPackageNames.push(pkgName);
    } else if (packageKind === 'unknown') stats.unknownPackages += 1;

    let changed = false;
    for (const file of files) {
      const ext = posix.extname(file).toLowerCase();
      const isTs = TS_SOURCE_EXTENSIONS.has(ext);
      const isJs = JS_SOURCE_EXTENSIONS.has(ext);
      const isDocument = DOCUMENT_EXTENSIONS.has(ext);
      let remove = false;
      if (isDocument) remove = !isSkillDocument(file);
      else if (packageKind === 'js' && isTs) remove = true;
      else if (packageKind === 'ts' && isJs) remove = true;
      if (!remove) continue;
      const absPath = join(pkgDir, file);
      let size = 0;
      try {
        size = statSync(absPath).size;
      } catch {}
      try {
        rmSync(absPath, { force: true });
        stats.filesRemoved += 1;
        stats.bytesRemoved += size;
        if (isDocument) stats.removedDocumentFiles += 1;
        else {
          stats.removedSourceFiles += 1;
          if (isTs) stats.removedTsSourceFiles += 1;
          else if (isJs) stats.removedJsSourceFiles += 1;
        }
        changed = true;
      } catch {}
    }
    if (changed) stats.packagesChanged += 1;
  }
  return stats;
}
