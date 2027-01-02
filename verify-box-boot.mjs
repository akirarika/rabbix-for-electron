// 打包产物的机箱宿主自检：让 Electron 自身（ELECTRON_RUN_AS_NODE=1、--expose-internals）加载打包后
// 的 node_modules 启动一次 box-host-worker，等待它把 DSH 内核真正 boot 到 ready。
// 支持两种布局：
// - asar：<resources>/app.asar（worker 与 node_modules 都在 asar 内；传给 Electron 的路径是 asar 内路径）；
// - 目录：<resources/app>（asar 打包之前的 packageAfterPrune 阶段，以及旧的目录布局）。
// 依赖剪枝（@electron/packager 的 afterPrune）只按 package.json 的 dependencies / optionalDependencies 遍历，
// peerDependencies 携带的运行依赖会被整包删掉；只有真实执行一遍宿主，才能在构建阶段发现这类缺失
// （例如 dsh-app-boot 静态 import 的 cordis-plugin-group），而不是等到用户创建机箱时才报 BOX_HOST_BOOT_FAILED。
//
// 既作为 forge.config.js 的 packageAfterPrune / postPackage hook 执行，也可独立运行：
// node verify-box-boot.mjs <resources 目录（含 app.asar）或 resources/app 目录> <electron 可执行文件>

import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const WORKER_RELATIVE_PATH = join('src', 'box-host-worker.mjs');
const BOOT_TIMEOUT_MS = 60_000;
const SHUTDOWN_TIMEOUT_MS = 10_000;
const STDERR_TAIL_LIMIT = 4_000;

export async function verifyBoxBoot(appDir, electronExecutable) {
  const resolvedAppDir = resolve(appDir);
  // app.asar 存在时按 asar 布局解析：worker 与 package.json 都在 asar 内；
  // 外部 Node 的 existsSync 读不到 asar 内部文件，所以只校验 app.asar 本身存在，worker 是否存在由 Electron 启动结果判定
  const asarPath = join(resolvedAppDir, 'app.asar');
  const useAsar = existsSync(asarPath);
  const bundleRoot = useAsar ? asarPath : resolvedAppDir;
  const workerPath = join(bundleRoot, WORKER_RELATIVE_PATH);
  if (!useAsar && !existsSync(workerPath)) {
    throw new Error(`机箱宿主自检失败：找不到 worker 脚本 ${workerPath}`);
  }
  if (typeof electronExecutable !== 'string' || electronExecutable.trim() === '') {
    throw new Error('机箱宿主自检失败：缺少 Electron 可执行文件路径');
  }
  const resolvedElectron = resolve(electronExecutable.trim());
  if (!existsSync(resolvedElectron)) {
    throw new Error(`机箱宿主自检失败：找不到 Electron 可执行文件 ${resolvedElectron}`);
  }

  // 自检在临时目录里启动一套全新的 dsh-home / workspace / memes，不触碰用户数据
  const checkRoot = mkdtempSync(join(tmpdir(), 'rabbix-box-boot-check-'));
  const dshHome = join(checkRoot, 'dsh-home');
  const workspacePath = join(checkRoot, 'workspace');
  const memesDir = join(checkRoot, 'memes');
  for (const dir of [dshHome, workspacePath, memesDir]) {
    mkdirSync(dir, { recursive: true });
  }

  const workerConfig = {
    dshHome,
    boxId: 'box:boot-check-000000000000',
    workspacePath,
    workspaceName: 'boot-check',
    // 与主进程 resolveInstallAnchor 的取值一致：指向 resources/app/package.json 或 app.asar/package.json，
    // 让 DSH 从打包产物的 node_modules 解析插件，而不是从自检进程所在目录解析
    installAnchor: join(bundleRoot, 'package.json'),
    memesDir,
  };

  try {
    await new Promise((resolveRun, rejectRun) => {
      // 宿主跑在 Electron 自身（RunAsNode）里；--expose-internals 供打包时替换的 require-builtin shim 使用
      const child = spawn(resolvedElectron, ['--expose-internals', workerPath], {
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
        env: {
          ...process.env,
          ELECTRON_RUN_AS_NODE: '1',
          BOX_HOST_CONFIG: JSON.stringify(workerConfig),
          DSH_HOME: dshHome,
          DSH_TELEMETRY_DISABLED: '1',
        },
      });

      let stdoutBuffer = '';
      let stderrTail = '';
      let settled = false;
      let booted = false;
      let bootTimer = null;
      let shutdownTimer = null;

      const settle = (error) => {
        if (settled) return;
        settled = true;
        if (bootTimer !== null) clearTimeout(bootTimer);
        if (shutdownTimer !== null) clearTimeout(shutdownTimer);
        if (error) rejectRun(error);
        else resolveRun(undefined);
      };

      const formatFailure = (reason) => {
        const stderrLine = stderrTail.trim() === '' ? '' : `\nstderr 尾部：\n${stderrTail}`;
        return new Error(`机箱宿主自检失败：${reason}${stderrLine}`);
      };

      // boot 成功：让 worker 自己走 shutdown RPC 退出，超时再强制结束
      const beginShutdown = () => {
        booted = true;
        if (bootTimer !== null) {
          clearTimeout(bootTimer);
          bootTimer = null;
        }
        try {
          child.stdin.write(JSON.stringify({ id: 1, method: 'shutdown' }) + '\n');
        } catch {}
        shutdownTimer = setTimeout(() => {
          child.kill();
          settle(undefined);
        }, SHUTDOWN_TIMEOUT_MS);
      };

      const handleLine = (line) => {
        const trimmed = line.trim();
        if (trimmed === '') return;
        let message;
        try {
          message = JSON.parse(trimmed);
        } catch {
          return;
        }
        if (message === null || typeof message !== 'object') return;
        if (message.kind === 'ready' && !booted) {
          beginShutdown();
          return;
        }
        if (message.kind === 'boot-error') {
          const detail = typeof message.error === 'string' ? message.error : JSON.stringify(message.error);
          settle(formatFailure(detail));
          try {
            child.kill();
          } catch {}
        }
      };

      child.stdout.setEncoding('utf8');
      child.stdout.on('data', (chunk) => {
        stdoutBuffer += chunk;
        let newlineIndex = stdoutBuffer.indexOf('\n');
        while (newlineIndex >= 0) {
          const line = stdoutBuffer.slice(0, newlineIndex);
          stdoutBuffer = stdoutBuffer.slice(newlineIndex + 1);
          handleLine(line);
          newlineIndex = stdoutBuffer.indexOf('\n');
        }
      });

      child.stderr.setEncoding('utf8');
      child.stderr.on('data', (chunk) => {
        stderrTail += chunk;
        if (stderrTail.length > STDERR_TAIL_LIMIT) {
          stderrTail = stderrTail.slice(-STDERR_TAIL_LIMIT);
        }
      });

      child.on('error', (error) => {
        settle(formatFailure(`worker 进程启动失败：${error.message}`));
      });

      child.on('exit', (code, signal) => {
        if (!booted) {
          settle(formatFailure(`worker 在 ready 之前退出（code=${code}，signal=${signal}）`));
          return;
        }
        settle(undefined);
      });

      bootTimer = setTimeout(() => {
        settle(formatFailure(`等待 worker ready 超时（${BOOT_TIMEOUT_MS}ms）`));
        try {
          child.kill();
        } catch {}
      }, BOOT_TIMEOUT_MS);
    });
  } finally {
    rmSync(checkRoot, { recursive: true, force: true });
  }
}

const entryPath = process.argv[1] === undefined ? '' : resolve(process.argv[1]);
if (entryPath !== '' && import.meta.url === pathToFileURL(entryPath).href) {
  const targetDir = process.argv[2];
  const electronExecutable = process.argv[3];
  if (targetDir === undefined || targetDir === '' || electronExecutable === undefined || electronExecutable === '') {
    console.error('用法：node verify-box-boot.mjs <resources 目录（含 app.asar）或 resources/app 目录> <electron 可执行文件>');
    process.exit(2);
  }
  const startedAt = Date.now();
  try {
    await verifyBoxBoot(targetDir, electronExecutable);
    console.log(`机箱宿主自检通过（${Date.now() - startedAt}ms）：${resolve(targetDir)}`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
