import * as electron from 'electron';
import { createWriteStream, mkdirSync, writeSync } from 'fs';
import { join } from 'path';
import { AI_HARNESS_HELP, parseAiHarnessCli, runAiHarnessCall } from './ai-harness.js';

globalThis.electron = electron;

// 开发态（未打包）使用独立的 userData 目录（rabbix-dev），避免与已安装的生产版共用单实例锁与登录态，
// 使生产版运行时开发版仍可启动；e2e 会显式传 --user-data-dir，这里仅在未显式指定时补默认值。
if (!electron.app.isPackaged) {
  const hasExplicitUserDataDir = process.argv.some((arg) => arg === '--user-data-dir' || arg.startsWith('--user-data-dir='));
  if (!hasExplicitUserDataDir) electron.app.setPath('userData', join(electron.app.getPath('appData'), 'rabbix-dev'));
  // 本地开发默认使用 test 模式：不依赖启动命令提前注入 VITE_MODE
  if (!process.env.VITE_MODE) process.env.VITE_MODE = 'test';
}

// 打包后的 milkio 运行时要求显式指定 VITE_MODE；用户从资源管理器直接启动时环境里没有该变量，
// 安装包固定使用生产配置（开发/测试由 co start 注入 test）
if (electron.app.isPackaged && !process.env.VITE_MODE) process.env.VITE_MODE = 'prod-zh-cn';

// 测试环境隔离标识：仅在测试模式接受测试夹具传入的 testEnvId
if (process.env.VITE_MODE === 'test' && /^[a-f0-9]{32}$/.test(process.env.MILKIO_TEST_ENV || '')) {
  globalThis.milkioTestEnv = process.env.MILKIO_TEST_ENV;
}

const cli = parseAiHarnessCli(process.argv);

// 帮助不依赖客户端与登录态，必须在创建日志文件、判定角色之前处理
if (cli.kind === 'help') {
  // 输出管道已断开时帮助文本写不出去，调用方也没法看到结果，按正常退出即可
  try {
    writeSync(1, AI_HARNESS_HELP);
  } catch {}
  process.exit(0);
}

const aiHarness = cli.kind !== 'none';

// 生产包不支持命令行传入 --remote-debugging-port：先移除该开关，杜绝用户绕过 CDP_ENABLE 私自开启调试端口。
// 生产包调试端口固定为 9224，默认关闭，仅当显式设置 CDP_ENABLE=1 时才开启，供本机长时间挂机排查使用。
// 正常用户永远不会设置该变量，因此不构成攻击面。
// 开发环境（未打包）保持 9223，且不拦截命令行传入的端口，供 e2e 使用随机端口。
if (electron.app.isPackaged) {
  electron.app.commandLine.removeSwitch('remote-debugging-port');
  if (process.env.CDP_ENABLE === '1') electron.app.commandLine.appendSwitch('remote-debugging-port', '9224');
} else {
  electron.app.commandLine.appendSwitch('remote-debugging-port', '9223');
}

// 禁用 HTTP/3：EdgeOne 的 h3 通道承载不了「不会自行结束」的流式响应。/message/watch~、/sync/watch~ 这类 SSE
// 的请求头与正文已经发出、同一 QUIC 连接上的普通请求也能正常返回，但该 stream 永远等不到响应头
// （实测 Chromium 148 与 156 表现一致，同机 h2 下 200ms 内即可建流），客户端只能等 60 秒建流超时后重连。
// 禁用 QUIC 后全部请求回落到 h2，不再受该缺陷影响。
electron.app.commandLine.appendSwitch('disable-quic');

const logDir = join(process.env.USERPROFILE || process.env.HOME || 'C:\\Users\\Public', 'AppData', 'Local', 'Temp', 'kecream-debug');
try {
  mkdirSync(logDir, { recursive: true });
} catch {}
const logPath = join(logDir, 'electron-main.log');
const logStream = createWriteStream(logPath, { flags: 'w' });

const origLog = console.log;
const origError = console.error;

function ts() {
  return new Date().toISOString();
}

console.log = (...args) => {
  // --ai-harness 时 stdout 是交给调用方的协议通道，日志只能走 stderr 与文件
  if (aiHarness) origError(...args);
  else origLog(...args);
  try {
    logStream.write(`[${ts()}] LOG ${args.map((a) => (typeof a === 'object' ? JSON.stringify(a) : String(a))).join(' ')}\n`);
  } catch {}
};
console.error = (...args) => {
  origError(...args);
  try {
    logStream.write(`[${ts()}] ERR ${args.map((a) => (typeof a === 'object' ? JSON.stringify(a) : String(a))).join(' ')}\n`);
  } catch {}
};

console.log(`[main] Log file: ${logPath}`);

// 带 ai-harness 相关参数时先判定角色：客户端已在运行则只转发并等待结果，不等同于再启动一个客户端；
// init / update 命令在角色判定或启动主实例后自行结束进程
let continueStartup = true;
if (aiHarness) {
  const role = await runAiHarnessCall({ app: electron.app, cli });
  if (role !== 'primary') continueStartup = false;
}

if (continueStartup) {
  // 本地服务端口不由入口决定：打包版固定 40653、开发版固定 40652，e2e 入口可注入覆盖（见 app/utils/local-server.ts）
  const tokenChars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  const tokenArray = new Uint8Array(96);
  crypto.getRandomValues(tokenArray);
  globalThis.electronToken = Array.from(tokenArray, (b) => tokenChars[b % tokenChars.length]).join('');
  console.log(`[main] Electron token generated`);

  await import('./src/index.js');
}
