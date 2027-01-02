import { FusesPlugin } from '@electron-forge/plugin-fuses';
import { FuseV1Options, FuseVersion } from '@electron/fuses';
import { copyFileSync, existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { verifyBoxBoot } from './verify-box-boot.mjs';
import { pruneUnusedPackageSources } from './prune-unused-sources.mjs';

const requireFromConfig = createRequire(import.meta.url);
const electronProjectDir = fileURLToPath(new URL('.', import.meta.url));
const requireBuiltinShimPath = join(electronProjectDir, 'require-builtin-shim.cjs');

// 裁剪不进入生产运行的体积：
// - @deepseek-ai/libreoffice-kit-* 平台包（win32-x64 约 190MB）只服务 office-kit 的文档转换，机箱宿主启动不依赖它；
// - 类型声明（*.d.ts / *.d.mts / *.d.cts）、*.tsbuildinfo、*.pdb 调试符号、C++ 源文件（*.cc / *.h）与 sourcemap（*.map）
//   只在开发/构建期使用，运行期不会读取。保留 *.ts 与 *.md：DSH 运行时可能读取包内 docs/ 与 src/（dsh-doc 技能），
//   且 Electron 侧去 Vite 后可能需要直接运行 TS 源码。
// *.ts / *.tsx / .js 源码与 *.md 文档不在这里一刀切：交给 pruneUnusedPackageSources 按包入口类型处理
// （JS 包删 TS 原始代码、TS 包删 JS、skills/assets 下技能定义 md 保留、其余文档删除；*.map 与 *.d.ts 仍在此处统一删除）。
// 删除在 electron-forge prune 之后、宿主自检之前完成，任何嵌套层级的上述文件与 LibreOffice 平台包都会一并清掉。
export function pruneBundledRuntimeFiles(buildPath) {
  const stack = [buildPath];
  for (let i = 0; i < stack.length; i++) {
    const dir = stack[i];
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const entryPath = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (basename(dir) === '@deepseek-ai' && entry.name.startsWith('libreoffice-kit-')) {
          rmSync(entryPath, { recursive: true, force: true });
          continue;
        }
        stack.push(entryPath);
      } else if (entry.isFile()) {
        const isDeclaration = entry.name.endsWith('.d.ts') || entry.name.endsWith('.d.mts') || entry.name.endsWith('.d.cts');
        const isRemovable = isDeclaration || entry.name.endsWith('.tsbuildinfo') || entry.name.endsWith('.pdb') || entry.name.endsWith('.cc') || entry.name.endsWith('.h') || entry.name.endsWith('.map');
        if (isRemovable) rmSync(entryPath, { force: true });
      }
    }
  }
}

// node-addon-require-builtin 的原生 addon 不支持 Electron 46 的运行时指纹，
// 把打包产物里的 addon JS 入口替换为纯 JS 实现（Node 内部模块经 --expose-internals 加载）。
// 在 prune 之后、宿主自检之前执行；任何嵌套层级的 node_modules 下的同名包都一并替换。
export function installRequireBuiltinShim(buildPath) {
  if (!existsSync(requireBuiltinShimPath)) {
    throw new Error(`找不到 require-builtin shim：${requireBuiltinShimPath}`);
  }
  const targets = [];
  const stack = [buildPath];
  for (let i = 0; i < stack.length; i++) {
    const dir = stack[i];
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const entryPath = join(dir, entry.name);
      if (entry.name === 'node-addon-require-builtin') {
        const entryFile = join(entryPath, 'lib', 'index.js');
        if (existsSync(entryFile)) targets.push(entryFile);
        continue;
      }
      stack.push(entryPath);
    }
  }
  if (targets.length === 0) {
    throw new Error('找不到 node-addon-require-builtin/lib/index.js，无法安装 require-builtin shim');
  }
  for (const target of targets) copyFileSync(requireBuiltinShimPath, target);
  return targets.length;
}

// dsh-experimental-inspector 的 Worker 用 execArgv: [] 启动，而它的入口会加载 dsh-app-boot 的
// worker/profile-resolution-bootstrap；该 bootstrap 在 Worker 内安装 profile 解析拦截时需要
// requireBuiltin 加载 Node 内部模块。Electron 46 下原生 addon 不可用，必须让这个 Worker 带
// --expose-internals（Worker 的 execArgv 只有显式传入才生效）。包存在时必须恰好命中替换，
// 匹配不到就报错，提示 DSH 升级后需要复查此补丁；包不存在时返回 0。
export function patchDshWorkerInternals(buildPath) {
  const targets = [];
  const stack = [buildPath];
  for (let i = 0; i < stack.length; i++) {
    const dir = stack[i];
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const entryPath = join(dir, entry.name);
      if (entry.name === 'dsh-experimental-inspector') {
        const target = join(entryPath, 'lib', 'index.js');
        if (existsSync(target)) targets.push(target);
        continue;
      }
      stack.push(entryPath);
    }
  }
  let patched = 0;
  for (const target of targets) {
    const source = readFileSync(target, 'utf8');
    const marker = 'execArgv: []';
    if (!source.includes(marker)) {
      throw new Error(`dsh-experimental-inspector 中找不到 ${marker}，DSH 升级后需要复查 Worker 的 --expose-internals 补丁：${target}`);
    }
    writeFileSync(target, source.split(marker).join("execArgv: ['--expose-internals']"));
    patched += 1;
  }
  return patched;
}

// 机箱设置页里可以手工启用的浏览器操作 / 电脑操作插件：这几个包必须保留在打包产物里；
// 其余实验性组件（dsh-experimental-*）、DSH 浏览器 UI（dsh-client-ui-*）、CUA 投屏与动画（dsh-cua-animations / dsh-app-cast）、
// 语音识别（sherpa-onnx*）以及 Office/文档生成能力（dsh-office-kit / dsh-skill-office / dsh-tool-document / libreoffice-kit*）仍整包剔除。
export const KEPT_BOX_PLUGIN_PACKAGES = new Set([
  '@deepseek-ai/dsh-browser-use',
  '@deepseek-ai/dsh-experimental-browser-use-playwright-mcp',
  '@deepseek-ai/dsh-experimental-browser-use-runtime',
  '@deepseek-ai/dsh-computer-use',
  '@deepseek-ai/dsh-cua',
  '@deepseek-ai/dsh-cua-windows',
  '@deepseek-ai/dsh-cua-macos',
]);

// 用户确认未在机箱中启用的可选组件包，打包期整包剔除（嵌套 node_modules 同样处理）：
// 实验性组件（dsh-experimental-*）、DSH 浏览器 UI（dsh-client-ui-*）、CUA（dsh-cua*）、
// 语音识别（sherpa-onnx*）以及 Office/文档生成能力（dsh-office-kit / dsh-skill-office / dsh-tool-document / libreoffice-kit*）。
// 机箱插件（浏览器操作 / 电脑操作）在 KEPT_BOX_PLUGIN_PACKAGES 里，不在剔除之列；先删包再跑源码扫描，避免对即将删除的包做无谓扫描。
export function pruneUnusedOptionalPackages(buildPath) {
  const removed = [];
  const stack = [buildPath];
  for (let i = 0; i < stack.length; i++) {
    const dir = stack[i];
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const entryPath = join(dir, entry.name);
      const parentName = basename(dir);
      const isPackageDir = existsSync(join(entryPath, 'package.json'));
      if (isPackageDir && parentName === 'node_modules') {
        if (entry.name === 'sherpa-onnx' || entry.name.startsWith('sherpa-onnx-')) {
          rmSync(entryPath, { recursive: true, force: true });
          removed.push(entry.name);
          continue;
        }
      } else if (isPackageDir && parentName === '@deepseek-ai' && !KEPT_BOX_PLUGIN_PACKAGES.has('@deepseek-ai/' + entry.name)) {
        if (
          entry.name.startsWith('dsh-experimental-') ||
          entry.name.startsWith('dsh-client-ui-') ||
          entry.name.startsWith('dsh-cua') ||
          entry.name.startsWith('dsh-office-') ||
          entry.name === 'dsh-frame-forwarding' ||
          entry.name === 'dsh-skill-office' ||
          entry.name === 'dsh-tool-document' ||
          entry.name === 'libreoffice-kit' ||
          entry.name.startsWith('libreoffice-kit-')
        ) {
          rmSync(entryPath, { recursive: true, force: true });
          removed.push('@deepseek-ai/' + entry.name);
          continue;
        }
      }
      stack.push(entryPath);
    }
  }
  return removed;
}

// 多平台预编译二进制只保留目标平台/架构：
// - koffi/build/koffi/<platform>_<arch>/ 只留目标平台（linux 额外保留同 arch 的 musl 目录）
// - 各包 prebuilds/<platform>-<arch>/ 只留目标平台（node-pty、libreoffice-kit 等）
// - node-pty/third_party/conpty/<version>/win10-<arch>/ 只留目标架构
export function pruneNonTargetPlatformBinaries(buildPath, platform, arch) {
  const koffiKeep = new Set([platform + '_' + arch]);
  if (platform === 'linux') koffiKeep.add('musl_' + arch);
  const prebuildKeep = platform + '-' + arch;
  const conptyKeep = 'win10-' + arch;
  const platformArchDir = /^(win32|darwin|linux)-(x64|arm64|ia32|arm)$/;
  const conptyArchDir = /^win10-(x64|arm64|ia32|arm)$/;
  let removedDirs = 0;
  const stack = [buildPath];
  for (let i = 0; i < stack.length; i++) {
    const dir = stack[i];
    const dirPosix = dir.split(sep).join('/');
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const entryPath = join(dir, entry.name);
      if (dirPosix.endsWith('/koffi/build/koffi') && !koffiKeep.has(entry.name)) {
        rmSync(entryPath, { recursive: true, force: true });
        removedDirs += 1;
        continue;
      }
      if (basename(dir) === 'prebuilds' && platformArchDir.test(entry.name) && entry.name !== prebuildKeep) {
        rmSync(entryPath, { recursive: true, force: true });
        removedDirs += 1;
        continue;
      }
      if (/third_party\/conpty\/[^/]+$/.test(dirPosix) && conptyArchDir.test(entry.name) && entry.name !== conptyKeep) {
        rmSync(entryPath, { recursive: true, force: true });
        removedDirs += 1;
        continue;
      }
      stack.push(entryPath);
    }
  }
  return removedDirs;
}

// 静态资产放 asar 外的 resources/（extraResource），让更新器按文件逐个更新；
// 源码/依赖（node_modules 等）仍打进 app.asar。存在才加入，开发/测试目录可能没有 web 构建产物。
const extraResourceCandidates = [
  'src/web',
  'src/box-memes',
  'src/zpaqfranz.exe',
  'src/7za.exe',
  'src/favicon-dev.png',
  'src/favicon.icns',
  'src/favicon.ico',
  'src/favicon.png',
  'src/tray-bw-dev.png',
  'src/tray-bw.png',
  'src/tray-dev.png',
  'src/tray.png',
];
const extraResource = [];
for (const relativePath of extraResourceCandidates) {
  const absolutePath = join(electronProjectDir, relativePath);
  if (existsSync(absolutePath)) extraResource.push(absolutePath);
}

// packageAfterPrune 阶段启动自检需要目标平台的 Electron 可执行文件；
// electron 包的 index.js 返回当前平台的二进制路径（缺失时会触发下载）。
function resolveElectronExecutable() {
  return requireFromConfig('electron');
}

export default {
  packagerConfig: {
    // node_modules 与主进程源码进 app.asar（大幅减少文件数）；静态资产走 extraResource 放 resources/（asar 外）
    // 原生模块与可执行文件不能从 asar 内直接加载：unpack 表达式把它们放 app.asar.unpacked，更新器仍当独立文件处理
    // （@electron/packager 的 asar.unpack 是单个 minimatch glob，默认只解 .node，这里补上 dll/exe 等）
    asar: {
      unpack: '**/{.**,**}/**/*.{node,dll,exe,so,dylib}',
    },
    extraResource,
    // 静态资产由 extraResource 复制到 resources/，这里从 app（asar）里排除
    ignore: [
      /^\/src\/web(\/|$)/,
      /^\/src\/box-memes(\/|$)/,
      /^\/src\/zpaqfranz\.exe$/,
      /^\/src\/7za\.exe$/,
      /^\/src\/favicon[^/]*$/,
      /^\/src\/tray[^/]*$/,
    ],
    icon: './src/favicon',
    osxSign: {},
    appBundleId: 'link.kecream.app',
  },
  rebuildConfig: {},
  makers: [
    {
      name: '@electron-forge/maker-zip',
      platforms: ['win32'],
      config: {
        name: 'rabbix',
      },
    },
    {
      name: '@electron-forge/maker-zip',
      platforms: ['linux'],
      config: {
        name: 'rabbix',
      },
    },
    {
      name: '@electron-forge/maker-zip',
      platforms: ['darwin'],
      config: {
        name: 'rabbix',
      },
    },
    {
      name: '@electron-forge/maker-dmg',
      platforms: ['darwin'],
      config: (arch) => ({
        name: 'rabbix',
        format: 'ULFO',
        additionalDMGOptions: {
          window: {
            size: {
              width: 660,
              height: 400,
            },
          },
        },
      }),
    },
  ],
  publishers: [
    {
      name: '@electron-forge/publisher-github',
      config: {
        repository: {
          owner: 'akirarika',
          name: 'rabbix-for-electron',
        },
        prerelease: false,
        draft: true,
        generateNotes: true,
      },
    },
  ],
  plugins: [
    new FusesPlugin({
      version: FuseVersion.V1,
      // 机箱宿主子进程用 Electron 自身以 ELECTRON_RUN_AS_NODE=1 运行，必须保留 RunAsNode fuse
      [FuseV1Options.RunAsNode]: true,
      [FuseV1Options.EnableCookieEncryption]: true,
      [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
      [FuseV1Options.EnableNodeCliInspectArguments]: false,
      [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: false,
      [FuseV1Options.OnlyLoadAppFromAsar]: false,
    }),
  ],
  hooks: {
    // prune 之后真实启动一次机箱宿主 worker：依赖剪枝只按 dependencies / optionalDependencies 遍历，
    // peerDependencies 携带的运行依赖会被删掉，只有真实 boot 才能发现（详见 verify-box-boot.mjs）
    packageAfterPrune: async (forgeConfig, buildPath, electronVersion, platform, arch) => {
      pruneBundledRuntimeFiles(buildPath);
      console.log('  🧹 已裁剪 LibreOffice 引擎平台包、类型声明、调试符号与 sourcemap');
      const removedPackages = pruneUnusedOptionalPackages(buildPath);
      console.log(`  🧹 已剔除未启用的可选组件包（${removedPackages.length} 个）`);
      const removedBinaryDirs = pruneNonTargetPlatformBinaries(buildPath, platform, arch);
      console.log(`  🧹 已裁剪非目标平台预编译目录（${removedBinaryDirs} 个）`);
      const sourceStats = pruneUnusedPackageSources(buildPath);
      const tsNames = sourceStats.tsPackageNames.slice(0, 6).join(', ');
      const mixedNames = sourceStats.mixedPackageNames.slice(0, 6).join(', ');
      console.log(
        `  🧹 源码类型扫描：${sourceStats.packagesScanned} 个包（JS 包 ${sourceStats.jsPackages}、TS 包 ${sourceStats.tsPackages}、混合 ${sourceStats.mixedPackages}、未判定 ${sourceStats.unknownPackages}），` +
          `删除 ${sourceStats.filesRemoved} 文件 / ${(sourceStats.bytesRemoved / 1024 / 1024).toFixed(1)} MiB` +
          `（TS 源码 ${sourceStats.removedTsSourceFiles}、JS 源码 ${sourceStats.removedJsSourceFiles}、文档 ${sourceStats.removedDocumentFiles}）` +
          (tsNames === '' ? '' : `；TS 包：${tsNames}${sourceStats.tsPackageNames.length > 6 ? ' 等' : ''}`) +
          (mixedNames === '' ? '' : `；混合包：${mixedNames}${sourceStats.mixedPackageNames.length > 6 ? ' 等' : ''}`),
      );
      const shimCount = installRequireBuiltinShim(buildPath);
      console.log(`  🩹 已安装 require-builtin JS shim（${shimCount} 处）`);
      const workerPatchCount = patchDshWorkerInternals(buildPath);
      if (workerPatchCount > 0) console.log(`  🩹 已为 ${workerPatchCount} 个 inspector Worker 补上 --expose-internals`);
      const workerPath = join(buildPath, 'src', 'box-host-worker.mjs');
      if (!existsSync(workerPath)) return;
      if (platform !== process.platform || arch !== process.arch) {
        console.log(`  ⏭️ 跳过机箱宿主自检（目标 ${platform}-${arch} 与当前 ${process.platform}-${process.arch} 不同，无法运行目标平台二进制）`);
        return;
      }
      const electronExecutable = resolveElectronExecutable();
      console.log(`  🩺 机箱宿主自检（electron ${electronVersion}, ${platform}-${arch}）...`);
      const startedAt = Date.now();
      await verifyBoxBoot(buildPath, electronExecutable);
      console.log(`  ✅ 机箱宿主自检通过（${Date.now() - startedAt}ms）`);
    },
    // asar 打包完成后再跑一次宿主自检：确认真实布局（app.asar + app.asar.unpacked + resources/ 静态资产）下，
    // RunAsNode 能启动 asar 内的 worker 并从 asar 内的 node_modules 解析 DSH 依赖
    postPackage: async (forgeConfig, packageResult) => {
      const { platform, arch, outputPaths } = packageResult;
      if (platform !== process.platform || arch !== process.arch) {
        console.log(`  ⏭️ 跳过 asar 后机箱宿主自检（目标 ${platform}-${arch} 与当前 ${process.platform}-${process.arch} 不同）`);
        return;
      }
      for (const outputPath of outputPaths) {
        const resourcesDir = join(outputPath, 'resources');
        if (!existsSync(join(resourcesDir, 'app.asar'))) continue;
        const executablePath =
          platform === 'win32'
            ? join(outputPath, 'rabbix.exe')
            : platform === 'darwin'
              ? join(outputPath, 'rabbix.app', 'Contents', 'MacOS', 'rabbix')
              : join(outputPath, 'rabbix');
        if (!existsSync(executablePath)) {
          console.log(`  ⚠️ 找不到打包后的可执行文件，跳过 asar 自检：${executablePath}`);
          continue;
        }
        console.log(`  🩺 机箱宿主自检（asar 打包后，${platform}-${arch}）...`);
        const startedAt = Date.now();
        await verifyBoxBoot(resourcesDir, executablePath);
        console.log(`  ✅ 机箱宿主自检通过（${Date.now() - startedAt}ms）`);
      }
    },
  },
};
