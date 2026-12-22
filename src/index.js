#!/usr/bin/env node
import { r as __toESM } from "./assets/rolldown-runtime-C7HZzL1F.js";
import { c as pickNetworkLaunchMessage, d as startStagedUpdatePolling, f as watchLauncherProcess, i as getInstalledLauncherPath, l as repairLauncher, m as __VERSION__, o as parseLauncherPid, p as watchUpgradeRequest, r as applyWindowRelaunchProperties, s as pickDirectLaunchMessage, t as APP_USER_MODEL_ID } from "./assets/launcher-Byc6LX1l.js";
import { n as useElectronStates, t as computeDefaultWindowBounds } from "./assets/electron-states-9XfSbfu_.js";
import { t as getHasActiveBackgroundWork } from "./assets/background-work-BtPjG_0k.js";
import { a as fail$1, t as createWorld, y as fail } from "./assets/milkio-C2RH6l42.js";
import { t as useAiHarnessState } from "./assets/queue.state-yzS-JFaU.js";
import * as http from "node:http";
import { existsSync, mkdirSync } from "fs";
import { access, mkdir } from "fs/promises";
import { basename, dirname, extname, join } from "path";
import { fileURLToPath } from "url";
import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import net from "node:net";
import { env } from "node:process";
//#region app/utils/electron.ts
var mainWindow = null;
var tray = null;
var MIN_WINDOW_WIDTH = 1280;
var MIN_WINDOW_HEIGHT = 640;
var AUTO_FULLSCREEN_THRESHOLD_WIDTH = 1536;
var AUTO_FULLSCREEN_THRESHOLD_HEIGHT = 768;
var LAUNCH_HIDDEN_ARG = "--hidden";
function isLaunchedHidden(runInBackground) {
	if (process.argv.includes("--hidden")) return true;
	if (process.platform === "darwin") return runInBackground && electron.app.getLoginItemSettings().wasOpenedAtLogin === true;
	return false;
}
async function createElectronApp() {
	if (process.platform === "win32") electron.app.setAppUserModelId(APP_USER_MODEL_ID);
	if (process.platform === "win32" && electron.app.isPackaged && !process.argv.includes("--focus-only")) {
		const launcherPid = parseLauncherPid(process.argv);
		if (launcherPid === null) {
			const repairResult = await repairLauncher();
			if (repairResult === "spawned") {
				electron.app.exit(0);
				return;
			}
			await electron.app.whenReady();
			const locale = electron.app.getLocale();
			const { title, message } = repairResult === "network" ? pickNetworkLaunchMessage(locale) : pickDirectLaunchMessage(locale);
			await electron.dialog.showMessageBox({
				type: "error",
				title,
				message,
				buttons: ["OK"]
			});
			electron.app.exit(0);
			return;
		}
		watchLauncherProcess(launcherPid);
		watchUpgradeRequest();
		startStagedUpdatePolling();
	}
	if (!electron.app.requestSingleInstanceLock()) {
		if (globalThis.__aiHarnessBridge) {
			globalThis.__aiHarnessBridge.writeLine(`${JSON.stringify({
				id: "",
				type: "",
				success: false,
				code: "NOT_READY",
				reject: { message: "The running client did not accept the AI harness request" },
				timestamp: Date.now()
			})}\n`);
			await new Promise((resolve) => setTimeout(resolve, 100));
		}
		electron.app.quit();
		return;
	}
	electron.app.on("second-instance", async () => {
		if (!mainWindow || mainWindow.isDestroyed()) {
			await __createWindow();
			return;
		}
		mainWindow.show();
		if (mainWindow.isMinimized()) mainWindow.restore();
		mainWindow.focus();
	});
	if ((await import("./assets/electron-squirrel-startup-BJbSY7lE.js").then((m) => /* @__PURE__ */ __toESM(m.default, 1))).default) {
		electron.app.quit();
		return;
	}
	electron.app.whenReady().then(async () => {
		await useElectronStates();
		await __syncLoginItemSettings();
		await __createTray();
		await __createWindow();
		const { handleDisplayChange, setWallpaper } = await import("./assets/wallpaper-B7qpb5Ti.js");
		electron.screen.on("display-added", () => handleDisplayChange());
		electron.screen.on("display-removed", () => handleDisplayChange());
		electron.screen.on("display-metrics-changed", () => handleDisplayChange());
		if ((await useElectronStates()).states.wallpaperEnabled) {
			console.log("[electron] Restoring wallpaper on startup");
			try {
				await setWallpaper();
			} catch (e) {
				console.warn("[electron] Failed to restore wallpaper:", e);
			}
		}
		electron.app.on("activate", async () => {
			if (electron.BrowserWindow.getAllWindows().length === 0) await __createWindow();
		});
	});
	electron.app.on("window-all-closed", () => {});
}
function getWebviewOrigin() {
	if (electron.app.isPackaged) return "https://app.kecream.cn/";
	if (process.env.FORCE_PROD_ORIGIN === "1") return "https://app.kecream.cn/";
	return "http://localhost:9003/";
}
var webviewWindowResolvers = Promise.withResolvers();
function getWebviewWindow() {
	return webviewWindowResolvers.promise;
}
/**
* 子 frame 只允许载入宿主本机页面或 kecream 域下的 https 页面。
* 首次导航与重定向链按同一规则判断：扩展 iframe 首次导航时 frame.url 还是空串，
* 「首次放行」等于对任意站点开门。
*/
function __isAllowedFrameUrl(rawUrl) {
	let url;
	try {
		url = new URL(rawUrl);
	} catch {
		return false;
	}
	if (url.protocol === "http:" && url.hostname === "localhost" && url.port === String(globalThis.electronPort)) return true;
	if (url.protocol !== "https:") return false;
	const host = url.hostname.toLowerCase();
	return host === "kecream.cn" || host.endsWith(".kecream.cn") || host === "kecream.link" || host.endsWith(".kecream.link");
}
function __installNavigationGuards(window) {
	window.webContents.on("will-frame-navigate", (details) => {
		if (details.isMainFrame) return;
		if (__isAllowedFrameUrl(details.url) === false) details.preventDefault();
	});
	window.webContents.on("will-redirect", (details) => {
		if (details.isMainFrame) {
			if (details.url.startsWith(getWebviewOrigin())) return;
			details.preventDefault();
			electron.shell.openExternal(details.url);
			return;
		}
		if (__isAllowedFrameUrl(details.url) === false) details.preventDefault();
	});
}
/**
* 内置「页面加载失败」兜底页
*
* 白屏不会触发 did-fail-load：HTML 本身加载成功，只是里面没有任何可见内容
* （chunk 404、渲染进程异常、服务端错误页都会是这种表现）。这里给一个可点的
* 错误页，按钮直接跳回带完整启动参数的原始 URL。
*/
var BLANK_SCREEN_TIMEOUT_MS = 15e3;
var BLANK_SCREEN_POLL_MS = 1e3;
var BLANK_SCREEN_PROBE_TIMEOUT_MS = 2e3;
/**
* 错误页只服务主窗口启动时加载的那个站点（`getWebviewOrigin()`）
*
* 生产是 `https://app.kecream.cn/`，开发是 `http://localhost:9003/`，两者都生效；
* 主窗口跳转到第三方页面、扩展 iframe 等其它 origin 一律不参与。
*/
function __isLoadErrorPageUrl(rawUrl) {
	try {
		const current = new URL(rawUrl);
		const main = new URL(getWebviewOrigin());
		return current.origin === main.origin;
	} catch {
		return false;
	}
}
function __buildLoadErrorPage(retryUrl, reason) {
	const locale = electron.app.getLocale().toLowerCase();
	const text = locale.startsWith("ja") ? {
		title: "ページを読み込めませんでした",
		description: "サーバーに接続できないか、ネットワークが一時的に利用できません。ネットワークを確認して、下のボタンで再試行してください。",
		retry: "再読み込み"
	} : locale.startsWith("zh") ? {
		title: "页面加载失败",
		description: "应用暂时无法连接服务器，或网络不可用。请检查网络后点击下方按钮重新加载。",
		retry: "重新加载"
	} : {
		title: "Failed to load the page",
		description: "The app could not reach the server. Check your network and try again.",
		retry: "Reload"
	};
	const html = `<!doctype html>
<html lang="${locale.startsWith("ja") ? "ja" : locale.startsWith("zh") ? "zh-CN" : "en"}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${text.title}</title>
<style>
  :root { color-scheme: light dark; }
  * { box-sizing: border-box; }
  html, body { margin: 0; height: 100%; }
  body {
    display: flex; align-items: center; justify-content: center;
    font-family: -apple-system, "Segoe UI", "Microsoft YaHei", sans-serif;
    background: #f6f7f9; color: #101010;
  }
  @media (prefers-color-scheme: dark) {
    body { background: #16171a; color: #e8e8ea; }
    .card { background: #1f2125; border-color: #2c2f34; }
    .detail { background: #16171a; color: #9aa0a6; }
  }
  .card {
    width: min(420px, calc(100vw - 48px));
    padding: 32px 28px; border-radius: 18px;
    background: #ffffff; border: 1px solid #e8eaee;
    box-shadow: 0 18px 48px rgba(16, 24, 40, 0.08);
    text-align: center;
  }
  .icon {
    width: 56px; height: 56px; margin: 0 auto 18px; border-radius: 50%;
    display: flex; align-items: center; justify-content: center;
    background: rgba(255, 42, 82, 0.1); color: #ff2a52;
  }
  .icon svg { width: 28px; height: 28px; }
  h1 { font-size: 18px; font-weight: 600; margin: 0 0 10px; }
  p { font-size: 13px; line-height: 1.7; margin: 0 0 22px; opacity: 0.72; }
  button {
    width: 100%; height: 40px; padding: 0 16px; border: 0;
    border-radius: 13.2px;
    font-size: 15.56px; font-weight: 400; font-family: inherit;
    background: rgb(25, 91, 245); color: #ffffff;
    box-shadow: 0 4px 16px -4px rgba(25, 91, 245, 0.64);
    cursor: pointer;
    transition: transform 320ms ease-in-out, opacity 240ms ease-out, box-shadow 240ms ease-out;
  }
  button:hover { transform: scale(1.02); opacity: 0.9; }
  button:active { transform: scale(0.98); }
  button[disabled] { opacity: 0.6; cursor: default; transform: none; }
  .detail {
    margin: 18px 0 0; padding: 10px 12px; border-radius: 10px;
    background: #f4f5f7; color: #6b7280;
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: 11px; line-height: 1.6; text-align: left;
    max-height: 120px; overflow: auto; word-break: break-all;
  }
</style>
</head>
<body>
  <div class="card">
    <div class="icon">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
        <path d="M12 8.5v5.2"/><path d="M12 17.2h.01"/>
        <path d="M10.3 3.9 2.5 18a2 2 0 0 0 1.7 3h15.6a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z"/>
      </svg>
    </div>
    <h1>${text.title}</h1>
    <p>${text.description}</p>
    <button id="retry" type="button">${text.retry}</button>
    <pre class="detail" id="detail" hidden></pre>
  </div>
<script>
  const retryUrl = ${JSON.stringify(retryUrl)};
  const reason = ${JSON.stringify(reason)};
  const retryButton = document.getElementById('retry');
  const detail = document.getElementById('detail');
  if (reason) {
    detail.hidden = false;
    detail.textContent = reason;
  }
  retryButton.addEventListener('click', () => {
    retryButton.disabled = true;
    location.href = retryUrl;
  });
<\/script>
</body>
</html>`;
	return "data:text/html;charset=utf-8," + encodeURIComponent(html);
}
/**
* 白屏看门狗
*
* 页面加载完成后轮询 DOM 是否有可见文本，超过阈值仍为空就替换成内置错误页。
* 同时把主 frame 加载失败与渲染进程崩溃也接到同一个错误页上。
*/
function __installBlankScreenWatchdog(window) {
	const webContents = window.webContents;
	let pollTimer = null;
	let deadline = 0;
	const stopPolling = () => {
		if (pollTimer !== null) {
			clearInterval(pollTimer);
			pollTimer = null;
		}
	};
	let showingError = false;
	const showErrorPage = async (reason, sourceUrl) => {
		if (showingError || window.isDestroyed() || webContents.isDestroyed()) return;
		if (!__isLoadErrorPageUrl(sourceUrl)) return;
		showingError = true;
		stopPolling();
		const retryUrl = globalThis.__lastLoadURL ?? getWebviewOrigin();
		try {
			await window.loadURL(__buildLoadErrorPage(retryUrl, reason));
		} catch (error) {
			console.warn("[electron] Failed to show load error page:", error);
		} finally {
			showingError = false;
		}
	};
	const startWatching = () => {
		stopPolling();
		const currentUrl = webContents.getURL();
		if (currentUrl.startsWith("data:")) return;
		if (!__isLoadErrorPageUrl(currentUrl)) return;
		deadline = Date.now() + BLANK_SCREEN_TIMEOUT_MS;
		pollTimer = setInterval(async () => {
			if (window.isDestroyed() || webContents.isDestroyed()) {
				stopPolling();
				return;
			}
			if (Date.now() > deadline) {
				showErrorPage("Blank screen timeout (15s)", webContents.getURL());
				return;
			}
			try {
				if (await Promise.race([webContents.executeJavaScript("Boolean(document.body && document.body.innerText.trim().length > 0)", true), new Promise((resolve) => setTimeout(() => resolve(true), BLANK_SCREEN_PROBE_TIMEOUT_MS))])) stopPolling();
			} catch {}
		}, BLANK_SCREEN_POLL_MS);
	};
	webContents.on("did-finish-load", startWatching);
	webContents.on("did-fail-load", (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
		if (!isMainFrame || errorCode === -3) return;
		showErrorPage(errorDescription || `load-failed (${errorCode})`, validatedURL);
	});
	webContents.on("render-process-gone", (_event, details) => {
		const sourceUrl = webContents.getURL() || (globalThis.__lastLoadURL ?? "");
		showErrorPage(`render-process-gone: ${details.reason}`, sourceUrl);
	});
	webContents.on("destroyed", stopPolling);
	window.on("closed", stopPolling);
	const mainWebContentsId = webContents.id;
	const isNuxtAsset = (rawUrl) => {
		if (!__isLoadErrorPageUrl(rawUrl)) return false;
		try {
			const url = new URL(rawUrl);
			return url.pathname.includes("/_nuxt/") && /\.(js|css)$/i.test(url.pathname);
		} catch {
			return false;
		}
	};
	webContents.session.webRequest.onErrorOccurred((details) => {
		if (details.webContentsId !== mainWebContentsId) return;
		if ((details.error ?? "").includes("ERR_ABORTED")) return;
		if (details.resourceType === "mainFrame" && __isLoadErrorPageUrl(details.url)) {
			showErrorPage(`${details.error ?? "net::ERR_FAILED"} ${details.url}`, details.url);
			return;
		}
		if (!isNuxtAsset(details.url)) return;
		showErrorPage(`${details.error ?? "net::ERR_FAILED"} ${details.url}`, details.url);
	});
	webContents.session.webRequest.onCompleted((details) => {
		if (details.webContentsId !== mainWebContentsId) return;
		if (details.resourceType === "mainFrame" && __isLoadErrorPageUrl(details.url)) {
			if (details.statusCode >= 400 || details.statusCode < 200) showErrorPage(`HTTP ${details.statusCode} ${details.url}`, details.url);
			return;
		}
		if (details.statusCode < 400) return;
		if (!isNuxtAsset(details.url)) return;
		showErrorPage(`HTTP ${details.statusCode} ${details.url}`, details.url);
	});
	webContents.on("console-message", ((...args) => {
		const details = args[0];
		const message = typeof details?.message === "string" ? details.message : String(args[2] ?? "");
		const sourceId = typeof details?.sourceId === "string" ? details.sourceId : String(args[4] ?? "");
		const text = `${message} ${sourceId}`;
		if (!/Failed to load resource|Failed to load module script|MIME type/i.test(text)) return;
		if (!text.includes("/_nuxt/")) return;
		if (!/\.(js|css)(\?|"|'|\s|:|$)/i.test(text)) return;
		const candidates = [sourceId];
		const foundUrls = text.match(/https?:\/\/[^\s"'<>]+/g);
		if (foundUrls !== null) for (const found of foundUrls) candidates.push(found);
		let sourceUrl = "";
		for (const candidate of candidates) if (__isLoadErrorPageUrl(candidate)) {
			sourceUrl = candidate;
			break;
		}
		if (sourceUrl === "") return;
		showErrorPage(message.slice(0, 200), sourceUrl);
	}));
}
var sessionGuardsInstalled = false;
function __sanitizeDownloadOrigin(origin) {
	const sanitized = origin.replace(/[^a-zA-Z0-9.-]+/g, "_").slice(0, 64);
	return sanitized === "" ? "unknown" : sanitized;
}
function __resolveDownloadPath(directory, fileName) {
	const extension = extname(fileName);
	const baseName = extension === "" ? fileName : fileName.slice(0, fileName.length - extension.length);
	let candidate = join(directory, fileName);
	let index = 1;
	while (existsSync(candidate)) {
		candidate = join(directory, `${baseName} (${index})${extension}`);
		index += 1;
	}
	return candidate;
}
function __handleDownload(item) {
	let url;
	try {
		url = new URL(item.getURL());
	} catch {
		return;
	}
	if (url.protocol !== "http:" && url.protocol !== "https:") return;
	try {
		const directory = join(electron.app.getPath("downloads"), "兔箱扩展", __sanitizeDownloadOrigin(url.origin));
		let fileName = basename(item.getFilename() === "" ? "download" : item.getFilename()).replace(/[<>:"/\\|?*\x00-\x1f]/g, "_");
		if (fileName === "" || fileName === "." || fileName === "..") fileName = "download";
		mkdirSync(directory, { recursive: true });
		item.setSavePath(__resolveDownloadPath(directory, fileName));
	} catch (error) {
		console.warn("[electron] Failed to prepare download path:", error);
		item.cancel();
	}
}
/**
* 宿主自身页面沿用改动前的默认允许；扩展 iframe 只保留指针锁定与已净化剪贴板写入。
* 扩展 iframe 与主窗口共用同一个 WebContents，只能靠 isMainFrame 与请求来源区分。
*/
function __isHostPermissionSource(webContents, isMainFrame, requestingUrl) {
	if (isMainFrame && webContents !== null && mainWindow !== null && webContents === mainWindow.webContents) return true;
	if (requestingUrl === "") return false;
	try {
		return new URL(requestingUrl).origin === new URL(getWebviewOrigin()).origin;
	} catch {
		return false;
	}
}
function __installSessionGuards(window) {
	if (sessionGuardsInstalled) return;
	sessionGuardsInstalled = true;
	const session = window.webContents.session;
	session.setPermissionRequestHandler((webContents, permission, callback, details) => {
		if (permission === "pointerLock" || permission === "clipboard-sanitized-write") return callback(true);
		callback(__isHostPermissionSource(webContents, details.isMainFrame, details.requestingUrl));
	});
	session.setPermissionCheckHandler((webContents, permission, requestingOrigin, details) => {
		if (permission === "pointerLock" || permission === "clipboard-sanitized-write") return true;
		return __isHostPermissionSource(webContents, details.isMainFrame, requestingOrigin);
	});
	session.on("will-download", (_event, item) => {
		__handleDownload(item);
	});
}
async function __createWindow() {
	const electronStates = await useElectronStates();
	const savedStates = electronStates.states;
	console.log(`[electron] Loaded window state from states: ${JSON.stringify(savedStates)}`);
	try {
		await mkdir(savedStates.userDataPath, { recursive: true });
	} catch {}
	const iconPath = join(savedStates.publicPath, "favicon.png");
	let windowIcon;
	try {
		await access(iconPath);
		windowIcon = electron.nativeImage.createFromPath(iconPath);
	} catch {
		windowIcon = electron.nativeImage.createEmpty();
	}
	const windowWidth = savedStates.webviewWindowWidth;
	const windowHeight = savedStates.webviewWindowHeight;
	const { width: screenWidth, height: screenHeight } = electron.screen.getPrimaryDisplay().workAreaSize;
	const screenTooSmall = screenWidth < AUTO_FULLSCREEN_THRESHOLD_WIDTH || screenHeight < AUTO_FULLSCREEN_THRESHOLD_HEIGHT;
	const startMaximized = savedStates.webviewWindowIsMaximized || screenTooSmall;
	console.log(`[electron] Window size: ${windowWidth}x${windowHeight}, screen: ${screenWidth}x${screenHeight}, maximized: ${startMaximized}`);
	if (startMaximized) {
		mainWindow = new electron.BrowserWindow({
			width: screenWidth,
			height: screenHeight,
			minWidth: MIN_WINDOW_WIDTH,
			minHeight: MIN_WINDOW_HEIGHT,
			show: false,
			frame: false,
			icon: windowIcon,
			webPreferences: {
				devTools: true,
				nodeIntegration: false,
				contextIsolation: true,
				sandbox: true,
				autoplayPolicy: "no-user-gesture-required",
				backgroundThrottling: false
			}
		});
		mainWindow.maximize();
	} else mainWindow = new electron.BrowserWindow({
		width: Math.floor(windowWidth),
		height: Math.floor(windowHeight),
		minWidth: MIN_WINDOW_WIDTH,
		minHeight: MIN_WINDOW_HEIGHT,
		x: savedStates.webviewWindowX,
		y: savedStates.webviewWindowY,
		show: false,
		frame: false,
		icon: windowIcon,
		webPreferences: {
			devTools: true,
			nodeIntegration: false,
			contextIsolation: true,
			sandbox: true,
			autoplayPolicy: "no-user-gesture-required",
			backgroundThrottling: false
		}
	});
	mainWindow.webContents.on("will-navigate", (event, url) => {
		if (url.startsWith(getWebviewOrigin())) return;
		event.preventDefault();
		electron.shell.openExternal(url);
	});
	mainWindow.webContents.setWindowOpenHandler(({ url }) => {
		electron.shell.openExternal(url);
		return { action: "deny" };
	});
	__installNavigationGuards(mainWindow);
	__installSessionGuards(mainWindow);
	applyWindowRelaunchProperties(mainWindow);
	const url = new URL(getWebviewOrigin());
	url.searchParams.set("mode", "electron");
	url.searchParams.set("shellVersion", __VERSION__);
	url.searchParams.set("electronPort", electronPort.toString());
	url.searchParams.set("electronToken", globalThis.electronToken);
	console.log(`[electron] Loading webview URL`);
	globalThis.__lastLoadURL = url.toString();
	__installBlankScreenWatchdog(mainWindow);
	mainWindow.loadURL(url.toString());
	mainWindow.webContents.on("before-input-event", (_event, input) => {
		if (input.key === "F12") mainWindow.webContents.toggleDevTools();
	});
	mainWindow.webContents.on("did-finish-load", () => {
		mainWindow.webContents.setZoomFactor(1);
		mainWindow.webContents.setVisualZoomLevelLimits(1, 1);
	});
	await new Promise((resolve) => {
		const timeoutId = setTimeout(() => resolve(true), 5e3);
		mainWindow.webContents.on("did-finish-load", () => {
			clearTimeout(timeoutId);
			setTimeout(() => resolve(true), 500);
		});
	});
	if (!isLaunchedHidden(electronStates.states.runInBackground)) mainWindow.show();
	const saveWindowState = () => {
		if (!mainWindow) return;
		if (mainWindow.isMaximized()) {
			const bounds = mainWindow.getNormalBounds();
			electronStates.set({
				webviewWindowIsMaximized: true,
				webviewWindowWidth: bounds.width,
				webviewWindowHeight: bounds.height,
				webviewWindowX: bounds.x,
				webviewWindowY: bounds.y
			});
		} else {
			const bounds = mainWindow.getBounds();
			electronStates.set({
				webviewWindowIsMaximized: false,
				webviewWindowWidth: bounds.width,
				webviewWindowHeight: bounds.height,
				webviewWindowX: bounds.x,
				webviewWindowY: bounds.y
			});
		}
	};
	mainWindow.on("resize", () => {
		if (mainWindow && !mainWindow.isMaximized()) saveWindowState();
	});
	mainWindow.on("move", () => {
		if (mainWindow && !mainWindow.isMaximized()) saveWindowState();
	});
	mainWindow.on("maximize", () => {
		saveWindowState();
	});
	mainWindow.on("unmaximize", () => {
		setTimeout(() => {
			if (!mainWindow || mainWindow.isDestroyed()) return;
			const bounds = mainWindow.getBounds();
			const workArea = electron.screen.getDisplayMatching(bounds).workArea;
			if (bounds.width >= workArea.width * .95 && bounds.height >= workArea.height * .95) mainWindow.setBounds(computeDefaultWindowBounds(workArea));
			saveWindowState();
		}, 0);
	});
	mainWindow.on("close", (event) => {
		event.preventDefault();
		mainWindow.hide();
	});
	webviewWindowResolvers.resolve(mainWindow);
}
async function __createTray() {
	const i18n = {
		"zh-cn": {
			showWindow: "打开",
			quit: "退出",
			cancel: "取消",
			activeWorkConfirm: "有正在进行中的后台任务，确定退出吗？"
		},
		"zh-sg": {
			showWindow: "打开",
			quit: "退出",
			cancel: "取消",
			activeWorkConfirm: "有正在进行中的后台任务，确定退出吗？"
		},
		"zh-tw": {
			showWindow: "顯示",
			quit: "退出",
			cancel: "取消",
			activeWorkConfirm: "有正在進行中的背景任務，確定退出嗎？"
		},
		"zh-hk": {
			showWindow: "顯示",
			quit: "退出",
			cancel: "取消",
			activeWorkConfirm: "有正在進行中的背景任務，確定退出嗎？"
		},
		ja: {
			showWindow: "表示",
			quit: "終了",
			cancel: "キャンセル",
			activeWorkConfirm: "実行中のバックグラウンドタスクがあります。終了しますか？"
		},
		ko: {
			showWindow: "창 표시",
			quit: "종료",
			cancel: "취소",
			activeWorkConfirm: "진행 중인 백그라운드 작업이 있습니다. 종료하시겠습니까?"
		}
	};
	const locale = electron.app.getLocale().toLowerCase();
	const t = i18n[locale] || {
		showWindow: "Show Window",
		quit: "Quit",
		cancel: "Cancel",
		activeWorkConfirm: "There are background tasks in progress. Quit anyway?"
	};
	console.log(`[electron] System locale: ${locale}, using translations: ${JSON.stringify(t)}`);
	const electronStates = await useElectronStates();
	const iconPath = join(electronStates.states.publicPath, "tray.png");
	const iconBWPath = join(electronStates.states.publicPath, "tray-bw.png");
	let trayIcon;
	try {
		if (process.platform === "darwin") {
			await access(iconBWPath);
			trayIcon = electron.nativeImage.createFromPath(iconBWPath);
			const isRetina = electron.screen.getPrimaryDisplay().scaleFactor >= 2;
			const targetSize = isRetina ? 36 : 18;
			console.log(`[electron] macOS detected, resizing tray icon to ${targetSize}x${targetSize} (Retina: ${isRetina})`);
			trayIcon = trayIcon.resize({
				width: targetSize,
				height: targetSize
			});
		} else {
			await access(iconPath);
			trayIcon = electron.nativeImage.createFromPath(iconPath);
		}
	} catch {
		trayIcon = electron.nativeImage.createEmpty();
	}
	tray = new electron.Tray(trayIcon);
	const contextMenu = electron.Menu.buildFromTemplate([
		{
			label: t.showWindow,
			click: async () => {
				if (!mainWindow || mainWindow.isDestroyed()) {
					await __createWindow();
					return;
				}
				mainWindow.show();
				if (mainWindow.isMinimized()) mainWindow.restore();
				mainWindow.focus();
			}
		},
		{ type: "separator" },
		{
			label: t.quit,
			click: async () => {
				if (getHasActiveBackgroundWork()) {
					const options = {
						type: "warning",
						title: t.quit,
						message: t.activeWorkConfirm,
						buttons: [t.cancel, t.quit],
						defaultId: 0,
						cancelId: 0,
						noLink: true
					};
					const parentWindow = mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible() ? mainWindow : null;
					const { response } = parentWindow ? await electron.dialog.showMessageBox(parentWindow, options) : await electron.dialog.showMessageBox(options);
					if (response !== 1) return;
				}
				electron.app.exit(0);
			}
		}
	]);
	tray.setToolTip(locale.startsWith("zh") ? "兔箱" : "Rabbix");
	tray.setContextMenu(contextMenu);
	tray.on("click", async () => {
		if (!mainWindow || mainWindow.isDestroyed()) {
			await __createWindow();
			return;
		}
		mainWindow.show();
		if (mainWindow.isMinimized()) mainWindow.restore();
		mainWindow.focus();
	});
}
async function __syncLoginItemSettings() {
	const { launchAtStartup, runInBackground } = (await useElectronStates()).states;
	const options = {
		openAtLogin: launchAtStartup,
		openAsHidden: launchAtStartup && runInBackground,
		args: launchAtStartup && runInBackground ? [LAUNCH_HIDDEN_ARG] : []
	};
	const launcherPath = getInstalledLauncherPath();
	if (launcherPath) options.path = launcherPath;
	electron.app.setLoginItemSettings(options);
}
//#endregion
//#region .milkio/config-schema.ts
var mode = "test";
var configSchema = { get: async () => {
	return { mode };
} };
//#endregion
//#region .milkio/index.ts
var generated = {
	meta: void 0,
	context: void 0,
	failure: void 0,
	events: void 0,
	routeSchema: {
		"/.action.ts": {
			type: "action",
			types: void 0,
			module: () => import("./assets/index.action-B0DTexgK.js")
		},
		"/window/close.action.ts": {
			type: "action",
			types: void 0,
			module: () => import("./assets/close.action-C0rEb4eW.js")
		},
		"/window/get-state.action.ts": {
			type: "action",
			types: void 0,
			module: () => import("./assets/get-state.action-BPrS1kRu.js")
		},
		"/window/maximize.action.ts": {
			type: "action",
			types: void 0,
			module: () => import("./assets/maximize.action-DC12t6lh.js")
		},
		"/window/minimize.action.ts": {
			type: "action",
			types: void 0,
			module: () => import("./assets/minimize.action-DQfXeIG_.js")
		},
		"/window/show.action.ts": {
			type: "action",
			types: void 0,
			module: () => import("./assets/show.action-CgaZ4uit.js")
		},
		"/wallpaper/cancel.action.ts": {
			type: "action",
			types: void 0,
			module: () => import("./assets/cancel.action-Btsu0P88.js")
		},
		"/wallpaper/set.action.ts": {
			type: "action",
			types: void 0,
			module: () => import("./assets/set.action-iBNh6N8O.js")
		},
		"/local-file/delete-file.action.ts": {
			type: "action",
			types: void 0,
			module: () => import("./assets/delete-file.action-p7FsdWCf.js")
		},
		"/local-file/exists.action.ts": {
			type: "action",
			types: void 0,
			module: () => import("./assets/exists.action-CvV-6Ty-.js")
		},
		"/local-file/list-directory.action.ts": {
			type: "action",
			types: void 0,
			module: () => import("./assets/list-directory.action-DzHNJ6Ps.js")
		},
		"/local-file/pick-directory.action.ts": {
			type: "action",
			types: void 0,
			module: () => import("./assets/pick-directory.action-BsZnnKvL.js")
		},
		"/local-file/read-binary.action.ts": {
			type: "action",
			types: void 0,
			module: () => import("./assets/read-binary.action-Dd8MvEB6.js")
		},
		"/local-file/read-file.action.ts": {
			type: "action",
			types: void 0,
			module: () => import("./assets/read-file.action-0fceGKqn.js")
		},
		"/local-file/write-file.action.ts": {
			type: "action",
			types: void 0,
			module: () => import("./assets/write-file.action-CJEI0Fer.js")
		},
		"/launcher/restart.action.ts": {
			type: "action",
			types: void 0,
			module: () => import("./assets/restart.action-DxJDk0RX.js")
		},
		"/extension/browse.action.ts": {
			type: "action",
			types: void 0,
			module: () => import("./assets/browse.action-CaqCNkqo.js")
		},
		"/extension/create.action.ts": {
			type: "action",
			types: void 0,
			module: () => import("./assets/create.action-DEjP2jDV.js")
		},
		"/extension/open-directory.action.ts": {
			type: "action",
			types: void 0,
			module: () => import("./assets/open-directory.action-B7zG2H6I.js")
		},
		"/extension/refresh.action.ts": {
			type: "action",
			types: void 0,
			module: () => import("./assets/refresh.action-DQynh9o2.js")
		},
		"/extension/set-disabled.action.ts": {
			type: "action",
			types: void 0,
			module: () => import("./assets/set-disabled.action-DsHoepVx.js")
		},
		"/desktop-setting/get.action.ts": {
			type: "action",
			types: void 0,
			module: () => import("./assets/get.action-DoHuPpK3.js")
		},
		"/desktop-setting/set-launch-at-startup.action.ts": {
			type: "action",
			types: void 0,
			module: () => import("./assets/set-launch-at-startup.action-QaYrbujB.js")
		},
		"/desktop-setting/set-run-in-background.action.ts": {
			type: "action",
			types: void 0,
			module: () => import("./assets/set-run-in-background.action-B9gNIUO-.js")
		},
		"/background-work/report-active.action.ts": {
			type: "action",
			types: void 0,
			module: () => import("./assets/report-active.action-B5uzJsw-.js")
		},
		"/ai-harness/respond.action.ts": {
			type: "action",
			types: void 0,
			module: () => import("./assets/respond.action-BOYkRf91.js")
		},
		"/ai-harness/watch.stream.ts": {
			type: "stream",
			types: void 0,
			module: () => import("./assets/watch.stream-BSzyNzEJ.js")
		}
	},
	rawSchema: {
		rawPaths: /* @__PURE__ */ new Set(["/extensions/*"]),
		routes: { "/extensions/*": {
			type: "raw",
			module: () => import("./assets/_..._.raw-KvvQO0rd.js")
		} }
	},
	handlerSchema: { loadHandlers: (world) => [] }
};
//#endregion
//#region app/bootstrap/electron-token/index.ts
/**
* 免 token 前缀只对本机 Host 开放：milkio 的 HTTP server 监听全部网卡，
* 局域网请求的 Host 是本机 IP 或机器名，不能和本机页面享受同样的放行。
*/
function isLocalElectronHost(hostHeader) {
	if (hostHeader === null) return false;
	const host = hostHeader.trim().toLowerCase();
	return host === `localhost:${globalThis.electronPort}` || host === `127.0.0.1:${globalThis.electronPort}` || host === `[::1]:${globalThis.electronPort}`;
}
/**
* Electron 通信令牌校验
* Electron 主进程启动时生成随机 token，通过 URL 参数传递给渲染进程。
* 渲染进程（embed Worker）每次请求必须携带 X-Electron-Token 头部，
* 如果不匹配则拒绝访问，防止其他网页嗅探到本地端口后直接调用 Electron 端点。
*/
var loadElectronToken = async (world) => {
	world.on("milkio:httpRequest", function* (event) {
		const token = event.http.request.headers.get("X-Electron-Token");
		if (token !== null && Buffer.byteLength(token) === Buffer.byteLength(globalThis.electronToken) && timingSafeEqual(Buffer.from(token), Buffer.from(globalThis.electronToken))) return;
		const method = event.http.request.method.toUpperCase();
		if ((method === "GET" || method === "HEAD") && String(event.http.path.string).startsWith("/extensions/") && isLocalElectronHost(event.http.request.headers.get("Host"))) return;
		return yield* fail(fail$1("REQUEST_TIMEOUT", {
			message: "锟斤拷",
			timeout: -1
		}));
	});
};
//#endregion
//#region app/modules/ai-harness/$data/protocol.data.ts
/**
* 版本校验只发生在 embed 的 ai-harness 模块：它把请求信封里的 version 与内嵌 SKILL 文档的
* 版本比较，低于时回 SKILL_OUTDATED（PING 与 SKILL_READ 豁免）。Electron 只透传 version。
*/
/**
* 单条请求从入队到 embed 回传结果的时限。超过即回 TIMEOUT 响应并出队；
* 调用方离开导致的请求失效由通道关闭清理，不会拖到超时。
*/
var AI_HARNESS_REQUEST_TIMEOUT_MS = 6e4;
/**
* 附件上传的时限。
*
* 文件按片读取、逐片写 COS，大文件（几百 MB 起）在普通上行带宽下远超 60 秒；
* 只对这一类动作放宽，其它请求仍用短超时，避免一个慢操作把所有调用的失败感知拖慢。
*/
var AI_HARNESS_UPLOAD_TIMEOUT_MS = 1800 * 1e3;
var AI_HARNESS_PIPE_NAME_PREFIX = "rabbix-ai-harness";
//#endregion
//#region app/bootstrap/ai-harness/index.ts
/**
* AI harness 通道的主进程侧实现：
* - 常驻命名管道，供后续 --ai-harness 调用把请求转发进来；
* - 本次进程自身带 --ai-harness 时，入口已读到的 stdin 行通过 globalThis 桥接进来；
* - 请求统一入队，由 embed 订阅 /ai-harness/watch.stream.ts 取走，结果经 /ai-harness/respond 写回原通道。
*
* 响应信封与 milkio 一致：成功只带 data，失败只带大写 code 与 reject；
* type 与 version 原样回显请求，id 与 timestamp 由 Electron 生成。
* SKILL 版本校验由 embed 负责，主进程只把 version 透传给 embed。
*/
var loadAiHarness = async (_world) => {
	const state = useAiHarnessState();
	const respondSuccess = (channel, version, id, type, data) => {
		const response = {
			version,
			id,
			type,
			success: true,
			data,
			timestamp: Date.now()
		};
		channel.write(`${JSON.stringify(response)}\n`);
	};
	const respondFailure = (channel, version, id, type, code, reject) => {
		const response = {
			version,
			id,
			type,
			success: false,
			code,
			reject,
			timestamp: Date.now()
		};
		channel.write(`${JSON.stringify(response)}\n`);
	};
	const handleLine = (line, channel) => {
		const id = randomUUID();
		let parsed;
		try {
			parsed = JSON.parse(line);
		} catch {
			respondFailure(channel, void 0, id, "", "BAD_REQUEST", { message: "Line is not valid JSON" });
			return;
		}
		const version = typeof parsed?.version === "number" ? parsed.version : void 0;
		if (typeof parsed !== "object" || parsed === null || typeof parsed.type !== "string" || parsed.type.length === 0) {
			respondFailure(channel, version, id, "", "BAD_REQUEST", { message: "Envelope requires a non-empty string type" });
			return;
		}
		if (parsed.type === "PING") {
			respondSuccess(channel, version, id, parsed.type, { pong: true });
			return;
		}
		const request = {
			id,
			version,
			type: parsed.type,
			payload: parsed.payload,
			timestamp: Date.now()
		};
		const timeoutMs = request.type === "ATTACHMENT_UPLOAD" ? AI_HARNESS_UPLOAD_TIMEOUT_MS : AI_HARNESS_REQUEST_TIMEOUT_MS;
		const record = {
			request,
			channel,
			delivered: false,
			timer: setTimeout(() => {
				const record = state.requests.get(id);
				if (!record) return;
				state.requests.delete(id);
				respondFailure(record.channel, record.request.version, id, record.request.type, "TIMEOUT", { message: `No result within ${timeoutMs}ms` });
			}, timeoutMs)
		};
		state.requests.set(id, record);
		if (state.deliver) {
			record.delivered = true;
			state.deliver(request);
		}
	};
	const pipeName = `\\\\.\\pipe\\${AI_HARNESS_PIPE_NAME_PREFIX}-${createHash("sha1").update(electron.app.getPath("userData")).digest("hex").slice(0, 16)}`;
	const server = net.createServer((socket) => {
		socket.setEncoding("utf8");
		const channel = { write: (line) => {
			if (socket.destroyed) return;
			try {
				socket.write(line);
			} catch {}
		} };
		let buffer = "";
		socket.on("data", (chunk) => {
			buffer += chunk;
			let index = buffer.indexOf("\n");
			while (index >= 0) {
				const text = buffer.slice(0, index).replace(/\r$/, "");
				buffer = buffer.slice(index + 1);
				if (text.length > 0) handleLine(text, channel);
				index = buffer.indexOf("\n");
			}
		});
		socket.on("error", () => {});
		socket.on("close", () => {
			for (const [id, record] of state.requests) {
				if (record.channel !== channel) continue;
				clearTimeout(record.timer);
				state.requests.delete(id);
			}
		});
	});
	server.on("error", (error) => {
		console.error("[ai-harness] 命名管道监听失败", error);
	});
	server.listen(pipeName);
	const bridge = globalThis.__aiHarnessBridge;
	if (bridge) {
		const channel = { write: (line) => bridge.writeLine(line) };
		bridge.setDispatch((line) => handleLine(line, channel));
	}
};
//#endregion
//#region index.ts
globalThis.appRootPath = dirname(fileURLToPath(import.meta.url));
async function create(options) {
	await createElectronApp();
	return await createWorld(generated, configSchema, {
		...options,
		port: globalThis.electronPort ?? 9006,
		bootstraps: [loadElectronToken, loadAiHarness],
		http: {
			bodyLimit: 10 * 1024 * 1024,
			cors: {
				corsAllowCredentials: true,
				corsAllowMethods: [
					"OPTIONS",
					"GET",
					"POST"
				],
				corsAllowHeaders: [
					"Content-Type",
					"Authorization",
					"Milkio-Timestamp",
					"Milkio-Client-Version",
					"X-Electron-Token"
				],
				corsAllowOrigin: [
					"https://kecream.cn",
					"https://kecream.link",
					"https://app.kecream.cn",
					"https://app.kecream.link",
					"http://localhost:9003"
				],
				corsMaxAge: 7200
			}
		}
	});
}
//#endregion
//#region ../../packages/milkio-node-adapter/disconnect.ts
/**
* abort reason 的载体。
*
* 必须是 Error 而不是裸字符串：业务要能从 reason 里读出「是网络故障还是用户主动离开」，
* 字符串没有地方放这个判据。
*/
var DisconnectError = class extends Error {
	/** 断连类别：connection-error 是连接故障，connection-closed 是对端提前离开。 */
	kind;
	constructor(kind, message, cause) {
		super(message, cause === void 0 ? void 0 : { cause });
		this.name = "DisconnectError";
		this.kind = kind;
	}
};
var kController = Symbol("milkio.disconnect.controller");
var kReason = Symbol("milkio.disconnect.reason");
var kAborted = Symbol("milkio.disconnect.aborted");
/**
* 控制器原型：方法共享在原型上，实例只需 Object.create，不必每请求创建
* 对象字面量、两个 getter 与几个闭包。
*/
var disconnectPrototype = {
	get aborted() {
		return this[kAborted] === true;
	},
	get reason() {
		return this[kReason];
	},
	signal() {
		let controller = this[kController];
		if (controller === void 0) {
			controller = new AbortController();
			this[kController] = controller;
			if (this[kAborted] === true) controller.abort(this[kReason]);
		}
		return controller.signal;
	},
	abort(kind, message, cause) {
		if (this[kAborted] === true) return;
		this[kAborted] = true;
		const reason = new DisconnectError(kind, message, cause);
		this[kReason] = reason;
		this[kController]?.abort(reason);
	}
};
function createDisconnectController() {
	return Object.create(disconnectPrototype);
}
//#endregion
//#region ../../packages/milkio-node-adapter/request.ts
/** body 超限时抛出：限额在读取时生效，不把判断推给框架层。 */
var RequestTooLargeError = class extends Error {
	/** 与框架失败码同名，便于业务统一处理。 */
	code = "REQUEST_TOO_LARGE";
	/** 生效的限额（字节）。 */
	maxBodySize;
	constructor(maxBodySize) {
		super("Request body exceeds the limit of " + maxBodySize + " bytes.");
		this.name = "RequestTooLargeError";
		this.maxBodySize = maxBodySize;
	}
};
var kState = Symbol("milkio.request.state");
var defaultSignalSource = () => new AbortController().signal;
var stateOf = (self) => self[kState];
/** node 的原始请求头 → 标准 Headers。多值头（set-cookie 等）逐条 append。 */
var buildHeaders = (rawHeaders) => {
	const headers = new Headers();
	for (const key of Object.keys(rawHeaders)) {
		const value = rawHeaders[key];
		if (value === void 0) continue;
		if (Array.isArray(value)) for (const item of value) headers.append(key, item);
		else headers.set(key, value);
	}
	return headers;
};
/** 路径 → 路径段。根路径是空数组，不是 [""]。 */
var splitPath = (pathname) => pathname.length > 1 ? pathname.substring(1).split("/") : [];
/**
* body 超限时给出错误。
*
* 返回错误而不是直接抛：读 body 的失败是异步失败（与原生语义一致），
* 调用方 await 一次就能拿到，不必区分同步抛出与 Promise 拒绝两种形态。
*/
var bodySizeError = (state) => {
	if (state.bodyBytes !== null && state.bodyBytes.byteLength > state.bodyLimit) return new RequestTooLargeError(state.bodyLimit);
};
var markBodyUsed = (state) => {
	state.bodyUsed = true;
};
/**
* body 走 direct-read 快路径：直接给出预读到的字节，
* 不经过 Response / Blob 的拷贝，也不为它新建一个流式请求。
*/
var createBodyStream = (state) => {
	const bytes = state.bodyBytes ?? /* @__PURE__ */ new Uint8Array(0);
	return new ReadableStream({ start(controller) {
		if (bytes.byteLength > state.bodyLimit) {
			controller.error(new RequestTooLargeError(state.bodyLimit));
			return;
		}
		if (bytes.byteLength > 0) controller.enqueue(bytes);
		controller.close();
	} });
};
var decodeText = async (bytes) => new TextDecoder().decode(bytes);
/**
* 替身的原型。
*
* 原生 Request 的只读成员依赖内部槽位，脱离原生实例调用会抛 TypeError；
* 这里逐个接管：被接管的走惰性物化，没接管的给出与原生默认值一致的读数。
*/
var requestPrototype = Object.create(Request.prototype);
Object.defineProperties(requestPrototype, {
	method: { get() {
		return stateOf(this).method;
	} },
	url: { get() {
		return stateOf(this).url;
	} },
	headers: { get() {
		const state = stateOf(this);
		if (state.headersCache === void 0) state.headersCache = buildHeaders(state.rawHeaders);
		return state.headersCache;
	} },
	body: { get() {
		const state = stateOf(this);
		if (state.bodyBytes === null) return null;
		if (state.bodyStreamCache === void 0) {
			state.bodyStreamCache = createBodyStream(state);
			markBodyUsed(state);
		}
		return state.bodyStreamCache;
	} },
	bodyUsed: { get() {
		return stateOf(this).bodyUsed;
	} },
	signal: { get() {
		const source = stateOf(this).signalSource;
		return typeof source === "function" ? source() : source.signal();
	} },
	__headerValue: { value(name) {
		const state = stateOf(this);
		if (state.headersCache !== void 0) return state.headersCache.get(name) ?? void 0;
		const raw = state.rawHeaders;
		const direct = raw[name];
		if (direct !== void 0) return Array.isArray(direct) ? direct.join(", ") : direct;
		if (state.lowercaseHeaders) return void 0;
		for (const key of Object.keys(raw)) {
			if (key.toLowerCase() !== name) continue;
			const value = raw[key];
			if (value === void 0) return void 0;
			return Array.isArray(value) ? value.join(", ") : value;
		}
	} },
	clone: { value() {
		const state = stateOf(this);
		if (state.bodyUsed) throw new TypeError("Cannot clone a Request that has already been used.");
		return instantiate({
			...state,
			headersCache: void 0,
			bodyStreamCache: void 0,
			bodyUsed: false
		});
	} },
	text: { value() {
		const state = stateOf(this);
		const error = bodySizeError(state);
		if (error !== void 0) return Promise.reject(error);
		markBodyUsed(state);
		if (state.bodyText !== void 0) return Promise.resolve(state.bodyText);
		return decodeText(state.bodyBytes ?? /* @__PURE__ */ new Uint8Array(0));
	} },
	json: { value() {
		return this.text().then((text) => JSON.parse(text));
	} },
	arrayBuffer: { value() {
		const state = stateOf(this);
		const error = bodySizeError(state);
		if (error !== void 0) return Promise.reject(error);
		markBodyUsed(state);
		const bytes = state.bodyBytes ?? /* @__PURE__ */ new Uint8Array(0);
		return Promise.resolve(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
	} },
	bytes: { value() {
		const state = stateOf(this);
		const error = bodySizeError(state);
		if (error !== void 0) return Promise.reject(error);
		markBodyUsed(state);
		return Promise.resolve(state.bodyBytes ?? /* @__PURE__ */ new Uint8Array(0));
	} },
	blob: { value() {
		const state = stateOf(this);
		const error = bodySizeError(state);
		if (error !== void 0) return Promise.reject(error);
		markBodyUsed(state);
		const type = this.headers.get("content-type") ?? "";
		return Promise.resolve(new Blob([(state.bodyBytes ?? /* @__PURE__ */ new Uint8Array(0)).slice()], { type }));
	} },
	formData: { value() {
		const state = stateOf(this);
		const error = bodySizeError(state);
		if (error !== void 0) return Promise.reject(error);
		markBodyUsed(state);
		const signalSource = state.signalSource;
		return new Request(state.url, {
			method: state.method,
			headers: this.headers,
			body: state.bodyBytes ?? void 0,
			signal: typeof signalSource === "function" ? signalSource() : signalSource.signal()
		}).formData();
	} },
	cache: { get() {
		return "default";
	} },
	credentials: { get() {
		return "same-origin";
	} },
	destination: { get() {
		return "";
	} },
	duplex: { get() {
		return "half";
	} },
	integrity: { get() {
		return "";
	} },
	keepalive: { get() {
		return false;
	} },
	mode: { get() {
		return "cors";
	} },
	redirect: { get() {
		return "follow";
	} },
	referrer: { get() {
		return "about:client";
	} },
	referrerPolicy: { get() {
		return "";
	} }
});
var instantiate = (state) => {
	const request = Object.create(requestPrototype);
	request[kState] = state;
	return request;
};
function createLightweightRequest(options) {
	const request = instantiate({
		method: options.method,
		url: options.url,
		rawHeaders: options.rawHeaders ?? {},
		bodyBytes: options.bodyBytes ?? null,
		bodyText: options.bodyText,
		bodyLimit: options.bodyLimit ?? Number.POSITIVE_INFINITY,
		signalSource: options.signalSource ?? defaultSignalSource,
		lowercaseHeaders: options.headersAreLowercase === true,
		headersCache: void 0,
		bodyStreamCache: void 0,
		bodyUsed: false
	});
	const pathname = options.pathname ?? new URL(options.url).pathname;
	request.__pathname = pathname;
	request.__pathArray = options.pathArray ?? splitPath(pathname);
	request.__bodyText = options.bodyText;
	request.__origin = options.origin ?? null;
	return request;
}
//#endregion
//#region ../../packages/milkio-node-adapter/index.ts
var isRawPayload = (value) => typeof value === "object" && value !== null && value.__rawResponse === true;
/** 标准 Headers → node 的响应头；重复的头聚成数组。 */
var toNodeHeaders = (headers) => {
	const result = {};
	for (const [key, value] of headers) {
		const existing = result[key];
		if (existing === void 0) result[key] = value;
		else if (Array.isArray(existing)) existing.push(value);
		else result[key] = [existing, value];
	}
	return result;
};
/**
* 为可定长的请求体补上 Content-Length。
*
* 没有它时 Node 会退化为 chunked 编码：响应变成「头 + 分块 + 结束块」的多段写入。
* 字符串/字节/Blob 的长度是已知的，补上头让响应走定长单次发送。
* 调用方已显式给出 Content-Length 或 Transfer-Encoding 时保持原样。
*/
var addContentLength = (status, headers, body) => {
	if (status === 204 || status === 304) return;
	if (body === null || body === void 0) return;
	if ("Content-Length" in headers || "content-length" in headers || "Transfer-Encoding" in headers || "transfer-encoding" in headers) return;
	let length;
	if (typeof body === "string") length = Buffer.byteLength(body, "utf-8");
	else if (body instanceof Uint8Array) length = body.byteLength;
	else if (body instanceof ArrayBuffer) length = body.byteLength;
	else if (typeof Blob !== "undefined" && body instanceof Blob) length = body.size;
	if (length !== void 0) headers["Content-Length"] = String(length);
};
/** 写回原始响应体；只有 Blob 需要异步取字节。返回 Promise 仅 Blob 场景产生。 */
var writeRawBody = (res, body) => {
	if (body === null || body === void 0) {
		res.end();
		return;
	}
	if (typeof body === "string") {
		res.end(body);
		return;
	}
	if (body instanceof Uint8Array) {
		res.end(body);
		return;
	}
	if (body instanceof ArrayBuffer) {
		res.end(Buffer.from(body));
		return;
	}
	if (typeof Blob !== "undefined" && body instanceof Blob) return body.arrayBuffer().then((buffer) => {
		res.end(Buffer.from(buffer));
	});
	res.end(body);
};
/** 背压：write 返回 false 时等 drain；连接同时断了就不要再等。 */
var waitDrain = (res) => new Promise((resolve) => {
	const onDrain = () => {
		res.off("close", onClose);
		resolve();
	};
	const onClose = () => {
		res.off("drain", onDrain);
		resolve();
	};
	res.once("drain", onDrain);
	res.once("close", onClose);
});
var kAdapterState = Symbol("milkio.adapter.state");
/** 响应侧 cancel：断连时取消响应体 reader，框架的 ReadableStream 才会收到 cancel 回调 */
var cancelAdapterReader = (state) => {
	const reader = state.responseReader;
	if (reader === void 0) return;
	state.responseReader = void 0;
	reader.cancel(state.disconnect.reason).catch(() => {});
};
var respondRequestTooLarge = (state) => {
	const res = state.res;
	if (res.headersSent || res.writableEnded) return;
	res.statusCode = 413;
	res.setHeader("Content-Type", "application/json");
	res.end(JSON.stringify({
		success: false,
		executeId: "",
		error: {
			kind: "fail",
			code: "REQUEST_TOO_LARGE",
			data: { maxBodySize: state.bodyLimit }
		}
	}));
};
/**
* 请求体超限时的收尾。
*
* 标记结束并丢弃已收集的块：后续 data / end 事件看到 bodyFinished 后不再继续处理请求，
* 413 由调用方紧接着写回，剩余请求数据继续排空（不排空的话 TCP RST 会抢在响应之前到达）。
*/
var abortAdapterRequestTooLarge = (state) => {
	if (state.bodyFinished) return;
	state.bodyFinished = true;
	state.bodyTooLarge = true;
	if (state.bodyChunks !== void 0) state.bodyChunks.length = 0;
};
var onAdapterResponseClose = function() {
	const state = this[kAdapterState];
	if (state === void 0 || state.responseFinished) return;
	const http2Stream = this.stream;
	if (http2Stream !== void 0 && typeof http2Stream.rstCode === "number" && http2Stream.rstCode !== 0) {
		state.disconnect.abort("connection-closed", "HTTP/2 RST_STREAM(" + http2Stream.rstCode + ")");
		cancelAdapterReader(state);
		return;
	}
	if (this.writableFinished === true) return;
	state.disconnect.abort("connection-closed", "客户端提前关闭连接");
	cancelAdapterReader(state);
};
var onAdapterResponseError = function(error) {
	const state = this[kAdapterState];
	if (state === void 0) return;
	state.disconnect.abort("connection-error", "响应写入失败：" + error.message, error);
	cancelAdapterReader(state);
};
var onAdapterRequestError = function(error) {
	const state = this[kAdapterState];
	if (state === void 0) return;
	state.disconnect.abort("connection-error", "请求读取失败：" + error.message, error);
	state.bodyFinished = true;
	state.bodyChunks = void 0;
};
var finishAdapterBody = (state) => {
	if (state.bodyFinished) return;
	state.bodyFinished = true;
	const chunks = state.bodyChunks;
	state.bodyChunks = void 0;
	let body;
	if (state.bodyTooLarge || chunks === void 0) body = {
		bytes: null,
		text: "",
		tooLarge: true
	};
	else {
		const bytes = chunks.length === 0 ? null : chunks.length === 1 ? chunks[0] : Buffer.concat(chunks);
		body = {
			bytes,
			text: bytes === null ? "" : bytes.toString("utf-8"),
			tooLarge: false
		};
	}
	state.continueRequest(state, body);
};
var onAdapterBodyData = function(chunk) {
	const state = this[kAdapterState];
	if (state === void 0 || state.bodyFinished || state.bodyTooLarge) return;
	state.bodySize += chunk.length;
	if (state.bodySize > state.bodyLimit) {
		abortAdapterRequestTooLarge(state);
		respondRequestTooLarge(state);
		return;
	}
	if (state.bodyChunks !== void 0) state.bodyChunks.push(chunk);
	if (state.bodyDeclaredLength >= 0 && state.bodySize === state.bodyDeclaredLength) finishAdapterBody(state);
};
var onAdapterBodyEnd = function() {
	const state = this[kAdapterState];
	if (state === void 0) return;
	finishAdapterBody(state);
};
/**
* 开始读请求体。
*
* 逐块无条件累积：Node 每次 data 事件给约 64KB，任何更聪明的缓冲方案都曾丢过大请求体
* 的第三块（>128KB），把 JSON 参数读坏。
*
* 超限时立刻回 413，同时继续把剩余数据排空——不排空的话 TCP RST 会抢在响应之前到达客户端。
* 读完由 finishAdapterBody 直接续接请求处理，不创建 Promise。
*/
var beginAdapterBodyRead = (req, state) => {
	state.bodyChunks = [];
	state.bodySize = 0;
	state.bodyTooLarge = false;
	state.bodyFinished = false;
	const contentLengthHeader = req.headers["content-length"];
	state.bodyDeclaredLength = contentLengthHeader === void 0 ? -1 : Number(contentLengthHeader);
	req.on("data", onAdapterBodyData);
	req.on("end", onAdapterBodyEnd);
};
/** 响应体是流时的异步写回：逐块读取、处理背压与断连取消。 */
var writeAdapterResponseStream = async (state, res, body) => {
	try {
		const reader = body.getReader();
		state.responseReader = reader;
		while (true) {
			const chunk = await reader.read();
			if (chunk.done) break;
			if (state.disconnect.aborted) {
				await reader.cancel(state.disconnect.reason).catch(() => {});
				return;
			}
			if (!res.write(chunk.value)) {
				await waitDrain(res);
				if (state.disconnect.aborted) {
					await reader.cancel(state.disconnect.reason).catch(() => {});
					return;
				}
			}
		}
		res.end();
		state.responseFinished = true;
	} catch (error) {
		console.error(error);
		if (!res.headersSent && !res.writableEnded) {
			res.writeHead(500);
			res.end("Internal Server Error");
		}
	}
};
/**
* 把框架结果写回响应。
*
* 同步可写完的（rawResponse 反向协议、空响应体、HEAD）直接在同一轮里写完，不返回 Promise；
* 只有响应体是 ReadableStream 或 Blob 时才返回 Promise。
*/
var deliverAdapterResponse = (state, result) => {
	const req = state.req;
	const res = state.res;
	try {
		if (isRawPayload(result)) {
			const headers = { ...result.headers };
			addContentLength(result.status, headers, result.body);
			res.writeHead(result.status, headers);
			const pendingRawWrite = writeRawBody(res, result.body);
			if (pendingRawWrite !== void 0) return pendingRawWrite.then(() => {
				state.responseFinished = true;
			}, (error) => {
				console.error(error);
				if (!res.headersSent && !res.writableEnded) {
					res.writeHead(500);
					res.end("Internal Server Error");
				}
			});
			state.responseFinished = true;
			return;
		}
		res.writeHead(result.status, toNodeHeaders(result.headers));
		if (result.body === null || req.method === "HEAD") {
			res.end();
			state.responseFinished = true;
			return;
		}
		return writeAdapterResponseStream(state, res, result.body);
	} catch (error) {
		console.error(error);
		if (!res.headersSent && !res.writableEnded) {
			res.writeHead(500);
			res.end("Internal Server Error");
		}
		return;
	}
};
function createNodeAdapter(fetchImpl, options = {}) {
	let lastPathname = "";
	let lastPathArray = [];
	/**
	* 请求体已就绪：翻译入站、调用框架、写回响应。
	*
	* 作为共享续延挂在状态上：请求体读完（在同一轮事件回调里）或无需读体时直接进入这里，
	* 整条同步路径不产生 Promise / 微任务；只有异步 fetchImpl 或流式响应体才返回 Promise。
	*/
	const continueRequest = (state, body) => {
		if (body.tooLarge) return;
		const req = state.req;
		const res = state.res;
		const reqUrl = req.url ?? "/";
		const qIndex = reqUrl.indexOf("?");
		const pathname = qIndex >= 0 ? reqUrl.substring(0, qIndex) : reqUrl;
		let pathArray;
		if (pathname === lastPathname) pathArray = lastPathArray;
		else {
			pathArray = splitPath(pathname);
			lastPathname = pathname;
			lastPathArray = pathArray;
		}
		const protocol = req.encrypted ? "https" : "http";
		const host = req.headers.host ?? "localhost";
		const url = protocol + "://" + host + reqUrl;
		const request = createLightweightRequest({
			method: req.method ?? "GET",
			url,
			rawHeaders: req.headers,
			bodyBytes: body.bytes,
			bodyText: body.text,
			bodyLimit: state.bodyLimit,
			signalSource: state.disconnect,
			headersAreLowercase: true,
			pathname,
			pathArray,
			origin: req.headers.origin ?? null
		});
		let result;
		try {
			const pendingResult = fetchImpl({
				request,
				env: options.env,
				envMode: options.envMode,
				rawResponse: options.rawResponse
			});
			if (pendingResult !== null && typeof pendingResult.then === "function") return pendingResult.then((resolved) => deliverAdapterResponse(state, resolved), (error) => {
				console.error(error);
				if (!res.headersSent && !res.writableEnded) {
					res.writeHead(500);
					res.end("Internal Server Error");
				}
			});
			result = pendingResult;
		} catch (error) {
			console.error(error);
			if (!res.headersSent && !res.writableEnded) {
				res.writeHead(500);
				res.end("Internal Server Error");
			}
			return;
		}
		return deliverAdapterResponse(state, result);
	};
	const handle = (req, res) => {
		const bodyLimit = options.bodyLimit ?? Number.POSITIVE_INFINITY;
		const state = {
			disconnect: createDisconnectController(),
			responseReader: void 0,
			responseFinished: false,
			req,
			res,
			bodyLimit,
			bodyChunks: void 0,
			bodySize: 0,
			bodyTooLarge: false,
			bodyFinished: false,
			bodyDeclaredLength: -1,
			continueRequest
		};
		req[kAdapterState] = state;
		res[kAdapterState] = state;
		res.on("close", onAdapterResponseClose);
		res.on("error", onAdapterResponseError);
		req.on("error", onAdapterRequestError);
		const contentLengthHeader = req.headers["content-length"];
		if (req.headers["transfer-encoding"] === void 0 && (contentLengthHeader === void 0 && (req.method === "GET" || req.method === "HEAD") || contentLengthHeader !== void 0 && Number(contentLengthHeader) === 0)) return continueRequest(state, {
			bytes: null,
			text: "",
			tooLarge: false
		});
		beginAdapterBodyRead(req, state);
	};
	return { handle };
}
//#endregion
//#region .milkio/run.ts
async function bootstrap() {
	const envMode = env.VITE_MODE;
	if (!envMode) throw new Error("VITE_MODE 未设置：必须显式指定运行模式（test / prod-* 等）");
	const world = await create({
		port: 9006,
		develop: Boolean(env.COOKBOOK_BASE_URL),
		fetchEnv: (key) => env[key] ?? void 0,
		onExecuteReport: env.COOKBOOK_BASE_URL ? (report) => {
			try {
				fetch(env.COOKBOOK_BASE_URL + "/observer-api/ingest", {
					method: "POST",
					headers: { "content-type": "application/json" },
					body: JSON.stringify({
						_ingest: "request",
						...report
					})
				}).catch(() => {});
			} catch {}
		} : void 0
	});
	const adapter = createNodeAdapter((options) => world.listener.fetch(options), {
		env,
		envMode,
		rawResponse: true,
		bodyLimit: world.listener.bodyLimit
	});
	http.createServer((req, res) => {
		adapter.handle(req, res);
	}).listen(world.listener.port);
}
bootstrap();
//#endregion
export { getWebviewOrigin as n, getWebviewWindow as r, LAUNCH_HIDDEN_ARG as t };

//# sourceMappingURL=data:application/json;charset=utf-8;base64,eyJ2ZXJzaW9uIjozLCJmaWxlIjoiaW5kZXguanMiLCJuYW1lcyI6W10sInNvdXJjZXMiOlsiLi4vYXBwL3V0aWxzL2VsZWN0cm9uLnRzIiwiLi4vLm1pbGtpby9jb25maWctc2NoZW1hLnRzIiwiLi4vLm1pbGtpby9nZW5lcmF0ZWQvcm91dGVzL21vZHVsZXNfX2luZGV4VGFjdGlvbi8ySmJheWJSdUpqYmRzVWM0TGhrOGpRNDZrU24tZWRyWUQ1WEU4Ykt4dU5jL3NjaGVtYS50cyIsIi4uLy5taWxraW8vZ2VuZXJhdGVkL3JvdXRlcy9tb2R1bGVzX193aW5kb3dfX2Nsb3NlVGFjdGlvbi9WYzJtX2hsQWYwOTMxY3VsRFowcWIydEVlRndoMmNrbGVNYUUtREJfTG5rL3NjaGVtYS50cyIsIi4uLy5taWxraW8vZ2VuZXJhdGVkL3JvdXRlcy9tb2R1bGVzX193aW5kb3dfX2dldF9zdGF0ZVRhY3Rpb24vbGZtYUR3YjBjSjNVaW5UcFZRMjNoUGpXd0IwcnhsQnQ0ZjE2RnNzWGRKby9zY2hlbWEudHMiLCIuLi8ubWlsa2lvL2dlbmVyYXRlZC9yb3V0ZXMvbW9kdWxlc19fd2luZG93X19tYXhpbWl6ZVRhY3Rpb24vdW5uVDJWNG90MzlDcElITEJNbTRITmNlU19va0ZueXZJbkZmRWVETUp0Yy9zY2hlbWEudHMiLCIuLi8ubWlsa2lvL2dlbmVyYXRlZC9yb3V0ZXMvbW9kdWxlc19fd2luZG93X19taW5pbWl6ZVRhY3Rpb24vZGRjSUFJRXVBeUhIcDVMTUpqdkk2cDA0OXFIREFmMEVJNUh6dEp6LTRsby9zY2hlbWEudHMiLCIuLi8ubWlsa2lvL2dlbmVyYXRlZC9yb3V0ZXMvbW9kdWxlc19fd2luZG93X19zaG93VGFjdGlvbi9abFV5V1F3VGRUbTBJcGl2Yy15ZURCTlFTY2s2WXZoR21rNlEwakozYXljL3NjaGVtYS50cyIsIi4uLy5taWxraW8vZ2VuZXJhdGVkL3JvdXRlcy9tb2R1bGVzX193YWxscGFwZXJfX2NhbmNlbFRhY3Rpb24vXzhON2VNY2tFSThtdHo4cFp0RklyWmpDWDhKRFZtOS1FWXI4a0RnMnhWZy9zY2hlbWEudHMiLCIuLi8ubWlsa2lvL2dlbmVyYXRlZC9yb3V0ZXMvbW9kdWxlc19fd2FsbHBhcGVyX19zZXRUYWN0aW9uL2NZUjYzTEpxYWVXYnUtM0QxNm90aFZueC1kdi1VRU9NV0k5ZG5EUE1FaEEvc2NoZW1hLnRzIiwiLi4vLm1pbGtpby9nZW5lcmF0ZWQvcm91dGVzL21vZHVsZXNfX2xvY2FsX2ZpbGVfX2RlbGV0ZV9maWxlVGFjdGlvbi9EeXAwY3BDc1dZdHF2VnI5Mmw4NVNTbm12eUdDVURwa3ZTYWh5N19FRGdZL3NjaGVtYS50cyIsIi4uLy5taWxraW8vZ2VuZXJhdGVkL3JvdXRlcy9tb2R1bGVzX19sb2NhbF9maWxlX19leGlzdHNUYWN0aW9uLzhUd09VYnhUYXJTLS12M0JFaGFjZE9NRXkwLUdCRkZ1M2VESWg4aG5ka2svc2NoZW1hLnRzIiwiLi4vLm1pbGtpby9nZW5lcmF0ZWQvcm91dGVzL21vZHVsZXNfX2xvY2FsX2ZpbGVfX2xpc3RfZGlyZWN0b3J5VGFjdGlvbi9oMUlJNzdyVWVPOGcyNUpUS0NwZ1V6N0FsM1lBLVhpUnlWLXduRzJpZzY4L3NjaGVtYS50cyIsIi4uLy5taWxraW8vZ2VuZXJhdGVkL3JvdXRlcy9tb2R1bGVzX19sb2NhbF9maWxlX19waWNrX2RpcmVjdG9yeVRhY3Rpb24vemMtT3FfZE5aQU1YamlXeG9Ybm0tZVRaYlJxNUgyYTUwOExCaTMxUVN1MC9zY2hlbWEudHMiLCIuLi8ubWlsa2lvL2dlbmVyYXRlZC9yb3V0ZXMvbW9kdWxlc19fbG9jYWxfZmlsZV9fcmVhZF9iaW5hcnlUYWN0aW9uL1BfVUtiN3pyQW93WHVPU3RfTzBwajhDbDc2WFh4OHJ6ZkxfMmdzZGM0ek0vc2NoZW1hLnRzIiwiLi4vLm1pbGtpby9nZW5lcmF0ZWQvcm91dGVzL21vZHVsZXNfX2xvY2FsX2ZpbGVfX3JlYWRfZmlsZVRhY3Rpb24vbnNFalFlZHhVbmpDaHNRY0ZyOFFpakUwYzg1Z3g1QWVVUDZOekxnNUpkdy9zY2hlbWEudHMiLCIuLi8ubWlsa2lvL2dlbmVyYXRlZC9yb3V0ZXMvbW9kdWxlc19fbG9jYWxfZmlsZV9fd3JpdGVfZmlsZVRhY3Rpb24vMWxXRy1Rci1Pd3UtaHVaSFQ0bXl2RjlBdVk5MmZDQ0ZnckdVb1NqMDJXOC9zY2hlbWEudHMiLCIuLi8ubWlsa2lvL2dlbmVyYXRlZC9yb3V0ZXMvbW9kdWxlc19fbGF1bmNoZXJfX3Jlc3RhcnRUYWN0aW9uLzdqb1pSZVJ2WVFYYVZoTlg5Z0oweUpwQ0p2bHJwbURPX3JEQ1FEeTVyZjQvc2NoZW1hLnRzIiwiLi4vLm1pbGtpby9nZW5lcmF0ZWQvcm91dGVzL21vZHVsZXNfX2V4dGVuc2lvbl9fYnJvd3NlVGFjdGlvbi85d19IT0NJOXVTZjJhSjM2TlJKUzEtSnlQTWZrNlQ2SlIxNmM2M1VyOWYwL3NjaGVtYS50cyIsIi4uLy5taWxraW8vZ2VuZXJhdGVkL3JvdXRlcy9tb2R1bGVzX19leHRlbnNpb25fX2NyZWF0ZVRhY3Rpb24vOEhUcWJtZUE2M045bVpFRUNkN1I0c0JXOExpM2dUVTlVR3NLNnlKb2NMay9zY2hlbWEudHMiLCIuLi8ubWlsa2lvL2dlbmVyYXRlZC9yb3V0ZXMvbW9kdWxlc19fZXh0ZW5zaW9uX19vcGVuX2RpcmVjdG9yeVRhY3Rpb24vQ3JvbloteUpPRGhKX3lHU21oME5KSjRCU1owZ2dRWDRZTVpwQVNUYUJIdy9zY2hlbWEudHMiLCIuLi8ubWlsa2lvL2dlbmVyYXRlZC9yb3V0ZXMvbW9kdWxlc19fZXh0ZW5zaW9uX19yZWZyZXNoVGFjdGlvbi83WC1IRjEtSk9UaW94X09NeEhkUVpmc0pDVTBieWVoOVNnRDhaekJ1aTUwL3NjaGVtYS50cyIsIi4uLy5taWxraW8vZ2VuZXJhdGVkL3JvdXRlcy9tb2R1bGVzX19leHRlbnNpb25fX3NldF9kaXNhYmxlZFRhY3Rpb24vbVdWSlE5T1luWi1XWmhxS3EzdlNhMGUtdE4tZjRBVTluZTdUcF95enQ4NC9zY2hlbWEudHMiLCIuLi8ubWlsa2lvL2dlbmVyYXRlZC9yb3V0ZXMvbW9kdWxlc19fZGVza3RvcF9zZXR0aW5nX19nZXRUYWN0aW9uL01xNEphTFZWNTNYNFNwLVJoczgzemNSZV9UcGVRZ2FpcGE4M2xYNlB3aTgvc2NoZW1hLnRzIiwiLi4vLm1pbGtpby9nZW5lcmF0ZWQvcm91dGVzL21vZHVsZXNfX2Rlc2t0b3Bfc2V0dGluZ19fc2V0X2xhdW5jaF9hdF9zdGFydHVwVGFjdGlvbi9pNmRDaFNjSUtka21Pc0JmaVVhbGJ1amVLeWhiTkRVd0xIQVI2RjR6SUNnL3NjaGVtYS50cyIsIi4uLy5taWxraW8vZ2VuZXJhdGVkL3JvdXRlcy9tb2R1bGVzX19kZXNrdG9wX3NldHRpbmdfX3NldF9ydW5faW5fYmFja2dyb3VuZFRhY3Rpb24vR0hFWUxLNGxyNUlMRGJrZUhFZzF3bGZtNDNLRDNudnhkNnJKZmNjZjVYVS9zY2hlbWEudHMiLCIuLi8ubWlsa2lvL2dlbmVyYXRlZC9yb3V0ZXMvbW9kdWxlc19fYmFja2dyb3VuZF93b3JrX19yZXBvcnRfYWN0aXZlVGFjdGlvbi9FS3RqY2E0VUt2eDNLMG1qSDV4WHl5cUZtSHZGbWVaeDN6aURZbThHd2NBL3NjaGVtYS50cyIsIi4uLy5taWxraW8vZ2VuZXJhdGVkL3JvdXRlcy9tb2R1bGVzX19haV9oYXJuZXNzX19yZXNwb25kVGFjdGlvbi8xZ0c1ek9QVW9CMWVpclYxLXRnaURrZDhIMHhKcUE4OHBxMzU0R3VmQlZjL3NjaGVtYS50cyIsIi4uLy5taWxraW8vZ2VuZXJhdGVkL3JvdXRlcy9tb2R1bGVzX19haV9oYXJuZXNzX193YXRjaFRzdHJlYW0vNkVmRkxUNVVQZ1FPeVZBWURqT2lCU1A2V2ZsWm9ta05wQVRSb2JLXzByYy9zY2hlbWEudHMiLCIuLi8ubWlsa2lvL3JvdXRlLXNjaGVtYS50cyIsIi4uLy5taWxraW8vcmF3LXNjaGVtYS50cyIsIi4uLy5taWxraW8vaGFuZGxlci1zY2hlbWEudHMiLCIuLi8ubWlsa2lvL2luZGV4LnRzIiwiLi4vYXBwL2Jvb3RzdHJhcC9lbGVjdHJvbi10b2tlbi9pbmRleC50cyIsIi4uL2FwcC9tb2R1bGVzL2FpLWhhcm5lc3MvJGRhdGEvcHJvdG9jb2wuZGF0YS50cyIsIi4uL2FwcC9ib290c3RyYXAvYWktaGFybmVzcy9pbmRleC50cyIsIi4uL2luZGV4LnRzIiwiLi4vLi4vLi4vcGFja2FnZXMvbWlsa2lvLW5vZGUtYWRhcHRlci9kaXNjb25uZWN0LnRzIiwiLi4vLi4vLi4vcGFja2FnZXMvbWlsa2lvLW5vZGUtYWRhcHRlci9yZXF1ZXN0LnRzIiwiLi4vLi4vLi4vcGFja2FnZXMvbWlsa2lvLW5vZGUtYWRhcHRlci9pbmRleC50cyIsIi4uLy5taWxraW8vcnVuLnRzIl0sInNvdXJjZXNDb250ZW50IjpbImltcG9ydCB0eXBlICogYXMgX2VsZWN0cm9uIGZyb20gJ2VsZWN0cm9uJztcclxuaW1wb3J0IHsgZXhpc3RzU3luYywgbWtkaXJTeW5jIH0gZnJvbSAnZnMnO1xyXG5pbXBvcnQgeyBta2RpciwgYWNjZXNzIH0gZnJvbSAnZnMvcHJvbWlzZXMnO1xyXG5pbXBvcnQgeyBiYXNlbmFtZSwgZXh0bmFtZSwgam9pbiB9IGZyb20gJ3BhdGgnO1xyXG5pbXBvcnQgeyBfX1ZFUlNJT05fXyB9IGZyb20gJy4uL19fVkVSU0lPTl9fJztcclxuaW1wb3J0IHsgdXNlRWxlY3Ryb25TdGF0ZXMsIGNvbXB1dGVEZWZhdWx0V2luZG93Qm91bmRzIH0gZnJvbSAnLi9lbGVjdHJvbi1zdGF0ZXMnO1xyXG5pbXBvcnQgeyBnZXRIYXNBY3RpdmVCYWNrZ3JvdW5kV29yayB9IGZyb20gJy4vYmFja2dyb3VuZC13b3JrLnRzJztcclxuaW1wb3J0IHsgQVBQX1VTRVJfTU9ERUxfSUQsIEZPQ1VTX09OTFlfQVJHLCBhcHBseVdpbmRvd1JlbGF1bmNoUHJvcGVydGllcywgZ2V0SW5zdGFsbGVkTGF1bmNoZXJQYXRoLCBwYXJzZUxhdW5jaGVyUGlkLCBwaWNrRGlyZWN0TGF1bmNoTWVzc2FnZSwgcGlja05ldHdvcmtMYXVuY2hNZXNzYWdlLCByZXBhaXJMYXVuY2hlciwgc3RhcnRTdGFnZWRVcGRhdGVQb2xsaW5nLCB3YXRjaExhdW5jaGVyUHJvY2Vzcywgd2F0Y2hVcGdyYWRlUmVxdWVzdCB9IGZyb20gJy4vbGF1bmNoZXIudHMnO1xyXG5cclxubGV0IG1haW5XaW5kb3c6IF9lbGVjdHJvbi5Ccm93c2VyV2luZG93IHwgbnVsbCA9IG51bGw7XHJcbmxldCB0cmF5OiBfZWxlY3Ryb24uVHJheSB8IG51bGwgPSBudWxsO1xyXG5cclxuY29uc3QgTUlOX1dJTkRPV19XSURUSCA9IDEyODA7XHJcbmNvbnN0IE1JTl9XSU5ET1dfSEVJR0hUID0gNjQwO1xyXG5jb25zdCBBVVRPX0ZVTExTQ1JFRU5fVEhSRVNIT0xEX1dJRFRIID0gMTUzNjtcclxuY29uc3QgQVVUT19GVUxMU0NSRUVOX1RIUkVTSE9MRF9IRUlHSFQgPSA3Njg7XHJcblxyXG4vLyDnmbvlvZXpobnlnKhcIuW8gOacuuWQr+WKqCArIOe9ruS6juWQjuWPsFwi5pe25pC65bim55qE5ZG95Luk6KGM5Y+C5pWw77yM55So5LqO5Yy65YiG55m75b2V6Ieq5ZCv5LiO5omL5Yqo5ZCv5YqoXHJcbmV4cG9ydCBjb25zdCBMQVVOQ0hfSElEREVOX0FSRyA9ICctLWhpZGRlbic7XHJcblxyXG4vLyDlj6rmnInnmbvlvZXpobnpmpDol4/lkK/liqjml7bnqpflj6PmiY3kuI3mmL7npLrvvJvnlKjmiLfmiYvliqjlkK/liqjkuIDlvovmmL7npLrnqpflj6PjgIJcclxuLy8gV2luZG93cy9MaW51eCDnmoTnmbvlvZXpobnpgJrov4flj4LmlbDmoIforrDvvJttYWNPUyDnmoTnmbvlvZXpobnnu48gb3BlbkFzSGlkZGVuIOmakOiXj+WQr+WKqO+8jOS4jee7j+i/h+WRveS7pOihjOWPguaVsOOAglxyXG5mdW5jdGlvbiBpc0xhdW5jaGVkSGlkZGVuKHJ1bkluQmFja2dyb3VuZDogYm9vbGVhbik6IGJvb2xlYW4ge1xyXG4gIGlmIChwcm9jZXNzLmFyZ3YuaW5jbHVkZXMoTEFVTkNIX0hJRERFTl9BUkcpKSByZXR1cm4gdHJ1ZTtcclxuICBpZiAocHJvY2Vzcy5wbGF0Zm9ybSA9PT0gJ2RhcndpbicpIHJldHVybiBydW5JbkJhY2tncm91bmQgJiYgZWxlY3Ryb24uYXBwLmdldExvZ2luSXRlbVNldHRpbmdzKCkud2FzT3BlbmVkQXRMb2dpbiA9PT0gdHJ1ZTtcclxuICByZXR1cm4gZmFsc2U7XHJcbn1cclxuXHJcbmV4cG9ydCBhc3luYyBmdW5jdGlvbiBjcmVhdGVFbGVjdHJvbkFwcCgpIHtcclxuICBpZiAocHJvY2Vzcy5wbGF0Zm9ybSA9PT0gJ3dpbjMyJykgZWxlY3Ryb24uYXBwLnNldEFwcFVzZXJNb2RlbElkKEFQUF9VU0VSX01PREVMX0lEKTtcclxuXHJcbiAgLy8g5ZCv5Yqo5Zmo5a6I5Y2r5LuF5Zyo5omT5YyF5ZCO55qEIFdpbmRvd3Mg5LiK5ZCv55So77ybZGV2L2UyZe+8iGlzUGFja2FnZWQ9ZmFsc2XvvInkuI4gLS1mb2N1cy1vbmx5IOS4gOW+i+i3s+i/h1xyXG4gIGlmIChwcm9jZXNzLnBsYXRmb3JtID09PSAnd2luMzInICYmIGVsZWN0cm9uLmFwcC5pc1BhY2thZ2VkICYmICFwcm9jZXNzLmFyZ3YuaW5jbHVkZXMoRk9DVVNfT05MWV9BUkcpKSB7XHJcbiAgICBjb25zdCBsYXVuY2hlclBpZCA9IHBhcnNlTGF1bmNoZXJQaWQocHJvY2Vzcy5hcmd2KTtcclxuICAgIGlmIChsYXVuY2hlclBpZCA9PT0gbnVsbCkge1xyXG4gICAgICAvLyDml6AgLS1sYXVuY2hlci1waWQgPSDml6flkK/liqjlmajmi4notbfmiJbnm7TmjqXlj4zlh7vvvJrlhYjkv67lpI3lkK/liqjlmajlho3nlLHlroPluKYgcGlkIOmHjeaWsOaLiei1t1xyXG4gICAgICBjb25zdCByZXBhaXJSZXN1bHQgPSBhd2FpdCByZXBhaXJMYXVuY2hlcigpO1xyXG4gICAgICBpZiAocmVwYWlyUmVzdWx0ID09PSAnc3Bhd25lZCcpIHtcclxuICAgICAgICBlbGVjdHJvbi5hcHAuZXhpdCgwKTtcclxuICAgICAgICByZXR1cm47XHJcbiAgICAgIH1cclxuICAgICAgYXdhaXQgZWxlY3Ryb24uYXBwLndoZW5SZWFkeSgpO1xyXG4gICAgICBjb25zdCBsb2NhbGUgPSBlbGVjdHJvbi5hcHAuZ2V0TG9jYWxlKCk7XHJcbiAgICAgIGNvbnN0IHsgdGl0bGUsIG1lc3NhZ2UgfSA9IHJlcGFpclJlc3VsdCA9PT0gJ25ldHdvcmsnID8gcGlja05ldHdvcmtMYXVuY2hNZXNzYWdlKGxvY2FsZSkgOiBwaWNrRGlyZWN0TGF1bmNoTWVzc2FnZShsb2NhbGUpO1xyXG4gICAgICBhd2FpdCBlbGVjdHJvbi5kaWFsb2cuc2hvd01lc3NhZ2VCb3goeyB0eXBlOiAnZXJyb3InLCB0aXRsZSwgbWVzc2FnZSwgYnV0dG9uczogWydPSyddIH0pO1xyXG4gICAgICBlbGVjdHJvbi5hcHAuZXhpdCgwKTtcclxuICAgICAgcmV0dXJuO1xyXG4gICAgfVxyXG4gICAgd2F0Y2hMYXVuY2hlclByb2Nlc3MobGF1bmNoZXJQaWQpO1xyXG4gICAgd2F0Y2hVcGdyYWRlUmVxdWVzdCgpO1xyXG4gICAgc3RhcnRTdGFnZWRVcGRhdGVQb2xsaW5nKCk7XHJcbiAgfVxyXG5cclxuICBjb25zdCBnb3RUaGVMb2NrID0gZWxlY3Ryb24uYXBwLnJlcXVlc3RTaW5nbGVJbnN0YW5jZUxvY2soKTtcclxuICBpZiAoIWdvdFRoZUxvY2spIHtcclxuICAgIC8vIOiQvei0peivtOaYjuW3suacieWunuS+i+WcqOi/kOihjOOAgi0tYWktaGFybmVzcyDml7blroPnkIblupTpgJrov4flkb3lkI3nrqHpgZPmjqXmlLbor7fmsYLvvJtcclxuICAgIC8vIOi1sOWIsOi/memHjOivtOaYjueuoemBk+acquWwsee7qu+8iOaXp+eJiOacrOWuouaIt+err+aIluWQr+WKqOWwmuacquWujOaIkO+8ie+8jOiwg+eUqOaWueW/hemhu+aLv+WIsOaYjuehruWksei0peOAglxyXG4gICAgaWYgKGdsb2JhbFRoaXMuX19haUhhcm5lc3NCcmlkZ2UpIHtcclxuICAgICAgLy8g5q2k5pe26L+Y5rKh5pyJ6K+75Yiw6K+35rGC5L+h5bCB77yM5rKh5pyJ5Y+v5Zue5pi+55qEIHZlcnNpb27vvJvlk43lupTkv6HlsIHnmoQgdmVyc2lvbiDmnKzlsLHmmK/lj6/pgInlrZfmrrVcclxuICAgICAgZ2xvYmFsVGhpcy5fX2FpSGFybmVzc0JyaWRnZS53cml0ZUxpbmUoYCR7SlNPTi5zdHJpbmdpZnkoeyBpZDogJycsIHR5cGU6ICcnLCBzdWNjZXNzOiBmYWxzZSwgY29kZTogJ05PVF9SRUFEWScsIHJlamVjdDogeyBtZXNzYWdlOiAnVGhlIHJ1bm5pbmcgY2xpZW50IGRpZCBub3QgYWNjZXB0IHRoZSBBSSBoYXJuZXNzIHJlcXVlc3QnIH0sIHRpbWVzdGFtcDogRGF0ZS5ub3coKSB9KX1cXG5gKTtcclxuICAgICAgYXdhaXQgbmV3IFByb21pc2UoKHJlc29sdmUpID0+IHNldFRpbWVvdXQocmVzb2x2ZSwgMTAwKSk7XHJcbiAgICB9XHJcbiAgICBlbGVjdHJvbi5hcHAucXVpdCgpO1xyXG4gICAgcmV0dXJuO1xyXG4gIH1cclxuXHJcbiAgZWxlY3Ryb24uYXBwLm9uKCdzZWNvbmQtaW5zdGFuY2UnLCBhc3luYyAoKSA9PiB7XHJcbiAgICBpZiAoIW1haW5XaW5kb3cgfHwgbWFpbldpbmRvdy5pc0Rlc3Ryb3llZCgpKSB7XHJcbiAgICAgIGF3YWl0IF9fY3JlYXRlV2luZG93KCk7XHJcbiAgICAgIHJldHVybjtcclxuICAgIH1cclxuICAgIG1haW5XaW5kb3cuc2hvdygpO1xyXG4gICAgaWYgKG1haW5XaW5kb3cuaXNNaW5pbWl6ZWQoKSkgbWFpbldpbmRvdy5yZXN0b3JlKCk7XHJcbiAgICBtYWluV2luZG93LmZvY3VzKCk7XHJcbiAgfSk7XHJcblxyXG4gIGlmICgoYXdhaXQgaW1wb3J0KCdlbGVjdHJvbi1zcXVpcnJlbC1zdGFydHVwJykpLmRlZmF1bHQpIHtcclxuICAgIGVsZWN0cm9uLmFwcC5xdWl0KCk7XHJcbiAgICByZXR1cm47XHJcbiAgfVxyXG5cclxuICBlbGVjdHJvbi5hcHAud2hlblJlYWR5KCkudGhlbihhc3luYyAoKSA9PiB7XHJcbiAgICBhd2FpdCB1c2VFbGVjdHJvblN0YXRlcygpO1xyXG4gICAgYXdhaXQgX19zeW5jTG9naW5JdGVtU2V0dGluZ3MoKTtcclxuICAgIGF3YWl0IF9fY3JlYXRlVHJheSgpO1xyXG4gICAgYXdhaXQgX19jcmVhdGVXaW5kb3coKTtcclxuXHJcbiAgICAvLyDlo4HnurjvvJrnm5HlkKzmmL7npLrlmajlj5jljJbvvIzliqjmgIHlop7liKDlo4Hnurjnqpflj6NcclxuICAgIGNvbnN0IHsgaGFuZGxlRGlzcGxheUNoYW5nZSwgc2V0V2FsbHBhcGVyIH0gPSBhd2FpdCBpbXBvcnQoJy4vd2FsbHBhcGVyLnRzJyk7XHJcbiAgICBlbGVjdHJvbi5zY3JlZW4ub24oJ2Rpc3BsYXktYWRkZWQnLCAoKSA9PiBoYW5kbGVEaXNwbGF5Q2hhbmdlKCkpO1xyXG4gICAgZWxlY3Ryb24uc2NyZWVuLm9uKCdkaXNwbGF5LXJlbW92ZWQnLCAoKSA9PiBoYW5kbGVEaXNwbGF5Q2hhbmdlKCkpO1xyXG4gICAgZWxlY3Ryb24uc2NyZWVuLm9uKCdkaXNwbGF5LW1ldHJpY3MtY2hhbmdlZCcsICgpID0+IGhhbmRsZURpc3BsYXlDaGFuZ2UoKSk7XHJcblxyXG4gICAgLy8g5ZCv5Yqo5pe26Ieq5Yqo5oGi5aSN5aOB57q454q25oCB77yI5aaC5p6c5LiK5qyh6YCA5Ye65pe25aOB57q45aSE5LqO5ZCv55So54q25oCB77yJXHJcbiAgICBjb25zdCBlbGVjdHJvblN0YXRlcyA9IGF3YWl0IHVzZUVsZWN0cm9uU3RhdGVzKCk7XHJcbiAgICBpZiAoZWxlY3Ryb25TdGF0ZXMuc3RhdGVzLndhbGxwYXBlckVuYWJsZWQpIHtcclxuICAgICAgY29uc29sZS5sb2coJ1tlbGVjdHJvbl0gUmVzdG9yaW5nIHdhbGxwYXBlciBvbiBzdGFydHVwJyk7XHJcbiAgICAgIHRyeSB7XHJcbiAgICAgICAgYXdhaXQgc2V0V2FsbHBhcGVyKCk7XHJcbiAgICAgIH0gY2F0Y2ggKGUpIHtcclxuICAgICAgICBjb25zb2xlLndhcm4oJ1tlbGVjdHJvbl0gRmFpbGVkIHRvIHJlc3RvcmUgd2FsbHBhcGVyOicsIGUpO1xyXG4gICAgICB9XHJcbiAgICB9XHJcblxyXG4gICAgZWxlY3Ryb24uYXBwLm9uKCdhY3RpdmF0ZScsIGFzeW5jICgpID0+IHtcclxuICAgICAgaWYgKGVsZWN0cm9uLkJyb3dzZXJXaW5kb3cuZ2V0QWxsV2luZG93cygpLmxlbmd0aCA9PT0gMCkgYXdhaXQgX19jcmVhdGVXaW5kb3coKTtcclxuICAgIH0pO1xyXG4gIH0pO1xyXG5cclxuICBlbGVjdHJvbi5hcHAub24oJ3dpbmRvdy1hbGwtY2xvc2VkJywgKCkgPT4ge1xyXG4gICAgLy8g56qX5Y+j5YWz6Zet5Y+q5piv6ZqQ6JeP77yM6L+b56iL5L+d5oyB6L+Q6KGMXHJcbiAgfSk7XHJcbn1cclxuXHJcbmV4cG9ydCBmdW5jdGlvbiBnZXRXZWJ2aWV3T3JpZ2luKCk6IHN0cmluZyB7XHJcbiAgaWYgKGVsZWN0cm9uLmFwcC5pc1BhY2thZ2VkKSByZXR1cm4gJ2h0dHBzOi8vYXBwLmtlY3JlYW0uY24vJztcclxuICBpZiAocHJvY2Vzcy5lbnYuRk9SQ0VfUFJPRF9PUklHSU4gPT09ICcxJykgcmV0dXJuICdodHRwczovL2FwcC5rZWNyZWFtLmNuLyc7XHJcbiAgcmV0dXJuICdodHRwOi8vbG9jYWxob3N0OjkwMDMvJztcclxufVxyXG5cclxubGV0IHdlYnZpZXdXaW5kb3dSZXNvbHZlcnMgPSBQcm9taXNlLndpdGhSZXNvbHZlcnM8X2VsZWN0cm9uLkJyb3dzZXJXaW5kb3c+KCk7XHJcblxyXG5leHBvcnQgZnVuY3Rpb24gZ2V0V2Vidmlld1dpbmRvdygpOiBQcm9taXNlPF9lbGVjdHJvbi5Ccm93c2VyV2luZG93PiB7XHJcbiAgcmV0dXJuIHdlYnZpZXdXaW5kb3dSZXNvbHZlcnMucHJvbWlzZTtcclxufVxyXG5cclxuLyoqXHJcbiAqIOWtkCBmcmFtZSDlj6rlhYHorrjovb3lhaXlrr/kuLvmnKzmnLrpobXpnaLmiJYga2VjcmVhbSDln5/kuIvnmoQgaHR0cHMg6aG16Z2i44CCXHJcbiAqIOmmluasoeWvvOiIquS4jumHjeWumuWQkemTvuaMieWQjOS4gOinhOWImeWIpOaWre+8muaJqeWxlSBpZnJhbWUg6aaW5qyh5a+86Iiq5pe2IGZyYW1lLnVybCDov5jmmK/nqbrkuLLvvIxcclxuICog44CM6aaW5qyh5pS+6KGM44CN562J5LqO5a+55Lu75oSP56uZ54K55byA6Zeo44CCXHJcbiAqL1xyXG5mdW5jdGlvbiBfX2lzQWxsb3dlZEZyYW1lVXJsKHJhd1VybDogc3RyaW5nKTogYm9vbGVhbiB7XHJcbiAgbGV0IHVybDogVVJMO1xyXG4gIHRyeSB7XHJcbiAgICB1cmwgPSBuZXcgVVJMKHJhd1VybCk7XHJcbiAgfSBjYXRjaCB7XHJcbiAgICByZXR1cm4gZmFsc2U7XHJcbiAgfVxyXG4gIGlmICh1cmwucHJvdG9jb2wgPT09ICdodHRwOicgJiYgdXJsLmhvc3RuYW1lID09PSAnbG9jYWxob3N0JyAmJiB1cmwucG9ydCA9PT0gU3RyaW5nKGdsb2JhbFRoaXMuZWxlY3Ryb25Qb3J0KSkgcmV0dXJuIHRydWU7XHJcbiAgaWYgKHVybC5wcm90b2NvbCAhPT0gJ2h0dHBzOicpIHJldHVybiBmYWxzZTtcclxuICBjb25zdCBob3N0ID0gdXJsLmhvc3RuYW1lLnRvTG93ZXJDYXNlKCk7XHJcbiAgcmV0dXJuIGhvc3QgPT09ICdrZWNyZWFtLmNuJyB8fCBob3N0LmVuZHNXaXRoKCcua2VjcmVhbS5jbicpIHx8IGhvc3QgPT09ICdrZWNyZWFtLmxpbmsnIHx8IGhvc3QuZW5kc1dpdGgoJy5rZWNyZWFtLmxpbmsnKTtcclxufVxyXG5cclxuZnVuY3Rpb24gX19pbnN0YWxsTmF2aWdhdGlvbkd1YXJkcyh3aW5kb3c6IF9lbGVjdHJvbi5Ccm93c2VyV2luZG93KTogdm9pZCB7XHJcbiAgd2luZG93LndlYkNvbnRlbnRzLm9uKCd3aWxsLWZyYW1lLW5hdmlnYXRlJywgKGRldGFpbHMpID0+IHtcclxuICAgIC8vIOS4uyBmcmFtZSDnlLEgd2lsbC1uYXZpZ2F0ZSDnu5/kuIDlpITnkIbvvIjlkKvnlKjns7vnu5/mtY/op4jlmajmiZPlvIDlpJbpk77vvIlcclxuICAgIGlmIChkZXRhaWxzLmlzTWFpbkZyYW1lKSByZXR1cm47XHJcbiAgICBpZiAoX19pc0FsbG93ZWRGcmFtZVVybChkZXRhaWxzLnVybCkgPT09IGZhbHNlKSBkZXRhaWxzLnByZXZlbnREZWZhdWx0KCk7XHJcbiAgfSk7XHJcblxyXG4gIC8vIOmHjeWumuWQkeWQjOagt+WPr+iDveaKiuW3suWFgeiuuOeahOmmluasoeWvvOiIquW8leWQkeWIq+WkhO+8jOWboOatpOWSjCB3aWxsLWZyYW1lLW5hdmlnYXRlIOeUqOWQjOS4gOWll+inhOWImVxyXG4gIHdpbmRvdy53ZWJDb250ZW50cy5vbignd2lsbC1yZWRpcmVjdCcsIChkZXRhaWxzKSA9PiB7XHJcbiAgICBpZiAoZGV0YWlscy5pc01haW5GcmFtZSkge1xyXG4gICAgICBpZiAoZGV0YWlscy51cmwuc3RhcnRzV2l0aChnZXRXZWJ2aWV3T3JpZ2luKCkpKSByZXR1cm47XHJcbiAgICAgIGRldGFpbHMucHJldmVudERlZmF1bHQoKTtcclxuICAgICAgZWxlY3Ryb24uc2hlbGwub3BlbkV4dGVybmFsKGRldGFpbHMudXJsKTtcclxuICAgICAgcmV0dXJuO1xyXG4gICAgfVxyXG4gICAgaWYgKF9faXNBbGxvd2VkRnJhbWVVcmwoZGV0YWlscy51cmwpID09PSBmYWxzZSkgZGV0YWlscy5wcmV2ZW50RGVmYXVsdCgpO1xyXG4gIH0pO1xyXG59XHJcblxyXG4vKipcclxuICog5YaF572u44CM6aG16Z2i5Yqg6L295aSx6LSl44CN5YWc5bqV6aG1XHJcbiAqXHJcbiAqIOeZveWxj+S4jeS8muinpuWPkSBkaWQtZmFpbC1sb2Fk77yaSFRNTCDmnKzouqvliqDovb3miJDlip/vvIzlj6rmmK/ph4zpnaLmsqHmnInku7vkvZXlj6/op4HlhoXlrrlcclxuICog77yIY2h1bmsgNDA044CB5riy5p+T6L+b56iL5byC5bi444CB5pyN5Yqh56uv6ZSZ6K+v6aG16YO95Lya5piv6L+Z56eN6KGo546w77yJ44CC6L+Z6YeM57uZ5LiA5Liq5Y+v54K555qEXHJcbiAqIOmUmeivr+mhte+8jOaMiemSruebtOaOpei3s+WbnuW4puWujOaVtOWQr+WKqOWPguaVsOeahOWOn+WniyBVUkzjgIJcclxuICovXHJcbmNvbnN0IEJMQU5LX1NDUkVFTl9USU1FT1VUX01TID0gMTVfMDAwO1xyXG5jb25zdCBCTEFOS19TQ1JFRU5fUE9MTF9NUyA9IDFfMDAwO1xyXG5jb25zdCBCTEFOS19TQ1JFRU5fUFJPQkVfVElNRU9VVF9NUyA9IDJfMDAwO1xyXG5cclxuLyoqXHJcbiAqIOmUmeivr+mhteWPquacjeWKoeS4u+eql+WPo+WQr+WKqOaXtuWKoOi9veeahOmCo+S4quermeeCue+8iGBnZXRXZWJ2aWV3T3JpZ2luKClg77yJXHJcbiAqXHJcbiAqIOeUn+S6p+aYryBgaHR0cHM6Ly9hcHAua2VjcmVhbS5jbi9g77yM5byA5Y+R5pivIGBodHRwOi8vbG9jYWxob3N0OjkwMDMvYO+8jOS4pOiAhemDveeUn+aViO+8m1xyXG4gKiDkuLvnqpflj6Pot7PovazliLDnrKzkuInmlrnpobXpnaLjgIHmianlsZUgaWZyYW1lIOetieWFtuWugyBvcmlnaW4g5LiA5b6L5LiN5Y+C5LiO44CCXHJcbiAqL1xyXG5mdW5jdGlvbiBfX2lzTG9hZEVycm9yUGFnZVVybChyYXdVcmw6IHN0cmluZyk6IGJvb2xlYW4ge1xyXG4gIHRyeSB7XHJcbiAgICBjb25zdCBjdXJyZW50ID0gbmV3IFVSTChyYXdVcmwpO1xyXG4gICAgY29uc3QgbWFpbiA9IG5ldyBVUkwoZ2V0V2Vidmlld09yaWdpbigpKTtcclxuICAgIHJldHVybiBjdXJyZW50Lm9yaWdpbiA9PT0gbWFpbi5vcmlnaW47XHJcbiAgfSBjYXRjaCB7XHJcbiAgICByZXR1cm4gZmFsc2U7XHJcbiAgfVxyXG59XHJcblxyXG5mdW5jdGlvbiBfX2J1aWxkTG9hZEVycm9yUGFnZShyZXRyeVVybDogc3RyaW5nLCByZWFzb246IHN0cmluZyk6IHN0cmluZyB7XHJcbiAgY29uc3QgbG9jYWxlID0gZWxlY3Ryb24uYXBwLmdldExvY2FsZSgpLnRvTG93ZXJDYXNlKCk7XHJcbiAgY29uc3QgdGV4dCA9IGxvY2FsZS5zdGFydHNXaXRoKCdqYScpXHJcbiAgICA/IHsgdGl0bGU6ICfjg5rjg7zjgrjjgpLoqq3jgb/ovrzjgoHjgb7jgZvjgpPjgafjgZfjgZ8nLCBkZXNjcmlwdGlvbjogJ+OCteODvOODkOODvOOBq+aOpee2muOBp+OBjeOBquOBhOOBi+OAgeODjeODg+ODiOODr+ODvOOCr+OBjOS4gOaZgueahOOBq+WIqeeUqOOBp+OBjeOBvuOBm+OCk+OAguODjeODg+ODiOODr+ODvOOCr+OCkueiuuiqjeOBl+OBpuOAgeS4i+OBruODnOOCv+ODs+OBp+WGjeippuihjOOBl+OBpuOBj+OBoOOBleOBhOOAgicsIHJldHJ5OiAn5YaN6Kqt44G/6L6844G/JyB9XHJcbiAgICA6IGxvY2FsZS5zdGFydHNXaXRoKCd6aCcpXHJcbiAgICAgID8geyB0aXRsZTogJ+mhtemdouWKoOi9veWksei0pScsIGRlc2NyaXB0aW9uOiAn5bqU55So5pqC5pe25peg5rOV6L+e5o6l5pyN5Yqh5Zmo77yM5oiW572R57uc5LiN5Y+v55So44CC6K+35qOA5p+l572R57uc5ZCO54K55Ye75LiL5pa55oyJ6ZKu6YeN5paw5Yqg6L2944CCJywgcmV0cnk6ICfph43mlrDliqDovb0nIH1cclxuICAgICAgOiB7IHRpdGxlOiAnRmFpbGVkIHRvIGxvYWQgdGhlIHBhZ2UnLCBkZXNjcmlwdGlvbjogJ1RoZSBhcHAgY291bGQgbm90IHJlYWNoIHRoZSBzZXJ2ZXIuIENoZWNrIHlvdXIgbmV0d29yayBhbmQgdHJ5IGFnYWluLicsIHJldHJ5OiAnUmVsb2FkJyB9O1xyXG5cclxuICBjb25zdCBodG1sID0gYDwhZG9jdHlwZSBodG1sPlxyXG48aHRtbCBsYW5nPVwiJHtsb2NhbGUuc3RhcnRzV2l0aCgnamEnKSA/ICdqYScgOiBsb2NhbGUuc3RhcnRzV2l0aCgnemgnKSA/ICd6aC1DTicgOiAnZW4nfVwiPlxyXG48aGVhZD5cclxuPG1ldGEgY2hhcnNldD1cInV0Zi04XCI+XHJcbjxtZXRhIG5hbWU9XCJ2aWV3cG9ydFwiIGNvbnRlbnQ9XCJ3aWR0aD1kZXZpY2Utd2lkdGgsIGluaXRpYWwtc2NhbGU9MVwiPlxyXG48dGl0bGU+JHt0ZXh0LnRpdGxlfTwvdGl0bGU+XHJcbjxzdHlsZT5cclxuICA6cm9vdCB7IGNvbG9yLXNjaGVtZTogbGlnaHQgZGFyazsgfVxyXG4gICogeyBib3gtc2l6aW5nOiBib3JkZXItYm94OyB9XHJcbiAgaHRtbCwgYm9keSB7IG1hcmdpbjogMDsgaGVpZ2h0OiAxMDAlOyB9XHJcbiAgYm9keSB7XHJcbiAgICBkaXNwbGF5OiBmbGV4OyBhbGlnbi1pdGVtczogY2VudGVyOyBqdXN0aWZ5LWNvbnRlbnQ6IGNlbnRlcjtcclxuICAgIGZvbnQtZmFtaWx5OiAtYXBwbGUtc3lzdGVtLCBcIlNlZ29lIFVJXCIsIFwiTWljcm9zb2Z0IFlhSGVpXCIsIHNhbnMtc2VyaWY7XHJcbiAgICBiYWNrZ3JvdW5kOiAjZjZmN2Y5OyBjb2xvcjogIzEwMTAxMDtcclxuICB9XHJcbiAgQG1lZGlhIChwcmVmZXJzLWNvbG9yLXNjaGVtZTogZGFyaykge1xyXG4gICAgYm9keSB7IGJhY2tncm91bmQ6ICMxNjE3MWE7IGNvbG9yOiAjZThlOGVhOyB9XHJcbiAgICAuY2FyZCB7IGJhY2tncm91bmQ6ICMxZjIxMjU7IGJvcmRlci1jb2xvcjogIzJjMmYzNDsgfVxyXG4gICAgLmRldGFpbCB7IGJhY2tncm91bmQ6ICMxNjE3MWE7IGNvbG9yOiAjOWFhMGE2OyB9XHJcbiAgfVxyXG4gIC5jYXJkIHtcclxuICAgIHdpZHRoOiBtaW4oNDIwcHgsIGNhbGMoMTAwdncgLSA0OHB4KSk7XHJcbiAgICBwYWRkaW5nOiAzMnB4IDI4cHg7IGJvcmRlci1yYWRpdXM6IDE4cHg7XHJcbiAgICBiYWNrZ3JvdW5kOiAjZmZmZmZmOyBib3JkZXI6IDFweCBzb2xpZCAjZThlYWVlO1xyXG4gICAgYm94LXNoYWRvdzogMCAxOHB4IDQ4cHggcmdiYSgxNiwgMjQsIDQwLCAwLjA4KTtcclxuICAgIHRleHQtYWxpZ246IGNlbnRlcjtcclxuICB9XHJcbiAgLmljb24ge1xyXG4gICAgd2lkdGg6IDU2cHg7IGhlaWdodDogNTZweDsgbWFyZ2luOiAwIGF1dG8gMThweDsgYm9yZGVyLXJhZGl1czogNTAlO1xyXG4gICAgZGlzcGxheTogZmxleDsgYWxpZ24taXRlbXM6IGNlbnRlcjsganVzdGlmeS1jb250ZW50OiBjZW50ZXI7XHJcbiAgICBiYWNrZ3JvdW5kOiByZ2JhKDI1NSwgNDIsIDgyLCAwLjEpOyBjb2xvcjogI2ZmMmE1MjtcclxuICB9XHJcbiAgLmljb24gc3ZnIHsgd2lkdGg6IDI4cHg7IGhlaWdodDogMjhweDsgfVxyXG4gIGgxIHsgZm9udC1zaXplOiAxOHB4OyBmb250LXdlaWdodDogNjAwOyBtYXJnaW46IDAgMCAxMHB4OyB9XHJcbiAgcCB7IGZvbnQtc2l6ZTogMTNweDsgbGluZS1oZWlnaHQ6IDEuNzsgbWFyZ2luOiAwIDAgMjJweDsgb3BhY2l0eTogMC43MjsgfVxyXG4gIGJ1dHRvbiB7XHJcbiAgICB3aWR0aDogMTAwJTsgaGVpZ2h0OiA0MHB4OyBwYWRkaW5nOiAwIDE2cHg7IGJvcmRlcjogMDtcclxuICAgIGJvcmRlci1yYWRpdXM6IDEzLjJweDtcclxuICAgIGZvbnQtc2l6ZTogMTUuNTZweDsgZm9udC13ZWlnaHQ6IDQwMDsgZm9udC1mYW1pbHk6IGluaGVyaXQ7XHJcbiAgICBiYWNrZ3JvdW5kOiByZ2IoMjUsIDkxLCAyNDUpOyBjb2xvcjogI2ZmZmZmZjtcclxuICAgIGJveC1zaGFkb3c6IDAgNHB4IDE2cHggLTRweCByZ2JhKDI1LCA5MSwgMjQ1LCAwLjY0KTtcclxuICAgIGN1cnNvcjogcG9pbnRlcjtcclxuICAgIHRyYW5zaXRpb246IHRyYW5zZm9ybSAzMjBtcyBlYXNlLWluLW91dCwgb3BhY2l0eSAyNDBtcyBlYXNlLW91dCwgYm94LXNoYWRvdyAyNDBtcyBlYXNlLW91dDtcclxuICB9XHJcbiAgYnV0dG9uOmhvdmVyIHsgdHJhbnNmb3JtOiBzY2FsZSgxLjAyKTsgb3BhY2l0eTogMC45OyB9XHJcbiAgYnV0dG9uOmFjdGl2ZSB7IHRyYW5zZm9ybTogc2NhbGUoMC45OCk7IH1cclxuICBidXR0b25bZGlzYWJsZWRdIHsgb3BhY2l0eTogMC42OyBjdXJzb3I6IGRlZmF1bHQ7IHRyYW5zZm9ybTogbm9uZTsgfVxyXG4gIC5kZXRhaWwge1xyXG4gICAgbWFyZ2luOiAxOHB4IDAgMDsgcGFkZGluZzogMTBweCAxMnB4OyBib3JkZXItcmFkaXVzOiAxMHB4O1xyXG4gICAgYmFja2dyb3VuZDogI2Y0ZjVmNzsgY29sb3I6ICM2YjcyODA7XHJcbiAgICBmb250LWZhbWlseTogdWktbW9ub3NwYWNlLCBTRk1vbm8tUmVndWxhciwgTWVubG8sIENvbnNvbGFzLCBtb25vc3BhY2U7XHJcbiAgICBmb250LXNpemU6IDExcHg7IGxpbmUtaGVpZ2h0OiAxLjY7IHRleHQtYWxpZ246IGxlZnQ7XHJcbiAgICBtYXgtaGVpZ2h0OiAxMjBweDsgb3ZlcmZsb3c6IGF1dG87IHdvcmQtYnJlYWs6IGJyZWFrLWFsbDtcclxuICB9XHJcbjwvc3R5bGU+XHJcbjwvaGVhZD5cclxuPGJvZHk+XHJcbiAgPGRpdiBjbGFzcz1cImNhcmRcIj5cclxuICAgIDxkaXYgY2xhc3M9XCJpY29uXCI+XHJcbiAgICAgIDxzdmcgdmlld0JveD1cIjAgMCAyNCAyNFwiIGZpbGw9XCJub25lXCIgc3Ryb2tlPVwiY3VycmVudENvbG9yXCIgc3Ryb2tlLXdpZHRoPVwiMS44XCIgc3Ryb2tlLWxpbmVjYXA9XCJyb3VuZFwiIHN0cm9rZS1saW5lam9pbj1cInJvdW5kXCI+XHJcbiAgICAgICAgPHBhdGggZD1cIk0xMiA4LjV2NS4yXCIvPjxwYXRoIGQ9XCJNMTIgMTcuMmguMDFcIi8+XHJcbiAgICAgICAgPHBhdGggZD1cIk0xMC4zIDMuOSAyLjUgMThhMiAyIDAgMCAwIDEuNyAzaDE1LjZhMiAyIDAgMCAwIDEuNy0zTDEzLjcgMy45YTIgMiAwIDAgMC0zLjQgMFpcIi8+XHJcbiAgICAgIDwvc3ZnPlxyXG4gICAgPC9kaXY+XHJcbiAgICA8aDE+JHt0ZXh0LnRpdGxlfTwvaDE+XHJcbiAgICA8cD4ke3RleHQuZGVzY3JpcHRpb259PC9wPlxyXG4gICAgPGJ1dHRvbiBpZD1cInJldHJ5XCIgdHlwZT1cImJ1dHRvblwiPiR7dGV4dC5yZXRyeX08L2J1dHRvbj5cclxuICAgIDxwcmUgY2xhc3M9XCJkZXRhaWxcIiBpZD1cImRldGFpbFwiIGhpZGRlbj48L3ByZT5cclxuICA8L2Rpdj5cclxuPHNjcmlwdD5cclxuICBjb25zdCByZXRyeVVybCA9ICR7SlNPTi5zdHJpbmdpZnkocmV0cnlVcmwpfTtcclxuICBjb25zdCByZWFzb24gPSAke0pTT04uc3RyaW5naWZ5KHJlYXNvbil9O1xyXG4gIGNvbnN0IHJldHJ5QnV0dG9uID0gZG9jdW1lbnQuZ2V0RWxlbWVudEJ5SWQoJ3JldHJ5Jyk7XHJcbiAgY29uc3QgZGV0YWlsID0gZG9jdW1lbnQuZ2V0RWxlbWVudEJ5SWQoJ2RldGFpbCcpO1xyXG4gIGlmIChyZWFzb24pIHtcclxuICAgIGRldGFpbC5oaWRkZW4gPSBmYWxzZTtcclxuICAgIGRldGFpbC50ZXh0Q29udGVudCA9IHJlYXNvbjtcclxuICB9XHJcbiAgcmV0cnlCdXR0b24uYWRkRXZlbnRMaXN0ZW5lcignY2xpY2snLCAoKSA9PiB7XHJcbiAgICByZXRyeUJ1dHRvbi5kaXNhYmxlZCA9IHRydWU7XHJcbiAgICBsb2NhdGlvbi5ocmVmID0gcmV0cnlVcmw7XHJcbiAgfSk7XHJcbjwvc2NyaXB0PlxyXG48L2JvZHk+XHJcbjwvaHRtbD5gO1xyXG5cclxuICByZXR1cm4gJ2RhdGE6dGV4dC9odG1sO2NoYXJzZXQ9dXRmLTgsJyArIGVuY29kZVVSSUNvbXBvbmVudChodG1sKTtcclxufVxyXG5cclxuLyoqXHJcbiAqIOeZveWxj+eci+mXqOeLl1xyXG4gKlxyXG4gKiDpobXpnaLliqDovb3lrozmiJDlkI7ova7or6IgRE9NIOaYr+WQpuacieWPr+ingeaWh+acrO+8jOi2hei/h+mYiOWAvOS7jeS4uuepuuWwseabv+aNouaIkOWGhee9rumUmeivr+mhteOAglxyXG4gKiDlkIzml7bmiorkuLsgZnJhbWUg5Yqg6L295aSx6LSl5LiO5riy5p+T6L+b56iL5bSp5rqD5Lmf5o6l5Yiw5ZCM5LiA5Liq6ZSZ6K+v6aG15LiK44CCXHJcbiAqL1xyXG5mdW5jdGlvbiBfX2luc3RhbGxCbGFua1NjcmVlbldhdGNoZG9nKHdpbmRvdzogX2VsZWN0cm9uLkJyb3dzZXJXaW5kb3cpOiB2b2lkIHtcclxuICBjb25zdCB3ZWJDb250ZW50cyA9IHdpbmRvdy53ZWJDb250ZW50cztcclxuICBsZXQgcG9sbFRpbWVyOiBSZXR1cm5UeXBlPHR5cGVvZiBzZXRJbnRlcnZhbD4gfCBudWxsID0gbnVsbDtcclxuICBsZXQgZGVhZGxpbmUgPSAwO1xyXG5cclxuICBjb25zdCBzdG9wUG9sbGluZyA9ICgpID0+IHtcclxuICAgIGlmIChwb2xsVGltZXIgIT09IG51bGwpIHtcclxuICAgICAgY2xlYXJJbnRlcnZhbChwb2xsVGltZXIpO1xyXG4gICAgICBwb2xsVGltZXIgPSBudWxsO1xyXG4gICAgfVxyXG4gIH07XHJcblxyXG4gIGxldCBzaG93aW5nRXJyb3IgPSBmYWxzZTtcclxuXHJcbiAgY29uc3Qgc2hvd0Vycm9yUGFnZSA9IGFzeW5jIChyZWFzb246IHN0cmluZywgc291cmNlVXJsOiBzdHJpbmcpID0+IHtcclxuICAgIGlmIChzaG93aW5nRXJyb3IgfHwgd2luZG93LmlzRGVzdHJveWVkKCkgfHwgd2ViQ29udGVudHMuaXNEZXN0cm95ZWQoKSkgcmV0dXJuO1xyXG4gICAgLy8g6ZSZ6K+v6aG15Y+q5a+55Li756qX5Y+j5ZCv5Yqo5pe25Yqg6L2955qE56uZ54K555Sf5pWI77ya6Lez6L2s5Yiw56ys5LiJ5pa56aG16Z2i44CB5omp5bGVIGlmcmFtZSDnrYnlhbblroMgb3JpZ2luIOS4gOW+i+S4jeWPguS4jlxyXG4gICAgaWYgKCFfX2lzTG9hZEVycm9yUGFnZVVybChzb3VyY2VVcmwpKSByZXR1cm47XHJcbiAgICBzaG93aW5nRXJyb3IgPSB0cnVlO1xyXG4gICAgc3RvcFBvbGxpbmcoKTtcclxuICAgIGNvbnN0IHJldHJ5VXJsID0gKGdsb2JhbFRoaXMgYXMgeyBfX2xhc3RMb2FkVVJMPzogc3RyaW5nIH0pLl9fbGFzdExvYWRVUkwgPz8gZ2V0V2Vidmlld09yaWdpbigpO1xyXG4gICAgdHJ5IHtcclxuICAgICAgYXdhaXQgd2luZG93LmxvYWRVUkwoX19idWlsZExvYWRFcnJvclBhZ2UocmV0cnlVcmwsIHJlYXNvbikpO1xyXG4gICAgfSBjYXRjaCAoZXJyb3IpIHtcclxuICAgICAgY29uc29sZS53YXJuKCdbZWxlY3Ryb25dIEZhaWxlZCB0byBzaG93IGxvYWQgZXJyb3IgcGFnZTonLCBlcnJvcik7XHJcbiAgICB9IGZpbmFsbHkge1xyXG4gICAgICBzaG93aW5nRXJyb3IgPSBmYWxzZTtcclxuICAgIH1cclxuICB9O1xyXG5cclxuICBjb25zdCBzdGFydFdhdGNoaW5nID0gKCkgPT4ge1xyXG4gICAgc3RvcFBvbGxpbmcoKTtcclxuICAgIGNvbnN0IGN1cnJlbnRVcmwgPSB3ZWJDb250ZW50cy5nZXRVUkwoKTtcclxuICAgIGlmIChjdXJyZW50VXJsLnN0YXJ0c1dpdGgoJ2RhdGE6JykpIHJldHVybjtcclxuICAgIGlmICghX19pc0xvYWRFcnJvclBhZ2VVcmwoY3VycmVudFVybCkpIHJldHVybjtcclxuICAgIGRlYWRsaW5lID0gRGF0ZS5ub3coKSArIEJMQU5LX1NDUkVFTl9USU1FT1VUX01TO1xyXG4gICAgcG9sbFRpbWVyID0gc2V0SW50ZXJ2YWwoYXN5bmMgKCkgPT4ge1xyXG4gICAgICBpZiAod2luZG93LmlzRGVzdHJveWVkKCkgfHwgd2ViQ29udGVudHMuaXNEZXN0cm95ZWQoKSkge1xyXG4gICAgICAgIHN0b3BQb2xsaW5nKCk7XHJcbiAgICAgICAgcmV0dXJuO1xyXG4gICAgICB9XHJcbiAgICAgIGlmIChEYXRlLm5vdygpID4gZGVhZGxpbmUpIHtcclxuICAgICAgICAvLyDnlKjlvZPkuIvnmoQgVVJMIOWGjeWIpOS4gOasoe+8muetieW+heacn+mXtOmhtemdouWPr+iDveW3suWvvOiIquWIsOWIq+eahOWfn+WQje+8jOmCo+enjeaDheWGteS4jeWPguS4jlxyXG4gICAgICAgIHZvaWQgc2hvd0Vycm9yUGFnZSgnQmxhbmsgc2NyZWVuIHRpbWVvdXQgKDE1cyknLCB3ZWJDb250ZW50cy5nZXRVUkwoKSk7XHJcbiAgICAgICAgcmV0dXJuO1xyXG4gICAgICB9XHJcbiAgICAgIHRyeSB7XHJcbiAgICAgICAgY29uc3QgaGFzQ29udGVudCA9IGF3YWl0IFByb21pc2UucmFjZShbXHJcbiAgICAgICAgICB3ZWJDb250ZW50cy5leGVjdXRlSmF2YVNjcmlwdCgnQm9vbGVhbihkb2N1bWVudC5ib2R5ICYmIGRvY3VtZW50LmJvZHkuaW5uZXJUZXh0LnRyaW0oKS5sZW5ndGggPiAwKScsIHRydWUpLFxyXG4gICAgICAgICAgLy8g5o6i5rWL6LaF5pe25oyJ44CM5pyJ5YaF5a6544CN5aSE55CG77ya55yf5q2j55qE55m95bGP55SxIGRlYWRsaW5lIOWFnOW6le+8jOmBv+WFjea4suafk+i/m+eoi+e5geW/meaXtuivr+aKpVxyXG4gICAgICAgICAgbmV3IFByb21pc2U8Ym9vbGVhbj4oKHJlc29sdmUpID0+IHNldFRpbWVvdXQoKCkgPT4gcmVzb2x2ZSh0cnVlKSwgQkxBTktfU0NSRUVOX1BST0JFX1RJTUVPVVRfTVMpKSxcclxuICAgICAgICBdKTtcclxuICAgICAgICBpZiAoaGFzQ29udGVudCkgc3RvcFBvbGxpbmcoKTtcclxuICAgICAgfSBjYXRjaCB7XHJcbiAgICAgICAgLy8g6aG16Z2i5q2j5Zyo5a+86Iiq5oiW5riy5p+T6L+b56iL5YiH5o2i77yM5pys6L2u6Lez6L+HXHJcbiAgICAgIH1cclxuICAgIH0sIEJMQU5LX1NDUkVFTl9QT0xMX01TKTtcclxuICB9O1xyXG5cclxuICB3ZWJDb250ZW50cy5vbignZGlkLWZpbmlzaC1sb2FkJywgc3RhcnRXYXRjaGluZyk7XHJcbiAgd2ViQ29udGVudHMub24oJ2RpZC1mYWlsLWxvYWQnLCAoX2V2ZW50LCBlcnJvckNvZGUsIGVycm9yRGVzY3JpcHRpb24sIHZhbGlkYXRlZFVSTCwgaXNNYWluRnJhbWUpID0+IHtcclxuICAgIC8vIC0zIOaYr+S4u+WKqOS4reaWre+8iOWvvOiIquiiq+aWsOivt+axguWPluS7o++8ie+8jOS4jeaYr+Wksei0pVxyXG4gICAgaWYgKCFpc01haW5GcmFtZSB8fCBlcnJvckNvZGUgPT09IC0zKSByZXR1cm47XHJcbiAgICB2b2lkIHNob3dFcnJvclBhZ2UoZXJyb3JEZXNjcmlwdGlvbiB8fCBgbG9hZC1mYWlsZWQgKCR7ZXJyb3JDb2RlfSlgLCB2YWxpZGF0ZWRVUkwpO1xyXG4gIH0pO1xyXG4gIHdlYkNvbnRlbnRzLm9uKCdyZW5kZXItcHJvY2Vzcy1nb25lJywgKF9ldmVudCwgZGV0YWlscykgPT4ge1xyXG4gICAgY29uc3Qgc291cmNlVXJsID0gd2ViQ29udGVudHMuZ2V0VVJMKCkgfHwgKChnbG9iYWxUaGlzIGFzIHsgX19sYXN0TG9hZFVSTD86IHN0cmluZyB9KS5fX2xhc3RMb2FkVVJMID8/ICcnKTtcclxuICAgIHZvaWQgc2hvd0Vycm9yUGFnZShgcmVuZGVyLXByb2Nlc3MtZ29uZTogJHtkZXRhaWxzLnJlYXNvbn1gLCBzb3VyY2VVcmwpO1xyXG4gIH0pO1xyXG4gIHdlYkNvbnRlbnRzLm9uKCdkZXN0cm95ZWQnLCBzdG9wUG9sbGluZyk7XHJcbiAgd2luZG93Lm9uKCdjbG9zZWQnLCBzdG9wUG9sbGluZyk7XHJcblxyXG4gIC8vIOi1hOa6kOe6p+Wksei0peS4jeS8muinpuWPkSBkaWQtZmFpbC1sb2Fk77yISFRNTCDmnKzouqvmmK/miJDlip/nmoTvvInvvIzpobXpnaLlj6rmmK/nmb3lsY/miJbpg6jliIbnqbrnmb3jgIJcclxuICAvLyDlj6ropoHkuLvnqpflj6Pnq5nngrnkuIsgX251eHQg55qEIGpzL2NzcyDliqDovb3lpLHotKXvvIjnvZHnu5zplJnor6/jgIE0MDQvNXh444CB6L+U5ZueIEhUTUwg5a+86Ie0IE1JTUUg6ZSZ6K+v77yJ77yMXHJcbiAgLy8g55u05o6l5Y2H57qn5Li66ZSZ6K+v6aG177yb5YW25LuW5Z+f5ZCN5LiL55qE6LWE5rqQ5aSx6LSl5LiA5b6L5b+955Wl44CCXHJcbiAgY29uc3QgbWFpbldlYkNvbnRlbnRzSWQgPSB3ZWJDb250ZW50cy5pZDtcclxuICBjb25zdCBpc051eHRBc3NldCA9IChyYXdVcmw6IHN0cmluZyk6IGJvb2xlYW4gPT4ge1xyXG4gICAgaWYgKCFfX2lzTG9hZEVycm9yUGFnZVVybChyYXdVcmwpKSByZXR1cm4gZmFsc2U7XHJcbiAgICB0cnkge1xyXG4gICAgICBjb25zdCB1cmwgPSBuZXcgVVJMKHJhd1VybCk7XHJcbiAgICAgIHJldHVybiB1cmwucGF0aG5hbWUuaW5jbHVkZXMoJy9fbnV4dC8nKSAmJiAvXFwuKGpzfGNzcykkL2kudGVzdCh1cmwucGF0aG5hbWUpO1xyXG4gICAgfSBjYXRjaCB7XHJcbiAgICAgIHJldHVybiBmYWxzZTtcclxuICAgIH1cclxuICB9O1xyXG5cclxuICB3ZWJDb250ZW50cy5zZXNzaW9uLndlYlJlcXVlc3Qub25FcnJvck9jY3VycmVkKChkZXRhaWxzKSA9PiB7XHJcbiAgICBpZiAoZGV0YWlscy53ZWJDb250ZW50c0lkICE9PSBtYWluV2ViQ29udGVudHNJZCkgcmV0dXJuO1xyXG4gICAgLy8gRVJSX0FCT1JURUQg5piv5Li75Yqo5Lit5pat77yI5a+86Iiq6KKr5paw6K+35rGC5Y+W5Luj77yJ77yM5LiN5piv5aSx6LSlXHJcbiAgICBpZiAoKGRldGFpbHMuZXJyb3IgPz8gJycpLmluY2x1ZGVzKCdFUlJfQUJPUlRFRCcpKSByZXR1cm47XHJcbiAgICAvLyDkuLvmlofmoaPor7fmsYLlpLHotKXvvJrnm7TmjqXplJnor6/pobXvvIjopobnm5YgZGlkLWZhaWwtbG9hZCDmi7/kuI3liLDnmoTlnLrmma/vvIlcclxuICAgIGlmIChkZXRhaWxzLnJlc291cmNlVHlwZSA9PT0gJ21haW5GcmFtZScgJiYgX19pc0xvYWRFcnJvclBhZ2VVcmwoZGV0YWlscy51cmwpKSB7XHJcbiAgICAgIHZvaWQgc2hvd0Vycm9yUGFnZShgJHtkZXRhaWxzLmVycm9yID8/ICduZXQ6OkVSUl9GQUlMRUQnfSAke2RldGFpbHMudXJsfWAsIGRldGFpbHMudXJsKTtcclxuICAgICAgcmV0dXJuO1xyXG4gICAgfVxyXG4gICAgaWYgKCFpc051eHRBc3NldChkZXRhaWxzLnVybCkpIHJldHVybjtcclxuICAgIHZvaWQgc2hvd0Vycm9yUGFnZShgJHtkZXRhaWxzLmVycm9yID8/ICduZXQ6OkVSUl9GQUlMRUQnfSAke2RldGFpbHMudXJsfWAsIGRldGFpbHMudXJsKTtcclxuICB9KTtcclxuXHJcbiAgd2ViQ29udGVudHMuc2Vzc2lvbi53ZWJSZXF1ZXN0Lm9uQ29tcGxldGVkKChkZXRhaWxzKSA9PiB7XHJcbiAgICBpZiAoZGV0YWlscy53ZWJDb250ZW50c0lkICE9PSBtYWluV2ViQ29udGVudHNJZCkgcmV0dXJuO1xyXG4gICAgLy8g5Li75paH5qGj6L+U5ZueIDJ4eC8zeHgg5LmL5aSW55qE54q25oCB56CB5Lmf5pi+56S66ZSZ6K+v6aG177yaSFRUUCDplJnor6/noIHkuI3kvJrop6blj5EgZGlkLWZhaWwtbG9hZFxyXG4gICAgaWYgKGRldGFpbHMucmVzb3VyY2VUeXBlID09PSAnbWFpbkZyYW1lJyAmJiBfX2lzTG9hZEVycm9yUGFnZVVybChkZXRhaWxzLnVybCkpIHtcclxuICAgICAgaWYgKGRldGFpbHMuc3RhdHVzQ29kZSA+PSA0MDAgfHwgZGV0YWlscy5zdGF0dXNDb2RlIDwgMjAwKSB7XHJcbiAgICAgICAgdm9pZCBzaG93RXJyb3JQYWdlKGBIVFRQICR7ZGV0YWlscy5zdGF0dXNDb2RlfSAke2RldGFpbHMudXJsfWAsIGRldGFpbHMudXJsKTtcclxuICAgICAgfVxyXG4gICAgICByZXR1cm47XHJcbiAgICB9XHJcbiAgICBpZiAoZGV0YWlscy5zdGF0dXNDb2RlIDwgNDAwKSByZXR1cm47XHJcbiAgICBpZiAoIWlzTnV4dEFzc2V0KGRldGFpbHMudXJsKSkgcmV0dXJuO1xyXG4gICAgdm9pZCBzaG93RXJyb3JQYWdlKGBIVFRQICR7ZGV0YWlscy5zdGF0dXNDb2RlfSAke2RldGFpbHMudXJsfWAsIGRldGFpbHMudXJsKTtcclxuICB9KTtcclxuXHJcbiAgLy8g5YWc5bqV77ya6LWE5rqQ6L+U5ZueIDIwMCDkvYblhoXlrrnkuI3mmK/lkIjms5XmqKHlnZfvvIhNSU1FIOmUmeivr++8ieaXtue9kee7nOWxgueci+S4jeWIsOW8guW4uO+8jOWPquiDveS7juaOp+WItuWPsOaXpeW/l+ivhuWIq+OAglxyXG4gIC8vIEVsZWN0cm9uIOWQhOeJiOacrCBjb25zb2xlLW1lc3NhZ2Ug55qE5Zue6LCD562+5ZCN5LiN5ZCM77yM5Lik56eN6YO95YW85a6544CCXHJcbiAgd2ViQ29udGVudHMub24oJ2NvbnNvbGUtbWVzc2FnZScsICgoLi4uYXJnczogYW55W10pID0+IHtcclxuICAgIGNvbnN0IGRldGFpbHMgPSBhcmdzWzBdO1xyXG4gICAgY29uc3QgbWVzc2FnZSA9IHR5cGVvZiBkZXRhaWxzPy5tZXNzYWdlID09PSAnc3RyaW5nJyA/IGRldGFpbHMubWVzc2FnZSA6IFN0cmluZyhhcmdzWzJdID8/ICcnKTtcclxuICAgIGNvbnN0IHNvdXJjZUlkID0gdHlwZW9mIGRldGFpbHM/LnNvdXJjZUlkID09PSAnc3RyaW5nJyA/IGRldGFpbHMuc291cmNlSWQgOiBTdHJpbmcoYXJnc1s0XSA/PyAnJyk7XHJcbiAgICBjb25zdCB0ZXh0ID0gYCR7bWVzc2FnZX0gJHtzb3VyY2VJZH1gO1xyXG4gICAgaWYgKCEvRmFpbGVkIHRvIGxvYWQgcmVzb3VyY2V8RmFpbGVkIHRvIGxvYWQgbW9kdWxlIHNjcmlwdHxNSU1FIHR5cGUvaS50ZXN0KHRleHQpKSByZXR1cm47XHJcbiAgICBpZiAoIXRleHQuaW5jbHVkZXMoJy9fbnV4dC8nKSkgcmV0dXJuO1xyXG4gICAgaWYgKCEvXFwuKGpzfGNzcykoXFw/fFwifCd8XFxzfDp8JCkvaS50ZXN0KHRleHQpKSByZXR1cm47XHJcbiAgICAvLyDlj6rorqTkuLvnqpflj6Pnq5nngrnkuIvnmoTotYTmupDvvJpzb3VyY2VJZCDkvJjlhYjvvIzlhbbmrKHku47ml6Xlv5fmlofmnKzph4zmj5Dlj5YgVVJMIOS6pOe7meWQjOS4gOS4quWIpOWumlxyXG4gICAgY29uc3QgY2FuZGlkYXRlczogc3RyaW5nW10gPSBbc291cmNlSWRdO1xyXG4gICAgY29uc3QgZm91bmRVcmxzID0gdGV4dC5tYXRjaCgvaHR0cHM/OlxcL1xcL1teXFxzXCInPD5dKy9nKTtcclxuICAgIGlmIChmb3VuZFVybHMgIT09IG51bGwpIHtcclxuICAgICAgZm9yIChjb25zdCBmb3VuZCBvZiBmb3VuZFVybHMpIGNhbmRpZGF0ZXMucHVzaChmb3VuZCk7XHJcbiAgICB9XHJcbiAgICBsZXQgc291cmNlVXJsID0gJyc7XHJcbiAgICBmb3IgKGNvbnN0IGNhbmRpZGF0ZSBvZiBjYW5kaWRhdGVzKSB7XHJcbiAgICAgIGlmIChfX2lzTG9hZEVycm9yUGFnZVVybChjYW5kaWRhdGUpKSB7XHJcbiAgICAgICAgc291cmNlVXJsID0gY2FuZGlkYXRlO1xyXG4gICAgICAgIGJyZWFrO1xyXG4gICAgICB9XHJcbiAgICB9XHJcbiAgICBpZiAoc291cmNlVXJsID09PSAnJykgcmV0dXJuO1xyXG4gICAgdm9pZCBzaG93RXJyb3JQYWdlKG1lc3NhZ2Uuc2xpY2UoMCwgMjAwKSwgc291cmNlVXJsKTtcclxuICB9KSBhcyBhbnkpO1xyXG59XHJcblxyXG5sZXQgc2Vzc2lvbkd1YXJkc0luc3RhbGxlZCA9IGZhbHNlO1xyXG5cclxuZnVuY3Rpb24gX19zYW5pdGl6ZURvd25sb2FkT3JpZ2luKG9yaWdpbjogc3RyaW5nKTogc3RyaW5nIHtcclxuICAvLyBXaW5kb3dzIOaWh+S7tuWQjeS4jeWFgeiuuOWGkuWPt++8jG9yaWdpbiDnmoQgXCJodHRwczovL1wiIOmcgOimgeWOi+W5s+aIkOWuieWFqOWtl+esplxyXG4gIGNvbnN0IHNhbml0aXplZCA9IG9yaWdpbi5yZXBsYWNlKC9bXmEtekEtWjAtOS4tXSsvZywgJ18nKS5zbGljZSgwLCA2NCk7XHJcbiAgcmV0dXJuIHNhbml0aXplZCA9PT0gJycgPyAndW5rbm93bicgOiBzYW5pdGl6ZWQ7XHJcbn1cclxuXHJcbmZ1bmN0aW9uIF9fcmVzb2x2ZURvd25sb2FkUGF0aChkaXJlY3Rvcnk6IHN0cmluZywgZmlsZU5hbWU6IHN0cmluZyk6IHN0cmluZyB7XHJcbiAgY29uc3QgZXh0ZW5zaW9uID0gZXh0bmFtZShmaWxlTmFtZSk7XHJcbiAgY29uc3QgYmFzZU5hbWUgPSBleHRlbnNpb24gPT09ICcnID8gZmlsZU5hbWUgOiBmaWxlTmFtZS5zbGljZSgwLCBmaWxlTmFtZS5sZW5ndGggLSBleHRlbnNpb24ubGVuZ3RoKTtcclxuXHJcbiAgbGV0IGNhbmRpZGF0ZSA9IGpvaW4oZGlyZWN0b3J5LCBmaWxlTmFtZSk7XHJcbiAgbGV0IGluZGV4ID0gMTtcclxuICB3aGlsZSAoZXhpc3RzU3luYyhjYW5kaWRhdGUpKSB7XHJcbiAgICBjYW5kaWRhdGUgPSBqb2luKGRpcmVjdG9yeSwgYCR7YmFzZU5hbWV9ICgke2luZGV4fSkke2V4dGVuc2lvbn1gKTtcclxuICAgIGluZGV4ICs9IDE7XHJcbiAgfVxyXG4gIHJldHVybiBjYW5kaWRhdGU7XHJcbn1cclxuXHJcbmZ1bmN0aW9uIF9faGFuZGxlRG93bmxvYWQoaXRlbTogX2VsZWN0cm9uLkRvd25sb2FkSXRlbSk6IHZvaWQge1xyXG4gIGxldCB1cmw6IFVSTDtcclxuICB0cnkge1xyXG4gICAgdXJsID0gbmV3IFVSTChpdGVtLmdldFVSTCgpKTtcclxuICB9IGNhdGNoIHtcclxuICAgIHJldHVybjtcclxuICB9XHJcblxyXG4gIC8vIGRhdGE6L2Jsb2I6IOaYr+mhtemdouWGheWNs+aXtueUn+aIkOeahOWvvOWHuuaVsOaNru+8jOS6pOe7mSBDaHJvbWl1bSDpu5jorqTmtYHnqIvvvJtcclxuICAvLyDlj6rmnIkgaHR0cChzKSDmiY3nu5/kuIDokL3liLDmianlsZXkuIvovb3nm67lvZXvvIzpgb/lhY3mianlsZXlvLnlh7rkv53lrZjlr7nor53moYZcclxuICBpZiAodXJsLnByb3RvY29sICE9PSAnaHR0cDonICYmIHVybC5wcm90b2NvbCAhPT0gJ2h0dHBzOicpIHJldHVybjtcclxuXHJcbiAgdHJ5IHtcclxuICAgIGNvbnN0IGRpcmVjdG9yeSA9IGpvaW4oZWxlY3Ryb24uYXBwLmdldFBhdGgoJ2Rvd25sb2FkcycpLCAn5YWU566x5omp5bGVJywgX19zYW5pdGl6ZURvd25sb2FkT3JpZ2luKHVybC5vcmlnaW4pKTtcclxuICAgIC8vIOaWh+S7tuWQjeadpeiHquS4jeWPr+S/oemhtemdou+8mmJhc2VuYW1lIOWOu+aOieebruW9leaIkOWIhu+8jOabv+aNoiBXaW5kb3dzIOmdnuazleWtl+espu+8jOmBv+WFjeWGmeWIsOebruW9leS5i+WkluaIluiQveebmOWksei0pVxyXG4gICAgbGV0IGZpbGVOYW1lID0gYmFzZW5hbWUoaXRlbS5nZXRGaWxlbmFtZSgpID09PSAnJyA/ICdkb3dubG9hZCcgOiBpdGVtLmdldEZpbGVuYW1lKCkpLnJlcGxhY2UoL1s8PjpcIi9cXFxcfD8qXFx4MDAtXFx4MWZdL2csICdfJyk7XHJcbiAgICAvLyBiYXNlbmFtZSDkuI3kvJrlpITnkIYgXCIuXCIgLyBcIi4uXCLvvIzlroPku6zkuI7nqbrlkI3pg73kvJrorqkgam9pbiDmjIflkJHnm67lvZXkuYvlpJZcclxuICAgIGlmIChmaWxlTmFtZSA9PT0gJycgfHwgZmlsZU5hbWUgPT09ICcuJyB8fCBmaWxlTmFtZSA9PT0gJy4uJykgZmlsZU5hbWUgPSAnZG93bmxvYWQnO1xyXG4gICAgLy8gRWxlY3Ryb24g5Lya6ZqQ5byP5Yib5bu655uu5b2V77yM5L2G5pi+5byP5Yib5bu65omN6IO95L+d6K+BIHNldFNhdmVQYXRoIOS5i+WJjeebruW9leW3suWwsee7qlxyXG4gICAgbWtkaXJTeW5jKGRpcmVjdG9yeSwgeyByZWN1cnNpdmU6IHRydWUgfSk7XHJcbiAgICBpdGVtLnNldFNhdmVQYXRoKF9fcmVzb2x2ZURvd25sb2FkUGF0aChkaXJlY3RvcnksIGZpbGVOYW1lKSk7XHJcbiAgfSBjYXRjaCAoZXJyb3IpIHtcclxuICAgIC8vIOaXoOazleehruWumuiQveebmOi3r+W+hOaXtuWPlua2iO+8jOe7neS4jemAgOWbnuOAjOiuqeeUqOaIt+mAieS/neWtmOS9jee9ruOAjeeahOm7mOiupOihjOS4ulxyXG4gICAgY29uc29sZS53YXJuKCdbZWxlY3Ryb25dIEZhaWxlZCB0byBwcmVwYXJlIGRvd25sb2FkIHBhdGg6JywgZXJyb3IpO1xyXG4gICAgaXRlbS5jYW5jZWwoKTtcclxuICB9XHJcbn1cclxuXHJcbi8qKlxyXG4gKiDlrr/kuLvoh6rouqvpobXpnaLmsr/nlKjmlLnliqjliY3nmoTpu5jorqTlhYHorrjvvJvmianlsZUgaWZyYW1lIOWPquS/neeVmeaMh+mSiOmUgeWumuS4juW3suWHgOWMluWJqui0tOadv+WGmeWFpeOAglxyXG4gKiDmianlsZUgaWZyYW1lIOS4juS4u+eql+WPo+WFseeUqOWQjOS4gOS4qiBXZWJDb250ZW50c++8jOWPquiDvemdoCBpc01haW5GcmFtZSDkuI7or7fmsYLmnaXmupDljLrliIbjgIJcclxuICovXHJcbmZ1bmN0aW9uIF9faXNIb3N0UGVybWlzc2lvblNvdXJjZSh3ZWJDb250ZW50czogX2VsZWN0cm9uLldlYkNvbnRlbnRzIHwgbnVsbCwgaXNNYWluRnJhbWU6IGJvb2xlYW4sIHJlcXVlc3RpbmdVcmw6IHN0cmluZyk6IGJvb2xlYW4ge1xyXG4gIGlmIChpc01haW5GcmFtZSAmJiB3ZWJDb250ZW50cyAhPT0gbnVsbCAmJiBtYWluV2luZG93ICE9PSBudWxsICYmIHdlYkNvbnRlbnRzID09PSBtYWluV2luZG93LndlYkNvbnRlbnRzKSByZXR1cm4gdHJ1ZTtcclxuICBpZiAocmVxdWVzdGluZ1VybCA9PT0gJycpIHJldHVybiBmYWxzZTtcclxuICB0cnkge1xyXG4gICAgcmV0dXJuIG5ldyBVUkwocmVxdWVzdGluZ1VybCkub3JpZ2luID09PSBuZXcgVVJMKGdldFdlYnZpZXdPcmlnaW4oKSkub3JpZ2luO1xyXG4gIH0gY2F0Y2gge1xyXG4gICAgcmV0dXJuIGZhbHNlO1xyXG4gIH1cclxufVxyXG5cclxuZnVuY3Rpb24gX19pbnN0YWxsU2Vzc2lvbkd1YXJkcyh3aW5kb3c6IF9lbGVjdHJvbi5Ccm93c2VyV2luZG93KTogdm9pZCB7XHJcbiAgaWYgKHNlc3Npb25HdWFyZHNJbnN0YWxsZWQpIHJldHVybjtcclxuICBzZXNzaW9uR3VhcmRzSW5zdGFsbGVkID0gdHJ1ZTtcclxuXHJcbiAgY29uc3Qgc2Vzc2lvbiA9IHdpbmRvdy53ZWJDb250ZW50cy5zZXNzaW9uO1xyXG5cclxuICAvLyDmianlsZUgaWZyYW1lIOWPqumcgOimgeaMh+mSiOmUgeWumuS4juW3suWHgOWMluWJqui0tOadv+WGmeWFpe+8m+WFtuS9meadg+mZkO+8iOaRhOWDj+WktOOAgemAmuefpeOAgeWJqui0tOadv+ivu+WPluetie+8ieS4gOW+i+aLkue7nVxyXG4gIHNlc3Npb24uc2V0UGVybWlzc2lvblJlcXVlc3RIYW5kbGVyKCh3ZWJDb250ZW50cywgcGVybWlzc2lvbiwgY2FsbGJhY2ssIGRldGFpbHMpID0+IHtcclxuICAgIGlmIChwZXJtaXNzaW9uID09PSAncG9pbnRlckxvY2snIHx8IHBlcm1pc3Npb24gPT09ICdjbGlwYm9hcmQtc2FuaXRpemVkLXdyaXRlJykgcmV0dXJuIGNhbGxiYWNrKHRydWUpO1xyXG4gICAgY2FsbGJhY2soX19pc0hvc3RQZXJtaXNzaW9uU291cmNlKHdlYkNvbnRlbnRzLCBkZXRhaWxzLmlzTWFpbkZyYW1lLCBkZXRhaWxzLnJlcXVlc3RpbmdVcmwpKTtcclxuICB9KTtcclxuICBzZXNzaW9uLnNldFBlcm1pc3Npb25DaGVja0hhbmRsZXIoKHdlYkNvbnRlbnRzLCBwZXJtaXNzaW9uLCByZXF1ZXN0aW5nT3JpZ2luLCBkZXRhaWxzKSA9PiB7XHJcbiAgICBpZiAocGVybWlzc2lvbiA9PT0gJ3BvaW50ZXJMb2NrJyB8fCBwZXJtaXNzaW9uID09PSAnY2xpcGJvYXJkLXNhbml0aXplZC13cml0ZScpIHJldHVybiB0cnVlO1xyXG4gICAgcmV0dXJuIF9faXNIb3N0UGVybWlzc2lvblNvdXJjZSh3ZWJDb250ZW50cywgZGV0YWlscy5pc01haW5GcmFtZSwgcmVxdWVzdGluZ09yaWdpbik7XHJcbiAgfSk7XHJcblxyXG4gIHNlc3Npb24ub24oJ3dpbGwtZG93bmxvYWQnLCAoX2V2ZW50LCBpdGVtKSA9PiB7XHJcbiAgICBfX2hhbmRsZURvd25sb2FkKGl0ZW0pO1xyXG4gIH0pO1xyXG59XHJcblxyXG5hc3luYyBmdW5jdGlvbiBfX2NyZWF0ZVdpbmRvdygpIHtcclxuICBjb25zdCBlbGVjdHJvblN0YXRlcyA9IGF3YWl0IHVzZUVsZWN0cm9uU3RhdGVzKCk7XHJcbiAgY29uc3Qgc2F2ZWRTdGF0ZXMgPSBlbGVjdHJvblN0YXRlcy5zdGF0ZXM7XHJcbiAgY29uc29sZS5sb2coYFtlbGVjdHJvbl0gTG9hZGVkIHdpbmRvdyBzdGF0ZSBmcm9tIHN0YXRlczogJHtKU09OLnN0cmluZ2lmeShzYXZlZFN0YXRlcyl9YCk7XHJcblxyXG4gIHRyeSB7XHJcbiAgICBhd2FpdCBta2RpcihzYXZlZFN0YXRlcy51c2VyRGF0YVBhdGgsIHsgcmVjdXJzaXZlOiB0cnVlIH0pO1xyXG4gIH0gY2F0Y2gge31cclxuXHJcbiAgY29uc3QgaWNvblBhdGggPSBqb2luKHNhdmVkU3RhdGVzLnB1YmxpY1BhdGgsICdmYXZpY29uLnBuZycpO1xyXG4gIGxldCB3aW5kb3dJY29uOiBfZWxlY3Ryb24uTmF0aXZlSW1hZ2U7XHJcbiAgdHJ5IHtcclxuICAgIGF3YWl0IGFjY2VzcyhpY29uUGF0aCk7XHJcbiAgICB3aW5kb3dJY29uID0gZWxlY3Ryb24ubmF0aXZlSW1hZ2UuY3JlYXRlRnJvbVBhdGgoaWNvblBhdGgpO1xyXG4gIH0gY2F0Y2gge1xyXG4gICAgd2luZG93SWNvbiA9IGVsZWN0cm9uLm5hdGl2ZUltYWdlLmNyZWF0ZUVtcHR5KCk7XHJcbiAgfVxyXG5cclxuICAvLyDnqpflj6PlsLrlr7jlt7LlnKggZWxlY3Ryb24tc3RhdGVzLnRzIOS4reagueaNruWxj+W5leWwuuWvuOiuoeeul+WujOaIkFxyXG4gIGNvbnN0IHdpbmRvd1dpZHRoID0gc2F2ZWRTdGF0ZXMud2Vidmlld1dpbmRvd1dpZHRoO1xyXG4gIGNvbnN0IHdpbmRvd0hlaWdodCA9IHNhdmVkU3RhdGVzLndlYnZpZXdXaW5kb3dIZWlnaHQ7XHJcbiAgLy8g5bGP5bmV5Y+v55So5Yy65Lu75LiA5pa55ZCR5bCP5LqO6ZiI5YC85Y2z6KeG5Li65bGP5bmV6L+H5bCP77yM56qX5Y+j5YyW5L2T6aqM5aSq5beu77yM55u05o6l5Lul5YWo5bGP77yI5pyA5aSn5YyW77yJ5omT5byAXHJcbiAgY29uc3QgcHJpbWFyeURpc3BsYXkgPSBlbGVjdHJvbi5zY3JlZW4uZ2V0UHJpbWFyeURpc3BsYXkoKTtcclxuICBjb25zdCB7IHdpZHRoOiBzY3JlZW5XaWR0aCwgaGVpZ2h0OiBzY3JlZW5IZWlnaHQgfSA9IHByaW1hcnlEaXNwbGF5LndvcmtBcmVhU2l6ZTtcclxuICBjb25zdCBzY3JlZW5Ub29TbWFsbCA9IHNjcmVlbldpZHRoIDwgQVVUT19GVUxMU0NSRUVOX1RIUkVTSE9MRF9XSURUSCB8fCBzY3JlZW5IZWlnaHQgPCBBVVRPX0ZVTExTQ1JFRU5fVEhSRVNIT0xEX0hFSUdIVDtcclxuICBjb25zdCBzdGFydE1heGltaXplZCA9IHNhdmVkU3RhdGVzLndlYnZpZXdXaW5kb3dJc01heGltaXplZCB8fCBzY3JlZW5Ub29TbWFsbDtcclxuICBjb25zb2xlLmxvZyhgW2VsZWN0cm9uXSBXaW5kb3cgc2l6ZTogJHt3aW5kb3dXaWR0aH14JHt3aW5kb3dIZWlnaHR9LCBzY3JlZW46ICR7c2NyZWVuV2lkdGh9eCR7c2NyZWVuSGVpZ2h0fSwgbWF4aW1pemVkOiAke3N0YXJ0TWF4aW1pemVkfWApO1xyXG5cclxuICBpZiAoc3RhcnRNYXhpbWl6ZWQpIHtcclxuICAgIC8vIOWFqOWxj+aooeW8j++8mueql+WPo+Whq+a7oeWxj+W5leW5tuacgOWkp+WMllxyXG4gICAgbWFpbldpbmRvdyA9IG5ldyBlbGVjdHJvbi5Ccm93c2VyV2luZG93KHtcclxuICAgICAgd2lkdGg6IHNjcmVlbldpZHRoLFxyXG4gICAgICBoZWlnaHQ6IHNjcmVlbkhlaWdodCxcclxuICAgICAgbWluV2lkdGg6IE1JTl9XSU5ET1dfV0lEVEgsXHJcbiAgICAgIG1pbkhlaWdodDogTUlOX1dJTkRPV19IRUlHSFQsXHJcbiAgICAgIHNob3c6IGZhbHNlLFxyXG4gICAgICBmcmFtZTogZmFsc2UsXHJcbiAgICAgIGljb246IHdpbmRvd0ljb24sXHJcbiAgICAgIHdlYlByZWZlcmVuY2VzOiB7XHJcbiAgICAgICAgZGV2VG9vbHM6IHRydWUsXHJcbiAgICAgICAgbm9kZUludGVncmF0aW9uOiBmYWxzZSxcclxuICAgICAgICBjb250ZXh0SXNvbGF0aW9uOiB0cnVlLFxyXG4gICAgICAgIHNhbmRib3g6IHRydWUsXHJcbiAgICAgICAgLy8gRWxlY3Ryb24g56uv57uV6L+H5rWP6KeI5Zmo6Ieq5Yqo5pKt5pS+562W55Wl77yM5peg6ZyA55So5oi35Lqk5LqS5Y2z5Y+v5pKt5pS+6Z+z6aKRXHJcbiAgICAgICAgYXV0b3BsYXlQb2xpY3k6ICduby11c2VyLWdlc3R1cmUtcmVxdWlyZWQnLFxyXG4gICAgICAgIC8vIOeql+WPo+makOiXj+aIluacgOWwj+WMluWQju+8jENocm9taXVtIOeahOm7mOiupOiKgua1geS8muWGu+e7k+a4suafk+i/m+eoi+eahCB0aW1lcu+8jFxyXG4gICAgICAgIC8vIOa2iOaBr+i9ruivouS4jiBXZWJTb2NrZXQg5b+D6Lez6ZqP5LmL5YGc5pGG77yM5qGM6Z2i56uv5bCx5Lya5pat6ZO+44CB5pS25LiN5Yiw5paw5raI5oGvXHJcbiAgICAgICAgYmFja2dyb3VuZFRocm90dGxpbmc6IGZhbHNlLFxyXG4gICAgICB9LFxyXG4gICAgfSk7XHJcbiAgICBtYWluV2luZG93Lm1heGltaXplKCk7XHJcbiAgfSBlbHNlIHtcclxuICAgIC8vIOaZrumAmueql+WPo+aooeW8j++8muS9v+eUqOiuoeeul+WlveeahOWwuuWvuFxyXG4gICAgbWFpbldpbmRvdyA9IG5ldyBlbGVjdHJvbi5Ccm93c2VyV2luZG93KHtcclxuICAgICAgd2lkdGg6IE1hdGguZmxvb3Iod2luZG93V2lkdGgpLFxyXG4gICAgICBoZWlnaHQ6IE1hdGguZmxvb3Iod2luZG93SGVpZ2h0KSxcclxuICAgICAgbWluV2lkdGg6IE1JTl9XSU5ET1dfV0lEVEgsXHJcbiAgICAgIG1pbkhlaWdodDogTUlOX1dJTkRPV19IRUlHSFQsXHJcbiAgICAgIHg6IHNhdmVkU3RhdGVzLndlYnZpZXdXaW5kb3dYLFxyXG4gICAgICB5OiBzYXZlZFN0YXRlcy53ZWJ2aWV3V2luZG93WSxcclxuICAgICAgc2hvdzogZmFsc2UsXHJcbiAgICAgIGZyYW1lOiBmYWxzZSxcclxuICAgICAgaWNvbjogd2luZG93SWNvbixcclxuICAgICAgd2ViUHJlZmVyZW5jZXM6IHtcclxuICAgICAgICBkZXZUb29sczogdHJ1ZSxcclxuICAgICAgICBub2RlSW50ZWdyYXRpb246IGZhbHNlLFxyXG4gICAgICAgIGNvbnRleHRJc29sYXRpb246IHRydWUsXHJcbiAgICAgICAgc2FuZGJveDogdHJ1ZSxcclxuICAgICAgICAvLyBFbGVjdHJvbiDnq6/nu5Xov4fmtY/op4jlmajoh6rliqjmkq3mlL7nrZbnlaXvvIzml6DpnIDnlKjmiLfkuqTkupLljbPlj6/mkq3mlL7pn7PpopFcclxuICAgICAgICBhdXRvcGxheVBvbGljeTogJ25vLXVzZXItZ2VzdHVyZS1yZXF1aXJlZCcsXHJcbiAgICAgICAgLy8g56qX5Y+j6ZqQ6JeP5oiW5pyA5bCP5YyW5ZCO77yMQ2hyb21pdW0g55qE6buY6K6k6IqC5rWB5Lya5Ya757uT5riy5p+T6L+b56iL55qEIHRpbWVy77yMXHJcbiAgICAgICAgLy8g5raI5oGv6L2u6K+i5LiOIFdlYlNvY2tldCDlv4Pot7Ppmo/kuYvlgZzmkYbvvIzmoYzpnaLnq6/lsLHkvJrmlq3pk77jgIHmlLbkuI3liLDmlrDmtojmga9cclxuICAgICAgICBiYWNrZ3JvdW5kVGhyb3R0bGluZzogZmFsc2UsXHJcbiAgICAgIH0sXHJcbiAgICB9KTtcclxuICB9XHJcblxyXG4gIC8vIOaLpuaIquS4u+eql+WPo+WGheeahOWvvOiIqu+8mumdnuWQjOa6kOmTvuaOpeeUqOezu+e7n+a1j+iniOWZqOaJk+W8gFxyXG4gIG1haW5XaW5kb3cud2ViQ29udGVudHMub24oJ3dpbGwtbmF2aWdhdGUnLCAoZXZlbnQsIHVybCkgPT4ge1xyXG4gICAgaWYgKHVybC5zdGFydHNXaXRoKGdldFdlYnZpZXdPcmlnaW4oKSkpIHJldHVybjtcclxuICAgIGV2ZW50LnByZXZlbnREZWZhdWx0KCk7XHJcbiAgICBlbGVjdHJvbi5zaGVsbC5vcGVuRXh0ZXJuYWwodXJsKTtcclxuICB9KTtcclxuXHJcbiAgLy8g5oum5oiq5paw56qX5Y+j5omT5byA77yId2luZG93Lm9wZW7jgIF0YXJnZXQ9XCJfYmxhbmtcIu+8ie+8jOeUqOezu+e7n+a1j+iniOWZqOaJk+W8gFxyXG4gIG1haW5XaW5kb3cud2ViQ29udGVudHMuc2V0V2luZG93T3BlbkhhbmRsZXIoKHsgdXJsIH0pID0+IHtcclxuICAgIGVsZWN0cm9uLnNoZWxsLm9wZW5FeHRlcm5hbCh1cmwpO1xyXG4gICAgcmV0dXJuIHsgYWN0aW9uOiAnZGVueScgfTtcclxuICB9KTtcclxuXHJcbiAgLy8g5omp5bGVIGlmcmFtZSDkuI7kuIvovb3nmoTnrZbnlaXvvJrnpoHmraLot7PovazjgIHmlLbmlZvmnYPpmZDjgIHnu5/kuIDkuIvovb3okL3nm5jkvY3nva5cclxuICBfX2luc3RhbGxOYXZpZ2F0aW9uR3VhcmRzKG1haW5XaW5kb3cpO1xyXG4gIF9faW5zdGFsbFNlc3Npb25HdWFyZHMobWFpbldpbmRvdyk7XHJcblxyXG4gIC8vIOS7u+WKoeagj+WbuuWumumhuei3qOeJiOacrOWFvOWuue+8mueql+WPo+WxnuaAp+e7n+S4gCBBVU1JRCDlubbmioogUmVsYXVuY2hDb21tYW5kIOaMh+WQkeeos+WumuWFpeWPoyByYWJiaXgtbGF1bmNoZXIuZXhlXHJcbiAgdm9pZCBhcHBseVdpbmRvd1JlbGF1bmNoUHJvcGVydGllcyhtYWluV2luZG93KTtcclxuXHJcbiAgY29uc3QgdXJsID0gbmV3IFVSTChnZXRXZWJ2aWV3T3JpZ2luKCkpO1xyXG4gIHVybC5zZWFyY2hQYXJhbXMuc2V0KCdtb2RlJywgJ2VsZWN0cm9uJyk7XHJcbiAgdXJsLnNlYXJjaFBhcmFtcy5zZXQoJ3NoZWxsVmVyc2lvbicsIF9fVkVSU0lPTl9fKTtcclxuICB1cmwuc2VhcmNoUGFyYW1zLnNldCgnZWxlY3Ryb25Qb3J0JywgZWxlY3Ryb25Qb3J0LnRvU3RyaW5nKCkpO1xyXG4gIHVybC5zZWFyY2hQYXJhbXMuc2V0KCdlbGVjdHJvblRva2VuJywgZ2xvYmFsVGhpcy5lbGVjdHJvblRva2VuKTtcclxuICBjb25zb2xlLmxvZyhgW2VsZWN0cm9uXSBMb2FkaW5nIHdlYnZpZXcgVVJMYCk7XHJcbiAgKGdsb2JhbFRoaXMgYXMgeyBfX2xhc3RMb2FkVVJMPzogc3RyaW5nIH0pLl9fbGFzdExvYWRVUkwgPSB1cmwudG9TdHJpbmcoKTtcclxuICBfX2luc3RhbGxCbGFua1NjcmVlbldhdGNoZG9nKG1haW5XaW5kb3cpO1xyXG4gIG1haW5XaW5kb3cubG9hZFVSTCh1cmwudG9TdHJpbmcoKSk7XHJcblxyXG4gIG1haW5XaW5kb3cud2ViQ29udGVudHMub24oJ2JlZm9yZS1pbnB1dC1ldmVudCcsIChfZXZlbnQsIGlucHV0KSA9PiB7XHJcbiAgICBpZiAoaW5wdXQua2V5ID09PSAnRjEyJykgbWFpbldpbmRvdyEud2ViQ29udGVudHMudG9nZ2xlRGV2VG9vbHMoKTtcclxuICB9KTtcclxuXHJcbiAgbWFpbldpbmRvdy53ZWJDb250ZW50cy5vbignZGlkLWZpbmlzaC1sb2FkJywgKCkgPT4ge1xyXG4gICAgbWFpbldpbmRvdyEud2ViQ29udGVudHMuc2V0Wm9vbUZhY3RvcigxKTtcclxuICAgIG1haW5XaW5kb3chLndlYkNvbnRlbnRzLnNldFZpc3VhbFpvb21MZXZlbExpbWl0cygxLCAxKTtcclxuICB9KTtcclxuXHJcbiAgYXdhaXQgbmV3IFByb21pc2UoKHJlc29sdmUpID0+IHtcclxuICAgIGNvbnN0IHRpbWVvdXRJZCA9IHNldFRpbWVvdXQoKCkgPT4gcmVzb2x2ZSh0cnVlKSwgNTAwMCk7XHJcbiAgICBtYWluV2luZG93IS53ZWJDb250ZW50cy5vbignZGlkLWZpbmlzaC1sb2FkJywgKCkgPT4ge1xyXG4gICAgICBjbGVhclRpbWVvdXQodGltZW91dElkKTtcclxuICAgICAgc2V0VGltZW91dCgoKSA9PiByZXNvbHZlKHRydWUpLCA1MDApO1xyXG4gICAgfSk7XHJcbiAgfSk7XHJcblxyXG4gIGlmICghaXNMYXVuY2hlZEhpZGRlbihlbGVjdHJvblN0YXRlcy5zdGF0ZXMucnVuSW5CYWNrZ3JvdW5kKSkge1xyXG4gICAgbWFpbldpbmRvdy5zaG93KCk7XHJcbiAgfVxyXG5cclxuICBjb25zdCBzYXZlV2luZG93U3RhdGUgPSAoKSA9PiB7XHJcbiAgICBpZiAoIW1haW5XaW5kb3cpIHJldHVybjtcclxuICAgIGlmIChtYWluV2luZG93LmlzTWF4aW1pemVkKCkpIHtcclxuICAgICAgY29uc3QgYm91bmRzID0gbWFpbldpbmRvdy5nZXROb3JtYWxCb3VuZHMoKTtcclxuICAgICAgZWxlY3Ryb25TdGF0ZXMuc2V0KHtcclxuICAgICAgICB3ZWJ2aWV3V2luZG93SXNNYXhpbWl6ZWQ6IHRydWUsXHJcbiAgICAgICAgd2Vidmlld1dpbmRvd1dpZHRoOiBib3VuZHMud2lkdGgsXHJcbiAgICAgICAgd2Vidmlld1dpbmRvd0hlaWdodDogYm91bmRzLmhlaWdodCxcclxuICAgICAgICB3ZWJ2aWV3V2luZG93WDogYm91bmRzLngsXHJcbiAgICAgICAgd2Vidmlld1dpbmRvd1k6IGJvdW5kcy55LFxyXG4gICAgICB9KTtcclxuICAgIH0gZWxzZSB7XHJcbiAgICAgIGNvbnN0IGJvdW5kcyA9IG1haW5XaW5kb3cuZ2V0Qm91bmRzKCk7XHJcbiAgICAgIGVsZWN0cm9uU3RhdGVzLnNldCh7XHJcbiAgICAgICAgd2Vidmlld1dpbmRvd0lzTWF4aW1pemVkOiBmYWxzZSxcclxuICAgICAgICB3ZWJ2aWV3V2luZG93V2lkdGg6IGJvdW5kcy53aWR0aCxcclxuICAgICAgICB3ZWJ2aWV3V2luZG93SGVpZ2h0OiBib3VuZHMuaGVpZ2h0LFxyXG4gICAgICAgIHdlYnZpZXdXaW5kb3dYOiBib3VuZHMueCxcclxuICAgICAgICB3ZWJ2aWV3V2luZG93WTogYm91bmRzLnksXHJcbiAgICAgIH0pO1xyXG4gICAgfVxyXG4gIH07XHJcblxyXG4gIG1haW5XaW5kb3cub24oJ3Jlc2l6ZScsICgpID0+IHtcclxuICAgIGlmIChtYWluV2luZG93ICYmICFtYWluV2luZG93LmlzTWF4aW1pemVkKCkpIHtcclxuICAgICAgc2F2ZVdpbmRvd1N0YXRlKCk7XHJcbiAgICB9XHJcbiAgfSk7XHJcblxyXG4gIG1haW5XaW5kb3cub24oJ21vdmUnLCAoKSA9PiB7XHJcbiAgICBpZiAobWFpbldpbmRvdyAmJiAhbWFpbldpbmRvdy5pc01heGltaXplZCgpKSB7XHJcbiAgICAgIHNhdmVXaW5kb3dTdGF0ZSgpO1xyXG4gICAgfVxyXG4gIH0pO1xyXG5cclxuICBtYWluV2luZG93Lm9uKCdtYXhpbWl6ZScsICgpID0+IHtcclxuICAgIHNhdmVXaW5kb3dTdGF0ZSgpO1xyXG4gIH0pO1xyXG5cclxuICBtYWluV2luZG93Lm9uKCd1bm1heGltaXplJywgKCkgPT4ge1xyXG4gICAgLy8g6L+Y5Y6f5ZCO6Iul56qX5Y+j5bC65a+45o6l6L+R5ruh5bGP77yM5YiZ5Zue6JC95Yiw6buY6K6k5Yid5aeL5bC65a+477yM6YG/5YWN6L+Y5Y6f5Yiw5LiO5pyA5aSn5YyW5Yeg5LmO5peg5beu5Yir55qE54q25oCBXHJcbiAgICBzZXRUaW1lb3V0KCgpID0+IHtcclxuICAgICAgaWYgKCFtYWluV2luZG93IHx8IG1haW5XaW5kb3cuaXNEZXN0cm95ZWQoKSkgcmV0dXJuO1xyXG4gICAgICBjb25zdCBib3VuZHMgPSBtYWluV2luZG93LmdldEJvdW5kcygpO1xyXG4gICAgICBjb25zdCB3b3JrQXJlYSA9IGVsZWN0cm9uLnNjcmVlbi5nZXREaXNwbGF5TWF0Y2hpbmcoYm91bmRzKS53b3JrQXJlYTtcclxuICAgICAgaWYgKGJvdW5kcy53aWR0aCA+PSB3b3JrQXJlYS53aWR0aCAqIDAuOTUgJiYgYm91bmRzLmhlaWdodCA+PSB3b3JrQXJlYS5oZWlnaHQgKiAwLjk1KSB7XHJcbiAgICAgICAgbWFpbldpbmRvdy5zZXRCb3VuZHMoY29tcHV0ZURlZmF1bHRXaW5kb3dCb3VuZHMod29ya0FyZWEpKTtcclxuICAgICAgfVxyXG4gICAgICBzYXZlV2luZG93U3RhdGUoKTtcclxuICAgIH0sIDApO1xyXG4gIH0pO1xyXG5cclxuICBtYWluV2luZG93Lm9uKCdjbG9zZScsIChldmVudCkgPT4ge1xyXG4gICAgZXZlbnQucHJldmVudERlZmF1bHQoKTtcclxuICAgIG1haW5XaW5kb3chLmhpZGUoKTtcclxuICB9KTtcclxuXHJcbiAgd2Vidmlld1dpbmRvd1Jlc29sdmVycy5yZXNvbHZlKG1haW5XaW5kb3cpO1xyXG59XHJcblxyXG5hc3luYyBmdW5jdGlvbiBfX2NyZWF0ZVRyYXkoKTogUHJvbWlzZTx2b2lkPiB7XHJcbiAgY29uc3QgaTE4bjogUmVjb3JkPHN0cmluZywgeyBzaG93V2luZG93OiBzdHJpbmc7IHF1aXQ6IHN0cmluZzsgY2FuY2VsOiBzdHJpbmc7IGFjdGl2ZVdvcmtDb25maXJtOiBzdHJpbmcgfT4gPSB7XHJcbiAgICAnemgtY24nOiB7IHNob3dXaW5kb3c6ICfmiZPlvIAnLCBxdWl0OiAn6YCA5Ye6JywgY2FuY2VsOiAn5Y+W5raIJywgYWN0aXZlV29ya0NvbmZpcm06ICfmnInmraPlnKjov5vooYzkuK3nmoTlkI7lj7Dku7vliqHvvIznoa7lrprpgIDlh7rlkJfvvJ8nIH0sXHJcbiAgICAnemgtc2cnOiB7IHNob3dXaW5kb3c6ICfmiZPlvIAnLCBxdWl0OiAn6YCA5Ye6JywgY2FuY2VsOiAn5Y+W5raIJywgYWN0aXZlV29ya0NvbmZpcm06ICfmnInmraPlnKjov5vooYzkuK3nmoTlkI7lj7Dku7vliqHvvIznoa7lrprpgIDlh7rlkJfvvJ8nIH0sXHJcbiAgICAnemgtdHcnOiB7IHNob3dXaW5kb3c6ICfpoa/npLonLCBxdWl0OiAn6YCA5Ye6JywgY2FuY2VsOiAn5Y+W5raIJywgYWN0aXZlV29ya0NvbmZpcm06ICfmnInmraPlnKjpgLLooYzkuK3nmoTog4zmma/ku7vli5nvvIznorrlrprpgIDlh7rll47vvJ8nIH0sXHJcbiAgICAnemgtaGsnOiB7IHNob3dXaW5kb3c6ICfpoa/npLonLCBxdWl0OiAn6YCA5Ye6JywgY2FuY2VsOiAn5Y+W5raIJywgYWN0aXZlV29ya0NvbmZpcm06ICfmnInmraPlnKjpgLLooYzkuK3nmoTog4zmma/ku7vli5nvvIznorrlrprpgIDlh7rll47vvJ8nIH0sXHJcbiAgICBqYTogeyBzaG93V2luZG93OiAn6KGo56S6JywgcXVpdDogJ+e1guS6hicsIGNhbmNlbDogJ+OCreODo+ODs+OCu+ODqycsIGFjdGl2ZVdvcmtDb25maXJtOiAn5a6f6KGM5Lit44Gu44OQ44OD44Kv44Kw44Op44Km44Oz44OJ44K/44K544Kv44GM44GC44KK44G+44GZ44CC57WC5LqG44GX44G+44GZ44GL77yfJyB9LFxyXG4gICAga286IHsgc2hvd1dpbmRvdzogJ+ywvSDtkZzsi5wnLCBxdWl0OiAn7KKF66OMJywgY2FuY2VsOiAn7Leo7IaMJywgYWN0aXZlV29ya0NvbmZpcm06ICfsp4Ttlokg7KSR7J24IOuwseq3uOudvOyatOuTnCDsnpHsl4XsnbQg7J6I7Iq164uI64ukLiDsooXro4ztlZjsi5zqsqDsirXri4jquYw/JyB9LFxyXG4gIH07XHJcblxyXG4gIGNvbnN0IGxvY2FsZSA9IGVsZWN0cm9uLmFwcC5nZXRMb2NhbGUoKS50b0xvd2VyQ2FzZSgpO1xyXG4gIGNvbnN0IHQgPSBpMThuW2xvY2FsZV0gfHwgeyBzaG93V2luZG93OiAnU2hvdyBXaW5kb3cnLCBxdWl0OiAnUXVpdCcsIGNhbmNlbDogJ0NhbmNlbCcsIGFjdGl2ZVdvcmtDb25maXJtOiAnVGhlcmUgYXJlIGJhY2tncm91bmQgdGFza3MgaW4gcHJvZ3Jlc3MuIFF1aXQgYW55d2F5PycgfTtcclxuICBjb25zb2xlLmxvZyhgW2VsZWN0cm9uXSBTeXN0ZW0gbG9jYWxlOiAke2xvY2FsZX0sIHVzaW5nIHRyYW5zbGF0aW9uczogJHtKU09OLnN0cmluZ2lmeSh0KX1gKTtcclxuXHJcbiAgY29uc3QgZWxlY3Ryb25TdGF0ZXMgPSBhd2FpdCB1c2VFbGVjdHJvblN0YXRlcygpO1xyXG4gIGNvbnN0IGljb25QYXRoID0gam9pbihlbGVjdHJvblN0YXRlcy5zdGF0ZXMucHVibGljUGF0aCwgJ3RyYXkucG5nJyk7XHJcbiAgY29uc3QgaWNvbkJXUGF0aCA9IGpvaW4oZWxlY3Ryb25TdGF0ZXMuc3RhdGVzLnB1YmxpY1BhdGgsICd0cmF5LWJ3LnBuZycpO1xyXG4gIGxldCB0cmF5SWNvbjogX2VsZWN0cm9uLk5hdGl2ZUltYWdlO1xyXG4gIHRyeSB7XHJcbiAgICAvLyDlnKggbWFjT1Mg5LiK77yM6ZyA6KaB5bCG5omY55uY5Zu+5qCH57yp5pS+5Yiw5ZCI6YCC55qE5bC65a+4XHJcbiAgICAvLyBtYWNPUyDoj5zljZXmoI/miZjnm5jlm77moIfnmoTmoIflh4blsLrlr7jmmK8gMTh4MTgg5YOP57Sg77yIQDF477yJ5oiWIDM2eDM2IOWDj+e0oO+8iEAyeCDnlKjkuo4gUmV0aW5hIOWxj+W5le+8iVxyXG4gICAgaWYgKHByb2Nlc3MucGxhdGZvcm0gPT09ICdkYXJ3aW4nKSB7XHJcbiAgICAgIGF3YWl0IGFjY2VzcyhpY29uQldQYXRoKTtcclxuICAgICAgdHJheUljb24gPSBlbGVjdHJvbi5uYXRpdmVJbWFnZS5jcmVhdGVGcm9tUGF0aChpY29uQldQYXRoKTtcclxuICAgICAgY29uc3QgaXNSZXRpbmEgPSBlbGVjdHJvbi5zY3JlZW4uZ2V0UHJpbWFyeURpc3BsYXkoKS5zY2FsZUZhY3RvciA+PSAyO1xyXG4gICAgICBjb25zdCB0YXJnZXRTaXplID0gaXNSZXRpbmEgPyAzNiA6IDE4O1xyXG4gICAgICBjb25zb2xlLmxvZyhgW2VsZWN0cm9uXSBtYWNPUyBkZXRlY3RlZCwgcmVzaXppbmcgdHJheSBpY29uIHRvICR7dGFyZ2V0U2l6ZX14JHt0YXJnZXRTaXplfSAoUmV0aW5hOiAke2lzUmV0aW5hfSlgKTtcclxuICAgICAgdHJheUljb24gPSB0cmF5SWNvbi5yZXNpemUoeyB3aWR0aDogdGFyZ2V0U2l6ZSwgaGVpZ2h0OiB0YXJnZXRTaXplIH0pO1xyXG4gICAgfSBlbHNlIHtcclxuICAgICAgYXdhaXQgYWNjZXNzKGljb25QYXRoKTtcclxuICAgICAgdHJheUljb24gPSBlbGVjdHJvbi5uYXRpdmVJbWFnZS5jcmVhdGVGcm9tUGF0aChpY29uUGF0aCk7XHJcbiAgICB9XHJcbiAgfSBjYXRjaCB7XHJcbiAgICB0cmF5SWNvbiA9IGVsZWN0cm9uLm5hdGl2ZUltYWdlLmNyZWF0ZUVtcHR5KCk7XHJcbiAgfVxyXG4gIHRyYXkgPSBuZXcgZWxlY3Ryb24uVHJheSh0cmF5SWNvbik7XHJcbiAgY29uc3QgY29udGV4dE1lbnUgPSBlbGVjdHJvbi5NZW51LmJ1aWxkRnJvbVRlbXBsYXRlKFtcclxuICAgIHtcclxuICAgICAgbGFiZWw6IHQuc2hvd1dpbmRvdyxcclxuICAgICAgY2xpY2s6IGFzeW5jICgpID0+IHtcclxuICAgICAgICBpZiAoIW1haW5XaW5kb3cgfHwgbWFpbldpbmRvdy5pc0Rlc3Ryb3llZCgpKSB7XHJcbiAgICAgICAgICBhd2FpdCBfX2NyZWF0ZVdpbmRvdygpO1xyXG4gICAgICAgICAgcmV0dXJuO1xyXG4gICAgICAgIH1cclxuICAgICAgICBtYWluV2luZG93LnNob3coKTtcclxuICAgICAgICBpZiAobWFpbldpbmRvdy5pc01pbmltaXplZCgpKSBtYWluV2luZG93LnJlc3RvcmUoKTtcclxuICAgICAgICBtYWluV2luZG93LmZvY3VzKCk7XHJcbiAgICAgIH0sXHJcbiAgICB9LFxyXG4gICAgeyB0eXBlOiAnc2VwYXJhdG9yJyB9LFxyXG4gICAge1xyXG4gICAgICBsYWJlbDogdC5xdWl0LFxyXG4gICAgICBjbGljazogYXN5bmMgKCkgPT4ge1xyXG4gICAgICAgIGlmIChnZXRIYXNBY3RpdmVCYWNrZ3JvdW5kV29yaygpKSB7XHJcbiAgICAgICAgICBjb25zdCBvcHRpb25zOiBfZWxlY3Ryb24uTWVzc2FnZUJveE9wdGlvbnMgPSB7XHJcbiAgICAgICAgICAgIHR5cGU6ICd3YXJuaW5nJyxcclxuICAgICAgICAgICAgdGl0bGU6IHQucXVpdCxcclxuICAgICAgICAgICAgbWVzc2FnZTogdC5hY3RpdmVXb3JrQ29uZmlybSxcclxuICAgICAgICAgICAgYnV0dG9uczogW3QuY2FuY2VsLCB0LnF1aXRdLFxyXG4gICAgICAgICAgICBkZWZhdWx0SWQ6IDAsXHJcbiAgICAgICAgICAgIGNhbmNlbElkOiAwLFxyXG4gICAgICAgICAgICBub0xpbms6IHRydWUsXHJcbiAgICAgICAgICB9O1xyXG4gICAgICAgICAgLy8g6ZqQ6JeP56qX5Y+j77yIY2xvc2Ug5Y+q5pivIGhpZGXvvInlnKggbWFjT1Mgc2hlZXQg6K+t5LmJ5LiL5by55qGG5Y+v6IO95LiN5Y+v6KeB77yM5q2k5pe26YCA5YyW5Li6IGFwcC1tb2RhbFxyXG4gICAgICAgICAgY29uc3QgcGFyZW50V2luZG93ID0gbWFpbldpbmRvdyAmJiAhbWFpbldpbmRvdy5pc0Rlc3Ryb3llZCgpICYmIG1haW5XaW5kb3cuaXNWaXNpYmxlKCkgPyBtYWluV2luZG93IDogbnVsbDtcclxuICAgICAgICAgIGNvbnN0IHsgcmVzcG9uc2UgfSA9IHBhcmVudFdpbmRvd1xyXG4gICAgICAgICAgICA/IGF3YWl0IGVsZWN0cm9uLmRpYWxvZy5zaG93TWVzc2FnZUJveChwYXJlbnRXaW5kb3csIG9wdGlvbnMpXHJcbiAgICAgICAgICAgIDogYXdhaXQgZWxlY3Ryb24uZGlhbG9nLnNob3dNZXNzYWdlQm94KG9wdGlvbnMpO1xyXG4gICAgICAgICAgaWYgKHJlc3BvbnNlICE9PSAxKSByZXR1cm47XHJcbiAgICAgICAgfVxyXG4gICAgICAgIGVsZWN0cm9uLmFwcC5leGl0KDApO1xyXG4gICAgICB9LFxyXG4gICAgfSxcclxuICBdKTtcclxuICB0cmF5LnNldFRvb2xUaXAobG9jYWxlLnN0YXJ0c1dpdGgoJ3poJykgPyAn5YWU566xJyA6ICdSYWJiaXgnKTtcclxuICB0cmF5LnNldENvbnRleHRNZW51KGNvbnRleHRNZW51KTtcclxuICB0cmF5Lm9uKCdjbGljaycsIGFzeW5jICgpID0+IHtcclxuICAgIGlmICghbWFpbldpbmRvdyB8fCBtYWluV2luZG93LmlzRGVzdHJveWVkKCkpIHtcclxuICAgICAgYXdhaXQgX19jcmVhdGVXaW5kb3coKTtcclxuICAgICAgcmV0dXJuO1xyXG4gICAgfVxyXG4gICAgbWFpbldpbmRvdy5zaG93KCk7XHJcbiAgICBpZiAobWFpbldpbmRvdy5pc01pbmltaXplZCgpKSBtYWluV2luZG93LnJlc3RvcmUoKTtcclxuICAgIG1haW5XaW5kb3cuZm9jdXMoKTtcclxuICB9KTtcclxufVxyXG5cclxuLyoqXHJcbiAqIEVsZWN0cm9uIDQ1IOeahCBgU2V0dGluZ3NgIOexu+Wei+W3suenu+mZpCBgb3BlbkFzSGlkZGVuYO+8iOaXp+eJiCBtYWNPUyDnlKjlroPlnKjnmbvlvZXpobnph4zpmpDol4/lkK/liqjvvInvvIxcclxuICog5L2G5pen54mIIEVsZWN0cm9uIOi/kOihjOaXtuS8muivu+WPluivpeWtl+aute+8m+i/memHjOeUqOS6pOWPieexu+Wei+S/neeVmei/kOihjOaXtiBrZXnvvIzlkIzml7borqnnsbvlnovmo4Dmn6XpgJrov4fjgIJcclxuICovXHJcbmV4cG9ydCB0eXBlIExvZ2luSXRlbVNldHRpbmdzT3B0aW9ucyA9IFBhcmFtZXRlcnM8dHlwZW9mIGVsZWN0cm9uLmFwcC5zZXRMb2dpbkl0ZW1TZXR0aW5ncz5bMF0gJiB7IG9wZW5Bc0hpZGRlbj86IGJvb2xlYW4gfTtcclxuXHJcbmFzeW5jIGZ1bmN0aW9uIF9fc3luY0xvZ2luSXRlbVNldHRpbmdzKCk6IFByb21pc2U8dm9pZD4ge1xyXG4gIGNvbnN0IGVsZWN0cm9uU3RhdGVzID0gYXdhaXQgdXNlRWxlY3Ryb25TdGF0ZXMoKTtcclxuICBjb25zdCB7IGxhdW5jaEF0U3RhcnR1cCwgcnVuSW5CYWNrZ3JvdW5kIH0gPSBlbGVjdHJvblN0YXRlcy5zdGF0ZXM7XHJcblxyXG4gIGNvbnN0IG9wdGlvbnM6IExvZ2luSXRlbVNldHRpbmdzT3B0aW9ucyA9IHtcclxuICAgIG9wZW5BdExvZ2luOiBsYXVuY2hBdFN0YXJ0dXAsXHJcbiAgICBvcGVuQXNIaWRkZW46IGxhdW5jaEF0U3RhcnR1cCAmJiBydW5JbkJhY2tncm91bmQsXHJcbiAgICBhcmdzOiBsYXVuY2hBdFN0YXJ0dXAgJiYgcnVuSW5CYWNrZ3JvdW5kID8gW0xBVU5DSF9ISURERU5fQVJHXSA6IFtdLFxyXG4gIH07XHJcbiAgLy8g55m75b2V6aG55oyH5ZCR5bi46am75ZCv5Yqo5Zmo6ICM6Z2e54mI5pys55uu5b2V6YeM55qE5pys5L2T77yM5L+d6K+B5byA5py66Ieq5ZCv5ZCM5qC357uP6L+H5pu05paw5LiO5a6I5Y2r5rWB56iL77ybXHJcbiAgLy8g5pen55So5oi355qE55m75b2V6aG55Zyo6aaW5qyh5Lul5paw5pys5L2T5ZCv5Yqo5pe26ZqP5pys5qyh6LCD55So6Ieq5Yqo6L+B56e7XHJcbiAgY29uc3QgbGF1bmNoZXJQYXRoID0gZ2V0SW5zdGFsbGVkTGF1bmNoZXJQYXRoKCk7XHJcbiAgaWYgKGxhdW5jaGVyUGF0aCkgb3B0aW9ucy5wYXRoID0gbGF1bmNoZXJQYXRoO1xyXG4gIGVsZWN0cm9uLmFwcC5zZXRMb2dpbkl0ZW1TZXR0aW5ncyhvcHRpb25zKTtcclxufVxyXG5cclxuIiwiLy8gY29uZmlnLXNjaGVtYVxuXG5jb25zdCBtb2RlID0gXCJ0ZXN0XCI7XG5cbmV4cG9ydCBjb25zdCBjb25maWdTY2hlbWEgPSB7IGdldDogYXN5bmMgKCkgPT4ge1xuICByZXR1cm4geyBtb2RlLFxuICB9XG59fSIsIi8vIHJvdXRlLXNjaGVtYVxuaW1wb3J0IHR5cGUgeyBBY3Rpb25Sb3V0ZVR5cGVzLCBBc3NlcnRSZXN1bHRzIH0gZnJvbSBcIm1pbGtpb1wiO1xuaW1wb3J0IHR5cGUgKiBhcyBtb2R1bGVzX19pbmRleFRhY3Rpb24gZnJvbSBcIi4uLy4uLy4uLy4uLy4uL2FwcC9tb2R1bGVzL2luZGV4LmFjdGlvbi50c1wiO1xuXG4vLyBwYXJhbXMgLyByZXN1bHRzIHNjaGVtYSDnlLHnq6/ngrnmqKHlnZflr7zlh7rvvIhQYXJhbXMgPSBkZWZpbmVQYXJhbXMoLi4uKSAvIFJlc3VsdHMgPSBkZWZpbmVSZXN1bHRzKC4uLinvvIlcbmV4cG9ydCBkZWZhdWx0IHsgXG50eXBlOiBcImFjdGlvblwiLCBcbnR5cGVzOiB1bmRlZmluZWQgYXMgYW55IGFzIEFjdGlvblJvdXRlVHlwZXM8dHlwZW9mIG1vZHVsZXNfX2luZGV4VGFjdGlvbj4sIFxubW9kdWxlOiAoKSA9PiBpbXBvcnQoXCIuLi8uLi8uLi8uLi8uLi9hcHAvbW9kdWxlcy9pbmRleC5hY3Rpb24udHNcIiksIFxufTtcblxuLy8g6L+U5Zue5YC857G75Z6L5pat6KiA77yIY28gZ2VuZXJhdGUg55Sf5oiQ77yJXG5jb25zdCBfJHJlc3VsdHNDaGVjazogQXNzZXJ0UmVzdWx0czx0eXBlb2YgbW9kdWxlc19faW5kZXhUYWN0aW9uPiA9IHRydWU7XG4iLCIvLyByb3V0ZS1zY2hlbWFcbmltcG9ydCB0eXBlIHsgQWN0aW9uUm91dGVUeXBlcywgQXNzZXJ0UmVzdWx0cyB9IGZyb20gXCJtaWxraW9cIjtcbmltcG9ydCB0eXBlICogYXMgbW9kdWxlc19fd2luZG93X19jbG9zZVRhY3Rpb24gZnJvbSBcIi4uLy4uLy4uLy4uLy4uL2FwcC9tb2R1bGVzL3dpbmRvdy9jbG9zZS5hY3Rpb24udHNcIjtcblxuLy8gcGFyYW1zIC8gcmVzdWx0cyBzY2hlbWEg55Sx56uv54K55qih5Z2X5a+85Ye677yIUGFyYW1zID0gZGVmaW5lUGFyYW1zKC4uLikgLyBSZXN1bHRzID0gZGVmaW5lUmVzdWx0cyguLi4p77yJXG5leHBvcnQgZGVmYXVsdCB7IFxudHlwZTogXCJhY3Rpb25cIiwgXG50eXBlczogdW5kZWZpbmVkIGFzIGFueSBhcyBBY3Rpb25Sb3V0ZVR5cGVzPHR5cGVvZiBtb2R1bGVzX193aW5kb3dfX2Nsb3NlVGFjdGlvbj4sIFxubW9kdWxlOiAoKSA9PiBpbXBvcnQoXCIuLi8uLi8uLi8uLi8uLi9hcHAvbW9kdWxlcy93aW5kb3cvY2xvc2UuYWN0aW9uLnRzXCIpLCBcbn07XG5cbi8vIOi/lOWbnuWAvOexu+Wei+aWreiogO+8iGNvIGdlbmVyYXRlIOeUn+aIkO+8iVxuY29uc3QgXyRyZXN1bHRzQ2hlY2s6IEFzc2VydFJlc3VsdHM8dHlwZW9mIG1vZHVsZXNfX3dpbmRvd19fY2xvc2VUYWN0aW9uPiA9IHRydWU7XG4iLCIvLyByb3V0ZS1zY2hlbWFcbmltcG9ydCB0eXBlIHsgQWN0aW9uUm91dGVUeXBlcywgQXNzZXJ0UmVzdWx0cyB9IGZyb20gXCJtaWxraW9cIjtcbmltcG9ydCB0eXBlICogYXMgbW9kdWxlc19fd2luZG93X19nZXRfc3RhdGVUYWN0aW9uIGZyb20gXCIuLi8uLi8uLi8uLi8uLi9hcHAvbW9kdWxlcy93aW5kb3cvZ2V0LXN0YXRlLmFjdGlvbi50c1wiO1xuXG4vLyBwYXJhbXMgLyByZXN1bHRzIHNjaGVtYSDnlLHnq6/ngrnmqKHlnZflr7zlh7rvvIhQYXJhbXMgPSBkZWZpbmVQYXJhbXMoLi4uKSAvIFJlc3VsdHMgPSBkZWZpbmVSZXN1bHRzKC4uLinvvIlcbmV4cG9ydCBkZWZhdWx0IHsgXG50eXBlOiBcImFjdGlvblwiLCBcbnR5cGVzOiB1bmRlZmluZWQgYXMgYW55IGFzIEFjdGlvblJvdXRlVHlwZXM8dHlwZW9mIG1vZHVsZXNfX3dpbmRvd19fZ2V0X3N0YXRlVGFjdGlvbj4sIFxubW9kdWxlOiAoKSA9PiBpbXBvcnQoXCIuLi8uLi8uLi8uLi8uLi9hcHAvbW9kdWxlcy93aW5kb3cvZ2V0LXN0YXRlLmFjdGlvbi50c1wiKSwgXG59O1xuXG4vLyDov5Tlm57lgLznsbvlnovmlq3oqIDvvIhjbyBnZW5lcmF0ZSDnlJ/miJDvvIlcbmNvbnN0IF8kcmVzdWx0c0NoZWNrOiBBc3NlcnRSZXN1bHRzPHR5cGVvZiBtb2R1bGVzX193aW5kb3dfX2dldF9zdGF0ZVRhY3Rpb24+ID0gdHJ1ZTtcbiIsIi8vIHJvdXRlLXNjaGVtYVxuaW1wb3J0IHR5cGUgeyBBY3Rpb25Sb3V0ZVR5cGVzLCBBc3NlcnRSZXN1bHRzIH0gZnJvbSBcIm1pbGtpb1wiO1xuaW1wb3J0IHR5cGUgKiBhcyBtb2R1bGVzX193aW5kb3dfX21heGltaXplVGFjdGlvbiBmcm9tIFwiLi4vLi4vLi4vLi4vLi4vYXBwL21vZHVsZXMvd2luZG93L21heGltaXplLmFjdGlvbi50c1wiO1xuXG4vLyBwYXJhbXMgLyByZXN1bHRzIHNjaGVtYSDnlLHnq6/ngrnmqKHlnZflr7zlh7rvvIhQYXJhbXMgPSBkZWZpbmVQYXJhbXMoLi4uKSAvIFJlc3VsdHMgPSBkZWZpbmVSZXN1bHRzKC4uLinvvIlcbmV4cG9ydCBkZWZhdWx0IHsgXG50eXBlOiBcImFjdGlvblwiLCBcbnR5cGVzOiB1bmRlZmluZWQgYXMgYW55IGFzIEFjdGlvblJvdXRlVHlwZXM8dHlwZW9mIG1vZHVsZXNfX3dpbmRvd19fbWF4aW1pemVUYWN0aW9uPiwgXG5tb2R1bGU6ICgpID0+IGltcG9ydChcIi4uLy4uLy4uLy4uLy4uL2FwcC9tb2R1bGVzL3dpbmRvdy9tYXhpbWl6ZS5hY3Rpb24udHNcIiksIFxufTtcblxuLy8g6L+U5Zue5YC857G75Z6L5pat6KiA77yIY28gZ2VuZXJhdGUg55Sf5oiQ77yJXG5jb25zdCBfJHJlc3VsdHNDaGVjazogQXNzZXJ0UmVzdWx0czx0eXBlb2YgbW9kdWxlc19fd2luZG93X19tYXhpbWl6ZVRhY3Rpb24+ID0gdHJ1ZTtcbiIsIi8vIHJvdXRlLXNjaGVtYVxuaW1wb3J0IHR5cGUgeyBBY3Rpb25Sb3V0ZVR5cGVzLCBBc3NlcnRSZXN1bHRzIH0gZnJvbSBcIm1pbGtpb1wiO1xuaW1wb3J0IHR5cGUgKiBhcyBtb2R1bGVzX193aW5kb3dfX21pbmltaXplVGFjdGlvbiBmcm9tIFwiLi4vLi4vLi4vLi4vLi4vYXBwL21vZHVsZXMvd2luZG93L21pbmltaXplLmFjdGlvbi50c1wiO1xuXG4vLyBwYXJhbXMgLyByZXN1bHRzIHNjaGVtYSDnlLHnq6/ngrnmqKHlnZflr7zlh7rvvIhQYXJhbXMgPSBkZWZpbmVQYXJhbXMoLi4uKSAvIFJlc3VsdHMgPSBkZWZpbmVSZXN1bHRzKC4uLinvvIlcbmV4cG9ydCBkZWZhdWx0IHsgXG50eXBlOiBcImFjdGlvblwiLCBcbnR5cGVzOiB1bmRlZmluZWQgYXMgYW55IGFzIEFjdGlvblJvdXRlVHlwZXM8dHlwZW9mIG1vZHVsZXNfX3dpbmRvd19fbWluaW1pemVUYWN0aW9uPiwgXG5tb2R1bGU6ICgpID0+IGltcG9ydChcIi4uLy4uLy4uLy4uLy4uL2FwcC9tb2R1bGVzL3dpbmRvdy9taW5pbWl6ZS5hY3Rpb24udHNcIiksIFxufTtcblxuLy8g6L+U5Zue5YC857G75Z6L5pat6KiA77yIY28gZ2VuZXJhdGUg55Sf5oiQ77yJXG5jb25zdCBfJHJlc3VsdHNDaGVjazogQXNzZXJ0UmVzdWx0czx0eXBlb2YgbW9kdWxlc19fd2luZG93X19taW5pbWl6ZVRhY3Rpb24+ID0gdHJ1ZTtcbiIsIi8vIHJvdXRlLXNjaGVtYVxuaW1wb3J0IHR5cGUgeyBBY3Rpb25Sb3V0ZVR5cGVzLCBBc3NlcnRSZXN1bHRzIH0gZnJvbSBcIm1pbGtpb1wiO1xuaW1wb3J0IHR5cGUgKiBhcyBtb2R1bGVzX193aW5kb3dfX3Nob3dUYWN0aW9uIGZyb20gXCIuLi8uLi8uLi8uLi8uLi9hcHAvbW9kdWxlcy93aW5kb3cvc2hvdy5hY3Rpb24udHNcIjtcblxuLy8gcGFyYW1zIC8gcmVzdWx0cyBzY2hlbWEg55Sx56uv54K55qih5Z2X5a+85Ye677yIUGFyYW1zID0gZGVmaW5lUGFyYW1zKC4uLikgLyBSZXN1bHRzID0gZGVmaW5lUmVzdWx0cyguLi4p77yJXG5leHBvcnQgZGVmYXVsdCB7IFxudHlwZTogXCJhY3Rpb25cIiwgXG50eXBlczogdW5kZWZpbmVkIGFzIGFueSBhcyBBY3Rpb25Sb3V0ZVR5cGVzPHR5cGVvZiBtb2R1bGVzX193aW5kb3dfX3Nob3dUYWN0aW9uPiwgXG5tb2R1bGU6ICgpID0+IGltcG9ydChcIi4uLy4uLy4uLy4uLy4uL2FwcC9tb2R1bGVzL3dpbmRvdy9zaG93LmFjdGlvbi50c1wiKSwgXG59O1xuXG4vLyDov5Tlm57lgLznsbvlnovmlq3oqIDvvIhjbyBnZW5lcmF0ZSDnlJ/miJDvvIlcbmNvbnN0IF8kcmVzdWx0c0NoZWNrOiBBc3NlcnRSZXN1bHRzPHR5cGVvZiBtb2R1bGVzX193aW5kb3dfX3Nob3dUYWN0aW9uPiA9IHRydWU7XG4iLCIvLyByb3V0ZS1zY2hlbWFcbmltcG9ydCB0eXBlIHsgQWN0aW9uUm91dGVUeXBlcywgQXNzZXJ0UmVzdWx0cyB9IGZyb20gXCJtaWxraW9cIjtcbmltcG9ydCB0eXBlICogYXMgbW9kdWxlc19fd2FsbHBhcGVyX19jYW5jZWxUYWN0aW9uIGZyb20gXCIuLi8uLi8uLi8uLi8uLi9hcHAvbW9kdWxlcy93YWxscGFwZXIvY2FuY2VsLmFjdGlvbi50c1wiO1xuXG4vLyBwYXJhbXMgLyByZXN1bHRzIHNjaGVtYSDnlLHnq6/ngrnmqKHlnZflr7zlh7rvvIhQYXJhbXMgPSBkZWZpbmVQYXJhbXMoLi4uKSAvIFJlc3VsdHMgPSBkZWZpbmVSZXN1bHRzKC4uLinvvIlcbmV4cG9ydCBkZWZhdWx0IHsgXG50eXBlOiBcImFjdGlvblwiLCBcbnR5cGVzOiB1bmRlZmluZWQgYXMgYW55IGFzIEFjdGlvblJvdXRlVHlwZXM8dHlwZW9mIG1vZHVsZXNfX3dhbGxwYXBlcl9fY2FuY2VsVGFjdGlvbj4sIFxubW9kdWxlOiAoKSA9PiBpbXBvcnQoXCIuLi8uLi8uLi8uLi8uLi9hcHAvbW9kdWxlcy93YWxscGFwZXIvY2FuY2VsLmFjdGlvbi50c1wiKSwgXG59O1xuXG4vLyDov5Tlm57lgLznsbvlnovmlq3oqIDvvIhjbyBnZW5lcmF0ZSDnlJ/miJDvvIlcbmNvbnN0IF8kcmVzdWx0c0NoZWNrOiBBc3NlcnRSZXN1bHRzPHR5cGVvZiBtb2R1bGVzX193YWxscGFwZXJfX2NhbmNlbFRhY3Rpb24+ID0gdHJ1ZTtcbiIsIi8vIHJvdXRlLXNjaGVtYVxuaW1wb3J0IHR5cGUgeyBBY3Rpb25Sb3V0ZVR5cGVzLCBBc3NlcnRSZXN1bHRzIH0gZnJvbSBcIm1pbGtpb1wiO1xuaW1wb3J0IHR5cGUgKiBhcyBtb2R1bGVzX193YWxscGFwZXJfX3NldFRhY3Rpb24gZnJvbSBcIi4uLy4uLy4uLy4uLy4uL2FwcC9tb2R1bGVzL3dhbGxwYXBlci9zZXQuYWN0aW9uLnRzXCI7XG5cbi8vIHBhcmFtcyAvIHJlc3VsdHMgc2NoZW1hIOeUseerr+eCueaooeWdl+WvvOWHuu+8iFBhcmFtcyA9IGRlZmluZVBhcmFtcyguLi4pIC8gUmVzdWx0cyA9IGRlZmluZVJlc3VsdHMoLi4uKe+8iVxuZXhwb3J0IGRlZmF1bHQgeyBcbnR5cGU6IFwiYWN0aW9uXCIsIFxudHlwZXM6IHVuZGVmaW5lZCBhcyBhbnkgYXMgQWN0aW9uUm91dGVUeXBlczx0eXBlb2YgbW9kdWxlc19fd2FsbHBhcGVyX19zZXRUYWN0aW9uPiwgXG5tb2R1bGU6ICgpID0+IGltcG9ydChcIi4uLy4uLy4uLy4uLy4uL2FwcC9tb2R1bGVzL3dhbGxwYXBlci9zZXQuYWN0aW9uLnRzXCIpLCBcbn07XG5cbi8vIOi/lOWbnuWAvOexu+Wei+aWreiogO+8iGNvIGdlbmVyYXRlIOeUn+aIkO+8iVxuY29uc3QgXyRyZXN1bHRzQ2hlY2s6IEFzc2VydFJlc3VsdHM8dHlwZW9mIG1vZHVsZXNfX3dhbGxwYXBlcl9fc2V0VGFjdGlvbj4gPSB0cnVlO1xuIiwiLy8gcm91dGUtc2NoZW1hXG5pbXBvcnQgdHlwZSB7IEFjdGlvblJvdXRlVHlwZXMsIEFzc2VydFJlc3VsdHMgfSBmcm9tIFwibWlsa2lvXCI7XG5pbXBvcnQgdHlwZSAqIGFzIG1vZHVsZXNfX2xvY2FsX2ZpbGVfX2RlbGV0ZV9maWxlVGFjdGlvbiBmcm9tIFwiLi4vLi4vLi4vLi4vLi4vYXBwL21vZHVsZXMvbG9jYWwtZmlsZS9kZWxldGUtZmlsZS5hY3Rpb24udHNcIjtcblxuLy8gcGFyYW1zIC8gcmVzdWx0cyBzY2hlbWEg55Sx56uv54K55qih5Z2X5a+85Ye677yIUGFyYW1zID0gZGVmaW5lUGFyYW1zKC4uLikgLyBSZXN1bHRzID0gZGVmaW5lUmVzdWx0cyguLi4p77yJXG5leHBvcnQgZGVmYXVsdCB7IFxudHlwZTogXCJhY3Rpb25cIiwgXG50eXBlczogdW5kZWZpbmVkIGFzIGFueSBhcyBBY3Rpb25Sb3V0ZVR5cGVzPHR5cGVvZiBtb2R1bGVzX19sb2NhbF9maWxlX19kZWxldGVfZmlsZVRhY3Rpb24+LCBcbm1vZHVsZTogKCkgPT4gaW1wb3J0KFwiLi4vLi4vLi4vLi4vLi4vYXBwL21vZHVsZXMvbG9jYWwtZmlsZS9kZWxldGUtZmlsZS5hY3Rpb24udHNcIiksIFxufTtcblxuLy8g6L+U5Zue5YC857G75Z6L5pat6KiA77yIY28gZ2VuZXJhdGUg55Sf5oiQ77yJXG5jb25zdCBfJHJlc3VsdHNDaGVjazogQXNzZXJ0UmVzdWx0czx0eXBlb2YgbW9kdWxlc19fbG9jYWxfZmlsZV9fZGVsZXRlX2ZpbGVUYWN0aW9uPiA9IHRydWU7XG4iLCIvLyByb3V0ZS1zY2hlbWFcbmltcG9ydCB0eXBlIHsgQWN0aW9uUm91dGVUeXBlcywgQXNzZXJ0UmVzdWx0cyB9IGZyb20gXCJtaWxraW9cIjtcbmltcG9ydCB0eXBlICogYXMgbW9kdWxlc19fbG9jYWxfZmlsZV9fZXhpc3RzVGFjdGlvbiBmcm9tIFwiLi4vLi4vLi4vLi4vLi4vYXBwL21vZHVsZXMvbG9jYWwtZmlsZS9leGlzdHMuYWN0aW9uLnRzXCI7XG5cbi8vIHBhcmFtcyAvIHJlc3VsdHMgc2NoZW1hIOeUseerr+eCueaooeWdl+WvvOWHuu+8iFBhcmFtcyA9IGRlZmluZVBhcmFtcyguLi4pIC8gUmVzdWx0cyA9IGRlZmluZVJlc3VsdHMoLi4uKe+8iVxuZXhwb3J0IGRlZmF1bHQgeyBcbnR5cGU6IFwiYWN0aW9uXCIsIFxudHlwZXM6IHVuZGVmaW5lZCBhcyBhbnkgYXMgQWN0aW9uUm91dGVUeXBlczx0eXBlb2YgbW9kdWxlc19fbG9jYWxfZmlsZV9fZXhpc3RzVGFjdGlvbj4sIFxubW9kdWxlOiAoKSA9PiBpbXBvcnQoXCIuLi8uLi8uLi8uLi8uLi9hcHAvbW9kdWxlcy9sb2NhbC1maWxlL2V4aXN0cy5hY3Rpb24udHNcIiksIFxufTtcblxuLy8g6L+U5Zue5YC857G75Z6L5pat6KiA77yIY28gZ2VuZXJhdGUg55Sf5oiQ77yJXG5jb25zdCBfJHJlc3VsdHNDaGVjazogQXNzZXJ0UmVzdWx0czx0eXBlb2YgbW9kdWxlc19fbG9jYWxfZmlsZV9fZXhpc3RzVGFjdGlvbj4gPSB0cnVlO1xuIiwiLy8gcm91dGUtc2NoZW1hXG5pbXBvcnQgdHlwZSB7IEFjdGlvblJvdXRlVHlwZXMsIEFzc2VydFJlc3VsdHMgfSBmcm9tIFwibWlsa2lvXCI7XG5pbXBvcnQgdHlwZSAqIGFzIG1vZHVsZXNfX2xvY2FsX2ZpbGVfX2xpc3RfZGlyZWN0b3J5VGFjdGlvbiBmcm9tIFwiLi4vLi4vLi4vLi4vLi4vYXBwL21vZHVsZXMvbG9jYWwtZmlsZS9saXN0LWRpcmVjdG9yeS5hY3Rpb24udHNcIjtcblxuLy8gcGFyYW1zIC8gcmVzdWx0cyBzY2hlbWEg55Sx56uv54K55qih5Z2X5a+85Ye677yIUGFyYW1zID0gZGVmaW5lUGFyYW1zKC4uLikgLyBSZXN1bHRzID0gZGVmaW5lUmVzdWx0cyguLi4p77yJXG5leHBvcnQgZGVmYXVsdCB7IFxudHlwZTogXCJhY3Rpb25cIiwgXG50eXBlczogdW5kZWZpbmVkIGFzIGFueSBhcyBBY3Rpb25Sb3V0ZVR5cGVzPHR5cGVvZiBtb2R1bGVzX19sb2NhbF9maWxlX19saXN0X2RpcmVjdG9yeVRhY3Rpb24+LCBcbm1vZHVsZTogKCkgPT4gaW1wb3J0KFwiLi4vLi4vLi4vLi4vLi4vYXBwL21vZHVsZXMvbG9jYWwtZmlsZS9saXN0LWRpcmVjdG9yeS5hY3Rpb24udHNcIiksIFxufTtcblxuLy8g6L+U5Zue5YC857G75Z6L5pat6KiA77yIY28gZ2VuZXJhdGUg55Sf5oiQ77yJXG5jb25zdCBfJHJlc3VsdHNDaGVjazogQXNzZXJ0UmVzdWx0czx0eXBlb2YgbW9kdWxlc19fbG9jYWxfZmlsZV9fbGlzdF9kaXJlY3RvcnlUYWN0aW9uPiA9IHRydWU7XG4iLCIvLyByb3V0ZS1zY2hlbWFcbmltcG9ydCB0eXBlIHsgQWN0aW9uUm91dGVUeXBlcywgQXNzZXJ0UmVzdWx0cyB9IGZyb20gXCJtaWxraW9cIjtcbmltcG9ydCB0eXBlICogYXMgbW9kdWxlc19fbG9jYWxfZmlsZV9fcGlja19kaXJlY3RvcnlUYWN0aW9uIGZyb20gXCIuLi8uLi8uLi8uLi8uLi9hcHAvbW9kdWxlcy9sb2NhbC1maWxlL3BpY2stZGlyZWN0b3J5LmFjdGlvbi50c1wiO1xuXG4vLyBwYXJhbXMgLyByZXN1bHRzIHNjaGVtYSDnlLHnq6/ngrnmqKHlnZflr7zlh7rvvIhQYXJhbXMgPSBkZWZpbmVQYXJhbXMoLi4uKSAvIFJlc3VsdHMgPSBkZWZpbmVSZXN1bHRzKC4uLinvvIlcbmV4cG9ydCBkZWZhdWx0IHsgXG50eXBlOiBcImFjdGlvblwiLCBcbnR5cGVzOiB1bmRlZmluZWQgYXMgYW55IGFzIEFjdGlvblJvdXRlVHlwZXM8dHlwZW9mIG1vZHVsZXNfX2xvY2FsX2ZpbGVfX3BpY2tfZGlyZWN0b3J5VGFjdGlvbj4sIFxubW9kdWxlOiAoKSA9PiBpbXBvcnQoXCIuLi8uLi8uLi8uLi8uLi9hcHAvbW9kdWxlcy9sb2NhbC1maWxlL3BpY2stZGlyZWN0b3J5LmFjdGlvbi50c1wiKSwgXG59O1xuXG4vLyDov5Tlm57lgLznsbvlnovmlq3oqIDvvIhjbyBnZW5lcmF0ZSDnlJ/miJDvvIlcbmNvbnN0IF8kcmVzdWx0c0NoZWNrOiBBc3NlcnRSZXN1bHRzPHR5cGVvZiBtb2R1bGVzX19sb2NhbF9maWxlX19waWNrX2RpcmVjdG9yeVRhY3Rpb24+ID0gdHJ1ZTtcbiIsIi8vIHJvdXRlLXNjaGVtYVxuaW1wb3J0IHR5cGUgeyBBY3Rpb25Sb3V0ZVR5cGVzLCBBc3NlcnRSZXN1bHRzIH0gZnJvbSBcIm1pbGtpb1wiO1xuaW1wb3J0IHR5cGUgKiBhcyBtb2R1bGVzX19sb2NhbF9maWxlX19yZWFkX2JpbmFyeVRhY3Rpb24gZnJvbSBcIi4uLy4uLy4uLy4uLy4uL2FwcC9tb2R1bGVzL2xvY2FsLWZpbGUvcmVhZC1iaW5hcnkuYWN0aW9uLnRzXCI7XG5cbi8vIHBhcmFtcyAvIHJlc3VsdHMgc2NoZW1hIOeUseerr+eCueaooeWdl+WvvOWHuu+8iFBhcmFtcyA9IGRlZmluZVBhcmFtcyguLi4pIC8gUmVzdWx0cyA9IGRlZmluZVJlc3VsdHMoLi4uKe+8iVxuZXhwb3J0IGRlZmF1bHQgeyBcbnR5cGU6IFwiYWN0aW9uXCIsIFxudHlwZXM6IHVuZGVmaW5lZCBhcyBhbnkgYXMgQWN0aW9uUm91dGVUeXBlczx0eXBlb2YgbW9kdWxlc19fbG9jYWxfZmlsZV9fcmVhZF9iaW5hcnlUYWN0aW9uPiwgXG5tb2R1bGU6ICgpID0+IGltcG9ydChcIi4uLy4uLy4uLy4uLy4uL2FwcC9tb2R1bGVzL2xvY2FsLWZpbGUvcmVhZC1iaW5hcnkuYWN0aW9uLnRzXCIpLCBcbn07XG5cbi8vIOi/lOWbnuWAvOexu+Wei+aWreiogO+8iGNvIGdlbmVyYXRlIOeUn+aIkO+8iVxuY29uc3QgXyRyZXN1bHRzQ2hlY2s6IEFzc2VydFJlc3VsdHM8dHlwZW9mIG1vZHVsZXNfX2xvY2FsX2ZpbGVfX3JlYWRfYmluYXJ5VGFjdGlvbj4gPSB0cnVlO1xuIiwiLy8gcm91dGUtc2NoZW1hXG5pbXBvcnQgdHlwZSB7IEFjdGlvblJvdXRlVHlwZXMsIEFzc2VydFJlc3VsdHMgfSBmcm9tIFwibWlsa2lvXCI7XG5pbXBvcnQgdHlwZSAqIGFzIG1vZHVsZXNfX2xvY2FsX2ZpbGVfX3JlYWRfZmlsZVRhY3Rpb24gZnJvbSBcIi4uLy4uLy4uLy4uLy4uL2FwcC9tb2R1bGVzL2xvY2FsLWZpbGUvcmVhZC1maWxlLmFjdGlvbi50c1wiO1xuXG4vLyBwYXJhbXMgLyByZXN1bHRzIHNjaGVtYSDnlLHnq6/ngrnmqKHlnZflr7zlh7rvvIhQYXJhbXMgPSBkZWZpbmVQYXJhbXMoLi4uKSAvIFJlc3VsdHMgPSBkZWZpbmVSZXN1bHRzKC4uLinvvIlcbmV4cG9ydCBkZWZhdWx0IHsgXG50eXBlOiBcImFjdGlvblwiLCBcbnR5cGVzOiB1bmRlZmluZWQgYXMgYW55IGFzIEFjdGlvblJvdXRlVHlwZXM8dHlwZW9mIG1vZHVsZXNfX2xvY2FsX2ZpbGVfX3JlYWRfZmlsZVRhY3Rpb24+LCBcbm1vZHVsZTogKCkgPT4gaW1wb3J0KFwiLi4vLi4vLi4vLi4vLi4vYXBwL21vZHVsZXMvbG9jYWwtZmlsZS9yZWFkLWZpbGUuYWN0aW9uLnRzXCIpLCBcbn07XG5cbi8vIOi/lOWbnuWAvOexu+Wei+aWreiogO+8iGNvIGdlbmVyYXRlIOeUn+aIkO+8iVxuY29uc3QgXyRyZXN1bHRzQ2hlY2s6IEFzc2VydFJlc3VsdHM8dHlwZW9mIG1vZHVsZXNfX2xvY2FsX2ZpbGVfX3JlYWRfZmlsZVRhY3Rpb24+ID0gdHJ1ZTtcbiIsIi8vIHJvdXRlLXNjaGVtYVxuaW1wb3J0IHR5cGUgeyBBY3Rpb25Sb3V0ZVR5cGVzLCBBc3NlcnRSZXN1bHRzIH0gZnJvbSBcIm1pbGtpb1wiO1xuaW1wb3J0IHR5cGUgKiBhcyBtb2R1bGVzX19sb2NhbF9maWxlX193cml0ZV9maWxlVGFjdGlvbiBmcm9tIFwiLi4vLi4vLi4vLi4vLi4vYXBwL21vZHVsZXMvbG9jYWwtZmlsZS93cml0ZS1maWxlLmFjdGlvbi50c1wiO1xuXG4vLyBwYXJhbXMgLyByZXN1bHRzIHNjaGVtYSDnlLHnq6/ngrnmqKHlnZflr7zlh7rvvIhQYXJhbXMgPSBkZWZpbmVQYXJhbXMoLi4uKSAvIFJlc3VsdHMgPSBkZWZpbmVSZXN1bHRzKC4uLinvvIlcbmV4cG9ydCBkZWZhdWx0IHsgXG50eXBlOiBcImFjdGlvblwiLCBcbnR5cGVzOiB1bmRlZmluZWQgYXMgYW55IGFzIEFjdGlvblJvdXRlVHlwZXM8dHlwZW9mIG1vZHVsZXNfX2xvY2FsX2ZpbGVfX3dyaXRlX2ZpbGVUYWN0aW9uPiwgXG5tb2R1bGU6ICgpID0+IGltcG9ydChcIi4uLy4uLy4uLy4uLy4uL2FwcC9tb2R1bGVzL2xvY2FsLWZpbGUvd3JpdGUtZmlsZS5hY3Rpb24udHNcIiksIFxufTtcblxuLy8g6L+U5Zue5YC857G75Z6L5pat6KiA77yIY28gZ2VuZXJhdGUg55Sf5oiQ77yJXG5jb25zdCBfJHJlc3VsdHNDaGVjazogQXNzZXJ0UmVzdWx0czx0eXBlb2YgbW9kdWxlc19fbG9jYWxfZmlsZV9fd3JpdGVfZmlsZVRhY3Rpb24+ID0gdHJ1ZTtcbiIsIi8vIHJvdXRlLXNjaGVtYVxuaW1wb3J0IHR5cGUgeyBBY3Rpb25Sb3V0ZVR5cGVzLCBBc3NlcnRSZXN1bHRzIH0gZnJvbSBcIm1pbGtpb1wiO1xuaW1wb3J0IHR5cGUgKiBhcyBtb2R1bGVzX19sYXVuY2hlcl9fcmVzdGFydFRhY3Rpb24gZnJvbSBcIi4uLy4uLy4uLy4uLy4uL2FwcC9tb2R1bGVzL2xhdW5jaGVyL3Jlc3RhcnQuYWN0aW9uLnRzXCI7XG5cbi8vIHBhcmFtcyAvIHJlc3VsdHMgc2NoZW1hIOeUseerr+eCueaooeWdl+WvvOWHuu+8iFBhcmFtcyA9IGRlZmluZVBhcmFtcyguLi4pIC8gUmVzdWx0cyA9IGRlZmluZVJlc3VsdHMoLi4uKe+8iVxuZXhwb3J0IGRlZmF1bHQgeyBcbnR5cGU6IFwiYWN0aW9uXCIsIFxudHlwZXM6IHVuZGVmaW5lZCBhcyBhbnkgYXMgQWN0aW9uUm91dGVUeXBlczx0eXBlb2YgbW9kdWxlc19fbGF1bmNoZXJfX3Jlc3RhcnRUYWN0aW9uPiwgXG5tb2R1bGU6ICgpID0+IGltcG9ydChcIi4uLy4uLy4uLy4uLy4uL2FwcC9tb2R1bGVzL2xhdW5jaGVyL3Jlc3RhcnQuYWN0aW9uLnRzXCIpLCBcbn07XG5cbi8vIOi/lOWbnuWAvOexu+Wei+aWreiogO+8iGNvIGdlbmVyYXRlIOeUn+aIkO+8iVxuY29uc3QgXyRyZXN1bHRzQ2hlY2s6IEFzc2VydFJlc3VsdHM8dHlwZW9mIG1vZHVsZXNfX2xhdW5jaGVyX19yZXN0YXJ0VGFjdGlvbj4gPSB0cnVlO1xuIiwiLy8gcm91dGUtc2NoZW1hXG5pbXBvcnQgdHlwZSB7IEFjdGlvblJvdXRlVHlwZXMsIEFzc2VydFJlc3VsdHMgfSBmcm9tIFwibWlsa2lvXCI7XG5pbXBvcnQgdHlwZSAqIGFzIG1vZHVsZXNfX2V4dGVuc2lvbl9fYnJvd3NlVGFjdGlvbiBmcm9tIFwiLi4vLi4vLi4vLi4vLi4vYXBwL21vZHVsZXMvZXh0ZW5zaW9uL2Jyb3dzZS5hY3Rpb24udHNcIjtcblxuLy8gcGFyYW1zIC8gcmVzdWx0cyBzY2hlbWEg55Sx56uv54K55qih5Z2X5a+85Ye677yIUGFyYW1zID0gZGVmaW5lUGFyYW1zKC4uLikgLyBSZXN1bHRzID0gZGVmaW5lUmVzdWx0cyguLi4p77yJXG5leHBvcnQgZGVmYXVsdCB7IFxudHlwZTogXCJhY3Rpb25cIiwgXG50eXBlczogdW5kZWZpbmVkIGFzIGFueSBhcyBBY3Rpb25Sb3V0ZVR5cGVzPHR5cGVvZiBtb2R1bGVzX19leHRlbnNpb25fX2Jyb3dzZVRhY3Rpb24+LCBcbm1vZHVsZTogKCkgPT4gaW1wb3J0KFwiLi4vLi4vLi4vLi4vLi4vYXBwL21vZHVsZXMvZXh0ZW5zaW9uL2Jyb3dzZS5hY3Rpb24udHNcIiksIFxufTtcblxuLy8g6L+U5Zue5YC857G75Z6L5pat6KiA77yIY28gZ2VuZXJhdGUg55Sf5oiQ77yJXG5jb25zdCBfJHJlc3VsdHNDaGVjazogQXNzZXJ0UmVzdWx0czx0eXBlb2YgbW9kdWxlc19fZXh0ZW5zaW9uX19icm93c2VUYWN0aW9uPiA9IHRydWU7XG4iLCIvLyByb3V0ZS1zY2hlbWFcbmltcG9ydCB0eXBlIHsgQWN0aW9uUm91dGVUeXBlcywgQXNzZXJ0UmVzdWx0cyB9IGZyb20gXCJtaWxraW9cIjtcbmltcG9ydCB0eXBlICogYXMgbW9kdWxlc19fZXh0ZW5zaW9uX19jcmVhdGVUYWN0aW9uIGZyb20gXCIuLi8uLi8uLi8uLi8uLi9hcHAvbW9kdWxlcy9leHRlbnNpb24vY3JlYXRlLmFjdGlvbi50c1wiO1xuXG4vLyBwYXJhbXMgLyByZXN1bHRzIHNjaGVtYSDnlLHnq6/ngrnmqKHlnZflr7zlh7rvvIhQYXJhbXMgPSBkZWZpbmVQYXJhbXMoLi4uKSAvIFJlc3VsdHMgPSBkZWZpbmVSZXN1bHRzKC4uLinvvIlcbmV4cG9ydCBkZWZhdWx0IHsgXG50eXBlOiBcImFjdGlvblwiLCBcbnR5cGVzOiB1bmRlZmluZWQgYXMgYW55IGFzIEFjdGlvblJvdXRlVHlwZXM8dHlwZW9mIG1vZHVsZXNfX2V4dGVuc2lvbl9fY3JlYXRlVGFjdGlvbj4sIFxubW9kdWxlOiAoKSA9PiBpbXBvcnQoXCIuLi8uLi8uLi8uLi8uLi9hcHAvbW9kdWxlcy9leHRlbnNpb24vY3JlYXRlLmFjdGlvbi50c1wiKSwgXG59O1xuXG4vLyDov5Tlm57lgLznsbvlnovmlq3oqIDvvIhjbyBnZW5lcmF0ZSDnlJ/miJDvvIlcbmNvbnN0IF8kcmVzdWx0c0NoZWNrOiBBc3NlcnRSZXN1bHRzPHR5cGVvZiBtb2R1bGVzX19leHRlbnNpb25fX2NyZWF0ZVRhY3Rpb24+ID0gdHJ1ZTtcbiIsIi8vIHJvdXRlLXNjaGVtYVxuaW1wb3J0IHR5cGUgeyBBY3Rpb25Sb3V0ZVR5cGVzLCBBc3NlcnRSZXN1bHRzIH0gZnJvbSBcIm1pbGtpb1wiO1xuaW1wb3J0IHR5cGUgKiBhcyBtb2R1bGVzX19leHRlbnNpb25fX29wZW5fZGlyZWN0b3J5VGFjdGlvbiBmcm9tIFwiLi4vLi4vLi4vLi4vLi4vYXBwL21vZHVsZXMvZXh0ZW5zaW9uL29wZW4tZGlyZWN0b3J5LmFjdGlvbi50c1wiO1xuXG4vLyBwYXJhbXMgLyByZXN1bHRzIHNjaGVtYSDnlLHnq6/ngrnmqKHlnZflr7zlh7rvvIhQYXJhbXMgPSBkZWZpbmVQYXJhbXMoLi4uKSAvIFJlc3VsdHMgPSBkZWZpbmVSZXN1bHRzKC4uLinvvIlcbmV4cG9ydCBkZWZhdWx0IHsgXG50eXBlOiBcImFjdGlvblwiLCBcbnR5cGVzOiB1bmRlZmluZWQgYXMgYW55IGFzIEFjdGlvblJvdXRlVHlwZXM8dHlwZW9mIG1vZHVsZXNfX2V4dGVuc2lvbl9fb3Blbl9kaXJlY3RvcnlUYWN0aW9uPiwgXG5tb2R1bGU6ICgpID0+IGltcG9ydChcIi4uLy4uLy4uLy4uLy4uL2FwcC9tb2R1bGVzL2V4dGVuc2lvbi9vcGVuLWRpcmVjdG9yeS5hY3Rpb24udHNcIiksIFxufTtcblxuLy8g6L+U5Zue5YC857G75Z6L5pat6KiA77yIY28gZ2VuZXJhdGUg55Sf5oiQ77yJXG5jb25zdCBfJHJlc3VsdHNDaGVjazogQXNzZXJ0UmVzdWx0czx0eXBlb2YgbW9kdWxlc19fZXh0ZW5zaW9uX19vcGVuX2RpcmVjdG9yeVRhY3Rpb24+ID0gdHJ1ZTtcbiIsIi8vIHJvdXRlLXNjaGVtYVxuaW1wb3J0IHR5cGUgeyBBY3Rpb25Sb3V0ZVR5cGVzLCBBc3NlcnRSZXN1bHRzIH0gZnJvbSBcIm1pbGtpb1wiO1xuaW1wb3J0IHR5cGUgKiBhcyBtb2R1bGVzX19leHRlbnNpb25fX3JlZnJlc2hUYWN0aW9uIGZyb20gXCIuLi8uLi8uLi8uLi8uLi9hcHAvbW9kdWxlcy9leHRlbnNpb24vcmVmcmVzaC5hY3Rpb24udHNcIjtcblxuLy8gcGFyYW1zIC8gcmVzdWx0cyBzY2hlbWEg55Sx56uv54K55qih5Z2X5a+85Ye677yIUGFyYW1zID0gZGVmaW5lUGFyYW1zKC4uLikgLyBSZXN1bHRzID0gZGVmaW5lUmVzdWx0cyguLi4p77yJXG5leHBvcnQgZGVmYXVsdCB7IFxudHlwZTogXCJhY3Rpb25cIiwgXG50eXBlczogdW5kZWZpbmVkIGFzIGFueSBhcyBBY3Rpb25Sb3V0ZVR5cGVzPHR5cGVvZiBtb2R1bGVzX19leHRlbnNpb25fX3JlZnJlc2hUYWN0aW9uPiwgXG5tb2R1bGU6ICgpID0+IGltcG9ydChcIi4uLy4uLy4uLy4uLy4uL2FwcC9tb2R1bGVzL2V4dGVuc2lvbi9yZWZyZXNoLmFjdGlvbi50c1wiKSwgXG59O1xuXG4vLyDov5Tlm57lgLznsbvlnovmlq3oqIDvvIhjbyBnZW5lcmF0ZSDnlJ/miJDvvIlcbmNvbnN0IF8kcmVzdWx0c0NoZWNrOiBBc3NlcnRSZXN1bHRzPHR5cGVvZiBtb2R1bGVzX19leHRlbnNpb25fX3JlZnJlc2hUYWN0aW9uPiA9IHRydWU7XG4iLCIvLyByb3V0ZS1zY2hlbWFcbmltcG9ydCB0eXBlIHsgQWN0aW9uUm91dGVUeXBlcywgQXNzZXJ0UmVzdWx0cyB9IGZyb20gXCJtaWxraW9cIjtcbmltcG9ydCB0eXBlICogYXMgbW9kdWxlc19fZXh0ZW5zaW9uX19zZXRfZGlzYWJsZWRUYWN0aW9uIGZyb20gXCIuLi8uLi8uLi8uLi8uLi9hcHAvbW9kdWxlcy9leHRlbnNpb24vc2V0LWRpc2FibGVkLmFjdGlvbi50c1wiO1xuXG4vLyBwYXJhbXMgLyByZXN1bHRzIHNjaGVtYSDnlLHnq6/ngrnmqKHlnZflr7zlh7rvvIhQYXJhbXMgPSBkZWZpbmVQYXJhbXMoLi4uKSAvIFJlc3VsdHMgPSBkZWZpbmVSZXN1bHRzKC4uLinvvIlcbmV4cG9ydCBkZWZhdWx0IHsgXG50eXBlOiBcImFjdGlvblwiLCBcbnR5cGVzOiB1bmRlZmluZWQgYXMgYW55IGFzIEFjdGlvblJvdXRlVHlwZXM8dHlwZW9mIG1vZHVsZXNfX2V4dGVuc2lvbl9fc2V0X2Rpc2FibGVkVGFjdGlvbj4sIFxubW9kdWxlOiAoKSA9PiBpbXBvcnQoXCIuLi8uLi8uLi8uLi8uLi9hcHAvbW9kdWxlcy9leHRlbnNpb24vc2V0LWRpc2FibGVkLmFjdGlvbi50c1wiKSwgXG59O1xuXG4vLyDov5Tlm57lgLznsbvlnovmlq3oqIDvvIhjbyBnZW5lcmF0ZSDnlJ/miJDvvIlcbmNvbnN0IF8kcmVzdWx0c0NoZWNrOiBBc3NlcnRSZXN1bHRzPHR5cGVvZiBtb2R1bGVzX19leHRlbnNpb25fX3NldF9kaXNhYmxlZFRhY3Rpb24+ID0gdHJ1ZTtcbiIsIi8vIHJvdXRlLXNjaGVtYVxuaW1wb3J0IHR5cGUgeyBBY3Rpb25Sb3V0ZVR5cGVzLCBBc3NlcnRSZXN1bHRzIH0gZnJvbSBcIm1pbGtpb1wiO1xuaW1wb3J0IHR5cGUgKiBhcyBtb2R1bGVzX19kZXNrdG9wX3NldHRpbmdfX2dldFRhY3Rpb24gZnJvbSBcIi4uLy4uLy4uLy4uLy4uL2FwcC9tb2R1bGVzL2Rlc2t0b3Atc2V0dGluZy9nZXQuYWN0aW9uLnRzXCI7XG5cbi8vIHBhcmFtcyAvIHJlc3VsdHMgc2NoZW1hIOeUseerr+eCueaooeWdl+WvvOWHuu+8iFBhcmFtcyA9IGRlZmluZVBhcmFtcyguLi4pIC8gUmVzdWx0cyA9IGRlZmluZVJlc3VsdHMoLi4uKe+8iVxuZXhwb3J0IGRlZmF1bHQgeyBcbnR5cGU6IFwiYWN0aW9uXCIsIFxudHlwZXM6IHVuZGVmaW5lZCBhcyBhbnkgYXMgQWN0aW9uUm91dGVUeXBlczx0eXBlb2YgbW9kdWxlc19fZGVza3RvcF9zZXR0aW5nX19nZXRUYWN0aW9uPiwgXG5tb2R1bGU6ICgpID0+IGltcG9ydChcIi4uLy4uLy4uLy4uLy4uL2FwcC9tb2R1bGVzL2Rlc2t0b3Atc2V0dGluZy9nZXQuYWN0aW9uLnRzXCIpLCBcbn07XG5cbi8vIOi/lOWbnuWAvOexu+Wei+aWreiogO+8iGNvIGdlbmVyYXRlIOeUn+aIkO+8iVxuY29uc3QgXyRyZXN1bHRzQ2hlY2s6IEFzc2VydFJlc3VsdHM8dHlwZW9mIG1vZHVsZXNfX2Rlc2t0b3Bfc2V0dGluZ19fZ2V0VGFjdGlvbj4gPSB0cnVlO1xuIiwiLy8gcm91dGUtc2NoZW1hXG5pbXBvcnQgdHlwZSB7IEFjdGlvblJvdXRlVHlwZXMsIEFzc2VydFJlc3VsdHMgfSBmcm9tIFwibWlsa2lvXCI7XG5pbXBvcnQgdHlwZSAqIGFzIG1vZHVsZXNfX2Rlc2t0b3Bfc2V0dGluZ19fc2V0X2xhdW5jaF9hdF9zdGFydHVwVGFjdGlvbiBmcm9tIFwiLi4vLi4vLi4vLi4vLi4vYXBwL21vZHVsZXMvZGVza3RvcC1zZXR0aW5nL3NldC1sYXVuY2gtYXQtc3RhcnR1cC5hY3Rpb24udHNcIjtcblxuLy8gcGFyYW1zIC8gcmVzdWx0cyBzY2hlbWEg55Sx56uv54K55qih5Z2X5a+85Ye677yIUGFyYW1zID0gZGVmaW5lUGFyYW1zKC4uLikgLyBSZXN1bHRzID0gZGVmaW5lUmVzdWx0cyguLi4p77yJXG5leHBvcnQgZGVmYXVsdCB7IFxudHlwZTogXCJhY3Rpb25cIiwgXG50eXBlczogdW5kZWZpbmVkIGFzIGFueSBhcyBBY3Rpb25Sb3V0ZVR5cGVzPHR5cGVvZiBtb2R1bGVzX19kZXNrdG9wX3NldHRpbmdfX3NldF9sYXVuY2hfYXRfc3RhcnR1cFRhY3Rpb24+LCBcbm1vZHVsZTogKCkgPT4gaW1wb3J0KFwiLi4vLi4vLi4vLi4vLi4vYXBwL21vZHVsZXMvZGVza3RvcC1zZXR0aW5nL3NldC1sYXVuY2gtYXQtc3RhcnR1cC5hY3Rpb24udHNcIiksIFxufTtcblxuLy8g6L+U5Zue5YC857G75Z6L5pat6KiA77yIY28gZ2VuZXJhdGUg55Sf5oiQ77yJXG5jb25zdCBfJHJlc3VsdHNDaGVjazogQXNzZXJ0UmVzdWx0czx0eXBlb2YgbW9kdWxlc19fZGVza3RvcF9zZXR0aW5nX19zZXRfbGF1bmNoX2F0X3N0YXJ0dXBUYWN0aW9uPiA9IHRydWU7XG4iLCIvLyByb3V0ZS1zY2hlbWFcbmltcG9ydCB0eXBlIHsgQWN0aW9uUm91dGVUeXBlcywgQXNzZXJ0UmVzdWx0cyB9IGZyb20gXCJtaWxraW9cIjtcbmltcG9ydCB0eXBlICogYXMgbW9kdWxlc19fZGVza3RvcF9zZXR0aW5nX19zZXRfcnVuX2luX2JhY2tncm91bmRUYWN0aW9uIGZyb20gXCIuLi8uLi8uLi8uLi8uLi9hcHAvbW9kdWxlcy9kZXNrdG9wLXNldHRpbmcvc2V0LXJ1bi1pbi1iYWNrZ3JvdW5kLmFjdGlvbi50c1wiO1xuXG4vLyBwYXJhbXMgLyByZXN1bHRzIHNjaGVtYSDnlLHnq6/ngrnmqKHlnZflr7zlh7rvvIhQYXJhbXMgPSBkZWZpbmVQYXJhbXMoLi4uKSAvIFJlc3VsdHMgPSBkZWZpbmVSZXN1bHRzKC4uLinvvIlcbmV4cG9ydCBkZWZhdWx0IHsgXG50eXBlOiBcImFjdGlvblwiLCBcbnR5cGVzOiB1bmRlZmluZWQgYXMgYW55IGFzIEFjdGlvblJvdXRlVHlwZXM8dHlwZW9mIG1vZHVsZXNfX2Rlc2t0b3Bfc2V0dGluZ19fc2V0X3J1bl9pbl9iYWNrZ3JvdW5kVGFjdGlvbj4sIFxubW9kdWxlOiAoKSA9PiBpbXBvcnQoXCIuLi8uLi8uLi8uLi8uLi9hcHAvbW9kdWxlcy9kZXNrdG9wLXNldHRpbmcvc2V0LXJ1bi1pbi1iYWNrZ3JvdW5kLmFjdGlvbi50c1wiKSwgXG59O1xuXG4vLyDov5Tlm57lgLznsbvlnovmlq3oqIDvvIhjbyBnZW5lcmF0ZSDnlJ/miJDvvIlcbmNvbnN0IF8kcmVzdWx0c0NoZWNrOiBBc3NlcnRSZXN1bHRzPHR5cGVvZiBtb2R1bGVzX19kZXNrdG9wX3NldHRpbmdfX3NldF9ydW5faW5fYmFja2dyb3VuZFRhY3Rpb24+ID0gdHJ1ZTtcbiIsIi8vIHJvdXRlLXNjaGVtYVxuaW1wb3J0IHR5cGUgeyBBY3Rpb25Sb3V0ZVR5cGVzLCBBc3NlcnRSZXN1bHRzIH0gZnJvbSBcIm1pbGtpb1wiO1xuaW1wb3J0IHR5cGUgKiBhcyBtb2R1bGVzX19iYWNrZ3JvdW5kX3dvcmtfX3JlcG9ydF9hY3RpdmVUYWN0aW9uIGZyb20gXCIuLi8uLi8uLi8uLi8uLi9hcHAvbW9kdWxlcy9iYWNrZ3JvdW5kLXdvcmsvcmVwb3J0LWFjdGl2ZS5hY3Rpb24udHNcIjtcblxuLy8gcGFyYW1zIC8gcmVzdWx0cyBzY2hlbWEg55Sx56uv54K55qih5Z2X5a+85Ye677yIUGFyYW1zID0gZGVmaW5lUGFyYW1zKC4uLikgLyBSZXN1bHRzID0gZGVmaW5lUmVzdWx0cyguLi4p77yJXG5leHBvcnQgZGVmYXVsdCB7IFxudHlwZTogXCJhY3Rpb25cIiwgXG50eXBlczogdW5kZWZpbmVkIGFzIGFueSBhcyBBY3Rpb25Sb3V0ZVR5cGVzPHR5cGVvZiBtb2R1bGVzX19iYWNrZ3JvdW5kX3dvcmtfX3JlcG9ydF9hY3RpdmVUYWN0aW9uPiwgXG5tb2R1bGU6ICgpID0+IGltcG9ydChcIi4uLy4uLy4uLy4uLy4uL2FwcC9tb2R1bGVzL2JhY2tncm91bmQtd29yay9yZXBvcnQtYWN0aXZlLmFjdGlvbi50c1wiKSwgXG59O1xuXG4vLyDov5Tlm57lgLznsbvlnovmlq3oqIDvvIhjbyBnZW5lcmF0ZSDnlJ/miJDvvIlcbmNvbnN0IF8kcmVzdWx0c0NoZWNrOiBBc3NlcnRSZXN1bHRzPHR5cGVvZiBtb2R1bGVzX19iYWNrZ3JvdW5kX3dvcmtfX3JlcG9ydF9hY3RpdmVUYWN0aW9uPiA9IHRydWU7XG4iLCIvLyByb3V0ZS1zY2hlbWFcbmltcG9ydCB0eXBlIHsgQWN0aW9uUm91dGVUeXBlcywgQXNzZXJ0UmVzdWx0cyB9IGZyb20gXCJtaWxraW9cIjtcbmltcG9ydCB0eXBlICogYXMgbW9kdWxlc19fYWlfaGFybmVzc19fcmVzcG9uZFRhY3Rpb24gZnJvbSBcIi4uLy4uLy4uLy4uLy4uL2FwcC9tb2R1bGVzL2FpLWhhcm5lc3MvcmVzcG9uZC5hY3Rpb24udHNcIjtcblxuLy8gcGFyYW1zIC8gcmVzdWx0cyBzY2hlbWEg55Sx56uv54K55qih5Z2X5a+85Ye677yIUGFyYW1zID0gZGVmaW5lUGFyYW1zKC4uLikgLyBSZXN1bHRzID0gZGVmaW5lUmVzdWx0cyguLi4p77yJXG5leHBvcnQgZGVmYXVsdCB7IFxudHlwZTogXCJhY3Rpb25cIiwgXG50eXBlczogdW5kZWZpbmVkIGFzIGFueSBhcyBBY3Rpb25Sb3V0ZVR5cGVzPHR5cGVvZiBtb2R1bGVzX19haV9oYXJuZXNzX19yZXNwb25kVGFjdGlvbj4sIFxubW9kdWxlOiAoKSA9PiBpbXBvcnQoXCIuLi8uLi8uLi8uLi8uLi9hcHAvbW9kdWxlcy9haS1oYXJuZXNzL3Jlc3BvbmQuYWN0aW9uLnRzXCIpLCBcbn07XG5cbi8vIOi/lOWbnuWAvOexu+Wei+aWreiogO+8iGNvIGdlbmVyYXRlIOeUn+aIkO+8iVxuY29uc3QgXyRyZXN1bHRzQ2hlY2s6IEFzc2VydFJlc3VsdHM8dHlwZW9mIG1vZHVsZXNfX2FpX2hhcm5lc3NfX3Jlc3BvbmRUYWN0aW9uPiA9IHRydWU7XG4iLCIvLyByb3V0ZS1zY2hlbWFcbmltcG9ydCB0eXBlIHsgU3RyZWFtUm91dGVUeXBlcyB9IGZyb20gXCJtaWxraW9cIjtcbmltcG9ydCB0eXBlICogYXMgbW9kdWxlc19fYWlfaGFybmVzc19fd2F0Y2hUc3RyZWFtIGZyb20gXCIuLi8uLi8uLi8uLi8uLi9hcHAvbW9kdWxlcy9haS1oYXJuZXNzL3dhdGNoLnN0cmVhbS50c1wiO1xuXG4vLyBwYXJhbXMgLyByZXN1bHRzIHNjaGVtYSDnlLHnq6/ngrnmqKHlnZflr7zlh7rvvIhQYXJhbXMgPSBkZWZpbmVQYXJhbXMoLi4uKSAvIFJlc3VsdHMgPSBkZWZpbmVSZXN1bHRzKC4uLinvvIlcbmV4cG9ydCBkZWZhdWx0IHsgXG50eXBlOiBcInN0cmVhbVwiLCBcbnR5cGVzOiB1bmRlZmluZWQgYXMgYW55IGFzIFN0cmVhbVJvdXRlVHlwZXM8dHlwZW9mIG1vZHVsZXNfX2FpX2hhcm5lc3NfX3dhdGNoVHN0cmVhbT4sIFxubW9kdWxlOiAoKSA9PiBpbXBvcnQoXCIuLi8uLi8uLi8uLi8uLi9hcHAvbW9kdWxlcy9haS1oYXJuZXNzL3dhdGNoLnN0cmVhbS50c1wiKSwgXG59O1xuIiwiLy8gcm91dGUtc2NoZW1hXG5pbXBvcnQgbW9kdWxlc19faW5kZXhUYWN0aW9uIGZyb20gXCIuL2dlbmVyYXRlZC9yb3V0ZXMvbW9kdWxlc19faW5kZXhUYWN0aW9uLzJKYmF5YlJ1SmpiZHNVYzRMaGs4alE0NmtTbi1lZHJZRDVYRThiS3h1TmMvc2NoZW1hLnRzXCI7XG5pbXBvcnQgbW9kdWxlc19fd2luZG93X19jbG9zZVRhY3Rpb24gZnJvbSBcIi4vZ2VuZXJhdGVkL3JvdXRlcy9tb2R1bGVzX193aW5kb3dfX2Nsb3NlVGFjdGlvbi9WYzJtX2hsQWYwOTMxY3VsRFowcWIydEVlRndoMmNrbGVNYUUtREJfTG5rL3NjaGVtYS50c1wiO1xuaW1wb3J0IG1vZHVsZXNfX3dpbmRvd19fZ2V0X3N0YXRlVGFjdGlvbiBmcm9tIFwiLi9nZW5lcmF0ZWQvcm91dGVzL21vZHVsZXNfX3dpbmRvd19fZ2V0X3N0YXRlVGFjdGlvbi9sZm1hRHdiMGNKM1VpblRwVlEyM2hQald3QjByeGxCdDRmMTZGc3NYZEpvL3NjaGVtYS50c1wiO1xuaW1wb3J0IG1vZHVsZXNfX3dpbmRvd19fbWF4aW1pemVUYWN0aW9uIGZyb20gXCIuL2dlbmVyYXRlZC9yb3V0ZXMvbW9kdWxlc19fd2luZG93X19tYXhpbWl6ZVRhY3Rpb24vdW5uVDJWNG90MzlDcElITEJNbTRITmNlU19va0ZueXZJbkZmRWVETUp0Yy9zY2hlbWEudHNcIjtcbmltcG9ydCBtb2R1bGVzX193aW5kb3dfX21pbmltaXplVGFjdGlvbiBmcm9tIFwiLi9nZW5lcmF0ZWQvcm91dGVzL21vZHVsZXNfX3dpbmRvd19fbWluaW1pemVUYWN0aW9uL2RkY0lBSUV1QXlISHA1TE1KanZJNnAwNDlxSERBZjBFSTVIenRKei00bG8vc2NoZW1hLnRzXCI7XG5pbXBvcnQgbW9kdWxlc19fd2luZG93X19zaG93VGFjdGlvbiBmcm9tIFwiLi9nZW5lcmF0ZWQvcm91dGVzL21vZHVsZXNfX3dpbmRvd19fc2hvd1RhY3Rpb24vWmxVeVdRd1RkVG0wSXBpdmMteWVEQk5RU2NrNll2aEdtazZRMGpKM2F5Yy9zY2hlbWEudHNcIjtcbmltcG9ydCBtb2R1bGVzX193YWxscGFwZXJfX2NhbmNlbFRhY3Rpb24gZnJvbSBcIi4vZ2VuZXJhdGVkL3JvdXRlcy9tb2R1bGVzX193YWxscGFwZXJfX2NhbmNlbFRhY3Rpb24vXzhON2VNY2tFSThtdHo4cFp0RklyWmpDWDhKRFZtOS1FWXI4a0RnMnhWZy9zY2hlbWEudHNcIjtcbmltcG9ydCBtb2R1bGVzX193YWxscGFwZXJfX3NldFRhY3Rpb24gZnJvbSBcIi4vZ2VuZXJhdGVkL3JvdXRlcy9tb2R1bGVzX193YWxscGFwZXJfX3NldFRhY3Rpb24vY1lSNjNMSnFhZVdidS0zRDE2b3RoVm54LWR2LVVFT01XSTlkbkRQTUVoQS9zY2hlbWEudHNcIjtcbmltcG9ydCBtb2R1bGVzX19sb2NhbF9maWxlX19kZWxldGVfZmlsZVRhY3Rpb24gZnJvbSBcIi4vZ2VuZXJhdGVkL3JvdXRlcy9tb2R1bGVzX19sb2NhbF9maWxlX19kZWxldGVfZmlsZVRhY3Rpb24vRHlwMGNwQ3NXWXRxdlZyOTJsODVTU25tdnlHQ1VEcGt2U2FoeTdfRURnWS9zY2hlbWEudHNcIjtcbmltcG9ydCBtb2R1bGVzX19sb2NhbF9maWxlX19leGlzdHNUYWN0aW9uIGZyb20gXCIuL2dlbmVyYXRlZC9yb3V0ZXMvbW9kdWxlc19fbG9jYWxfZmlsZV9fZXhpc3RzVGFjdGlvbi84VHdPVWJ4VGFyUy0tdjNCRWhhY2RPTUV5MC1HQkZGdTNlREloOGhuZGtrL3NjaGVtYS50c1wiO1xuaW1wb3J0IG1vZHVsZXNfX2xvY2FsX2ZpbGVfX2xpc3RfZGlyZWN0b3J5VGFjdGlvbiBmcm9tIFwiLi9nZW5lcmF0ZWQvcm91dGVzL21vZHVsZXNfX2xvY2FsX2ZpbGVfX2xpc3RfZGlyZWN0b3J5VGFjdGlvbi9oMUlJNzdyVWVPOGcyNUpUS0NwZ1V6N0FsM1lBLVhpUnlWLXduRzJpZzY4L3NjaGVtYS50c1wiO1xuaW1wb3J0IG1vZHVsZXNfX2xvY2FsX2ZpbGVfX3BpY2tfZGlyZWN0b3J5VGFjdGlvbiBmcm9tIFwiLi9nZW5lcmF0ZWQvcm91dGVzL21vZHVsZXNfX2xvY2FsX2ZpbGVfX3BpY2tfZGlyZWN0b3J5VGFjdGlvbi96Yy1PcV9kTlpBTVhqaVd4b1hubS1lVFpiUnE1SDJhNTA4TEJpMzFRU3UwL3NjaGVtYS50c1wiO1xuaW1wb3J0IG1vZHVsZXNfX2xvY2FsX2ZpbGVfX3JlYWRfYmluYXJ5VGFjdGlvbiBmcm9tIFwiLi9nZW5lcmF0ZWQvcm91dGVzL21vZHVsZXNfX2xvY2FsX2ZpbGVfX3JlYWRfYmluYXJ5VGFjdGlvbi9QX1VLYjd6ckFvd1h1T1N0X08wcGo4Q2w3NlhYeDhyemZMXzJnc2RjNHpNL3NjaGVtYS50c1wiO1xuaW1wb3J0IG1vZHVsZXNfX2xvY2FsX2ZpbGVfX3JlYWRfZmlsZVRhY3Rpb24gZnJvbSBcIi4vZ2VuZXJhdGVkL3JvdXRlcy9tb2R1bGVzX19sb2NhbF9maWxlX19yZWFkX2ZpbGVUYWN0aW9uL25zRWpRZWR4VW5qQ2hzUWNGcjhRaWpFMGM4NWd4NUFlVVA2TnpMZzVKZHcvc2NoZW1hLnRzXCI7XG5pbXBvcnQgbW9kdWxlc19fbG9jYWxfZmlsZV9fd3JpdGVfZmlsZVRhY3Rpb24gZnJvbSBcIi4vZ2VuZXJhdGVkL3JvdXRlcy9tb2R1bGVzX19sb2NhbF9maWxlX193cml0ZV9maWxlVGFjdGlvbi8xbFdHLVFyLU93dS1odVpIVDRteXZGOUF1WTkyZkNDRmdyR1VvU2owMlc4L3NjaGVtYS50c1wiO1xuaW1wb3J0IG1vZHVsZXNfX2xhdW5jaGVyX19yZXN0YXJ0VGFjdGlvbiBmcm9tIFwiLi9nZW5lcmF0ZWQvcm91dGVzL21vZHVsZXNfX2xhdW5jaGVyX19yZXN0YXJ0VGFjdGlvbi83am9aUmVSdllRWGFWaE5YOWdKMHlKcENKdmxycG1ET19yRENRRHk1cmY0L3NjaGVtYS50c1wiO1xuaW1wb3J0IG1vZHVsZXNfX2V4dGVuc2lvbl9fYnJvd3NlVGFjdGlvbiBmcm9tIFwiLi9nZW5lcmF0ZWQvcm91dGVzL21vZHVsZXNfX2V4dGVuc2lvbl9fYnJvd3NlVGFjdGlvbi85d19IT0NJOXVTZjJhSjM2TlJKUzEtSnlQTWZrNlQ2SlIxNmM2M1VyOWYwL3NjaGVtYS50c1wiO1xuaW1wb3J0IG1vZHVsZXNfX2V4dGVuc2lvbl9fY3JlYXRlVGFjdGlvbiBmcm9tIFwiLi9nZW5lcmF0ZWQvcm91dGVzL21vZHVsZXNfX2V4dGVuc2lvbl9fY3JlYXRlVGFjdGlvbi84SFRxYm1lQTYzTjltWkVFQ2Q3UjRzQlc4TGkzZ1RVOVVHc0s2eUpvY0xrL3NjaGVtYS50c1wiO1xuaW1wb3J0IG1vZHVsZXNfX2V4dGVuc2lvbl9fb3Blbl9kaXJlY3RvcnlUYWN0aW9uIGZyb20gXCIuL2dlbmVyYXRlZC9yb3V0ZXMvbW9kdWxlc19fZXh0ZW5zaW9uX19vcGVuX2RpcmVjdG9yeVRhY3Rpb24vQ3JvbloteUpPRGhKX3lHU21oME5KSjRCU1owZ2dRWDRZTVpwQVNUYUJIdy9zY2hlbWEudHNcIjtcbmltcG9ydCBtb2R1bGVzX19leHRlbnNpb25fX3JlZnJlc2hUYWN0aW9uIGZyb20gXCIuL2dlbmVyYXRlZC9yb3V0ZXMvbW9kdWxlc19fZXh0ZW5zaW9uX19yZWZyZXNoVGFjdGlvbi83WC1IRjEtSk9UaW94X09NeEhkUVpmc0pDVTBieWVoOVNnRDhaekJ1aTUwL3NjaGVtYS50c1wiO1xuaW1wb3J0IG1vZHVsZXNfX2V4dGVuc2lvbl9fc2V0X2Rpc2FibGVkVGFjdGlvbiBmcm9tIFwiLi9nZW5lcmF0ZWQvcm91dGVzL21vZHVsZXNfX2V4dGVuc2lvbl9fc2V0X2Rpc2FibGVkVGFjdGlvbi9tV1ZKUTlPWW5aLVdaaHFLcTN2U2EwZS10Ti1mNEFVOW5lN1RwX3l6dDg0L3NjaGVtYS50c1wiO1xuaW1wb3J0IG1vZHVsZXNfX2Rlc2t0b3Bfc2V0dGluZ19fZ2V0VGFjdGlvbiBmcm9tIFwiLi9nZW5lcmF0ZWQvcm91dGVzL21vZHVsZXNfX2Rlc2t0b3Bfc2V0dGluZ19fZ2V0VGFjdGlvbi9NcTRKYUxWVjUzWDRTcC1SaHM4M3pjUmVfVHBlUWdhaXBhODNsWDZQd2k4L3NjaGVtYS50c1wiO1xuaW1wb3J0IG1vZHVsZXNfX2Rlc2t0b3Bfc2V0dGluZ19fc2V0X2xhdW5jaF9hdF9zdGFydHVwVGFjdGlvbiBmcm9tIFwiLi9nZW5lcmF0ZWQvcm91dGVzL21vZHVsZXNfX2Rlc2t0b3Bfc2V0dGluZ19fc2V0X2xhdW5jaF9hdF9zdGFydHVwVGFjdGlvbi9pNmRDaFNjSUtka21Pc0JmaVVhbGJ1amVLeWhiTkRVd0xIQVI2RjR6SUNnL3NjaGVtYS50c1wiO1xuaW1wb3J0IG1vZHVsZXNfX2Rlc2t0b3Bfc2V0dGluZ19fc2V0X3J1bl9pbl9iYWNrZ3JvdW5kVGFjdGlvbiBmcm9tIFwiLi9nZW5lcmF0ZWQvcm91dGVzL21vZHVsZXNfX2Rlc2t0b3Bfc2V0dGluZ19fc2V0X3J1bl9pbl9iYWNrZ3JvdW5kVGFjdGlvbi9HSEVZTEs0bHI1SUxEYmtlSEVnMXdsZm00M0tEM252eGQ2ckpmY2NmNVhVL3NjaGVtYS50c1wiO1xuaW1wb3J0IG1vZHVsZXNfX2JhY2tncm91bmRfd29ya19fcmVwb3J0X2FjdGl2ZVRhY3Rpb24gZnJvbSBcIi4vZ2VuZXJhdGVkL3JvdXRlcy9tb2R1bGVzX19iYWNrZ3JvdW5kX3dvcmtfX3JlcG9ydF9hY3RpdmVUYWN0aW9uL0VLdGpjYTRVS3Z4M0swbWpINXhYeXlxRm1IdkZtZVp4M3ppRFltOEd3Y0Evc2NoZW1hLnRzXCI7XG5pbXBvcnQgbW9kdWxlc19fYWlfaGFybmVzc19fcmVzcG9uZFRhY3Rpb24gZnJvbSBcIi4vZ2VuZXJhdGVkL3JvdXRlcy9tb2R1bGVzX19haV9oYXJuZXNzX19yZXNwb25kVGFjdGlvbi8xZ0c1ek9QVW9CMWVpclYxLXRnaURrZDhIMHhKcUE4OHBxMzU0R3VmQlZjL3NjaGVtYS50c1wiO1xuaW1wb3J0IG1vZHVsZXNfX2FpX2hhcm5lc3NfX3dhdGNoVHN0cmVhbSBmcm9tIFwiLi9nZW5lcmF0ZWQvcm91dGVzL21vZHVsZXNfX2FpX2hhcm5lc3NfX3dhdGNoVHN0cmVhbS82RWZGTFQ1VVBnUU95VkFZRGpPaUJTUDZXZmxab21rTnBBVFJvYktfMHJjL3NjaGVtYS50c1wiO1xuXG5leHBvcnQgZGVmYXVsdCB7XG4gIFwiLy5hY3Rpb24udHNcIjogbW9kdWxlc19faW5kZXhUYWN0aW9uLFxuICBcIi93aW5kb3cvY2xvc2UuYWN0aW9uLnRzXCI6IG1vZHVsZXNfX3dpbmRvd19fY2xvc2VUYWN0aW9uLFxuICBcIi93aW5kb3cvZ2V0LXN0YXRlLmFjdGlvbi50c1wiOiBtb2R1bGVzX193aW5kb3dfX2dldF9zdGF0ZVRhY3Rpb24sXG4gIFwiL3dpbmRvdy9tYXhpbWl6ZS5hY3Rpb24udHNcIjogbW9kdWxlc19fd2luZG93X19tYXhpbWl6ZVRhY3Rpb24sXG4gIFwiL3dpbmRvdy9taW5pbWl6ZS5hY3Rpb24udHNcIjogbW9kdWxlc19fd2luZG93X19taW5pbWl6ZVRhY3Rpb24sXG4gIFwiL3dpbmRvdy9zaG93LmFjdGlvbi50c1wiOiBtb2R1bGVzX193aW5kb3dfX3Nob3dUYWN0aW9uLFxuICBcIi93YWxscGFwZXIvY2FuY2VsLmFjdGlvbi50c1wiOiBtb2R1bGVzX193YWxscGFwZXJfX2NhbmNlbFRhY3Rpb24sXG4gIFwiL3dhbGxwYXBlci9zZXQuYWN0aW9uLnRzXCI6IG1vZHVsZXNfX3dhbGxwYXBlcl9fc2V0VGFjdGlvbixcbiAgXCIvbG9jYWwtZmlsZS9kZWxldGUtZmlsZS5hY3Rpb24udHNcIjogbW9kdWxlc19fbG9jYWxfZmlsZV9fZGVsZXRlX2ZpbGVUYWN0aW9uLFxuICBcIi9sb2NhbC1maWxlL2V4aXN0cy5hY3Rpb24udHNcIjogbW9kdWxlc19fbG9jYWxfZmlsZV9fZXhpc3RzVGFjdGlvbixcbiAgXCIvbG9jYWwtZmlsZS9saXN0LWRpcmVjdG9yeS5hY3Rpb24udHNcIjogbW9kdWxlc19fbG9jYWxfZmlsZV9fbGlzdF9kaXJlY3RvcnlUYWN0aW9uLFxuICBcIi9sb2NhbC1maWxlL3BpY2stZGlyZWN0b3J5LmFjdGlvbi50c1wiOiBtb2R1bGVzX19sb2NhbF9maWxlX19waWNrX2RpcmVjdG9yeVRhY3Rpb24sXG4gIFwiL2xvY2FsLWZpbGUvcmVhZC1iaW5hcnkuYWN0aW9uLnRzXCI6IG1vZHVsZXNfX2xvY2FsX2ZpbGVfX3JlYWRfYmluYXJ5VGFjdGlvbixcbiAgXCIvbG9jYWwtZmlsZS9yZWFkLWZpbGUuYWN0aW9uLnRzXCI6IG1vZHVsZXNfX2xvY2FsX2ZpbGVfX3JlYWRfZmlsZVRhY3Rpb24sXG4gIFwiL2xvY2FsLWZpbGUvd3JpdGUtZmlsZS5hY3Rpb24udHNcIjogbW9kdWxlc19fbG9jYWxfZmlsZV9fd3JpdGVfZmlsZVRhY3Rpb24sXG4gIFwiL2xhdW5jaGVyL3Jlc3RhcnQuYWN0aW9uLnRzXCI6IG1vZHVsZXNfX2xhdW5jaGVyX19yZXN0YXJ0VGFjdGlvbixcbiAgXCIvZXh0ZW5zaW9uL2Jyb3dzZS5hY3Rpb24udHNcIjogbW9kdWxlc19fZXh0ZW5zaW9uX19icm93c2VUYWN0aW9uLFxuICBcIi9leHRlbnNpb24vY3JlYXRlLmFjdGlvbi50c1wiOiBtb2R1bGVzX19leHRlbnNpb25fX2NyZWF0ZVRhY3Rpb24sXG4gIFwiL2V4dGVuc2lvbi9vcGVuLWRpcmVjdG9yeS5hY3Rpb24udHNcIjogbW9kdWxlc19fZXh0ZW5zaW9uX19vcGVuX2RpcmVjdG9yeVRhY3Rpb24sXG4gIFwiL2V4dGVuc2lvbi9yZWZyZXNoLmFjdGlvbi50c1wiOiBtb2R1bGVzX19leHRlbnNpb25fX3JlZnJlc2hUYWN0aW9uLFxuICBcIi9leHRlbnNpb24vc2V0LWRpc2FibGVkLmFjdGlvbi50c1wiOiBtb2R1bGVzX19leHRlbnNpb25fX3NldF9kaXNhYmxlZFRhY3Rpb24sXG4gIFwiL2Rlc2t0b3Atc2V0dGluZy9nZXQuYWN0aW9uLnRzXCI6IG1vZHVsZXNfX2Rlc2t0b3Bfc2V0dGluZ19fZ2V0VGFjdGlvbixcbiAgXCIvZGVza3RvcC1zZXR0aW5nL3NldC1sYXVuY2gtYXQtc3RhcnR1cC5hY3Rpb24udHNcIjogbW9kdWxlc19fZGVza3RvcF9zZXR0aW5nX19zZXRfbGF1bmNoX2F0X3N0YXJ0dXBUYWN0aW9uLFxuICBcIi9kZXNrdG9wLXNldHRpbmcvc2V0LXJ1bi1pbi1iYWNrZ3JvdW5kLmFjdGlvbi50c1wiOiBtb2R1bGVzX19kZXNrdG9wX3NldHRpbmdfX3NldF9ydW5faW5fYmFja2dyb3VuZFRhY3Rpb24sXG4gIFwiL2JhY2tncm91bmQtd29yay9yZXBvcnQtYWN0aXZlLmFjdGlvbi50c1wiOiBtb2R1bGVzX19iYWNrZ3JvdW5kX3dvcmtfX3JlcG9ydF9hY3RpdmVUYWN0aW9uLFxuICBcIi9haS1oYXJuZXNzL3Jlc3BvbmQuYWN0aW9uLnRzXCI6IG1vZHVsZXNfX2FpX2hhcm5lc3NfX3Jlc3BvbmRUYWN0aW9uLFxuICBcIi9haS1oYXJuZXNzL3dhdGNoLnN0cmVhbS50c1wiOiBtb2R1bGVzX19haV9oYXJuZXNzX193YXRjaFRzdHJlYW0sXG59O1xuIiwiLy8gcmF3LXNjaGVtYVxuXG5jb25zdCByYXdQYXRocyA9IG5ldyBTZXQ8c3RyaW5nPihbXG4gIFwiL2V4dGVuc2lvbnMvKlwiLFxuXSk7XG5cbmNvbnN0IHJvdXRlczogUmVjb3JkPHN0cmluZywgeyB0eXBlOiBcInJhd1wiOyBtb2R1bGU6ICgpID0+IFByb21pc2U8YW55PiB9PiA9IHtcbiAgXCIvZXh0ZW5zaW9ucy8qXCI6IHsgdHlwZTogXCJyYXdcIiwgbW9kdWxlOiAoKSA9PiBpbXBvcnQoXCIuLi9hcHAvbW9kdWxlcy9leHRlbnNpb25zL1suLi5dLnJhdy50c1wiKSB9LFxufTtcblxuZXhwb3J0IGRlZmF1bHQgeyByYXdQYXRocywgcm91dGVzIH07XG4iLCIvLyBoYW5kbGVyLXNjaGVtYVxuXG5leHBvcnQgZGVmYXVsdCB7XG4gIGxvYWRIYW5kbGVyczood29ybGQ6IGFueSkgPT4gKFtcbiAgXSksXG59IiwiLy8gaW5kZXhcbi8vLyA8cmVmZXJlbmNlIHBhdGg9XCIuL2dsb2JhbC5kLnRzXCIgLz5cbmltcG9ydCB0eXBlIHsgTWlsa2lvTWV0YSwgTWlsa2lvQ29udGV4dCwgTWlsa2lvUHVibGljRmFpbHVyZSwgTWlsa2lvRXZlbnRzIH0gZnJvbSBcIi4vZGVjbGFyZXMudHNcIjtcbmltcG9ydCByb3V0ZVNjaGVtYSBmcm9tIFwiLi9yb3V0ZS1zY2hlbWEudHNcIjtcbmltcG9ydCByYXdTY2hlbWEgZnJvbSBcIi4vcmF3LXNjaGVtYS50c1wiO1xuaW1wb3J0IGhhbmRsZXJTY2hlbWEgZnJvbSBcIi4vaGFuZGxlci1zY2hlbWEudHNcIjtcblxuXG5leHBvcnQgY29uc3QgZ2VuZXJhdGVkID0ge1xuICBtZXRhOiB1bmRlZmluZWQgYXMgdW5rbm93biBhcyBNaWxraW9NZXRhLFxuICBjb250ZXh0OiB1bmRlZmluZWQgYXMgdW5rbm93biBhcyBNaWxraW9Db250ZXh0LFxuICBmYWlsdXJlOiB1bmRlZmluZWQgYXMgdW5rbm93biBhcyBNaWxraW9QdWJsaWNGYWlsdXJlLFxuICBldmVudHM6IHVuZGVmaW5lZCBhcyB1bmtub3duIGFzIE1pbGtpb0V2ZW50cyxcbiAgcm91dGVTY2hlbWEsXG4gIHJhd1NjaGVtYSxcbiAgaGFuZGxlclNjaGVtYSxcbn07XG4iLCJpbXBvcnQgeyB0aW1pbmdTYWZlRXF1YWwgfSBmcm9tICdub2RlOmNyeXB0byc7XHJcbmltcG9ydCB7IEVmZmVjdCwgZmFpbCwgdHlwZSBNaWxraW9Xb3JsZCB9IGZyb20gJ21pbGtpbyc7XHJcbmltcG9ydCB0eXBlIHsgZ2VuZXJhdGVkIH0gZnJvbSAnLi4vLi4vLi4vLm1pbGtpby9pbmRleC50cyc7XHJcblxyXG4vKipcclxuICog5YWNIHRva2VuIOWJjee8gOWPquWvueacrOacuiBIb3N0IOW8gOaUvu+8mm1pbGtpbyDnmoQgSFRUUCBzZXJ2ZXIg55uR5ZCs5YWo6YOo572R5Y2h77yMXHJcbiAqIOWxgOWfn+e9keivt+axgueahCBIb3N0IOaYr+acrOacuiBJUCDmiJbmnLrlmajlkI3vvIzkuI3og73lkozmnKzmnLrpobXpnaLkuqvlj5flkIzmoLfnmoTmlL7ooYzjgIJcclxuICovXHJcbmZ1bmN0aW9uIGlzTG9jYWxFbGVjdHJvbkhvc3QoaG9zdEhlYWRlcjogc3RyaW5nIHwgbnVsbCk6IGJvb2xlYW4ge1xyXG4gIGlmIChob3N0SGVhZGVyID09PSBudWxsKSByZXR1cm4gZmFsc2U7XHJcbiAgY29uc3QgaG9zdCA9IGhvc3RIZWFkZXIudHJpbSgpLnRvTG93ZXJDYXNlKCk7XHJcbiAgcmV0dXJuIGhvc3QgPT09IGBsb2NhbGhvc3Q6JHtnbG9iYWxUaGlzLmVsZWN0cm9uUG9ydH1gIHx8IGhvc3QgPT09IGAxMjcuMC4wLjE6JHtnbG9iYWxUaGlzLmVsZWN0cm9uUG9ydH1gIHx8IGhvc3QgPT09IGBbOjoxXToke2dsb2JhbFRoaXMuZWxlY3Ryb25Qb3J0fWA7XHJcbn1cclxuXHJcbi8qKlxyXG4gKiBFbGVjdHJvbiDpgJrkv6Hku6TniYzmoKHpqoxcclxuICogRWxlY3Ryb24g5Li76L+b56iL5ZCv5Yqo5pe255Sf5oiQ6ZqP5py6IHRva2Vu77yM6YCa6L+HIFVSTCDlj4LmlbDkvKDpgJLnu5nmuLLmn5Pov5vnqIvjgIJcclxuICog5riy5p+T6L+b56iL77yIZW1iZWQgV29ya2Vy77yJ5q+P5qyh6K+35rGC5b+F6aG75pC65bimIFgtRWxlY3Ryb24tVG9rZW4g5aS06YOo77yMXHJcbiAqIOWmguaenOS4jeWMuemFjeWImeaLkue7neiuv+mXru+8jOmYsuatouWFtuS7lue9kemhteWXheaOouWIsOacrOWcsOerr+WPo+WQjuebtOaOpeiwg+eUqCBFbGVjdHJvbiDnq6/ngrnjgIJcclxuICovXHJcbmV4cG9ydCBjb25zdCBsb2FkRWxlY3Ryb25Ub2tlbiA9IGFzeW5jICh3b3JsZDogTWlsa2lvV29ybGQ8dHlwZW9mIGdlbmVyYXRlZD4pID0+IHtcclxuICB3b3JsZC5vbignbWlsa2lvOmh0dHBSZXF1ZXN0JywgZnVuY3Rpb24qIChldmVudCkge1xyXG4gICAgY29uc3QgdG9rZW4gPSBldmVudC5odHRwLnJlcXVlc3QuaGVhZGVycy5nZXQoJ1gtRWxlY3Ryb24tVG9rZW4nKTtcclxuICAgIC8vIHRpbWluZ1NhZmVFcXVhbCDopoHmsYLkuKTkvqflrZfoioLplb/luqbkuIDoh7TvvIzlkKbliJnmipsgRVJSX0NSWVBUT19USU1JTkdfU0FGRV9FUVVBTF9MRU5HVEjvvJtcclxuICAgIC8vIOWFiOeUqOWtl+iKgumVv+W6puefrei3r++8jOacqumAmui/h+WNs+aMieaZrumAmumJtOadg+Wksei0peWkhOeQhlxyXG4gICAgaWYgKHRva2VuICE9PSBudWxsICYmIEJ1ZmZlci5ieXRlTGVuZ3RoKHRva2VuKSA9PT0gQnVmZmVyLmJ5dGVMZW5ndGgoZ2xvYmFsVGhpcy5lbGVjdHJvblRva2VuKSAmJiB0aW1pbmdTYWZlRXF1YWwoQnVmZmVyLmZyb20odG9rZW4pLCBCdWZmZXIuZnJvbShnbG9iYWxUaGlzLmVsZWN0cm9uVG9rZW4pKSkgcmV0dXJuO1xyXG5cclxuICAgIC8vIOaJqeWxlSBpZnJhbWUg55qE5paH5qGj5LiO6Z2Z5oCB6LWE5rqQ6K+35rGC55Sx5rWP6KeI5Zmo55u05o6l5Y+R5Ye677yM5bim5LiN5LiK6Ieq5a6a5LmJ6K+35rGC5aS077ybXHJcbiAgICAvLyDov5nph4zlj6rmlL7ooYzor6XliY3nvIDnmoTlj6ror7sgR0VUL0hFQUTvvIzlhbbkvZnnq6/ngrnku43lv4XpobvmkLrluKbmnInmlYggdG9rZW7jgIJcclxuICAgIGNvbnN0IG1ldGhvZCA9IGV2ZW50Lmh0dHAucmVxdWVzdC5tZXRob2QudG9VcHBlckNhc2UoKTtcclxuICAgIGlmICgobWV0aG9kID09PSAnR0VUJyB8fCBtZXRob2QgPT09ICdIRUFEJykgJiYgU3RyaW5nKGV2ZW50Lmh0dHAucGF0aC5zdHJpbmcpLnN0YXJ0c1dpdGgoJy9leHRlbnNpb25zLycpICYmIGlzTG9jYWxFbGVjdHJvbkhvc3QoZXZlbnQuaHR0cC5yZXF1ZXN0LmhlYWRlcnMuZ2V0KCdIb3N0JykpKSByZXR1cm47XHJcblxyXG4gICAgLy8g6Zeo56aB6ZKp5a2Q5aSx6LSl5b+F6aG75Lit5pat6K+35rGC77yb6L+Z5LiqIHBheWxvYWQg5rKh5pyJIGNvbnRleHTvvIzlj6rog73nlKggZmFpbCgpIOmAoOWksei0peWvueixoeWGjei/m+Wksei0pemAmumBk1xyXG4gICAgcmV0dXJuIHlpZWxkKiBFZmZlY3QuZmFpbChmYWlsKCdSRVFVRVNUX1RJTUVPVVQnLCB7IG1lc3NhZ2U6ICfplJ/mlqTmi7cnLCB0aW1lb3V0OiAtMSB9KSk7XHJcbiAgfSk7XHJcbn07XHJcbiIsIi8qKlxuICog54mI5pys5qCh6aqM5Y+q5Y+R55Sf5ZyoIGVtYmVkIOeahCBhaS1oYXJuZXNzIOaooeWdl++8muWug+aKiuivt+axguS/oeWwgemHjOeahCB2ZXJzaW9uIOS4juWGheW1jCBTS0lMTCDmlofmoaPnmoRcbiAqIOeJiOacrOavlOi+g++8jOS9juS6juaXtuWbniBTS0lMTF9PVVREQVRFRO+8iFBJTkcg5LiOIFNLSUxMX1JFQUQg6LGB5YWN77yJ44CCRWxlY3Ryb24g5Y+q6YCP5LygIHZlcnNpb27jgIJcbiAqL1xuXG4vKipcbiAqIOWNleadoeivt+axguS7juWFpemYn+WIsCBlbWJlZCDlm57kvKDnu5PmnpznmoTml7bpmZDjgILotoXov4fljbPlm54gVElNRU9VVCDlk43lupTlubblh7rpmJ/vvJtcbiAqIOiwg+eUqOaWueemu+W8gOWvvOiHtOeahOivt+axguWkseaViOeUsemAmumBk+WFs+mXrea4heeQhu+8jOS4jeS8muaLluWIsOi2heaXtuOAglxuICovXG5leHBvcnQgY29uc3QgQUlfSEFSTkVTU19SRVFVRVNUX1RJTUVPVVRfTVMgPSA2MF8wMDA7XG5cbi8qKlxuICog6ZmE5Lu25LiK5Lyg55qE5pe26ZmQ44CCXG4gKlxuICog5paH5Lu25oyJ54mH6K+75Y+W44CB6YCQ54mH5YaZIENPU++8jOWkp+aWh+S7tu+8iOWHoOeZviBNQiDotbfvvInlnKjmma7pgJrkuIrooYzluKblrr3kuIvov5zotoUgNjAg56eS77ybXG4gKiDlj6rlr7nov5nkuIDnsbvliqjkvZzmlL7lrr3vvIzlhbblroPor7fmsYLku43nlKjnn63otoXml7bvvIzpgb/lhY3kuIDkuKrmhaLmk43kvZzmiormiYDmnInosIPnlKjnmoTlpLHotKXmhJ/nn6Xmi5bmhaLjgIJcbiAqL1xuZXhwb3J0IGNvbnN0IEFJX0hBUk5FU1NfVVBMT0FEX1RJTUVPVVRfTVMgPSAzMCAqIDYwICogMTAwMDtcblxuZXhwb3J0IGNvbnN0IEFJX0hBUk5FU1NfUElQRV9OQU1FX1BSRUZJWCA9ICdyYWJiaXgtYWktaGFybmVzcyc7XG5cbi8qKlxuICog5Yqo5L2c5ZCN77yI6K+35rGC55qEIHR5cGXvvInkuIDlvovkvb/nlKjlpKflhpnlrZfmr40gKyDkuIvliJLnur/jgIJcbiAqIFBJTkcg55SxIEVsZWN0cm9uIOS4u+i/m+eoi+ebtOaOpeW6lOetlO+8jOeUqOS6juWcqCBlbWJlZCDmnKrlsLHnu6rml7bpqozor4HpgJrpgZPjgIJcbiAqIFNLSUxMX1JFQUQg6L+U5Zue5a6i5oi356uv5YaF5bWM55qEIFNLSUxMIOaWh+aho++8jOS+myBpbml0IC8gdXBkYXRlIOWRveS7pOWGmeWFpeacrOWcsOOAglxuICovXG5leHBvcnQgY29uc3QgQUlfSEFSTkVTU19UWVBFX1BJTkcgPSAnUElORyc7XG5cbmV4cG9ydCBjb25zdCBBSV9IQVJORVNTX1RZUEVfU0tJTExfUkVBRCA9ICdTS0lMTF9SRUFEJztcblxuLyoqIOWUr+S4gOaMiea0u+WKqOS9nOWMuuWIhui2heaXtueahOWKqOS9nO+8mumZhOS7tuS4iuS8oOmcgOimgeaVtOauteS8oOi+k+aXtumXtCAqL1xuZXhwb3J0IGNvbnN0IEFJX0hBUk5FU1NfVFlQRV9BVFRBQ0hNRU5UX1VQTE9BRCA9ICdBVFRBQ0hNRU5UX1VQTE9BRCc7XG5cclxuIiwiaW1wb3J0IG5ldCBmcm9tICdub2RlOm5ldCc7XG5pbXBvcnQgeyBjcmVhdGVIYXNoLCByYW5kb21VVUlEIH0gZnJvbSAnbm9kZTpjcnlwdG8nO1xuaW1wb3J0IHR5cGUgeyBNaWxraW9Xb3JsZCB9IGZyb20gJ21pbGtpbyc7XG5pbXBvcnQgdHlwZSB7IGdlbmVyYXRlZCB9IGZyb20gJy4uLy4uLy4uLy5taWxraW8vaW5kZXgudHMnO1xuaW1wb3J0IHsgQUlfSEFSTkVTU19QSVBFX05BTUVfUFJFRklYLCBBSV9IQVJORVNTX1JFUVVFU1RfVElNRU9VVF9NUywgQUlfSEFSTkVTU19UWVBFX0FUVEFDSE1FTlRfVVBMT0FELCBBSV9IQVJORVNTX1RZUEVfUElORywgQUlfSEFSTkVTU19VUExPQURfVElNRU9VVF9NUyB9IGZyb20gJy4uLy4uL21vZHVsZXMvYWktaGFybmVzcy8kZGF0YS9wcm90b2NvbC5kYXRhLnRzJztcbmltcG9ydCB7IHVzZUFpSGFybmVzc1N0YXRlLCB0eXBlIEFpSGFybmVzc0NoYW5uZWwgfSBmcm9tICcuLi8uLi9tb2R1bGVzL2FpLWhhcm5lc3MvJHN0YXRlcy9xdWV1ZS5zdGF0ZS50cyc7XG5pbXBvcnQgdHlwZSB7IEhhcm5lc3NFcnJvckNvZGUsIEhhcm5lc3NGYWlsdXJlUmVzcG9uc2UsIEhhcm5lc3NTdWNjZXNzUmVzcG9uc2UgfSBmcm9tICcuLi8uLi9tb2R1bGVzL2FpLWhhcm5lc3MvJHR5cGVzL2FpLWhhcm5lc3MudHlwZXMudHMnO1xuXG4vKipcbiAqIEFJIGhhcm5lc3Mg6YCa6YGT55qE5Li76L+b56iL5L6n5a6e546w77yaXG4gKiAtIOW4uOmpu+WRveWQjeeuoemBk++8jOS+m+WQjue7rSAtLWFpLWhhcm5lc3Mg6LCD55So5oqK6K+35rGC6L2s5Y+R6L+b5p2l77ybXG4gKiAtIOacrOasoei/m+eoi+iHqui6q+W4piAtLWFpLWhhcm5lc3Mg5pe277yM5YWl5Y+j5bey6K+75Yiw55qEIHN0ZGluIOihjOmAmui/hyBnbG9iYWxUaGlzIOahpeaOpei/m+adpe+8m1xuICogLSDor7fmsYLnu5/kuIDlhaXpmJ/vvIznlLEgZW1iZWQg6K6i6ZiFIC9haS1oYXJuZXNzL3dhdGNoLnN0cmVhbS50cyDlj5botbDvvIznu5Pmnpznu48gL2FpLWhhcm5lc3MvcmVzcG9uZCDlhpnlm57ljp/pgJrpgZPjgIJcbiAqXG4gKiDlk43lupTkv6HlsIHkuI4gbWlsa2lvIOS4gOiHtO+8muaIkOWKn+WPquW4piBkYXRh77yM5aSx6LSl5Y+q5bim5aSn5YaZIGNvZGUg5LiOIHJlamVjdO+8m1xuICogdHlwZSDkuI4gdmVyc2lvbiDljp/moLflm57mmL7or7fmsYLvvIxpZCDkuI4gdGltZXN0YW1wIOeUsSBFbGVjdHJvbiDnlJ/miJDjgIJcbiAqIFNLSUxMIOeJiOacrOagoemqjOeUsSBlbWJlZCDotJ/otKPvvIzkuLvov5vnqIvlj6rmioogdmVyc2lvbiDpgI/kvKDnu5kgZW1iZWTjgIJcbiAqL1xuZXhwb3J0IGNvbnN0IGxvYWRBaUhhcm5lc3MgPSBhc3luYyAoX3dvcmxkOiBNaWxraW9Xb3JsZDx0eXBlb2YgZ2VuZXJhdGVkPikgPT4ge1xuICBjb25zdCBzdGF0ZSA9IHVzZUFpSGFybmVzc1N0YXRlKCk7XG5cbiAgY29uc3QgcmVzcG9uZFN1Y2Nlc3MgPSAoY2hhbm5lbDogQWlIYXJuZXNzQ2hhbm5lbCwgdmVyc2lvbjogbnVtYmVyIHwgdW5kZWZpbmVkLCBpZDogc3RyaW5nLCB0eXBlOiBzdHJpbmcsIGRhdGE6IGFueSkgPT4ge1xuICAgIGNvbnN0IHJlc3BvbnNlOiBIYXJuZXNzU3VjY2Vzc1Jlc3BvbnNlID0ge1xuICAgICAgdmVyc2lvbixcbiAgICAgIGlkLFxuICAgICAgdHlwZSxcbiAgICAgIHN1Y2Nlc3M6IHRydWUsXG4gICAgICBkYXRhLFxuICAgICAgdGltZXN0YW1wOiBEYXRlLm5vdygpLFxuICAgIH07XG4gICAgY2hhbm5lbC53cml0ZShgJHtKU09OLnN0cmluZ2lmeShyZXNwb25zZSl9XFxuYCk7XG4gIH07XG5cbiAgY29uc3QgcmVzcG9uZEZhaWx1cmUgPSAoY2hhbm5lbDogQWlIYXJuZXNzQ2hhbm5lbCwgdmVyc2lvbjogbnVtYmVyIHwgdW5kZWZpbmVkLCBpZDogc3RyaW5nLCB0eXBlOiBzdHJpbmcsIGNvZGU6IEhhcm5lc3NFcnJvckNvZGUsIHJlamVjdD86IGFueSkgPT4ge1xuICAgIGNvbnN0IHJlc3BvbnNlOiBIYXJuZXNzRmFpbHVyZVJlc3BvbnNlID0ge1xuICAgICAgdmVyc2lvbixcbiAgICAgIGlkLFxuICAgICAgdHlwZSxcbiAgICAgIHN1Y2Nlc3M6IGZhbHNlLFxuICAgICAgY29kZSxcbiAgICAgIHJlamVjdCxcbiAgICAgIHRpbWVzdGFtcDogRGF0ZS5ub3coKSxcbiAgICB9O1xuICAgIGNoYW5uZWwud3JpdGUoYCR7SlNPTi5zdHJpbmdpZnkocmVzcG9uc2UpfVxcbmApO1xuICB9O1xuXG4gIGNvbnN0IGhhbmRsZUxpbmUgPSAobGluZTogc3RyaW5nLCBjaGFubmVsOiBBaUhhcm5lc3NDaGFubmVsKSA9PiB7XG4gICAgLy8gaWQg5LiO5pe26Ze05oiz5LiA5b6L55SxIEVsZWN0cm9uIOeUn+aIkO+8jOiwg+eUqOaWueS8oOWFpeeahOWQjOWQjeWtl+auteiiq+W/veeVpVxuICAgIGNvbnN0IGlkID0gcmFuZG9tVVVJRCgpO1xuXG4gICAgbGV0IHBhcnNlZDogYW55O1xuICAgIHRyeSB7XG4gICAgICBwYXJzZWQgPSBKU09OLnBhcnNlKGxpbmUpO1xuICAgIH0gY2F0Y2gge1xuICAgICAgLy8g6L+eIHR5cGUg5LiOIHZlcnNpb24g6YO95peg5rOV6Kej5p6Q5pe25rKh5pyJ5Y+v5Zue5pi+55qE5YaF5a65XG4gICAgICByZXNwb25kRmFpbHVyZShjaGFubmVsLCB1bmRlZmluZWQsIGlkLCAnJywgJ0JBRF9SRVFVRVNUJywgeyBtZXNzYWdlOiAnTGluZSBpcyBub3QgdmFsaWQgSlNPTicgfSk7XG4gICAgICByZXR1cm47XG4gICAgfVxuXG4gICAgY29uc3QgdmVyc2lvbiA9IHR5cGVvZiBwYXJzZWQ/LnZlcnNpb24gPT09ICdudW1iZXInID8gcGFyc2VkLnZlcnNpb24gOiB1bmRlZmluZWQ7XG5cbiAgICBpZiAodHlwZW9mIHBhcnNlZCAhPT0gJ29iamVjdCcgfHwgcGFyc2VkID09PSBudWxsIHx8IHR5cGVvZiBwYXJzZWQudHlwZSAhPT0gJ3N0cmluZycgfHwgcGFyc2VkLnR5cGUubGVuZ3RoID09PSAwKSB7XG4gICAgICByZXNwb25kRmFpbHVyZShjaGFubmVsLCB2ZXJzaW9uLCBpZCwgJycsICdCQURfUkVRVUVTVCcsIHsgbWVzc2FnZTogJ0VudmVsb3BlIHJlcXVpcmVzIGEgbm9uLWVtcHR5IHN0cmluZyB0eXBlJyB9KTtcbiAgICAgIHJldHVybjtcbiAgICB9XG5cbiAgICAvLyBQSU5HIOeUseS4u+i/m+eoi+ebtOaOpeW6lOetlO+8mmVtYmVkIOacquWwsee7quaXtuS5n+iDvemqjOivgemAmumBk+aYr+WQpuaJk+mAmlxuICAgIGlmIChwYXJzZWQudHlwZSA9PT0gQUlfSEFSTkVTU19UWVBFX1BJTkcpIHtcbiAgICAgIHJlc3BvbmRTdWNjZXNzKGNoYW5uZWwsIHZlcnNpb24sIGlkLCBwYXJzZWQudHlwZSwgeyBwb25nOiB0cnVlIH0pO1xuICAgICAgcmV0dXJuO1xuICAgIH1cblxuICAgIGNvbnN0IHJlcXVlc3QgPSB7XG4gICAgICBpZCxcbiAgICAgIHZlcnNpb24sXG4gICAgICB0eXBlOiBwYXJzZWQudHlwZSxcbiAgICAgIHBheWxvYWQ6IHBhcnNlZC5wYXlsb2FkLFxuICAgICAgdGltZXN0YW1wOiBEYXRlLm5vdygpLFxuICAgIH07XG5cbiAgICBjb25zdCB0aW1lb3V0TXMgPSByZXF1ZXN0LnR5cGUgPT09IEFJX0hBUk5FU1NfVFlQRV9BVFRBQ0hNRU5UX1VQTE9BRCA/IEFJX0hBUk5FU1NfVVBMT0FEX1RJTUVPVVRfTVMgOiBBSV9IQVJORVNTX1JFUVVFU1RfVElNRU9VVF9NUztcbiAgICBjb25zdCB0aW1lciA9IHNldFRpbWVvdXQoKCkgPT4ge1xuICAgICAgY29uc3QgcmVjb3JkID0gc3RhdGUucmVxdWVzdHMuZ2V0KGlkKTtcbiAgICAgIGlmICghcmVjb3JkKSByZXR1cm47XG4gICAgICBzdGF0ZS5yZXF1ZXN0cy5kZWxldGUoaWQpO1xuICAgICAgcmVzcG9uZEZhaWx1cmUocmVjb3JkLmNoYW5uZWwsIHJlY29yZC5yZXF1ZXN0LnZlcnNpb24sIGlkLCByZWNvcmQucmVxdWVzdC50eXBlLCAnVElNRU9VVCcsIHsgbWVzc2FnZTogYE5vIHJlc3VsdCB3aXRoaW4gJHt0aW1lb3V0TXN9bXNgIH0pO1xuICAgICAgLy8g6LaF5pe25Y+q6K6p5pys5qyh6LCD55So5aSx6LSl77ya55WM6Z2i5L6n5Y2z5L2/55yf55qE5Y2h5L2P77yM5Lmf5LiN6K+l55Sx5LiA5qyhIEFJIOiwg+eUqOe7iOatouaVtOS4quWuouaIt+err++8jFxuICAgICAgLy8g55So5oi35Y+v5Lul57un57ut5L2/55So5bm26Ieq6KGM6YeN5ZCv77yM6YG/5YWN5LiA5Liq5oWi6K+35rGC5oqK5q2j5Zyo57yW6L6R55qE5YaF5a655LiA6LW35bim6LWwXG4gICAgfSwgdGltZW91dE1zKTtcblxuICAgIGNvbnN0IHJlY29yZCA9IHsgcmVxdWVzdCwgY2hhbm5lbCwgZGVsaXZlcmVkOiBmYWxzZSwgdGltZXIgfTtcbiAgICBzdGF0ZS5yZXF1ZXN0cy5zZXQoaWQsIHJlY29yZCk7XG5cbiAgICBpZiAoc3RhdGUuZGVsaXZlcikge1xuICAgICAgcmVjb3JkLmRlbGl2ZXJlZCA9IHRydWU7XG4gICAgICBzdGF0ZS5kZWxpdmVyKHJlcXVlc3QpO1xuICAgIH1cbiAgfTtcblxuICBjb25zdCB1c2VyRGF0YUhhc2ggPSBjcmVhdGVIYXNoKCdzaGExJykudXBkYXRlKGVsZWN0cm9uLmFwcC5nZXRQYXRoKCd1c2VyRGF0YScpKS5kaWdlc3QoJ2hleCcpLnNsaWNlKDAsIDE2KTtcbiAgY29uc3QgcGlwZU5hbWUgPSBgXFxcXFxcXFwuXFxcXHBpcGVcXFxcJHtBSV9IQVJORVNTX1BJUEVfTkFNRV9QUkVGSVh9LSR7dXNlckRhdGFIYXNofWA7XG5cbiAgY29uc3Qgc2VydmVyID0gbmV0LmNyZWF0ZVNlcnZlcigoc29ja2V0KSA9PiB7XG4gICAgc29ja2V0LnNldEVuY29kaW5nKCd1dGY4Jyk7XG4gICAgY29uc3QgY2hhbm5lbDogQWlIYXJuZXNzQ2hhbm5lbCA9IHtcbiAgICAgIHdyaXRlOiAobGluZSkgPT4ge1xuICAgICAgICBpZiAoc29ja2V0LmRlc3Ryb3llZCkgcmV0dXJuO1xuICAgICAgICB0cnkge1xuICAgICAgICAgIHNvY2tldC53cml0ZShsaW5lKTtcbiAgICAgICAgfSBjYXRjaCB7XG4gICAgICAgICAgLy8g5YaZ5aSx6LSl6K+05piO6L+e5o6l5bey57uP5LiN5Y+v55So77yM6K+35rGC55qE5riF55CG57uf5LiA5Lqk57uZ5LiL6Z2i55qEIGNsb3NlIOWkhOeQhlxuICAgICAgICB9XG4gICAgICB9LFxuICAgIH07XG4gICAgbGV0IGJ1ZmZlciA9ICcnO1xuICAgIHNvY2tldC5vbignZGF0YScsIChjaHVuazogc3RyaW5nKSA9PiB7XG4gICAgICBidWZmZXIgKz0gY2h1bms7XG4gICAgICBsZXQgaW5kZXggPSBidWZmZXIuaW5kZXhPZignXFxuJyk7XG4gICAgICB3aGlsZSAoaW5kZXggPj0gMCkge1xuICAgICAgICBjb25zdCB0ZXh0ID0gYnVmZmVyLnNsaWNlKDAsIGluZGV4KS5yZXBsYWNlKC9cXHIkLywgJycpO1xuICAgICAgICBidWZmZXIgPSBidWZmZXIuc2xpY2UoaW5kZXggKyAxKTtcbiAgICAgICAgaWYgKHRleHQubGVuZ3RoID4gMCkgaGFuZGxlTGluZSh0ZXh0LCBjaGFubmVsKTtcbiAgICAgICAgaW5kZXggPSBidWZmZXIuaW5kZXhPZignXFxuJyk7XG4gICAgICB9XG4gICAgfSk7XG4gICAgc29ja2V0Lm9uKCdlcnJvcicsICgpID0+IHt9KTtcbiAgICAvLyDosIPnlKjmlrnkuK3pgJTnprvlvIDvvIjooqvkuK3mlq3jgIHotoXml7bmnYDmjonjgIHnrqHpgZPlhbPpl63vvInlkI7vvIzov5nkuKrpgJrpgZPkuIrnmoTor7fmsYLlt7Lnu4/msqHmnInkurrmjqXmlLbnu5PmnpzjgIJcbiAgICAvLyDnq4vliLvlh7rpmJ/vvIzlkKbliJnlroPku6zkvJrljaDnnYDpmJ/liJfnm7TliLDotoXml7bvvIzov5jlj6/og73nibXov57lkIzkuIDmrKHosIPnlKjph4znmoTlhbblroPor7fmsYJcbiAgICBzb2NrZXQub24oJ2Nsb3NlJywgKCkgPT4ge1xuICAgICAgZm9yIChjb25zdCBbaWQsIHJlY29yZF0gb2Ygc3RhdGUucmVxdWVzdHMpIHtcbiAgICAgICAgaWYgKHJlY29yZC5jaGFubmVsICE9PSBjaGFubmVsKSBjb250aW51ZTtcbiAgICAgICAgY2xlYXJUaW1lb3V0KHJlY29yZC50aW1lcik7XG4gICAgICAgIHN0YXRlLnJlcXVlc3RzLmRlbGV0ZShpZCk7XG4gICAgICB9XG4gICAgfSk7XG4gIH0pO1xuXG4gIHNlcnZlci5vbignZXJyb3InLCAoZXJyb3IpID0+IHtcbiAgICBjb25zb2xlLmVycm9yKCdbYWktaGFybmVzc10g5ZG95ZCN566h6YGT55uR5ZCs5aSx6LSlJywgZXJyb3IpO1xuICB9KTtcbiAgc2VydmVyLmxpc3RlbihwaXBlTmFtZSk7XG5cbiAgY29uc3QgYnJpZGdlID0gZ2xvYmFsVGhpcy5fX2FpSGFybmVzc0JyaWRnZTtcbiAgaWYgKGJyaWRnZSkge1xuICAgIGNvbnN0IGNoYW5uZWw6IEFpSGFybmVzc0NoYW5uZWwgPSB7IHdyaXRlOiAobGluZSkgPT4gYnJpZGdlLndyaXRlTGluZShsaW5lKSB9O1xuICAgIGJyaWRnZS5zZXREaXNwYXRjaCgobGluZSkgPT4gaGFuZGxlTGluZShsaW5lLCBjaGFubmVsKSk7XG4gIH1cbn07XG5cclxuIiwiaW1wb3J0ICcuL2FwcC91dGlscy9lbGVjdHJvbi50cyc7XG5pbXBvcnQgeyBkaXJuYW1lIH0gZnJvbSAncGF0aCc7XG5pbXBvcnQgeyBmaWxlVVJMVG9QYXRoIH0gZnJvbSAndXJsJztcbmltcG9ydCB7IGNyZWF0ZVdvcmxkLCB0eXBlIE1pbGtpb0luaXQgfSBmcm9tICdtaWxraW8nO1xuaW1wb3J0IHsgY29uZmlnU2NoZW1hIH0gZnJvbSAnLi8ubWlsa2lvL2NvbmZpZy1zY2hlbWEudHMnO1xuaW1wb3J0IHsgZ2VuZXJhdGVkIH0gZnJvbSAnLi8ubWlsa2lvL2luZGV4LnRzJztcbmltcG9ydCB7IGNyZWF0ZUVsZWN0cm9uQXBwIH0gZnJvbSAnLi9hcHAvdXRpbHMvZWxlY3Ryb24udHMnO1xuaW1wb3J0IHsgbG9hZEVsZWN0cm9uVG9rZW4gfSBmcm9tICcuL2FwcC9ib290c3RyYXAvZWxlY3Ryb24tdG9rZW4vaW5kZXgudHMnO1xuaW1wb3J0IHsgbG9hZEFpSGFybmVzcyB9IGZyb20gJy4vYXBwL2Jvb3RzdHJhcC9haS1oYXJuZXNzL2luZGV4LnRzJztcblxuLy8g6LWE5rqQ5qC555uu5b2V5Y+q5Y+W5YWl5Y+j5paH5Lu25omA5Zyo55uu5b2V44CC5omT5YyF5Zmo5Lya5oqK5Lia5Yqh5qih5Z2X5ouG6L+bIGFzc2V0cy8g5a2Q55uu5b2V77yMXG4vLyDoi6XnlLHov5nkupvmqKHlnZfnlKggaW1wb3J0Lm1ldGEudXJsIOiHquihjOWumuS9je+8jOi3r+W+hOS8muiQveWIsCBhc3NldHMvIOS4i++8jFxuLy8g5a+86Ie0IHRyYXkucG5n44CBZmF2aWNvbi5wbmfjgIE3emEuZXhlIOetiei1hOa6kOWFqOmDqOaJvuS4jeWIsFxuZ2xvYmFsVGhpcy5hcHBSb290UGF0aCA9IGRpcm5hbWUoZmlsZVVSTFRvUGF0aChpbXBvcnQubWV0YS51cmwpKTtcblxuZXhwb3J0IGFzeW5jIGZ1bmN0aW9uIGNyZWF0ZShvcHRpb25zOiBNaWxraW9Jbml0KSB7XG4gIGF3YWl0IGNyZWF0ZUVsZWN0cm9uQXBwKCk7XG4gIGNvbnN0IHdvcmxkID0gYXdhaXQgY3JlYXRlV29ybGQoZ2VuZXJhdGVkLCBjb25maWdTY2hlbWEsIHtcbiAgICAuLi5vcHRpb25zLFxuICAgIHBvcnQ6IGdsb2JhbFRoaXMuZWxlY3Ryb25Qb3J0ID8/IDkwMDYsXG4gICAgYm9vdHN0cmFwczogW2xvYWRFbGVjdHJvblRva2VuLCBsb2FkQWlIYXJuZXNzXSxcbiAgICBodHRwOiB7XG4gICAgICAvLyBtaWxraW8gMS4zLjcyIOm7mOiupCBib2R5TGltaXQg5Y+q5pyJIDEwS0LvvIzljp8gMS4zLjcxIOS4uiAxME1C77yb5pi+5byP5oGi5aSNIDEwTULvvIxcbiAgICAgIC8vIOmBv+WFjSBsb2NhbC1maWxlL3dyaXRlLWZpbGUg562J5aSnIGNvbnRlbnQg6K+35rGC55u05o6lIDQxM1xuICAgICAgYm9keUxpbWl0OiAxMCAqIDEwMjQgKiAxMDI0LFxuICAgICAgY29yczoge1xuICAgICAgICBjb3JzQWxsb3dDcmVkZW50aWFsczogdHJ1ZSxcbiAgICAgICAgY29yc0FsbG93TWV0aG9kczogWydPUFRJT05TJywgJ0dFVCcsICdQT1NUJ10sXG4gICAgICAgIGNvcnNBbGxvd0hlYWRlcnM6IFsnQ29udGVudC1UeXBlJywgJ0F1dGhvcml6YXRpb24nLCAnTWlsa2lvLVRpbWVzdGFtcCcsICdNaWxraW8tQ2xpZW50LVZlcnNpb24nLCAnWC1FbGVjdHJvbi1Ub2tlbiddLFxuICAgICAgICBjb3JzQWxsb3dPcmlnaW46IFsnaHR0cHM6Ly9rZWNyZWFtLmNuJywgJ2h0dHBzOi8va2VjcmVhbS5saW5rJywgJ2h0dHBzOi8vYXBwLmtlY3JlYW0uY24nLCAnaHR0cHM6Ly9hcHAua2VjcmVhbS5saW5rJywgJ2h0dHA6Ly9sb2NhbGhvc3Q6OTAwMyddLFxuICAgICAgICBjb3JzTWF4QWdlOiA3MjAwLFxuICAgICAgfSxcbiAgICB9LFxuICB9KTtcblxuICByZXR1cm4gd29ybGQ7XG59XG5cclxuIiwiLyoqXHJcbiAqIOaWrei/nuivreS5ieOAglxyXG4gKlxyXG4gKiDlvZLlj6PliLDov5nph4znmoTljp/lm6DvvJrlm5vkuKogSFRUUCDlhaXlj6PlkITlhpnkuIDku73mlq3ov57liKTlrprvvIzjgIzpgILphY3lmajku47msqHmioogcmVxdWVzdC5zaWduYWxcclxuICog5o6l5Yiw5Lya6K+d44CN6L+Z57G76Zeu6aKY5Y+N5aSN5Ye6546w44CC6L+Z6YeM5a6a5LmJ5LiA5aWX5aWR57qm77yM5Lik5Liq5pa55ZCR77yaXHJcbiAqXHJcbiAqIC0g6K+35rGC5L6n77ya5pat6L+eIOKGkiBgcmVxdWVzdC5zaWduYWxgIGFib3J077yM5bm25pC65bimIHJlYXNvbu+8iOWMuuWIhui/nuaOpemUmeivr+S4jui/nuaOpeaPkOWJjeWFs+mXre+8ie+8m1xyXG4gKiAtIOWTjeW6lOS+p++8muaWrei/niDihpIgY2FuY2VsIOWTjeW6lOS9kyByZWFkZXLvvIzorqnmoYbmnrbnmoQgYFJlYWRhYmxlU3RyZWFtYCDmlLbliLAgY2FuY2VsIOWbnuiwg+OAglxyXG4gKlxyXG4gKiDkuJrliqHmja7mraTliKTmlq3or6Xph43or5XvvIjnvZHnu5zmlYXpmpzvvInov5jmmK/or6XmlLblt6XvvIjlr7nnq6/kuLvliqjnprvlvIDvvInjgIJcclxuICovXHJcblxyXG4vKiog5pat6L+e55qE5Lik57G75Y6f5Zug77ya6L+e5o6l5pWF6Zqc5LiO5a+556uv5o+Q5YmN5YWz6Zet44CCICovXHJcbmV4cG9ydCB0eXBlIERpc2Nvbm5lY3RLaW5kID0gXCJjb25uZWN0aW9uLWVycm9yXCIgfCBcImNvbm5lY3Rpb24tY2xvc2VkXCI7XHJcblxyXG4vKipcclxuICogYWJvcnQgcmVhc29uIOeahOi9veS9k+OAglxyXG4gKlxyXG4gKiDlv4XpobvmmK8gRXJyb3Ig6ICM5LiN5piv6KO45a2X56ym5Liy77ya5Lia5Yqh6KaB6IO95LuOIHJlYXNvbiDph4zor7vlh7rjgIzmmK/nvZHnu5zmlYXpmpzov5jmmK/nlKjmiLfkuLvliqjnprvlvIDjgI3vvIxcclxuICog5a2X56ym5Liy5rKh5pyJ5Zyw5pa55pS+6L+Z5Liq5Yik5o2u44CCXHJcbiAqL1xyXG5leHBvcnQgY2xhc3MgRGlzY29ubmVjdEVycm9yIGV4dGVuZHMgRXJyb3Ige1xyXG4gICAgLyoqIOaWrei/nuexu+WIq++8mmNvbm5lY3Rpb24tZXJyb3Ig5piv6L+e5o6l5pWF6Zqc77yMY29ubmVjdGlvbi1jbG9zZWQg5piv5a+556uv5o+Q5YmN56a75byA44CCICovXHJcbiAgICByZWFkb25seSBraW5kOiBEaXNjb25uZWN0S2luZDtcclxuXHJcbiAgICBjb25zdHJ1Y3RvcihraW5kOiBEaXNjb25uZWN0S2luZCwgbWVzc2FnZTogc3RyaW5nLCBjYXVzZT86IHVua25vd24pIHtcclxuICAgICAgICBzdXBlcihtZXNzYWdlLCBjYXVzZSA9PT0gdW5kZWZpbmVkID8gdW5kZWZpbmVkIDogeyBjYXVzZSB9KTtcclxuICAgICAgICB0aGlzLm5hbWUgPSBcIkRpc2Nvbm5lY3RFcnJvclwiO1xyXG4gICAgICAgIHRoaXMua2luZCA9IGtpbmQ7XHJcbiAgICB9XHJcbn1cclxuXHJcbmV4cG9ydCB0eXBlIERpc2Nvbm5lY3RDb250cm9sbGVyID0ge1xyXG4gICAgLyoqIOaYr+WQpuW3sue7j+aWrei/nuOAgiAqL1xyXG4gICAgcmVhZG9ubHkgYWJvcnRlZDogYm9vbGVhbjtcclxuICAgIC8qKiDmlq3ov57ljp/lm6DvvJvmnKrmlq3ov57ml7bkuLogdW5kZWZpbmVk44CCICovXHJcbiAgICByZWFkb25seSByZWFzb246IHVua25vd247XHJcbiAgICAvKipcclxuICAgICAqIOWPliBzaWduYWzjgIJcclxuICAgICAqXHJcbiAgICAgKiDmg7DmgKfliJvlu7rvvJrmlq3ov57lj6/og73ml6nkuo7kuJrliqHlj5Ygc2lnbmFs77yIc2lnbmFsIOWPquWcqOiiq+ivu+aXtuaJjeeJqeWMlu+8ie+8jFxyXG4gICAgICog5q2k5pe25b+F6aG756uL5Yi75Lul6K6w5b2V55qEIHJlYXNvbiDooaUgYWJvcnTvvIzlkKbliJnkuJrliqHkvJrkuIDnm7TnrYnkuIDkuKrkuI3kvJrliLDmnaXnmoQgYWJvcnTjgIJcclxuICAgICAqL1xyXG4gICAgc2lnbmFsKCk6IEFib3J0U2lnbmFsO1xyXG4gICAgLyoqIOiusOW9leaWrei/nu+8m+W5guetie+8jOesrOS4gOasoeeahCByZWFzb24g55Sf5pWI44CCICovXHJcbiAgICBhYm9ydChraW5kOiBEaXNjb25uZWN0S2luZCwgbWVzc2FnZTogc3RyaW5nLCBjYXVzZT86IHVua25vd24pOiB2b2lkO1xyXG59O1xyXG5cclxuY29uc3Qga0NvbnRyb2xsZXIgPSBTeW1ib2woXCJtaWxraW8uZGlzY29ubmVjdC5jb250cm9sbGVyXCIpO1xyXG5jb25zdCBrUmVhc29uID0gU3ltYm9sKFwibWlsa2lvLmRpc2Nvbm5lY3QucmVhc29uXCIpO1xyXG5jb25zdCBrQWJvcnRlZCA9IFN5bWJvbChcIm1pbGtpby5kaXNjb25uZWN0LmFib3J0ZWRcIik7XHJcblxyXG4vKipcclxuICog5o6n5Yi25Zmo5Y6f5Z6L77ya5pa55rOV5YWx5Lqr5Zyo5Y6f5Z6L5LiK77yM5a6e5L6L5Y+q6ZyAIE9iamVjdC5jcmVhdGXvvIzkuI3lv4Xmr4/or7fmsYLliJvlu7pcclxuICog5a+56LGh5a2X6Z2i6YeP44CB5Lik5LiqIGdldHRlciDkuI7lh6DkuKrpl63ljIXjgIJcclxuICovXHJcbmNvbnN0IGRpc2Nvbm5lY3RQcm90b3R5cGUgPSB7XHJcbiAgICBnZXQgYWJvcnRlZCgpOiBib29sZWFuIHtcclxuICAgICAgICByZXR1cm4gKHRoaXMgYXMgYW55KVtrQWJvcnRlZF0gPT09IHRydWU7XHJcbiAgICB9LFxyXG4gICAgZ2V0IHJlYXNvbigpOiB1bmtub3duIHtcclxuICAgICAgICByZXR1cm4gKHRoaXMgYXMgYW55KVtrUmVhc29uXTtcclxuICAgIH0sXHJcbiAgICBzaWduYWwodGhpczogYW55KTogQWJvcnRTaWduYWwge1xyXG4gICAgICAgIGxldCBjb250cm9sbGVyID0gdGhpc1trQ29udHJvbGxlcl0gYXMgQWJvcnRDb250cm9sbGVyIHwgdW5kZWZpbmVkO1xyXG4gICAgICAgIGlmIChjb250cm9sbGVyID09PSB1bmRlZmluZWQpIHtcclxuICAgICAgICAgICAgY29udHJvbGxlciA9IG5ldyBBYm9ydENvbnRyb2xsZXIoKTtcclxuICAgICAgICAgICAgdGhpc1trQ29udHJvbGxlcl0gPSBjb250cm9sbGVyO1xyXG4gICAgICAgICAgICAvLyDooaUgYWJvcnTvvJrmlq3ov57lt7Llj5HnlJ/kvYYgc2lnbmFsIOi/mOayoeiiq+WPlueUqFxyXG4gICAgICAgICAgICBpZiAodGhpc1trQWJvcnRlZF0gPT09IHRydWUpIGNvbnRyb2xsZXIuYWJvcnQodGhpc1trUmVhc29uXSk7XHJcbiAgICAgICAgfVxyXG4gICAgICAgIHJldHVybiBjb250cm9sbGVyLnNpZ25hbDtcclxuICAgIH0sXHJcbiAgICBhYm9ydCh0aGlzOiBhbnksIGtpbmQ6IERpc2Nvbm5lY3RLaW5kLCBtZXNzYWdlOiBzdHJpbmcsIGNhdXNlPzogdW5rbm93bik6IHZvaWQge1xyXG4gICAgICAgIGlmICh0aGlzW2tBYm9ydGVkXSA9PT0gdHJ1ZSkgcmV0dXJuO1xyXG4gICAgICAgIHRoaXNba0Fib3J0ZWRdID0gdHJ1ZTtcclxuICAgICAgICBjb25zdCByZWFzb24gPSBuZXcgRGlzY29ubmVjdEVycm9yKGtpbmQsIG1lc3NhZ2UsIGNhdXNlKTtcclxuICAgICAgICB0aGlzW2tSZWFzb25dID0gcmVhc29uO1xyXG4gICAgICAgICh0aGlzW2tDb250cm9sbGVyXSBhcyBBYm9ydENvbnRyb2xsZXIgfCB1bmRlZmluZWQpPy5hYm9ydChyZWFzb24pO1xyXG4gICAgfSxcclxufTtcclxuXHJcbmV4cG9ydCBmdW5jdGlvbiBjcmVhdGVEaXNjb25uZWN0Q29udHJvbGxlcigpOiBEaXNjb25uZWN0Q29udHJvbGxlciB7XHJcbiAgICByZXR1cm4gT2JqZWN0LmNyZWF0ZShkaXNjb25uZWN0UHJvdG90eXBlKSBhcyBEaXNjb25uZWN0Q29udHJvbGxlcjtcclxufVxyXG4iLCIvKipcclxuICog6L276YePIFJlcXVlc3Qg5pu/6Lqr44CCXHJcbiAqXHJcbiAqIOS4uuS7gOS5iOimgeacieWug++8muWOn+eUnyBgUmVxdWVzdGAg5p6E6YCg57qmIDUuMTQyIM68c++8iOWFtuS4rSBgbmV3IEhlYWRlcnMoKWAg57qmIDAuOTM2IM68c++8ie+8jFxyXG4gKiDogIzot6/nlLHmn6Xmib7lkb3kuK3ot6/lvoTnuqYgMC4wNDcgzrxz4oCU4oCU5p6E6YCgIFJlcXVlc3Qg5piv6L+Z5p2h6ZO+6Lev5LiK55yf5q2j55qE5aSn5aS077yMXHJcbiAqIOe6puS4uui3r+eUseafpeaJvueahOS4gOeZvuWAjeOAguabv+i6q+aKiui/meeslOW8gOmUgOaOqOi/n+WIsOWxnuaAp+ecn+ato+iiq+iuv+mXruaXtuOAglxyXG4gKlxyXG4gKiDor63kuYnmnaXmupDmmK/ljp/lnovpk77vvJpgcmVxdWVzdFByb3RvdHlwZWAg55qE5Y6f5Z6L5pivIGBSZXF1ZXN0LnByb3RvdHlwZWDvvIxcclxuICog5a6e5L6L55SxIGBPYmplY3QuY3JlYXRlKHJlcXVlc3RQcm90b3R5cGUpYCDpgKDlh7rvvIzmiYDku6UgYGluc3RhbmNlb2YgUmVxdWVzdGAg5oiQ56uL77yMXHJcbiAqIOayoeiiq+acrOaooeWdl+aOpeeuoeeahOaIkOWRmOS7jei1sOWOn+eUn+WunueOsO+8m+iiq+aOpeeuoeeahOaIkOWRmOWcqOabv+i6q+S4iuaDsOaAp+eJqeWMluOAglxyXG4gKlxyXG4gKiDov5nkuIDlsYLliLvmhI/kuI3kvp3otZYgbm9kZToq77ya6L6557yY6L+Q6KGM5pe277yIRWRnZU9uZe+8ieS5n+eUqOWug+aKiuW5s+WPsOivt+axguWvuem9kOWIsOWQjOS4gOS7veWlkee6puOAglxyXG4gKi9cclxuXHJcbi8qKiDmoYbmnrblsYLmtojotLnnmoTpooTnva7lrZfmrrXvvJrpgILphY3lmajlhpnjgIHmoYbmnrbor7vvvIzmoYbmnrblm6DmraTkuI3lv4Xlho3op6PmnpDkuIDpgY3jgIIgKi9cclxuZXhwb3J0IHR5cGUgTWlsa2lvUmVxdWVzdFByZXNldCA9IHtcclxuICAgIC8qKiDlt7Lop6PmnpDnmoTot6/lvoTvvIzpgb/lhY3moYbmnrblhoXlho3lgZrkuIDmrKEgVVJMIOino+aekCAqL1xyXG4gICAgX19wYXRobmFtZT86IHN0cmluZztcclxuICAgIC8qKiDlt7LliIfliIbnmoTot6/lvoTmrrXmlbDnu4QgKi9cclxuICAgIF9fcGF0aEFycmF5PzogQXJyYXk8c3RyaW5nPjtcclxuICAgIC8qKiDpooTor7sgYm9keSDmlofmnKzvvIzkvpvpmZDpop3lv6vmo4DkuI4gaGFuZGxlciDlpI3nlKggKi9cclxuICAgIF9fYm9keVRleHQ/OiBzdHJpbmc7XHJcbiAgICAvKiog6aKE6Kej5p6Q55qEIE9yaWdpbu+8jOS+myBDT1JTIOS9v+eUqCAqL1xyXG4gICAgX19vcmlnaW4/OiBzdHJpbmcgfCBudWxsO1xyXG4gICAgLyoqXHJcbiAgICAgKiDmjInlkI3or7vljZXkuKror7fmsYLlpLTvvIjkuI3nianljJbmoIflh4YgSGVhZGVyc++8ieOAglxyXG4gICAgICpcclxuICAgICAqIOahhuaetueDrei3r+W+hOWPqueUqOW+l+WIsCBjb250ZW50LXR5cGUgLyBhY2NlcHQgLyBjb250ZW50LWxlbmd0aCAvIG9yaWdpbiDov5nlh6DkuKrlpLTvvIxcclxuICAgICAqIOS4uuS4gOS4quWktOaehOW7uuaVtOWllyBIZWFkZXJzIOS8muaKiui9u+mHj+abv+i6q+eahOW7tui/n+aUtuebiuWFqOmDqOWQg+aOieOAglxyXG4gICAgICovXHJcbiAgICBfX2hlYWRlclZhbHVlPzogKG5hbWU6IHN0cmluZykgPT4gc3RyaW5nIHwgdW5kZWZpbmVkO1xyXG59O1xyXG5cclxuZXhwb3J0IHR5cGUgTWlsa2lvUmVxdWVzdCA9IFJlcXVlc3QgJiBNaWxraW9SZXF1ZXN0UHJlc2V0O1xyXG5cclxuLyoqIGJvZHkg6LaF6ZmQ5pe25oqb5Ye677ya6ZmQ6aKd5Zyo6K+75Y+W5pe255Sf5pWI77yM5LiN5oqK5Yik5pat5o6o57uZ5qGG5p625bGC44CCICovXHJcbmV4cG9ydCBjbGFzcyBSZXF1ZXN0VG9vTGFyZ2VFcnJvciBleHRlbmRzIEVycm9yIHtcclxuICAgIC8qKiDkuI7moYbmnrblpLHotKXnoIHlkIzlkI3vvIzkvr/kuo7kuJrliqHnu5/kuIDlpITnkIbjgIIgKi9cclxuICAgIHJlYWRvbmx5IGNvZGUgPSBcIlJFUVVFU1RfVE9PX0xBUkdFXCI7XHJcbiAgICAvKiog55Sf5pWI55qE6ZmQ6aKd77yI5a2X6IqC77yJ44CCICovXHJcbiAgICByZWFkb25seSBtYXhCb2R5U2l6ZTogbnVtYmVyO1xyXG5cclxuICAgIGNvbnN0cnVjdG9yKG1heEJvZHlTaXplOiBudW1iZXIpIHtcclxuICAgICAgICBzdXBlcihcIlJlcXVlc3QgYm9keSBleGNlZWRzIHRoZSBsaW1pdCBvZiBcIiArIG1heEJvZHlTaXplICsgXCIgYnl0ZXMuXCIpO1xyXG4gICAgICAgIHRoaXMubmFtZSA9IFwiUmVxdWVzdFRvb0xhcmdlRXJyb3JcIjtcclxuICAgICAgICB0aGlzLm1heEJvZHlTaXplID0gbWF4Qm9keVNpemU7XHJcbiAgICB9XHJcbn1cclxuXHJcbmNvbnN0IGtTdGF0ZSA9IFN5bWJvbChcIm1pbGtpby5yZXF1ZXN0LnN0YXRlXCIpO1xyXG5cclxuLyoqIOaDsOaApyBzaWduYWwg5p2l5rqQ77ya5Ye95pWw77yM5oiW6Ieq5bimIHNpZ25hbCgpIOeahOWvueixoe+8iOmAgumFjeWZqOebtOaOpeS8oOaWrei/nuaOp+WItuWZqO+8jOmBv+WFjeavj+ivt+axguWMheS4gOWxgumXreWMhe+8ieOAgiAqL1xyXG5leHBvcnQgdHlwZSBTaWduYWxTb3VyY2UgPSAoKCkgPT4gQWJvcnRTaWduYWwpIHwgeyBzaWduYWwoKTogQWJvcnRTaWduYWwgfTtcclxuXHJcbmNvbnN0IGRlZmF1bHRTaWduYWxTb3VyY2U6IFNpZ25hbFNvdXJjZSA9ICgpID0+IG5ldyBBYm9ydENvbnRyb2xsZXIoKS5zaWduYWw7XHJcblxyXG50eXBlIExpZ2h0d2VpZ2h0UmVxdWVzdFN0YXRlID0ge1xyXG4gICAgbWV0aG9kOiBzdHJpbmc7XHJcbiAgICB1cmw6IHN0cmluZztcclxuICAgIHJhd0hlYWRlcnM6IFJlY29yZDxzdHJpbmcsIHN0cmluZyB8IEFycmF5PHN0cmluZz4gfCB1bmRlZmluZWQ+O1xyXG4gICAgYm9keUJ5dGVzOiBVaW50OEFycmF5IHwgbnVsbDtcclxuICAgIC8qKiDpgILphY3lmajpooTor7vliLDnmoTmlofmnKzvvJvlt7Lnn6XljbPnu5nvvIznnIHkuIDmrKHop6PnoIEgKi9cclxuICAgIGJvZHlUZXh0OiBzdHJpbmcgfCB1bmRlZmluZWQ7XHJcbiAgICAvKiogYm9keSDpmZDpop3vvIjlrZfoioLvvIkgKi9cclxuICAgIGJvZHlMaW1pdDogbnVtYmVyO1xyXG4gICAgLyoqIOaDsOaApyBzaWduYWzvvJrmlq3ov57lt7Llj5HnlJ/ml7bnq4vljbPku6XorrDlvZXnmoQgcmVhc29uIOihpSBhYm9ydCAqL1xyXG4gICAgc2lnbmFsU291cmNlOiBTaWduYWxTb3VyY2U7XHJcbiAgICAvKiog5Y6f5aeL5aS055qE6ZSu5piv5ZCm5bey5L+d6K+B5bCP5YaZ77yITm9kZSDnmoQgcmVxLmhlYWRlcnPvvInvvJrmnKrlkb3kuK3ml7bkuI3pgJDplK7lgZrlpKflsI/lhpnljLnphY0gKi9cclxuICAgIGxvd2VyY2FzZUhlYWRlcnM6IGJvb2xlYW47XHJcbiAgICBoZWFkZXJzQ2FjaGU6IEhlYWRlcnMgfCB1bmRlZmluZWQ7XHJcbiAgICBib2R5U3RyZWFtQ2FjaGU6IFJlYWRhYmxlU3RyZWFtPFVpbnQ4QXJyYXk+IHwgdW5kZWZpbmVkO1xyXG4gICAgYm9keVVzZWQ6IGJvb2xlYW47XHJcbn07XHJcblxyXG5jb25zdCBzdGF0ZU9mID0gKHNlbGY6IHVua25vd24pOiBMaWdodHdlaWdodFJlcXVlc3RTdGF0ZSA9PiAoc2VsZiBhcyB7IFtrU3RhdGVdOiBMaWdodHdlaWdodFJlcXVlc3RTdGF0ZSB9KVtrU3RhdGVdO1xyXG5cclxuLyoqIG5vZGUg55qE5Y6f5aeL6K+35rGC5aS0IOKGkiDmoIflh4YgSGVhZGVyc+OAguWkmuWAvOWktO+8iHNldC1jb29raWUg562J77yJ6YCQ5p2hIGFwcGVuZOOAgiAqL1xyXG5jb25zdCBidWlsZEhlYWRlcnMgPSAocmF3SGVhZGVyczogUmVjb3JkPHN0cmluZywgc3RyaW5nIHwgQXJyYXk8c3RyaW5nPiB8IHVuZGVmaW5lZD4pOiBIZWFkZXJzID0+IHtcclxuICAgIGNvbnN0IGhlYWRlcnMgPSBuZXcgSGVhZGVycygpO1xyXG4gICAgZm9yIChjb25zdCBrZXkgb2YgT2JqZWN0LmtleXMocmF3SGVhZGVycykpIHtcclxuICAgICAgICBjb25zdCB2YWx1ZSA9IHJhd0hlYWRlcnNba2V5XTtcclxuICAgICAgICBpZiAodmFsdWUgPT09IHVuZGVmaW5lZCkgY29udGludWU7XHJcbiAgICAgICAgaWYgKEFycmF5LmlzQXJyYXkodmFsdWUpKSB7XHJcbiAgICAgICAgICAgIGZvciAoY29uc3QgaXRlbSBvZiB2YWx1ZSkgaGVhZGVycy5hcHBlbmQoa2V5LCBpdGVtKTtcclxuICAgICAgICB9IGVsc2Uge1xyXG4gICAgICAgICAgICBoZWFkZXJzLnNldChrZXksIHZhbHVlKTtcclxuICAgICAgICB9XHJcbiAgICB9XHJcbiAgICByZXR1cm4gaGVhZGVycztcclxufTtcclxuXHJcbi8qKiDot6/lvoQg4oaSIOi3r+W+hOauteOAguaguei3r+W+hOaYr+epuuaVsOe7hO+8jOS4jeaYryBbXCJcIl3jgIIgKi9cclxuZXhwb3J0IGNvbnN0IHNwbGl0UGF0aCA9IChwYXRobmFtZTogc3RyaW5nKTogQXJyYXk8c3RyaW5nPiA9PiAocGF0aG5hbWUubGVuZ3RoID4gMSA/IHBhdGhuYW1lLnN1YnN0cmluZygxKS5zcGxpdChcIi9cIikgOiBbXSk7XHJcblxyXG4vKipcclxuICogYm9keSDotoXpmZDml7bnu5nlh7rplJnor6/jgIJcclxuICpcclxuICog6L+U5Zue6ZSZ6K+v6ICM5LiN5piv55u05o6l5oqb77ya6K+7IGJvZHkg55qE5aSx6LSl5piv5byC5q2l5aSx6LSl77yI5LiO5Y6f55Sf6K+t5LmJ5LiA6Ie077yJ77yMXHJcbiAqIOiwg+eUqOaWuSBhd2FpdCDkuIDmrKHlsLHog73mi7/liLDvvIzkuI3lv4XljLrliIblkIzmraXmipvlh7rkuI4gUHJvbWlzZSDmi5Lnu53kuKTnp43lvaLmgIHjgIJcclxuICovXHJcbmNvbnN0IGJvZHlTaXplRXJyb3IgPSAoc3RhdGU6IExpZ2h0d2VpZ2h0UmVxdWVzdFN0YXRlKTogRXJyb3IgfCB1bmRlZmluZWQgPT4ge1xyXG4gICAgaWYgKHN0YXRlLmJvZHlCeXRlcyAhPT0gbnVsbCAmJiBzdGF0ZS5ib2R5Qnl0ZXMuYnl0ZUxlbmd0aCA+IHN0YXRlLmJvZHlMaW1pdCkge1xyXG4gICAgICAgIHJldHVybiBuZXcgUmVxdWVzdFRvb0xhcmdlRXJyb3Ioc3RhdGUuYm9keUxpbWl0KTtcclxuICAgIH1cclxuICAgIHJldHVybiB1bmRlZmluZWQ7XHJcbn07XHJcblxyXG5jb25zdCBtYXJrQm9keVVzZWQgPSAoc3RhdGU6IExpZ2h0d2VpZ2h0UmVxdWVzdFN0YXRlKTogdm9pZCA9PiB7XHJcbiAgICBzdGF0ZS5ib2R5VXNlZCA9IHRydWU7XHJcbn07XHJcblxyXG4vKipcclxuICogYm9keSDotbAgZGlyZWN0LXJlYWQg5b+r6Lev5b6E77ya55u05o6l57uZ5Ye66aKE6K+75Yiw55qE5a2X6IqC77yMXHJcbiAqIOS4jee7j+i/hyBSZXNwb25zZSAvIEJsb2Ig55qE5ou36LSd77yM5Lmf5LiN5Li65a6D5paw5bu65LiA5Liq5rWB5byP6K+35rGC44CCXHJcbiAqL1xyXG5jb25zdCBjcmVhdGVCb2R5U3RyZWFtID0gKHN0YXRlOiBMaWdodHdlaWdodFJlcXVlc3RTdGF0ZSk6IFJlYWRhYmxlU3RyZWFtPFVpbnQ4QXJyYXk+ID0+IHtcclxuICAgIGNvbnN0IGJ5dGVzID0gc3RhdGUuYm9keUJ5dGVzID8/IG5ldyBVaW50OEFycmF5KDApO1xyXG4gICAgcmV0dXJuIG5ldyBSZWFkYWJsZVN0cmVhbTxVaW50OEFycmF5Pih7XHJcbiAgICAgICAgc3RhcnQoY29udHJvbGxlcikge1xyXG4gICAgICAgICAgICBpZiAoYnl0ZXMuYnl0ZUxlbmd0aCA+IHN0YXRlLmJvZHlMaW1pdCkge1xyXG4gICAgICAgICAgICAgICAgY29udHJvbGxlci5lcnJvcihuZXcgUmVxdWVzdFRvb0xhcmdlRXJyb3Ioc3RhdGUuYm9keUxpbWl0KSk7XHJcbiAgICAgICAgICAgICAgICByZXR1cm47XHJcbiAgICAgICAgICAgIH1cclxuICAgICAgICAgICAgaWYgKGJ5dGVzLmJ5dGVMZW5ndGggPiAwKSBjb250cm9sbGVyLmVucXVldWUoYnl0ZXMpO1xyXG4gICAgICAgICAgICBjb250cm9sbGVyLmNsb3NlKCk7XHJcbiAgICAgICAgfSxcclxuICAgIH0pO1xyXG59O1xyXG5cclxuY29uc3QgZGVjb2RlVGV4dCA9IGFzeW5jIChieXRlczogVWludDhBcnJheSk6IFByb21pc2U8c3RyaW5nPiA9PiBuZXcgVGV4dERlY29kZXIoKS5kZWNvZGUoYnl0ZXMpO1xyXG5cclxuLyoqXHJcbiAqIOabv+i6q+eahOWOn+Wei+OAglxyXG4gKlxyXG4gKiDljp/nlJ8gUmVxdWVzdCDnmoTlj6ror7vmiJDlkZjkvp3otZblhoXpg6jmp73kvY3vvIzohLHnprvljp/nlJ/lrp7kvovosIPnlKjkvJrmipsgVHlwZUVycm9y77ybXHJcbiAqIOi/memHjOmAkOS4quaOpeeuoe+8muiiq+aOpeeuoeeahOi1sOaDsOaAp+eJqeWMlu+8jOayoeaOpeeuoeeahOe7meWHuuS4juWOn+eUn+m7mOiupOWAvOS4gOiHtOeahOivu+aVsOOAglxyXG4gKi9cclxuZXhwb3J0IGNvbnN0IHJlcXVlc3RQcm90b3R5cGUgPSBPYmplY3QuY3JlYXRlKFJlcXVlc3QucHJvdG90eXBlKSBhcyBSZXF1ZXN0O1xyXG5cclxuT2JqZWN0LmRlZmluZVByb3BlcnRpZXMocmVxdWVzdFByb3RvdHlwZSwge1xyXG4gICAgbWV0aG9kOiB7XHJcbiAgICAgICAgZ2V0KHRoaXM6IGFueSkge1xyXG4gICAgICAgICAgICByZXR1cm4gc3RhdGVPZih0aGlzKS5tZXRob2Q7XHJcbiAgICAgICAgfSxcclxuICAgIH0sXHJcbiAgICB1cmw6IHtcclxuICAgICAgICBnZXQodGhpczogYW55KSB7XHJcbiAgICAgICAgICAgIHJldHVybiBzdGF0ZU9mKHRoaXMpLnVybDtcclxuICAgICAgICB9LFxyXG4gICAgfSxcclxuICAgIGhlYWRlcnM6IHtcclxuICAgICAgICBnZXQodGhpczogYW55KSB7XHJcbiAgICAgICAgICAgIGNvbnN0IHN0YXRlID0gc3RhdGVPZih0aGlzKTtcclxuICAgICAgICAgICAgaWYgKHN0YXRlLmhlYWRlcnNDYWNoZSA9PT0gdW5kZWZpbmVkKSBzdGF0ZS5oZWFkZXJzQ2FjaGUgPSBidWlsZEhlYWRlcnMoc3RhdGUucmF3SGVhZGVycyk7XHJcbiAgICAgICAgICAgIHJldHVybiBzdGF0ZS5oZWFkZXJzQ2FjaGU7XHJcbiAgICAgICAgfSxcclxuICAgIH0sXHJcbiAgICBib2R5OiB7XHJcbiAgICAgICAgZ2V0KHRoaXM6IGFueSkge1xyXG4gICAgICAgICAgICBjb25zdCBzdGF0ZSA9IHN0YXRlT2YodGhpcyk7XHJcbiAgICAgICAgICAgIGlmIChzdGF0ZS5ib2R5Qnl0ZXMgPT09IG51bGwpIHJldHVybiBudWxsO1xyXG4gICAgICAgICAgICBpZiAoc3RhdGUuYm9keVN0cmVhbUNhY2hlID09PSB1bmRlZmluZWQpIHtcclxuICAgICAgICAgICAgICAgIHN0YXRlLmJvZHlTdHJlYW1DYWNoZSA9IGNyZWF0ZUJvZHlTdHJlYW0oc3RhdGUpO1xyXG4gICAgICAgICAgICAgICAgLy8g5pu/6Lqr5piv44CM5LiA5qyh5oCn44CN55qE77ya5a2X6IqC5Zyo5rWB5Yib5bu65pe25bCx5bey57uP5Lqk57uZ5a6D5LqG77yMXHJcbiAgICAgICAgICAgICAgICAvLyDmiYDku6XmtYHkuIDooqvlj5botbDlsLHnrpcgYm9keSDooqvnlKjov4fvvIjljp/nlJ/opoHnrYnnnJ/mraPor7vmtYHmiY3nva7kvY3vvInjgIJcclxuICAgICAgICAgICAgICAgIC8vIOS7o+S7t+aYr+WPlui/hyBib2R5IOS5i+WQjuS4jeiDveWGjSBjbG9uZeKAlOKAlOWugeWPr+aKpemUme+8jOS5n+S4jeimgemdmem7mOWFseS6q+W3sua2iOi0ueeahCBib2R544CCXHJcbiAgICAgICAgICAgICAgICBtYXJrQm9keVVzZWQoc3RhdGUpO1xyXG4gICAgICAgICAgICB9XHJcbiAgICAgICAgICAgIHJldHVybiBzdGF0ZS5ib2R5U3RyZWFtQ2FjaGU7XHJcbiAgICAgICAgfSxcclxuICAgIH0sXHJcbiAgICBib2R5VXNlZDoge1xyXG4gICAgICAgIGdldCh0aGlzOiBhbnkpIHtcclxuICAgICAgICAgICAgcmV0dXJuIHN0YXRlT2YodGhpcykuYm9keVVzZWQ7XHJcbiAgICAgICAgfSxcclxuICAgIH0sXHJcbiAgICBzaWduYWw6IHtcclxuICAgICAgICBnZXQodGhpczogYW55KSB7XHJcbiAgICAgICAgICAgIGNvbnN0IHNvdXJjZSA9IHN0YXRlT2YodGhpcykuc2lnbmFsU291cmNlO1xyXG4gICAgICAgICAgICByZXR1cm4gdHlwZW9mIHNvdXJjZSA9PT0gXCJmdW5jdGlvblwiID8gc291cmNlKCkgOiBzb3VyY2Uuc2lnbmFsKCk7XHJcbiAgICAgICAgfSxcclxuICAgIH0sXHJcbiAgICAvLyDljZXlpLTnm7Tor7vvvJrlt7LnianljJbov4fmoIflh4YgSGVhZGVycyDlsLHnm7TmjqXmn6XlroPvvJvlkKbliJnor7sgbm9kZSDnmoTljp/lp4vlpLTvvIjplK7lt7LlsI/lhpnvvInvvIxcclxuICAgIC8vIOWPquWcqOmBh+WIsOmdnuWwj+WGmemUruaXtumAgOWbnuWkp+Wwj+WGmeaXoOWFs+WMuemFjeOAguaVsOe7hOWAvOaMiSBIZWFkZXJzIOivreS5ieeUqCBcIiwgXCIg5ou85o6l44CCXHJcbiAgICBfX2hlYWRlclZhbHVlOiB7XHJcbiAgICAgICAgdmFsdWUodGhpczogYW55LCBuYW1lOiBzdHJpbmcpOiBzdHJpbmcgfCB1bmRlZmluZWQge1xyXG4gICAgICAgICAgICBjb25zdCBzdGF0ZSA9IHN0YXRlT2YodGhpcyk7XHJcbiAgICAgICAgICAgIGlmIChzdGF0ZS5oZWFkZXJzQ2FjaGUgIT09IHVuZGVmaW5lZCkgcmV0dXJuIHN0YXRlLmhlYWRlcnNDYWNoZS5nZXQobmFtZSkgPz8gdW5kZWZpbmVkO1xyXG4gICAgICAgICAgICBjb25zdCByYXcgPSBzdGF0ZS5yYXdIZWFkZXJzO1xyXG4gICAgICAgICAgICBjb25zdCBkaXJlY3QgPSByYXdbbmFtZV07XHJcbiAgICAgICAgICAgIGlmIChkaXJlY3QgIT09IHVuZGVmaW5lZCkgcmV0dXJuIEFycmF5LmlzQXJyYXkoZGlyZWN0KSA/IGRpcmVjdC5qb2luKFwiLCBcIikgOiBkaXJlY3Q7XHJcbiAgICAgICAgICAgIC8vIE5vZGUg55qEIHJlcS5oZWFkZXJzIOmUruS/neivgeWwj+WGme+8jOacquWRveS4reWNs+WPr+i/lOWbnu+8jOecgeWOu+mAkOmUriB0b0xvd2VyQ2FzZSDmr5TovoNcclxuICAgICAgICAgICAgaWYgKHN0YXRlLmxvd2VyY2FzZUhlYWRlcnMpIHJldHVybiB1bmRlZmluZWQ7XHJcbiAgICAgICAgICAgIGZvciAoY29uc3Qga2V5IG9mIE9iamVjdC5rZXlzKHJhdykpIHtcclxuICAgICAgICAgICAgICAgIGlmIChrZXkudG9Mb3dlckNhc2UoKSAhPT0gbmFtZSkgY29udGludWU7XHJcbiAgICAgICAgICAgICAgICBjb25zdCB2YWx1ZSA9IHJhd1trZXldO1xyXG4gICAgICAgICAgICAgICAgaWYgKHZhbHVlID09PSB1bmRlZmluZWQpIHJldHVybiB1bmRlZmluZWQ7XHJcbiAgICAgICAgICAgICAgICByZXR1cm4gQXJyYXkuaXNBcnJheSh2YWx1ZSkgPyB2YWx1ZS5qb2luKFwiLCBcIikgOiB2YWx1ZTtcclxuICAgICAgICAgICAgfVxyXG4gICAgICAgICAgICByZXR1cm4gdW5kZWZpbmVkO1xyXG4gICAgICAgIH0sXHJcbiAgICB9LFxyXG4gICAgY2xvbmU6IHtcclxuICAgICAgICB2YWx1ZSh0aGlzOiBhbnkpIHtcclxuICAgICAgICAgICAgY29uc3Qgc3RhdGUgPSBzdGF0ZU9mKHRoaXMpO1xyXG4gICAgICAgICAgICBpZiAoc3RhdGUuYm9keVVzZWQpIHRocm93IG5ldyBUeXBlRXJyb3IoXCJDYW5ub3QgY2xvbmUgYSBSZXF1ZXN0IHRoYXQgaGFzIGFscmVhZHkgYmVlbiB1c2VkLlwiKTtcclxuICAgICAgICAgICAgcmV0dXJuIGluc3RhbnRpYXRlKHtcclxuICAgICAgICAgICAgICAgIC4uLnN0YXRlLFxyXG4gICAgICAgICAgICAgICAgaGVhZGVyc0NhY2hlOiB1bmRlZmluZWQsXHJcbiAgICAgICAgICAgICAgICBib2R5U3RyZWFtQ2FjaGU6IHVuZGVmaW5lZCxcclxuICAgICAgICAgICAgICAgIGJvZHlVc2VkOiBmYWxzZSxcclxuICAgICAgICAgICAgfSk7XHJcbiAgICAgICAgfSxcclxuICAgIH0sXHJcbiAgICB0ZXh0OiB7XHJcbiAgICAgICAgdmFsdWUodGhpczogYW55KSB7XHJcbiAgICAgICAgICAgIGNvbnN0IHN0YXRlID0gc3RhdGVPZih0aGlzKTtcclxuICAgICAgICAgICAgY29uc3QgZXJyb3IgPSBib2R5U2l6ZUVycm9yKHN0YXRlKTtcclxuICAgICAgICAgICAgaWYgKGVycm9yICE9PSB1bmRlZmluZWQpIHJldHVybiBQcm9taXNlLnJlamVjdChlcnJvcik7XHJcbiAgICAgICAgICAgIG1hcmtCb2R5VXNlZChzdGF0ZSk7XHJcbiAgICAgICAgICAgIGlmIChzdGF0ZS5ib2R5VGV4dCAhPT0gdW5kZWZpbmVkKSByZXR1cm4gUHJvbWlzZS5yZXNvbHZlKHN0YXRlLmJvZHlUZXh0KTtcclxuICAgICAgICAgICAgcmV0dXJuIGRlY29kZVRleHQoc3RhdGUuYm9keUJ5dGVzID8/IG5ldyBVaW50OEFycmF5KDApKTtcclxuICAgICAgICB9LFxyXG4gICAgfSxcclxuICAgIGpzb246IHtcclxuICAgICAgICB2YWx1ZSh0aGlzOiBhbnkpIHtcclxuICAgICAgICAgICAgcmV0dXJuIHRoaXMudGV4dCgpLnRoZW4oKHRleHQ6IHN0cmluZykgPT4gSlNPTi5wYXJzZSh0ZXh0KSk7XHJcbiAgICAgICAgfSxcclxuICAgIH0sXHJcbiAgICBhcnJheUJ1ZmZlcjoge1xyXG4gICAgICAgIHZhbHVlKHRoaXM6IGFueSkge1xyXG4gICAgICAgICAgICBjb25zdCBzdGF0ZSA9IHN0YXRlT2YodGhpcyk7XHJcbiAgICAgICAgICAgIGNvbnN0IGVycm9yID0gYm9keVNpemVFcnJvcihzdGF0ZSk7XHJcbiAgICAgICAgICAgIGlmIChlcnJvciAhPT0gdW5kZWZpbmVkKSByZXR1cm4gUHJvbWlzZS5yZWplY3QoZXJyb3IpO1xyXG4gICAgICAgICAgICBtYXJrQm9keVVzZWQoc3RhdGUpO1xyXG4gICAgICAgICAgICBjb25zdCBieXRlcyA9IHN0YXRlLmJvZHlCeXRlcyA/PyBuZXcgVWludDhBcnJheSgwKTtcclxuICAgICAgICAgICAgcmV0dXJuIFByb21pc2UucmVzb2x2ZShieXRlcy5idWZmZXIuc2xpY2UoYnl0ZXMuYnl0ZU9mZnNldCwgYnl0ZXMuYnl0ZU9mZnNldCArIGJ5dGVzLmJ5dGVMZW5ndGgpIGFzIEFycmF5QnVmZmVyKTtcclxuICAgICAgICB9LFxyXG4gICAgfSxcclxuICAgIGJ5dGVzOiB7XHJcbiAgICAgICAgdmFsdWUodGhpczogYW55KSB7XHJcbiAgICAgICAgICAgIGNvbnN0IHN0YXRlID0gc3RhdGVPZih0aGlzKTtcclxuICAgICAgICAgICAgY29uc3QgZXJyb3IgPSBib2R5U2l6ZUVycm9yKHN0YXRlKTtcclxuICAgICAgICAgICAgaWYgKGVycm9yICE9PSB1bmRlZmluZWQpIHJldHVybiBQcm9taXNlLnJlamVjdChlcnJvcik7XHJcbiAgICAgICAgICAgIG1hcmtCb2R5VXNlZChzdGF0ZSk7XHJcbiAgICAgICAgICAgIHJldHVybiBQcm9taXNlLnJlc29sdmUoc3RhdGUuYm9keUJ5dGVzID8/IG5ldyBVaW50OEFycmF5KDApKTtcclxuICAgICAgICB9LFxyXG4gICAgfSxcclxuICAgIGJsb2I6IHtcclxuICAgICAgICB2YWx1ZSh0aGlzOiBhbnkpIHtcclxuICAgICAgICAgICAgY29uc3Qgc3RhdGUgPSBzdGF0ZU9mKHRoaXMpO1xyXG4gICAgICAgICAgICBjb25zdCBlcnJvciA9IGJvZHlTaXplRXJyb3Ioc3RhdGUpO1xyXG4gICAgICAgICAgICBpZiAoZXJyb3IgIT09IHVuZGVmaW5lZCkgcmV0dXJuIFByb21pc2UucmVqZWN0KGVycm9yKTtcclxuICAgICAgICAgICAgbWFya0JvZHlVc2VkKHN0YXRlKTtcclxuICAgICAgICAgICAgY29uc3QgdHlwZSA9IHRoaXMuaGVhZGVycy5nZXQoXCJjb250ZW50LXR5cGVcIikgPz8gXCJcIjtcclxuICAgICAgICAgICAgcmV0dXJuIFByb21pc2UucmVzb2x2ZShuZXcgQmxvYihbKHN0YXRlLmJvZHlCeXRlcyA/PyBuZXcgVWludDhBcnJheSgwKSkuc2xpY2UoKV0sIHsgdHlwZSB9KSk7XHJcbiAgICAgICAgfSxcclxuICAgIH0sXHJcbiAgICBmb3JtRGF0YToge1xyXG4gICAgICAgIHZhbHVlKHRoaXM6IGFueSkge1xyXG4gICAgICAgICAgICBjb25zdCBzdGF0ZSA9IHN0YXRlT2YodGhpcyk7XHJcbiAgICAgICAgICAgIGNvbnN0IGVycm9yID0gYm9keVNpemVFcnJvcihzdGF0ZSk7XHJcbiAgICAgICAgICAgIGlmIChlcnJvciAhPT0gdW5kZWZpbmVkKSByZXR1cm4gUHJvbWlzZS5yZWplY3QoZXJyb3IpO1xyXG4gICAgICAgICAgICBtYXJrQm9keVVzZWQoc3RhdGUpO1xyXG4gICAgICAgICAgICAvLyBtdWx0aXBhcnQg55qE6L6555WM5aSE55CG5LiN5YC85b6X5YaN5YaZ5LiA6YGN77yM5Lqk57uZ5Y6f55Sf5a6e546wXHJcbiAgICAgICAgICAgIGNvbnN0IHNpZ25hbFNvdXJjZSA9IHN0YXRlLnNpZ25hbFNvdXJjZTtcclxuICAgICAgICAgICAgY29uc3QgbmF0aXZlID0gbmV3IFJlcXVlc3Qoc3RhdGUudXJsLCB7XHJcbiAgICAgICAgICAgICAgICBtZXRob2Q6IHN0YXRlLm1ldGhvZCxcclxuICAgICAgICAgICAgICAgIGhlYWRlcnM6IHRoaXMuaGVhZGVycyxcclxuICAgICAgICAgICAgICAgIGJvZHk6IHN0YXRlLmJvZHlCeXRlcyA/PyB1bmRlZmluZWQsXHJcbiAgICAgICAgICAgICAgICBzaWduYWw6IHR5cGVvZiBzaWduYWxTb3VyY2UgPT09IFwiZnVuY3Rpb25cIiA/IHNpZ25hbFNvdXJjZSgpIDogc2lnbmFsU291cmNlLnNpZ25hbCgpLFxyXG4gICAgICAgICAgICB9IGFzIFJlcXVlc3RJbml0KTtcclxuICAgICAgICAgICAgcmV0dXJuIG5hdGl2ZS5mb3JtRGF0YSgpO1xyXG4gICAgICAgIH0sXHJcbiAgICB9LFxyXG4gICAgLy8g5Lul5LiL5oiQ5ZGY5Y6f55Sf5a6e546w5L6d6LWW5YaF6YOo5qe95L2N77yM6L+Z6YeM57uZ5Ye65LiO5Y6f55Sf6buY6K6k5YC85LiA6Ie055qE6K+75pWwXHJcbiAgICBjYWNoZTogeyBnZXQoKSB7IHJldHVybiBcImRlZmF1bHRcIjsgfSB9LFxyXG4gICAgY3JlZGVudGlhbHM6IHsgZ2V0KCkgeyByZXR1cm4gXCJzYW1lLW9yaWdpblwiOyB9IH0sXHJcbiAgICBkZXN0aW5hdGlvbjogeyBnZXQoKSB7IHJldHVybiBcIlwiOyB9IH0sXHJcbiAgICBkdXBsZXg6IHsgZ2V0KCkgeyByZXR1cm4gXCJoYWxmXCI7IH0gfSxcclxuICAgIGludGVncml0eTogeyBnZXQoKSB7IHJldHVybiBcIlwiOyB9IH0sXHJcbiAgICBrZWVwYWxpdmU6IHsgZ2V0KCkgeyByZXR1cm4gZmFsc2U7IH0gfSxcclxuICAgIG1vZGU6IHsgZ2V0KCkgeyByZXR1cm4gXCJjb3JzXCI7IH0gfSxcclxuICAgIHJlZGlyZWN0OiB7IGdldCgpIHsgcmV0dXJuIFwiZm9sbG93XCI7IH0gfSxcclxuICAgIHJlZmVycmVyOiB7IGdldCgpIHsgcmV0dXJuIFwiYWJvdXQ6Y2xpZW50XCI7IH0gfSxcclxuICAgIHJlZmVycmVyUG9saWN5OiB7IGdldCgpIHsgcmV0dXJuIFwiXCI7IH0gfSxcclxufSk7XHJcblxyXG5jb25zdCBpbnN0YW50aWF0ZSA9IChzdGF0ZTogTGlnaHR3ZWlnaHRSZXF1ZXN0U3RhdGUpOiBNaWxraW9SZXF1ZXN0ID0+IHtcclxuICAgIGNvbnN0IHJlcXVlc3QgPSBPYmplY3QuY3JlYXRlKHJlcXVlc3RQcm90b3R5cGUpIGFzIE1pbGtpb1JlcXVlc3Q7XHJcbiAgICAocmVxdWVzdCBhcyB1bmtub3duIGFzIHsgW2tTdGF0ZV06IExpZ2h0d2VpZ2h0UmVxdWVzdFN0YXRlIH0pW2tTdGF0ZV0gPSBzdGF0ZTtcclxuICAgIHJldHVybiByZXF1ZXN0O1xyXG59O1xyXG5cclxuZXhwb3J0IHR5cGUgTGlnaHR3ZWlnaHRSZXF1ZXN0T3B0aW9ucyA9IHtcclxuICAgIG1ldGhvZDogc3RyaW5nO1xyXG4gICAgdXJsOiBzdHJpbmc7XHJcbiAgICAvKiogbm9kZSDnmoTljp/lp4vor7fmsYLlpLTvvJvmg7DmgKfnianljJbmiJDmoIflh4YgSGVhZGVycyAqL1xyXG4gICAgcmF3SGVhZGVycz86IFJlY29yZDxzdHJpbmcsIHN0cmluZyB8IEFycmF5PHN0cmluZz4gfCB1bmRlZmluZWQ+O1xyXG4gICAgLyoqIOW3suivu+WIsOeahOivt+axguS9k+Wtl+iKgiAqL1xyXG4gICAgYm9keUJ5dGVzPzogVWludDhBcnJheSB8IG51bGw7XHJcbiAgICAvKiog5bey6K+75Yiw55qE6K+35rGC5L2T5paH5pys77yb57uZ5Ye65Y2z6KeG5Li644CM6YCC6YWN5Zmo5bey6aKE6K+744CNICovXHJcbiAgICBib2R5VGV4dD86IHN0cmluZztcclxuICAgIC8qKiBib2R5IOmZkOmine+8iOWtl+iKgu+8ie+8jOivu+WPluaXtuW8uuWItueUn+aViCAqL1xyXG4gICAgYm9keUxpbWl0PzogbnVtYmVyO1xyXG4gICAgLyoqIOaDsOaApyBzaWduYWwg5p2l5rqQ77ya5Ye95pWw5oiW5bimIHNpZ25hbCgpIOeahOWvueixoSAqL1xyXG4gICAgc2lnbmFsU291cmNlPzogU2lnbmFsU291cmNlO1xyXG4gICAgLyoqIOWOn+Wni+WktOmUruaYr+WQpuW3suS/neivgeWwj+WGme+8iE5vZGUg55qEIHJlcS5oZWFkZXJzIOS8oCB0cnVl77yJICovXHJcbiAgICBoZWFkZXJzQXJlTG93ZXJjYXNlPzogYm9vbGVhbjtcclxuICAgIC8qKiDpooTnva7lrZfmrrXvvJrot6/lvoQgKi9cclxuICAgIHBhdGhuYW1lPzogc3RyaW5nO1xyXG4gICAgLyoqIOmihOe9ruWtl+aute+8mui3r+W+hOautSAqL1xyXG4gICAgcGF0aEFycmF5PzogQXJyYXk8c3RyaW5nPjtcclxuICAgIC8qKiDpooTnva7lrZfmrrXvvJpPcmlnaW4gKi9cclxuICAgIG9yaWdpbj86IHN0cmluZyB8IG51bGw7XHJcbn07XHJcblxyXG5leHBvcnQgZnVuY3Rpb24gY3JlYXRlTGlnaHR3ZWlnaHRSZXF1ZXN0KG9wdGlvbnM6IExpZ2h0d2VpZ2h0UmVxdWVzdE9wdGlvbnMpOiBNaWxraW9SZXF1ZXN0IHtcclxuICAgIGNvbnN0IHN0YXRlOiBMaWdodHdlaWdodFJlcXVlc3RTdGF0ZSA9IHtcclxuICAgICAgICBtZXRob2Q6IG9wdGlvbnMubWV0aG9kLFxyXG4gICAgICAgIHVybDogb3B0aW9ucy51cmwsXHJcbiAgICAgICAgcmF3SGVhZGVyczogb3B0aW9ucy5yYXdIZWFkZXJzID8/IHt9LFxyXG4gICAgICAgIGJvZHlCeXRlczogb3B0aW9ucy5ib2R5Qnl0ZXMgPz8gbnVsbCxcclxuICAgICAgICBib2R5VGV4dDogb3B0aW9ucy5ib2R5VGV4dCxcclxuICAgICAgICBib2R5TGltaXQ6IG9wdGlvbnMuYm9keUxpbWl0ID8/IE51bWJlci5QT1NJVElWRV9JTkZJTklUWSxcclxuICAgICAgICBzaWduYWxTb3VyY2U6IG9wdGlvbnMuc2lnbmFsU291cmNlID8/IGRlZmF1bHRTaWduYWxTb3VyY2UsXHJcbiAgICAgICAgbG93ZXJjYXNlSGVhZGVyczogb3B0aW9ucy5oZWFkZXJzQXJlTG93ZXJjYXNlID09PSB0cnVlLFxyXG4gICAgICAgIGhlYWRlcnNDYWNoZTogdW5kZWZpbmVkLFxyXG4gICAgICAgIGJvZHlTdHJlYW1DYWNoZTogdW5kZWZpbmVkLFxyXG4gICAgICAgIGJvZHlVc2VkOiBmYWxzZSxcclxuICAgIH07XHJcbiAgICBjb25zdCByZXF1ZXN0ID0gaW5zdGFudGlhdGUoc3RhdGUpO1xyXG4gICAgY29uc3QgcGF0aG5hbWUgPSBvcHRpb25zLnBhdGhuYW1lID8/IG5ldyBVUkwob3B0aW9ucy51cmwpLnBhdGhuYW1lO1xyXG4gICAgcmVxdWVzdC5fX3BhdGhuYW1lID0gcGF0aG5hbWU7XHJcbiAgICByZXF1ZXN0Ll9fcGF0aEFycmF5ID0gb3B0aW9ucy5wYXRoQXJyYXkgPz8gc3BsaXRQYXRoKHBhdGhuYW1lKTtcclxuICAgIHJlcXVlc3QuX19ib2R5VGV4dCA9IG9wdGlvbnMuYm9keVRleHQ7XHJcbiAgICByZXF1ZXN0Ll9fb3JpZ2luID0gb3B0aW9ucy5vcmlnaW4gPz8gbnVsbDtcclxuICAgIHJldHVybiByZXF1ZXN0O1xyXG59XHJcblxyXG5leHBvcnQgdHlwZSBEZWNvcmF0ZVJlcXVlc3RPcHRpb25zID0ge1xyXG4gICAgcGF0aG5hbWU/OiBzdHJpbmc7XHJcbiAgICBwYXRoQXJyYXk/OiBBcnJheTxzdHJpbmc+O1xyXG4gICAgb3JpZ2luPzogc3RyaW5nIHwgbnVsbDtcclxuICAgIGJvZHlUZXh0Pzogc3RyaW5nO1xyXG59O1xyXG5cclxuLyoqXHJcbiAqIOe7meW5s+WPsOiHquW4pueahOWOn+eUnyBSZXF1ZXN0IOihpeS4iumihOe9ruWtl+auteOAglxyXG4gKlxyXG4gKiDovrnnvJjov5DooYzml7bvvIhFZGdlT25l77yJ5ou/5Yiw55qE5bCx5piv5Y6f55SfIFJlcXVlc3TvvIzlubPlj7DotJ/otKPljY/orq7pg6jliIbvvIxcclxuICog5L2G5a2X5q615b2i54q25b+F6aG75LiOIE5vZGUg6YCC6YWN5Zmo5LiA6Ie04oCU4oCU5qGG5p625Y+q6K6k6L+Z5LiA5Lu95aWR57qm44CCXHJcbiAqL1xyXG5leHBvcnQgZnVuY3Rpb24gZGVjb3JhdGVSZXF1ZXN0PFQgZXh0ZW5kcyBSZXF1ZXN0PihyZXF1ZXN0OiBULCBvcHRpb25zPzogRGVjb3JhdGVSZXF1ZXN0T3B0aW9ucyk6IFQgJiBNaWxraW9SZXF1ZXN0UHJlc2V0IHtcclxuICAgIGNvbnN0IHBhdGhuYW1lID0gb3B0aW9ucz8ucGF0aG5hbWUgPz8gbmV3IFVSTChyZXF1ZXN0LnVybCkucGF0aG5hbWU7XHJcbiAgICAocmVxdWVzdCBhcyBNaWxraW9SZXF1ZXN0KS5fX3BhdGhuYW1lID0gcGF0aG5hbWU7XHJcbiAgICAocmVxdWVzdCBhcyBNaWxraW9SZXF1ZXN0KS5fX3BhdGhBcnJheSA9IG9wdGlvbnM/LnBhdGhBcnJheSA/PyBzcGxpdFBhdGgocGF0aG5hbWUpO1xyXG4gICAgKHJlcXVlc3QgYXMgTWlsa2lvUmVxdWVzdCkuX19vcmlnaW4gPSBvcHRpb25zPy5vcmlnaW4gPz8gcmVxdWVzdC5oZWFkZXJzLmdldChcIm9yaWdpblwiKTtcclxuICAgIGlmIChvcHRpb25zPy5ib2R5VGV4dCAhPT0gdW5kZWZpbmVkKSAocmVxdWVzdCBhcyBNaWxraW9SZXF1ZXN0KS5fX2JvZHlUZXh0ID0gb3B0aW9ucy5ib2R5VGV4dDtcclxuICAgIHJldHVybiByZXF1ZXN0IGFzIFQgJiBNaWxraW9SZXF1ZXN0UHJlc2V0O1xyXG59XHJcbiIsImltcG9ydCB0eXBlIHsgSW5jb21pbmdNZXNzYWdlLCBTZXJ2ZXJSZXNwb25zZSB9IGZyb20gXCJub2RlOmh0dHBcIjtcclxuaW1wb3J0IHsgY3JlYXRlRGlzY29ubmVjdENvbnRyb2xsZXIsIHR5cGUgRGlzY29ubmVjdENvbnRyb2xsZXIgfSBmcm9tIFwiLi9kaXNjb25uZWN0LnRzXCI7XHJcbmltcG9ydCB7IGNyZWF0ZUxpZ2h0d2VpZ2h0UmVxdWVzdCwgc3BsaXRQYXRoIH0gZnJvbSBcIi4vcmVxdWVzdC50c1wiO1xyXG5pbXBvcnQgdHlwZSB7IE1pbGtpb1JlcXVlc3QgfSBmcm9tIFwiLi9yZXF1ZXN0LnRzXCI7XHJcblxyXG4vKipcclxuICog5b2S5Y+j55qEIE5vZGUg6YCC6YWN5Zmo44CCXHJcbiAqXHJcbiAqIOWbm+S4qiBIVFRQIOWFpeWPo++8iGRldiBzZXJ2ZXLjgIHnlJ/kuqcgcnVuLnRz44CBY29va2Jvb2stc2VydmVy44CB6L6557yY6L+Q6KGM5pe277yJ5q2k5YmN5ZCE5YaZ5LiA5Lu9XHJcbiAqIOWNj+iurue/u+ivkeS4juaWrei/nuWIpOWumu+8jOihjOS4uuW5tuS4jeS4gOiHtOKAlOKAlOOAjOmAgumFjeWZqOS7juayoeaKiiByZXF1ZXN0LnNpZ25hbCDmjqXliLDkvJror53jgI3lsLHmmK/ov5nkuYjmnaXnmoTjgIJcclxuICog6L+Z6YeM5oqK57+76K+R5pS25Zyo5LiA5aSE77ya5YWl5Y+j5Y+q6LSf6LSj5oqKIG5vZGUg55qE6K+35rGC5Lqk6L+b5p2l44CB5oqK57uT5p6c5YaZ5Zue5Y6744CCXHJcbiAqXHJcbiAqIOahhuaetuWxgua2iOi0ueeahOmihOe9ruWtl+aute+8iGBfX3BhdGhuYW1lYCAvIGBfX3BhdGhBcnJheWAgLyBgX19ib2R5VGV4dGAgLyBgX19vcmlnaW5g77yJXHJcbiAqIOeUseacrOmAgumFjeWZqOWGmeWlve+8m+ahhuaetuWcqCByYXdSZXNwb25zZSDmqKHlvI/kuIvov5Tlm54gYHsgX19yYXdSZXNwb25zZSwgYm9keSwgc3RhdHVzLCBoZWFkZXJzIH1g77yMXHJcbiAqIOeUseacrOmAgumFjeWZqOWGmeWbnuOAgui/meadoeWPjeWQkeWNj+iuruS/neeVme+8muWug+aYryBNaWxraW8g6Ieq5bex55qE5LyY5YyW77yM5LiO5pat6L+e6K+t5LmJ5peg5YWz44CCXHJcbiAqL1xyXG5cclxuLyoqIOWPjeWQkeWNj+iuru+8muahhuaetuWcqCByYXdSZXNwb25zZSDmqKHlvI/kuIvov5Tlm57lroPvvIzogIzkuI3mmK8gUmVzcG9uc2XjgIIgKi9cclxuZXhwb3J0IHR5cGUgUmF3UmVzcG9uc2VQYXlsb2FkID0ge1xyXG4gICAgX19yYXdSZXNwb25zZTogdHJ1ZTtcclxuICAgIGJvZHk6IHN0cmluZyB8IFVpbnQ4QXJyYXkgfCBBcnJheUJ1ZmZlciB8IEJsb2IgfCBudWxsO1xyXG4gICAgc3RhdHVzOiBudW1iZXI7XHJcbiAgICBoZWFkZXJzOiBSZWNvcmQ8c3RyaW5nLCBzdHJpbmc+O1xyXG59O1xyXG5cclxuZXhwb3J0IHR5cGUgTWlsa2lvRmV0Y2hPcHRpb25zID0ge1xyXG4gICAgLyoqIOmAgumFjeWZqOmAoOWlveeahOivt+axgu+8mumihOe9ruWtl+auteW3suWwseS9je+8jOahhuaetuebtOaOpeivuyAqL1xyXG4gICAgcmVxdWVzdDogTWlsa2lvUmVxdWVzdDtcclxuICAgIGVudj86IFJlY29yZDxzdHJpbmcsIHVua25vd24+O1xyXG4gICAgZW52TW9kZT86IHN0cmluZztcclxuICAgIHJhd1Jlc3BvbnNlPzogYm9vbGVhbjtcclxufTtcclxuXHJcbi8qKlxyXG4gKiDmoYbmnrbnmoTlj5blhaXlj6PvvJrkuI4gbGlzdGVuZXIuZmV0Y2gg5ZCM5b2i44CCXHJcbiAqXHJcbiAqIOWFgeiuuOWQjOatpei/lOWbnuWAvO+8mmxpc3RlbmVyIOWvueWPr+WQjOatpeWujOaIkOeahCBhY3Rpb24g55u05o6l6L+U5Zue5ZON5bqU77yM5LiN5Lqn55SfIFByb21pc2XvvIxcclxuICog6YCC6YWN5Zmo5oyJIHRoZW5hYmxlIOWIpOWumu+8jOWPquacieecn+ato+W8guatpeeahOi3r+W+hOaJjeetieW+heOAglxyXG4gKi9cclxuZXhwb3J0IHR5cGUgTWlsa2lvRmV0Y2ggPSAob3B0aW9uczogTWlsa2lvRmV0Y2hPcHRpb25zKSA9PiBSZXNwb25zZSB8IFJhd1Jlc3BvbnNlUGF5bG9hZCB8IFByb21pc2U8UmVzcG9uc2UgfCBSYXdSZXNwb25zZVBheWxvYWQ+O1xyXG5cclxuZXhwb3J0IHR5cGUgTm9kZUFkYXB0ZXJPcHRpb25zID0ge1xyXG4gICAgLyoqIOmAj+S8oOe7meahhuaetueahOeOr+Wig+WPmOmHjyAqL1xyXG4gICAgZW52PzogUmVjb3JkPHN0cmluZywgdW5rbm93bj47XHJcbiAgICAvKiog6YCP5Lyg57uZ5qGG5p6255qE6L+Q6KGM5qih5byPICovXHJcbiAgICBlbnZNb2RlPzogc3RyaW5nO1xyXG4gICAgLyoqIOi1sCByYXdSZXNwb25zZSDlj43lkJHljY/orq7vvIjmoYbmnrbkuI3mnoTpgKAgUmVzcG9uc2XvvIznlLHpgILphY3lmajlhpnlm57vvIkgKi9cclxuICAgIHJhd1Jlc3BvbnNlPzogYm9vbGVhbjtcclxuICAgIC8qKiBib2R5IOmZkOmine+8iOWtl+iKgu+8ie+8muivu+WPluaXtuW8uuWItueUn+aViCAqL1xyXG4gICAgYm9keUxpbWl0PzogbnVtYmVyO1xyXG59O1xyXG5cclxuZXhwb3J0IHR5cGUgTm9kZUFkYXB0ZXIgPSB7XHJcbiAgICAvKipcclxuICAgICAqIOWkhOeQhuS4gOS4qiBub2RlOmh0dHAg6K+35rGC77ya57+76K+R5YWl56uZ44CB6LCD55So5qGG5p6244CB5YaZ5Zue5ZON5bqU44CCXHJcbiAgICAgKlxyXG4gICAgICog5ZCM5q2l5a6M5oiQ6Lev5b6E77yI6aKE6K+76K+35rGC5L2T5LiU5qGG5p625ZCM5q2l6L+U5Zue5ZON5bqU77yJ55u05o6l5Zyo5ZCM5LiA6L2u5LqL5Lu25Zue6LCD6YeM5YaZ5Zue77yM6L+U5ZueIHZvaWTvvJtcclxuICAgICAqIOWPquacieivu+a1geW8j+WTjeW6lOS9k+aIluW8guatpei3r+W+hOaJjei/lOWbniBQcm9taXNl44CCXHJcbiAgICAgKi9cclxuICAgIGhhbmRsZShyZXE6IEluY29taW5nTWVzc2FnZSwgcmVzOiBTZXJ2ZXJSZXNwb25zZSk6IFByb21pc2U8dm9pZD4gfCB2b2lkO1xyXG59O1xyXG5cclxuY29uc3QgaXNSYXdQYXlsb2FkID0gKHZhbHVlOiBSZXNwb25zZSB8IFJhd1Jlc3BvbnNlUGF5bG9hZCk6IHZhbHVlIGlzIFJhd1Jlc3BvbnNlUGF5bG9hZCA9PlxyXG4gICAgdHlwZW9mIHZhbHVlID09PSBcIm9iamVjdFwiICYmIHZhbHVlICE9PSBudWxsICYmICh2YWx1ZSBhcyBSYXdSZXNwb25zZVBheWxvYWQpLl9fcmF3UmVzcG9uc2UgPT09IHRydWU7XHJcblxyXG4vKiog5qCH5YeGIEhlYWRlcnMg4oaSIG5vZGUg55qE5ZON5bqU5aS077yb6YeN5aSN55qE5aS06IGa5oiQ5pWw57uE44CCICovXHJcbmNvbnN0IHRvTm9kZUhlYWRlcnMgPSAoaGVhZGVyczogSGVhZGVycyk6IFJlY29yZDxzdHJpbmcsIHN0cmluZyB8IEFycmF5PHN0cmluZz4+ID0+IHtcclxuICAgIGNvbnN0IHJlc3VsdDogUmVjb3JkPHN0cmluZywgc3RyaW5nIHwgQXJyYXk8c3RyaW5nPj4gPSB7fTtcclxuICAgIGZvciAoY29uc3QgW2tleSwgdmFsdWVdIG9mIGhlYWRlcnMpIHtcclxuICAgICAgICBjb25zdCBleGlzdGluZyA9IHJlc3VsdFtrZXldO1xyXG4gICAgICAgIGlmIChleGlzdGluZyA9PT0gdW5kZWZpbmVkKSByZXN1bHRba2V5XSA9IHZhbHVlO1xyXG4gICAgICAgIGVsc2UgaWYgKEFycmF5LmlzQXJyYXkoZXhpc3RpbmcpKSBleGlzdGluZy5wdXNoKHZhbHVlKTtcclxuICAgICAgICBlbHNlIHJlc3VsdFtrZXldID0gW2V4aXN0aW5nLCB2YWx1ZV07XHJcbiAgICB9XHJcbiAgICByZXR1cm4gcmVzdWx0O1xyXG59O1xyXG5cclxuLyoqXHJcbiAqIOS4uuWPr+WumumVv+eahOivt+axguS9k+ihpeS4iiBDb250ZW50LUxlbmd0aOOAglxyXG4gKlxyXG4gKiDmsqHmnInlroPml7YgTm9kZSDkvJrpgIDljJbkuLogY2h1bmtlZCDnvJbnoIHvvJrlk43lupTlj5jmiJDjgIzlpLQgKyDliIblnZcgKyDnu5PmnZ/lnZfjgI3nmoTlpJrmrrXlhpnlhaXjgIJcclxuICog5a2X56ym5LiyL+Wtl+iKgi9CbG9iIOeahOmVv+W6puaYr+W3suefpeeahO+8jOihpeS4iuWktOiuqeWTjeW6lOi1sOWumumVv+WNleasoeWPkemAgeOAglxyXG4gKiDosIPnlKjmlrnlt7LmmL7lvI/nu5nlh7ogQ29udGVudC1MZW5ndGgg5oiWIFRyYW5zZmVyLUVuY29kaW5nIOaXtuS/neaMgeWOn+agt+OAglxyXG4gKi9cclxuY29uc3QgYWRkQ29udGVudExlbmd0aCA9IChzdGF0dXM6IG51bWJlciwgaGVhZGVyczogUmVjb3JkPHN0cmluZywgc3RyaW5nPiwgYm9keTogUmF3UmVzcG9uc2VQYXlsb2FkW1wiYm9keVwiXSk6IHZvaWQgPT4ge1xyXG4gICAgaWYgKHN0YXR1cyA9PT0gMjA0IHx8IHN0YXR1cyA9PT0gMzA0KSByZXR1cm47XHJcbiAgICBpZiAoYm9keSA9PT0gbnVsbCB8fCBib2R5ID09PSB1bmRlZmluZWQpIHJldHVybjtcclxuICAgIC8vIOW4uOingeWktOWQjeebtOaOpeWIpOaWre+8muecgeaOieavj+WTjeW6lOmBjeWOhumUruS4jiB0b0xvd2VyQ2FzZSDnmoTlrZfnrKbkuLLliIbphY1cclxuICAgIGlmIChcIkNvbnRlbnQtTGVuZ3RoXCIgaW4gaGVhZGVycyB8fCBcImNvbnRlbnQtbGVuZ3RoXCIgaW4gaGVhZGVycyB8fCBcIlRyYW5zZmVyLUVuY29kaW5nXCIgaW4gaGVhZGVycyB8fCBcInRyYW5zZmVyLWVuY29kaW5nXCIgaW4gaGVhZGVycykgcmV0dXJuO1xyXG4gICAgbGV0IGxlbmd0aDogbnVtYmVyIHwgdW5kZWZpbmVkO1xyXG4gICAgaWYgKHR5cGVvZiBib2R5ID09PSBcInN0cmluZ1wiKSBsZW5ndGggPSBCdWZmZXIuYnl0ZUxlbmd0aChib2R5LCBcInV0Zi04XCIpO1xyXG4gICAgZWxzZSBpZiAoYm9keSBpbnN0YW5jZW9mIFVpbnQ4QXJyYXkpIGxlbmd0aCA9IGJvZHkuYnl0ZUxlbmd0aDtcclxuICAgIGVsc2UgaWYgKGJvZHkgaW5zdGFuY2VvZiBBcnJheUJ1ZmZlcikgbGVuZ3RoID0gYm9keS5ieXRlTGVuZ3RoO1xyXG4gICAgZWxzZSBpZiAodHlwZW9mIEJsb2IgIT09IFwidW5kZWZpbmVkXCIgJiYgYm9keSBpbnN0YW5jZW9mIEJsb2IpIGxlbmd0aCA9IGJvZHkuc2l6ZTtcclxuICAgIGlmIChsZW5ndGggIT09IHVuZGVmaW5lZCkgaGVhZGVyc1tcIkNvbnRlbnQtTGVuZ3RoXCJdID0gU3RyaW5nKGxlbmd0aCk7XHJcbn07XHJcblxyXG4vKiog5YaZ5Zue5Y6f5aeL5ZON5bqU5L2T77yb5Y+q5pyJIEJsb2Ig6ZyA6KaB5byC5q2l5Y+W5a2X6IqC44CC6L+U5ZueIFByb21pc2Ug5LuFIEJsb2Ig5Zy65pmv5Lqn55Sf44CCICovXHJcbmNvbnN0IHdyaXRlUmF3Qm9keSA9IChyZXM6IFNlcnZlclJlc3BvbnNlLCBib2R5OiBSYXdSZXNwb25zZVBheWxvYWRbXCJib2R5XCJdKTogUHJvbWlzZTx2b2lkPiB8IHVuZGVmaW5lZCA9PiB7XHJcbiAgICBpZiAoYm9keSA9PT0gbnVsbCB8fCBib2R5ID09PSB1bmRlZmluZWQpIHtcclxuICAgICAgICByZXMuZW5kKCk7XHJcbiAgICAgICAgcmV0dXJuIHVuZGVmaW5lZDtcclxuICAgIH1cclxuICAgIGlmICh0eXBlb2YgYm9keSA9PT0gXCJzdHJpbmdcIikge1xyXG4gICAgICAgIC8vIGVuZChzdHJpbmcpIOWGhemDqOaMiSB1dGYtOCDnvJbnoIHvvIznnIHmjokgQnVmZmVyLmZyb20g55qE5LiA5qyh5YiG6YWN5LiO5ou36LSd77ybXHJcbiAgICAgICAgLy8g5LiN5LygIGVuY29kaW5nIOi/mOiuqSBOb2RlIOeahCBfc2VuZCDotbDjgIzlk43lupTlpLQgKyDmraPmlofmi7zmiJDkuIDkuKrlrZfnrKbkuLLjgI3nmoTljZXmrKHlhpnlhaXvvIxcclxuICAgICAgICAvLyDkvKDlhaUgJ3V0Zi04JyDkvJrorqnlroPpgIDlm57miJDlk43lupTlpLTkuI7mraPmlofliIblvIDlhpnlhaXvvIh3cml0ZXYg5aSa5q615YaZ77yJ44CCXHJcbiAgICAgICAgcmVzLmVuZChib2R5KTtcclxuICAgICAgICByZXR1cm4gdW5kZWZpbmVkO1xyXG4gICAgfVxyXG4gICAgaWYgKGJvZHkgaW5zdGFuY2VvZiBVaW50OEFycmF5KSB7XHJcbiAgICAgICAgcmVzLmVuZChib2R5KTtcclxuICAgICAgICByZXR1cm4gdW5kZWZpbmVkO1xyXG4gICAgfVxyXG4gICAgaWYgKGJvZHkgaW5zdGFuY2VvZiBBcnJheUJ1ZmZlcikge1xyXG4gICAgICAgIHJlcy5lbmQoQnVmZmVyLmZyb20oYm9keSkpO1xyXG4gICAgICAgIHJldHVybiB1bmRlZmluZWQ7XHJcbiAgICB9XHJcbiAgICBpZiAodHlwZW9mIEJsb2IgIT09IFwidW5kZWZpbmVkXCIgJiYgYm9keSBpbnN0YW5jZW9mIEJsb2IpIHtcclxuICAgICAgICByZXR1cm4gYm9keS5hcnJheUJ1ZmZlcigpLnRoZW4oKGJ1ZmZlcikgPT4ge1xyXG4gICAgICAgICAgICByZXMuZW5kKEJ1ZmZlci5mcm9tKGJ1ZmZlcikpO1xyXG4gICAgICAgIH0pO1xyXG4gICAgfVxyXG4gICAgcmVzLmVuZChib2R5IGFzIGFueSk7XHJcbiAgICByZXR1cm4gdW5kZWZpbmVkO1xyXG59O1xyXG5cclxuLyoqIOiDjOWOi++8mndyaXRlIOi/lOWbniBmYWxzZSDml7bnrYkgZHJhaW7vvJvov57mjqXlkIzml7bmlq3kuoblsLHkuI3opoHlho3nrYnjgIIgKi9cclxuY29uc3Qgd2FpdERyYWluID0gKHJlczogU2VydmVyUmVzcG9uc2UpOiBQcm9taXNlPHZvaWQ+ID0+XHJcbiAgICBuZXcgUHJvbWlzZTx2b2lkPigocmVzb2x2ZSkgPT4ge1xyXG4gICAgICAgIGNvbnN0IG9uRHJhaW4gPSAoKSA9PiB7XHJcbiAgICAgICAgICAgIHJlcy5vZmYoXCJjbG9zZVwiLCBvbkNsb3NlKTtcclxuICAgICAgICAgICAgcmVzb2x2ZSgpO1xyXG4gICAgICAgIH07XHJcbiAgICAgICAgY29uc3Qgb25DbG9zZSA9ICgpID0+IHtcclxuICAgICAgICAgICAgcmVzLm9mZihcImRyYWluXCIsIG9uRHJhaW4pO1xyXG4gICAgICAgICAgICByZXNvbHZlKCk7XHJcbiAgICAgICAgfTtcclxuICAgICAgICByZXMub25jZShcImRyYWluXCIsIG9uRHJhaW4pO1xyXG4gICAgICAgIHJlcy5vbmNlKFwiY2xvc2VcIiwgb25DbG9zZSk7XHJcbiAgICB9KTtcclxuXHJcbnR5cGUgQm9keVJlc3VsdCA9IHtcclxuICAgIGJ5dGVzOiBVaW50OEFycmF5IHwgbnVsbDtcclxuICAgIHRleHQ6IHN0cmluZztcclxuICAgIHRvb0xhcmdlOiBib29sZWFuO1xyXG59O1xyXG5cclxuLyoqXHJcbiAqIOivt+axgue6p+mAgumFjeWZqOeKtuaAgeOAglxyXG4gKlxyXG4gKiDmjILlnKggcmVxIOS4jiByZXMg55qE56ym5Y+36ZSu5LiK77yM5qih5Z2X57qn55qE5YWx5Lqr5LqL5Lu25Zue6LCD6YCa6L+HIHRoaXMg5Y+W5Zue77yaXHJcbiAqIOavj+ivt+axguS4jeWGjeS4uiBjbG9zZSAvIGVycm9yIC8gZGF0YSAvIGVuZCDlkITlu7rkuIDkuKrpl63ljIXvvIhlc2J1aWxkIGtlZXBOYW1lcyDnmoTmnoTlu7rov5jkvJpcclxuICog5a+55q+P5Liq5paw5Ye95pWw5YGaIGRlZmluZVByb3BlcnR577yM6L+Z5Lqb6Zet5YyF5pys6Lqr5bCx5piv5Y+v6KeC55qE5byA6ZSA77yJ44CCXHJcbiAqL1xyXG50eXBlIEFkYXB0ZXJTdGF0ZSA9IHtcclxuICAgIGRpc2Nvbm5lY3Q6IERpc2Nvbm5lY3RDb250cm9sbGVyO1xyXG4gICAgcmVzcG9uc2VSZWFkZXI6IFJlYWRhYmxlU3RyZWFtRGVmYXVsdFJlYWRlcjxVaW50OEFycmF5PiB8IHVuZGVmaW5lZDtcclxuICAgIHJlc3BvbnNlRmluaXNoZWQ6IGJvb2xlYW47XHJcbiAgICByZXE6IEluY29taW5nTWVzc2FnZTtcclxuICAgIHJlczogU2VydmVyUmVzcG9uc2U7XHJcbiAgICBib2R5TGltaXQ6IG51bWJlcjtcclxuICAgIGJvZHlDaHVua3M6IEFycmF5PEJ1ZmZlcj4gfCB1bmRlZmluZWQ7XHJcbiAgICBib2R5U2l6ZTogbnVtYmVyO1xyXG4gICAgYm9keVRvb0xhcmdlOiBib29sZWFuO1xyXG4gICAgYm9keUZpbmlzaGVkOiBib29sZWFuO1xyXG4gICAgYm9keURlY2xhcmVkTGVuZ3RoOiBudW1iZXI7XHJcbiAgICAvKiog6K+35rGC5L2T5bCx57uq5ZCO57un57ut5aSE55CG55qE5YWx5Lqr5Ye95pWw77ya55Sx6YCC6YWN5Zmo5a6e5L6L5o+Q5L6b77yM6YG/5YWN5q+P6K+35rGC5Yib5bu657ut5bu26Zet5YyFICovXHJcbiAgICBjb250aW51ZVJlcXVlc3Q6IChzdGF0ZTogQWRhcHRlclN0YXRlLCBib2R5OiBCb2R5UmVzdWx0KSA9PiBQcm9taXNlPHZvaWQ+IHwgdm9pZDtcclxufTtcclxuXHJcbmNvbnN0IGtBZGFwdGVyU3RhdGUgPSBTeW1ib2woXCJtaWxraW8uYWRhcHRlci5zdGF0ZVwiKTtcclxuXHJcbi8qKiDlk43lupTkvqcgY2FuY2Vs77ya5pat6L+e5pe25Y+W5raI5ZON5bqU5L2TIHJlYWRlcu+8jOahhuaetueahCBSZWFkYWJsZVN0cmVhbSDmiY3kvJrmlLbliLAgY2FuY2VsIOWbnuiwgyAqL1xyXG5jb25zdCBjYW5jZWxBZGFwdGVyUmVhZGVyID0gKHN0YXRlOiBBZGFwdGVyU3RhdGUpOiB2b2lkID0+IHtcclxuICAgIGNvbnN0IHJlYWRlciA9IHN0YXRlLnJlc3BvbnNlUmVhZGVyO1xyXG4gICAgaWYgKHJlYWRlciA9PT0gdW5kZWZpbmVkKSByZXR1cm47XHJcbiAgICBzdGF0ZS5yZXNwb25zZVJlYWRlciA9IHVuZGVmaW5lZDtcclxuICAgIHZvaWQgcmVhZGVyLmNhbmNlbChzdGF0ZS5kaXNjb25uZWN0LnJlYXNvbikuY2F0Y2goKCkgPT4geyB9KTtcclxufTtcclxuXHJcbmNvbnN0IHJlc3BvbmRSZXF1ZXN0VG9vTGFyZ2UgPSAoc3RhdGU6IEFkYXB0ZXJTdGF0ZSk6IHZvaWQgPT4ge1xyXG4gICAgY29uc3QgcmVzID0gc3RhdGUucmVzO1xyXG4gICAgaWYgKHJlcy5oZWFkZXJzU2VudCB8fCByZXMud3JpdGFibGVFbmRlZCkgcmV0dXJuO1xyXG4gICAgcmVzLnN0YXR1c0NvZGUgPSA0MTM7XHJcbiAgICByZXMuc2V0SGVhZGVyKFwiQ29udGVudC1UeXBlXCIsIFwiYXBwbGljYXRpb24vanNvblwiKTtcclxuICAgIHJlcy5lbmQoSlNPTi5zdHJpbmdpZnkoe1xyXG4gICAgICAgIHN1Y2Nlc3M6IGZhbHNlLFxyXG4gICAgICAgIGV4ZWN1dGVJZDogXCJcIixcclxuICAgICAgICBlcnJvcjogeyBraW5kOiBcImZhaWxcIiwgY29kZTogXCJSRVFVRVNUX1RPT19MQVJHRVwiLCBkYXRhOiB7IG1heEJvZHlTaXplOiBzdGF0ZS5ib2R5TGltaXQgfSB9LFxyXG4gICAgfSkpO1xyXG59O1xyXG5cclxuLyoqXHJcbiAqIOivt+axguS9k+i2hemZkOaXtueahOaUtuWwvuOAglxyXG4gKlxyXG4gKiDmoIforrDnu5PmnZ/lubbkuKLlvIPlt7LmlLbpm4bnmoTlnZfvvJrlkI7nu60gZGF0YSAvIGVuZCDkuovku7bnnIvliLAgYm9keUZpbmlzaGVkIOWQjuS4jeWGjee7p+e7reWkhOeQhuivt+axgu+8jFxyXG4gKiA0MTMg55Sx6LCD55So5pa557Sn5o6l552A5YaZ5Zue77yM5Ymp5L2Z6K+35rGC5pWw5o2u57un57ut5o6S56m677yI5LiN5o6S56m655qE6K+dIFRDUCBSU1Qg5Lya5oqi5Zyo5ZON5bqU5LmL5YmN5Yiw6L6+77yJ44CCXHJcbiAqL1xyXG5jb25zdCBhYm9ydEFkYXB0ZXJSZXF1ZXN0VG9vTGFyZ2UgPSAoc3RhdGU6IEFkYXB0ZXJTdGF0ZSk6IHZvaWQgPT4ge1xyXG4gICAgaWYgKHN0YXRlLmJvZHlGaW5pc2hlZCkgcmV0dXJuO1xyXG4gICAgc3RhdGUuYm9keUZpbmlzaGVkID0gdHJ1ZTtcclxuICAgIHN0YXRlLmJvZHlUb29MYXJnZSA9IHRydWU7XHJcbiAgICBpZiAoc3RhdGUuYm9keUNodW5rcyAhPT0gdW5kZWZpbmVkKSBzdGF0ZS5ib2R5Q2h1bmtzLmxlbmd0aCA9IDA7XHJcbn07XHJcblxyXG5jb25zdCBvbkFkYXB0ZXJSZXNwb25zZUNsb3NlID0gZnVuY3Rpb24gKHRoaXM6IGFueSk6IHZvaWQge1xyXG4gICAgY29uc3Qgc3RhdGUgPSB0aGlzW2tBZGFwdGVyU3RhdGVdIGFzIEFkYXB0ZXJTdGF0ZSB8IHVuZGVmaW5lZDtcclxuICAgIGlmIChzdGF0ZSA9PT0gdW5kZWZpbmVkIHx8IHN0YXRlLnJlc3BvbnNlRmluaXNoZWQpIHJldHVybjtcclxuICAgIC8vIEhUVFAvMiDnmoQgUlNUX1NUUkVBTSDljZXni6zliKTlrprvvJrmtYHooqvph43nva7ml7Ygd3JpdGFibGVGaW5pc2hlZCDkuI3lj6/pnaBcclxuICAgIGNvbnN0IGh0dHAyU3RyZWFtID0gdGhpcy5zdHJlYW0gYXMgeyByc3RDb2RlPzogbnVtYmVyIH0gfCB1bmRlZmluZWQ7XHJcbiAgICBpZiAoaHR0cDJTdHJlYW0gIT09IHVuZGVmaW5lZCAmJiB0eXBlb2YgaHR0cDJTdHJlYW0ucnN0Q29kZSA9PT0gXCJudW1iZXJcIiAmJiBodHRwMlN0cmVhbS5yc3RDb2RlICE9PSAwKSB7XHJcbiAgICAgICAgc3RhdGUuZGlzY29ubmVjdC5hYm9ydChcImNvbm5lY3Rpb24tY2xvc2VkXCIsIFwiSFRUUC8yIFJTVF9TVFJFQU0oXCIgKyBodHRwMlN0cmVhbS5yc3RDb2RlICsgXCIpXCIpO1xyXG4gICAgICAgIGNhbmNlbEFkYXB0ZXJSZWFkZXIoc3RhdGUpO1xyXG4gICAgICAgIHJldHVybjtcclxuICAgIH1cclxuICAgIC8vIE5vZGUg55qEIFNlcnZlclJlc3BvbnNlIOWcqOato+W4uCBlbmQoKSDkuYvlkI7kuI7lrqLmiLfnq6/mlq3lvIDlkI7pg73kvJrop6blj5EgY2xvc2XvvIxcclxuICAgIC8vIOmdoCB3cml0YWJsZUZpbmlzaGVkIOWMuuWIhu+8muWuouaIt+err+aPkOWJjeaWreW8gOaXtuS4uiBmYWxzZe+8jOato+W4uOe7k+adn+aXtuS4uiB0cnVlXHJcbiAgICBpZiAodGhpcy53cml0YWJsZUZpbmlzaGVkID09PSB0cnVlKSByZXR1cm47XHJcbiAgICBzdGF0ZS5kaXNjb25uZWN0LmFib3J0KFwiY29ubmVjdGlvbi1jbG9zZWRcIiwgXCLlrqLmiLfnq6/mj5DliY3lhbPpl63ov57mjqVcIik7XHJcbiAgICBjYW5jZWxBZGFwdGVyUmVhZGVyKHN0YXRlKTtcclxufTtcclxuXHJcbmNvbnN0IG9uQWRhcHRlclJlc3BvbnNlRXJyb3IgPSBmdW5jdGlvbiAodGhpczogYW55LCBlcnJvcjogRXJyb3IpOiB2b2lkIHtcclxuICAgIGNvbnN0IHN0YXRlID0gdGhpc1trQWRhcHRlclN0YXRlXSBhcyBBZGFwdGVyU3RhdGUgfCB1bmRlZmluZWQ7XHJcbiAgICBpZiAoc3RhdGUgPT09IHVuZGVmaW5lZCkgcmV0dXJuO1xyXG4gICAgc3RhdGUuZGlzY29ubmVjdC5hYm9ydChcImNvbm5lY3Rpb24tZXJyb3JcIiwgXCLlk43lupTlhpnlhaXlpLHotKXvvJpcIiArIGVycm9yLm1lc3NhZ2UsIGVycm9yKTtcclxuICAgIGNhbmNlbEFkYXB0ZXJSZWFkZXIoc3RhdGUpO1xyXG59O1xyXG5cclxuY29uc3Qgb25BZGFwdGVyUmVxdWVzdEVycm9yID0gZnVuY3Rpb24gKHRoaXM6IGFueSwgZXJyb3I6IEVycm9yKTogdm9pZCB7XHJcbiAgICBjb25zdCBzdGF0ZSA9IHRoaXNba0FkYXB0ZXJTdGF0ZV0gYXMgQWRhcHRlclN0YXRlIHwgdW5kZWZpbmVkO1xyXG4gICAgaWYgKHN0YXRlID09PSB1bmRlZmluZWQpIHJldHVybjtcclxuICAgIHN0YXRlLmRpc2Nvbm5lY3QuYWJvcnQoXCJjb25uZWN0aW9uLWVycm9yXCIsIFwi6K+35rGC6K+75Y+W5aSx6LSl77yaXCIgKyBlcnJvci5tZXNzYWdlLCBlcnJvcik7XHJcbiAgICAvLyDor7vkvZPlpLHotKXvvJrmoIforrDnu5PmnZ/lubbkuKLlvIPljYrmiKrmlbDmja7vvIzlkI7nu60gZW5kIOS6i+S7tuS4jeWGjee7p+e7reWkhOeQhuivt+axglxyXG4gICAgc3RhdGUuYm9keUZpbmlzaGVkID0gdHJ1ZTtcclxuICAgIHN0YXRlLmJvZHlDaHVua3MgPSB1bmRlZmluZWQ7XHJcbn07XHJcblxyXG5jb25zdCBmaW5pc2hBZGFwdGVyQm9keSA9IChzdGF0ZTogQWRhcHRlclN0YXRlKTogdm9pZCA9PiB7XHJcbiAgICBpZiAoc3RhdGUuYm9keUZpbmlzaGVkKSByZXR1cm47XHJcbiAgICBzdGF0ZS5ib2R5RmluaXNoZWQgPSB0cnVlO1xyXG4gICAgY29uc3QgY2h1bmtzID0gc3RhdGUuYm9keUNodW5rcztcclxuICAgIHN0YXRlLmJvZHlDaHVua3MgPSB1bmRlZmluZWQ7XHJcbiAgICBsZXQgYm9keTogQm9keVJlc3VsdDtcclxuICAgIGlmIChzdGF0ZS5ib2R5VG9vTGFyZ2UgfHwgY2h1bmtzID09PSB1bmRlZmluZWQpIHtcclxuICAgICAgICBib2R5ID0geyBieXRlczogbnVsbCwgdGV4dDogXCJcIiwgdG9vTGFyZ2U6IHRydWUgfTtcclxuICAgIH0gZWxzZSB7XHJcbiAgICAgICAgLy8g5Y2V5Z2X5piv5bi46KeB5oOF5b2i77yI5bCPIEpTT04g6K+35rGC5L2T5Y+q6Kem5Y+R5LiA5qyhIGRhdGHvvInvvJrnnIHmjokgQnVmZmVyLmNvbmNhdCDnmoTmi7fotJ1cclxuICAgICAgICBjb25zdCBieXRlcyA9IGNodW5rcy5sZW5ndGggPT09IDAgPyBudWxsIDogY2h1bmtzLmxlbmd0aCA9PT0gMSA/IGNodW5rc1swXSEgOiBCdWZmZXIuY29uY2F0KGNodW5rcyk7XHJcbiAgICAgICAgYm9keSA9IHsgYnl0ZXMsIHRleHQ6IGJ5dGVzID09PSBudWxsID8gXCJcIiA6IGJ5dGVzLnRvU3RyaW5nKFwidXRmLThcIiksIHRvb0xhcmdlOiBmYWxzZSB9O1xyXG4gICAgfVxyXG4gICAgLy8g6K+35rGC5L2T5bCx57uq5ZCO55u05o6l5Zyo5b2T5YmN5LqL5Lu25Zue6LCD6YeM57un57ut5aSE55CG77yM5LiN5Lqn55SfIFByb21pc2Ug5LiO5b6u5Lu75YqhXHJcbiAgICB2b2lkIHN0YXRlLmNvbnRpbnVlUmVxdWVzdChzdGF0ZSwgYm9keSk7XHJcbn07XHJcblxyXG5jb25zdCBvbkFkYXB0ZXJCb2R5RGF0YSA9IGZ1bmN0aW9uICh0aGlzOiBhbnksIGNodW5rOiBCdWZmZXIpOiB2b2lkIHtcclxuICAgIGNvbnN0IHN0YXRlID0gdGhpc1trQWRhcHRlclN0YXRlXSBhcyBBZGFwdGVyU3RhdGUgfCB1bmRlZmluZWQ7XHJcbiAgICBpZiAoc3RhdGUgPT09IHVuZGVmaW5lZCB8fCBzdGF0ZS5ib2R5RmluaXNoZWQgfHwgc3RhdGUuYm9keVRvb0xhcmdlKSByZXR1cm47XHJcbiAgICBzdGF0ZS5ib2R5U2l6ZSArPSBjaHVuay5sZW5ndGg7XHJcbiAgICBpZiAoc3RhdGUuYm9keVNpemUgPiBzdGF0ZS5ib2R5TGltaXQpIHtcclxuICAgICAgICAvLyDlhYggc2V0dGxlIOivu+S9kyBQcm9taXNl77yI5ZCm5YiZIGhhbmRsZSDmsLjkuYXmgqznqbrvvInvvIzlho3mioogNDEzIOWGmeWbnuWuouaIt+err+OAglxyXG4gICAgICAgIC8vIOmhuuW6j+S4jeiDveWPje+8muWFiOWGmeWTjeW6lOS8muiuqSByZXMg56uL5Yi76L+b5YWlIGVuZGVkIOeKtuaAge+8jFxyXG4gICAgICAgIC8vIOiAjCBoYW5kbGUg5ou/5YiwIGJvZHkudG9vTGFyZ2Ug5ZCO6L+Y6KaB6Z2g5a6D5Yik5pat6K+l5LiN6K+l57un57ut5aSE55CG6K+35rGC5L2T44CCXHJcbiAgICAgICAgYWJvcnRBZGFwdGVyUmVxdWVzdFRvb0xhcmdlKHN0YXRlKTtcclxuICAgICAgICByZXNwb25kUmVxdWVzdFRvb0xhcmdlKHN0YXRlKTtcclxuICAgICAgICByZXR1cm47XHJcbiAgICB9XHJcbiAgICBpZiAoc3RhdGUuYm9keUNodW5rcyAhPT0gdW5kZWZpbmVkKSBzdGF0ZS5ib2R5Q2h1bmtzLnB1c2goY2h1bmspO1xyXG4gICAgLy8gY29udGVudC1sZW5ndGgg5bey5aOw5piO5LiU5Yia5aW95pS25ruh77ya6K+35rGC5L2T5bey57uP5a6M5pW077yM5LiN5b+F562J5rWB6Ieq5bex5YaN5rS+5Y+RIGVuZFxyXG4gICAgaWYgKHN0YXRlLmJvZHlEZWNsYXJlZExlbmd0aCA+PSAwICYmIHN0YXRlLmJvZHlTaXplID09PSBzdGF0ZS5ib2R5RGVjbGFyZWRMZW5ndGgpIGZpbmlzaEFkYXB0ZXJCb2R5KHN0YXRlKTtcclxufTtcclxuXHJcbmNvbnN0IG9uQWRhcHRlckJvZHlFbmQgPSBmdW5jdGlvbiAodGhpczogYW55KTogdm9pZCB7XHJcbiAgICBjb25zdCBzdGF0ZSA9IHRoaXNba0FkYXB0ZXJTdGF0ZV0gYXMgQWRhcHRlclN0YXRlIHwgdW5kZWZpbmVkO1xyXG4gICAgaWYgKHN0YXRlID09PSB1bmRlZmluZWQpIHJldHVybjtcclxuICAgIGZpbmlzaEFkYXB0ZXJCb2R5KHN0YXRlKTtcclxufTtcclxuXHJcbi8qKlxyXG4gKiDlvIDlp4vor7vor7fmsYLkvZPjgIJcclxuICpcclxuICog6YCQ5Z2X5peg5p2h5Lu257Sv56ev77yaTm9kZSDmr4/mrKEgZGF0YSDkuovku7bnu5nnuqYgNjRLQu+8jOS7u+S9leabtOiBquaYjueahOe8k+WGsuaWueahiOmDveabvuS4oui/h+Wkp+ivt+axguS9k1xyXG4gKiDnmoTnrKzkuInlnZfvvIg+MTI4S0LvvInvvIzmioogSlNPTiDlj4LmlbDor7vlnY/jgIJcclxuICpcclxuICog6LaF6ZmQ5pe256uL5Yi75ZueIDQxM++8jOWQjOaXtue7p+e7reaKiuWJqeS9meaVsOaNruaOkuepuuKAlOKAlOS4jeaOkuepuueahOivnSBUQ1AgUlNUIOS8muaKouWcqOWTjeW6lOS5i+WJjeWIsOi+vuWuouaIt+err+OAglxyXG4gKiDor7vlroznlLEgZmluaXNoQWRhcHRlckJvZHkg55u05o6l57ut5o6l6K+35rGC5aSE55CG77yM5LiN5Yib5bu6IFByb21pc2XjgIJcclxuICovXHJcbmNvbnN0IGJlZ2luQWRhcHRlckJvZHlSZWFkID0gKHJlcTogSW5jb21pbmdNZXNzYWdlLCBzdGF0ZTogQWRhcHRlclN0YXRlKTogdm9pZCA9PiB7XHJcbiAgICBzdGF0ZS5ib2R5Q2h1bmtzID0gW107XHJcbiAgICBzdGF0ZS5ib2R5U2l6ZSA9IDA7XHJcbiAgICBzdGF0ZS5ib2R5VG9vTGFyZ2UgPSBmYWxzZTtcclxuICAgIHN0YXRlLmJvZHlGaW5pc2hlZCA9IGZhbHNlO1xyXG4gICAgY29uc3QgY29udGVudExlbmd0aEhlYWRlciA9IHJlcS5oZWFkZXJzW1wiY29udGVudC1sZW5ndGhcIl07XHJcbiAgICBzdGF0ZS5ib2R5RGVjbGFyZWRMZW5ndGggPSBjb250ZW50TGVuZ3RoSGVhZGVyID09PSB1bmRlZmluZWQgPyAtMSA6IE51bWJlcihjb250ZW50TGVuZ3RoSGVhZGVyKTtcclxuICAgIHJlcS5vbihcImRhdGFcIiwgb25BZGFwdGVyQm9keURhdGEpO1xyXG4gICAgcmVxLm9uKFwiZW5kXCIsIG9uQWRhcHRlckJvZHlFbmQpO1xyXG59O1xyXG5cclxuLyoqIOWTjeW6lOS9k+aYr+a1geaXtueahOW8guatpeWGmeWbnu+8mumAkOWdl+ivu+WPluOAgeWkhOeQhuiDjOWOi+S4juaWrei/nuWPlua2iOOAgiAqL1xyXG5jb25zdCB3cml0ZUFkYXB0ZXJSZXNwb25zZVN0cmVhbSA9IGFzeW5jIChcclxuICAgIHN0YXRlOiBBZGFwdGVyU3RhdGUsXHJcbiAgICByZXM6IFNlcnZlclJlc3BvbnNlLFxyXG4gICAgYm9keTogUmVhZGFibGVTdHJlYW08VWludDhBcnJheT4sXHJcbik6IFByb21pc2U8dm9pZD4gPT4ge1xyXG4gICAgdHJ5IHtcclxuICAgICAgICBjb25zdCByZWFkZXIgPSBib2R5LmdldFJlYWRlcigpO1xyXG4gICAgICAgIHN0YXRlLnJlc3BvbnNlUmVhZGVyID0gcmVhZGVyO1xyXG4gICAgICAgIHdoaWxlICh0cnVlKSB7XHJcbiAgICAgICAgICAgIGNvbnN0IGNodW5rID0gYXdhaXQgcmVhZGVyLnJlYWQoKTtcclxuICAgICAgICAgICAgaWYgKGNodW5rLmRvbmUpIGJyZWFrO1xyXG4gICAgICAgICAgICBpZiAoc3RhdGUuZGlzY29ubmVjdC5hYm9ydGVkKSB7XHJcbiAgICAgICAgICAgICAgICBhd2FpdCByZWFkZXIuY2FuY2VsKHN0YXRlLmRpc2Nvbm5lY3QucmVhc29uKS5jYXRjaCgoKSA9PiB7IH0pO1xyXG4gICAgICAgICAgICAgICAgcmV0dXJuO1xyXG4gICAgICAgICAgICB9XHJcbiAgICAgICAgICAgIGlmICghcmVzLndyaXRlKGNodW5rLnZhbHVlKSkge1xyXG4gICAgICAgICAgICAgICAgYXdhaXQgd2FpdERyYWluKHJlcyk7XHJcbiAgICAgICAgICAgICAgICBpZiAoc3RhdGUuZGlzY29ubmVjdC5hYm9ydGVkKSB7XHJcbiAgICAgICAgICAgICAgICAgICAgYXdhaXQgcmVhZGVyLmNhbmNlbChzdGF0ZS5kaXNjb25uZWN0LnJlYXNvbikuY2F0Y2goKCkgPT4geyB9KTtcclxuICAgICAgICAgICAgICAgICAgICByZXR1cm47XHJcbiAgICAgICAgICAgICAgICB9XHJcbiAgICAgICAgICAgIH1cclxuICAgICAgICB9XHJcbiAgICAgICAgcmVzLmVuZCgpO1xyXG4gICAgICAgIHN0YXRlLnJlc3BvbnNlRmluaXNoZWQgPSB0cnVlO1xyXG4gICAgfSBjYXRjaCAoZXJyb3IpIHtcclxuICAgICAgICAvLyDlhpnlm57lh7rplJnvvJrmmL7lvI/mmrTpnLLvvIzkvYbkuI3miormlbTkuKrmnI3liqHlmajluKbltKlcclxuICAgICAgICBjb25zb2xlLmVycm9yKGVycm9yKTtcclxuICAgICAgICBpZiAoIXJlcy5oZWFkZXJzU2VudCAmJiAhcmVzLndyaXRhYmxlRW5kZWQpIHtcclxuICAgICAgICAgICAgcmVzLndyaXRlSGVhZCg1MDApO1xyXG4gICAgICAgICAgICByZXMuZW5kKFwiSW50ZXJuYWwgU2VydmVyIEVycm9yXCIpO1xyXG4gICAgICAgIH1cclxuICAgIH1cclxufTtcclxuXHJcbi8qKlxyXG4gKiDmiormoYbmnrbnu5Pmnpzlhpnlm57lk43lupTjgIJcclxuICpcclxuICog5ZCM5q2l5Y+v5YaZ5a6M55qE77yIcmF3UmVzcG9uc2Ug5Y+N5ZCR5Y2P6K6u44CB56m65ZON5bqU5L2T44CBSEVBRO+8ieebtOaOpeWcqOWQjOS4gOi9rumHjOWGmeWujO+8jOS4jei/lOWbniBQcm9taXNl77ybXHJcbiAqIOWPquacieWTjeW6lOS9k+aYryBSZWFkYWJsZVN0cmVhbSDmiJYgQmxvYiDml7bmiY3ov5Tlm54gUHJvbWlzZeOAglxyXG4gKi9cclxuY29uc3QgZGVsaXZlckFkYXB0ZXJSZXNwb25zZSA9IChzdGF0ZTogQWRhcHRlclN0YXRlLCByZXN1bHQ6IFJlc3BvbnNlIHwgUmF3UmVzcG9uc2VQYXlsb2FkKTogUHJvbWlzZTx2b2lkPiB8IHZvaWQgPT4ge1xyXG4gICAgY29uc3QgcmVxID0gc3RhdGUucmVxO1xyXG4gICAgY29uc3QgcmVzID0gc3RhdGUucmVzO1xyXG4gICAgdHJ5IHtcclxuICAgICAgICBpZiAoaXNSYXdQYXlsb2FkKHJlc3VsdCkpIHtcclxuICAgICAgICAgICAgLy8gaGVhZGVycyDlj6/og73mmK/osIPnlKjmlrnlhbHkuqvnvJPlrZjph4znmoTlkIzkuIDkuKrlr7nosaHvvIhsaXN0ZW5lciDmjIkgb3JpZ2luIOe8k+WtmOaVtOWll+WIneWni+WktO+8ie+8jFxyXG4gICAgICAgICAgICAvLyDlsLHlnLDooaUgQ29udGVudC1MZW5ndGgg5Lya5rGh5p+T6YKj5Lu957yT5a2Y77ya5LmL5ZCO55qE5ZON5bqU6YO95bim552A6L+H5pyf55qEIENvbnRlbnQtTGVuZ3Ro77yMXHJcbiAgICAgICAgICAgIC8vIOato+aWh+iiq+aIquaWre+8jOWuouaIt+err+aLv+WIsOWNiuaIqiBKU09O44CC5YWI5aSN5Yi25YaN6KGl5aS044CCXHJcbiAgICAgICAgICAgIGNvbnN0IGhlYWRlcnMgPSB7IC4uLnJlc3VsdC5oZWFkZXJzIH07XHJcbiAgICAgICAgICAgIGFkZENvbnRlbnRMZW5ndGgocmVzdWx0LnN0YXR1cywgaGVhZGVycywgcmVzdWx0LmJvZHkpO1xyXG4gICAgICAgICAgICByZXMud3JpdGVIZWFkKHJlc3VsdC5zdGF0dXMsIGhlYWRlcnMpO1xyXG4gICAgICAgICAgICBjb25zdCBwZW5kaW5nUmF3V3JpdGUgPSB3cml0ZVJhd0JvZHkocmVzLCByZXN1bHQuYm9keSk7XHJcbiAgICAgICAgICAgIGlmIChwZW5kaW5nUmF3V3JpdGUgIT09IHVuZGVmaW5lZCkge1xyXG4gICAgICAgICAgICAgICAgLy8g5Y+q5pyJIEJsb2Ig5ZON5bqU5L2T5omN6LWw5Yiw6L+Z6YeM77ya562J5a2X6IqC5Y+W5a6M5YaN5qCH6K6w57uT5p2fXHJcbiAgICAgICAgICAgICAgICByZXR1cm4gcGVuZGluZ1Jhd1dyaXRlLnRoZW4oXHJcbiAgICAgICAgICAgICAgICAgICAgKCkgPT4ge1xyXG4gICAgICAgICAgICAgICAgICAgICAgICBzdGF0ZS5yZXNwb25zZUZpbmlzaGVkID0gdHJ1ZTtcclxuICAgICAgICAgICAgICAgICAgICB9LFxyXG4gICAgICAgICAgICAgICAgICAgIChlcnJvcikgPT4ge1xyXG4gICAgICAgICAgICAgICAgICAgICAgICBjb25zb2xlLmVycm9yKGVycm9yKTtcclxuICAgICAgICAgICAgICAgICAgICAgICAgaWYgKCFyZXMuaGVhZGVyc1NlbnQgJiYgIXJlcy53cml0YWJsZUVuZGVkKSB7XHJcbiAgICAgICAgICAgICAgICAgICAgICAgICAgICByZXMud3JpdGVIZWFkKDUwMCk7XHJcbiAgICAgICAgICAgICAgICAgICAgICAgICAgICByZXMuZW5kKFwiSW50ZXJuYWwgU2VydmVyIEVycm9yXCIpO1xyXG4gICAgICAgICAgICAgICAgICAgICAgICB9XHJcbiAgICAgICAgICAgICAgICAgICAgfSxcclxuICAgICAgICAgICAgICAgICk7XHJcbiAgICAgICAgICAgIH1cclxuICAgICAgICAgICAgc3RhdGUucmVzcG9uc2VGaW5pc2hlZCA9IHRydWU7XHJcbiAgICAgICAgICAgIHJldHVybjtcclxuICAgICAgICB9XHJcblxyXG4gICAgICAgIHJlcy53cml0ZUhlYWQocmVzdWx0LnN0YXR1cywgdG9Ob2RlSGVhZGVycyhyZXN1bHQuaGVhZGVycykpO1xyXG5cclxuICAgICAgICBpZiAocmVzdWx0LmJvZHkgPT09IG51bGwgfHwgcmVxLm1ldGhvZCA9PT0gXCJIRUFEXCIpIHtcclxuICAgICAgICAgICAgcmVzLmVuZCgpO1xyXG4gICAgICAgICAgICBzdGF0ZS5yZXNwb25zZUZpbmlzaGVkID0gdHJ1ZTtcclxuICAgICAgICAgICAgcmV0dXJuO1xyXG4gICAgICAgIH1cclxuXHJcbiAgICAgICAgcmV0dXJuIHdyaXRlQWRhcHRlclJlc3BvbnNlU3RyZWFtKHN0YXRlLCByZXMsIHJlc3VsdC5ib2R5KTtcclxuICAgIH0gY2F0Y2ggKGVycm9yKSB7XHJcbiAgICAgICAgLy8g5YaZ5Zue5Ye66ZSZ77ya5pi+5byP5pq06Zyy77yM5L2G5LiN5oqK5pW05Liq5pyN5Yqh5Zmo5bim5bSpXHJcbiAgICAgICAgY29uc29sZS5lcnJvcihlcnJvcik7XHJcbiAgICAgICAgaWYgKCFyZXMuaGVhZGVyc1NlbnQgJiYgIXJlcy53cml0YWJsZUVuZGVkKSB7XHJcbiAgICAgICAgICAgIHJlcy53cml0ZUhlYWQoNTAwKTtcclxuICAgICAgICAgICAgcmVzLmVuZChcIkludGVybmFsIFNlcnZlciBFcnJvclwiKTtcclxuICAgICAgICB9XHJcbiAgICAgICAgcmV0dXJuO1xyXG4gICAgfVxyXG59O1xyXG5cclxuZXhwb3J0IGZ1bmN0aW9uIGNyZWF0ZU5vZGVBZGFwdGVyKGZldGNoSW1wbDogTWlsa2lvRmV0Y2gsIG9wdGlvbnM6IE5vZGVBZGFwdGVyT3B0aW9ucyA9IHt9KTogTm9kZUFkYXB0ZXIge1xyXG4gICAgLy8gbGFzdFBhdGhuYW1lIOe8k+WtmO+8mui/nue7reivt+axguWRveS4reWQjOS4gOi3r+W+hOaXtuWkjeeUqCBwYXRoQXJyYXnvvIzpgb/lhY3ph43lpI0gc3BsaXRcclxuICAgIGxldCBsYXN0UGF0aG5hbWUgPSBcIlwiO1xyXG4gICAgbGV0IGxhc3RQYXRoQXJyYXk6IEFycmF5PHN0cmluZz4gPSBbXTtcclxuXHJcbiAgICAvKipcclxuICAgICAqIOivt+axguS9k+W3suWwsee7qu+8mue/u+ivkeWFpeermeOAgeiwg+eUqOahhuaetuOAgeWGmeWbnuWTjeW6lOOAglxyXG4gICAgICpcclxuICAgICAqIOS9nOS4uuWFseS6q+e7reW7tuaMguWcqOeKtuaAgeS4iu+8muivt+axguS9k+ivu+WujO+8iOWcqOWQjOS4gOi9ruS6i+S7tuWbnuiwg+mHjO+8ieaIluaXoOmcgOivu+S9k+aXtuebtOaOpei/m+WFpei/memHjO+8jFxyXG4gICAgICog5pW05p2h5ZCM5q2l6Lev5b6E5LiN5Lqn55SfIFByb21pc2UgLyDlvq7ku7vliqHvvJvlj6rmnInlvILmraUgZmV0Y2hJbXBsIOaIlua1geW8j+WTjeW6lOS9k+aJjei/lOWbniBQcm9taXNl44CCXHJcbiAgICAgKi9cclxuICAgIGNvbnN0IGNvbnRpbnVlUmVxdWVzdCA9IChzdGF0ZTogQWRhcHRlclN0YXRlLCBib2R5OiBCb2R5UmVzdWx0KTogUHJvbWlzZTx2b2lkPiB8IHZvaWQgPT4ge1xyXG4gICAgICAgIGlmIChib2R5LnRvb0xhcmdlKSByZXR1cm47XHJcbiAgICAgICAgY29uc3QgcmVxID0gc3RhdGUucmVxO1xyXG4gICAgICAgIGNvbnN0IHJlcyA9IHN0YXRlLnJlcztcclxuXHJcbiAgICAgICAgY29uc3QgcmVxVXJsID0gcmVxLnVybCA/PyBcIi9cIjtcclxuICAgICAgICBjb25zdCBxSW5kZXggPSByZXFVcmwuaW5kZXhPZihcIj9cIik7XHJcbiAgICAgICAgY29uc3QgcGF0aG5hbWUgPSBxSW5kZXggPj0gMCA/IHJlcVVybC5zdWJzdHJpbmcoMCwgcUluZGV4KSA6IHJlcVVybDtcclxuICAgICAgICBsZXQgcGF0aEFycmF5OiBBcnJheTxzdHJpbmc+O1xyXG4gICAgICAgIGlmIChwYXRobmFtZSA9PT0gbGFzdFBhdGhuYW1lKSB7XHJcbiAgICAgICAgICAgIHBhdGhBcnJheSA9IGxhc3RQYXRoQXJyYXk7XHJcbiAgICAgICAgfSBlbHNlIHtcclxuICAgICAgICAgICAgcGF0aEFycmF5ID0gc3BsaXRQYXRoKHBhdGhuYW1lKTtcclxuICAgICAgICAgICAgbGFzdFBhdGhuYW1lID0gcGF0aG5hbWU7XHJcbiAgICAgICAgICAgIGxhc3RQYXRoQXJyYXkgPSBwYXRoQXJyYXk7XHJcbiAgICAgICAgfVxyXG5cclxuICAgICAgICBjb25zdCBwcm90b2NvbCA9IChyZXEgYXMgdW5rbm93biBhcyB7IGVuY3J5cHRlZD86IGJvb2xlYW4gfSkuZW5jcnlwdGVkID8gXCJodHRwc1wiIDogXCJodHRwXCI7XHJcbiAgICAgICAgY29uc3QgaG9zdCA9IHJlcS5oZWFkZXJzLmhvc3QgPz8gXCJsb2NhbGhvc3RcIjtcclxuICAgICAgICBjb25zdCB1cmwgPSBwcm90b2NvbCArIFwiOi8vXCIgKyBob3N0ICsgcmVxVXJsO1xyXG5cclxuICAgICAgICBjb25zdCByZXF1ZXN0ID0gY3JlYXRlTGlnaHR3ZWlnaHRSZXF1ZXN0KHtcclxuICAgICAgICAgICAgbWV0aG9kOiByZXEubWV0aG9kID8/IFwiR0VUXCIsXHJcbiAgICAgICAgICAgIHVybCxcclxuICAgICAgICAgICAgcmF3SGVhZGVyczogcmVxLmhlYWRlcnMsXHJcbiAgICAgICAgICAgIGJvZHlCeXRlczogYm9keS5ieXRlcyxcclxuICAgICAgICAgICAgYm9keVRleHQ6IGJvZHkudGV4dCxcclxuICAgICAgICAgICAgYm9keUxpbWl0OiBzdGF0ZS5ib2R5TGltaXQsXHJcbiAgICAgICAgICAgIHNpZ25hbFNvdXJjZTogc3RhdGUuZGlzY29ubmVjdCxcclxuICAgICAgICAgICAgaGVhZGVyc0FyZUxvd2VyY2FzZTogdHJ1ZSxcclxuICAgICAgICAgICAgcGF0aG5hbWUsXHJcbiAgICAgICAgICAgIHBhdGhBcnJheSxcclxuICAgICAgICAgICAgb3JpZ2luOiByZXEuaGVhZGVycy5vcmlnaW4gPz8gbnVsbCxcclxuICAgICAgICB9KTtcclxuXHJcbiAgICAgICAgbGV0IHJlc3VsdDogUmVzcG9uc2UgfCBSYXdSZXNwb25zZVBheWxvYWQ7XHJcbiAgICAgICAgdHJ5IHtcclxuICAgICAgICAgICAgY29uc3QgcGVuZGluZ1Jlc3VsdCA9IGZldGNoSW1wbCh7XHJcbiAgICAgICAgICAgICAgICByZXF1ZXN0LFxyXG4gICAgICAgICAgICAgICAgZW52OiBvcHRpb25zLmVudixcclxuICAgICAgICAgICAgICAgIGVudk1vZGU6IG9wdGlvbnMuZW52TW9kZSxcclxuICAgICAgICAgICAgICAgIHJhd1Jlc3BvbnNlOiBvcHRpb25zLnJhd1Jlc3BvbnNlLFxyXG4gICAgICAgICAgICB9KTtcclxuICAgICAgICAgICAgaWYgKHBlbmRpbmdSZXN1bHQgIT09IG51bGwgJiYgdHlwZW9mIChwZW5kaW5nUmVzdWx0IGFzIFByb21pc2U8UmVzcG9uc2UgfCBSYXdSZXNwb25zZVBheWxvYWQ+KS50aGVuID09PSBcImZ1bmN0aW9uXCIpIHtcclxuICAgICAgICAgICAgICAgIHJldHVybiAocGVuZGluZ1Jlc3VsdCBhcyBQcm9taXNlPFJlc3BvbnNlIHwgUmF3UmVzcG9uc2VQYXlsb2FkPikudGhlbihcclxuICAgICAgICAgICAgICAgICAgICAocmVzb2x2ZWQpID0+IGRlbGl2ZXJBZGFwdGVyUmVzcG9uc2Uoc3RhdGUsIHJlc29sdmVkKSxcclxuICAgICAgICAgICAgICAgICAgICAoZXJyb3IpID0+IHtcclxuICAgICAgICAgICAgICAgICAgICAgICAgLy8g6ZSZ6K+v5pi+5byP5pq06Zyy77ya5LiN6K6p6LCD55So5pa55Zyo6ZSZ6K+v55qE54q25oCB5LiL57un57utXHJcbiAgICAgICAgICAgICAgICAgICAgICAgIGNvbnNvbGUuZXJyb3IoZXJyb3IpO1xyXG4gICAgICAgICAgICAgICAgICAgICAgICBpZiAoIXJlcy5oZWFkZXJzU2VudCAmJiAhcmVzLndyaXRhYmxlRW5kZWQpIHtcclxuICAgICAgICAgICAgICAgICAgICAgICAgICAgIHJlcy53cml0ZUhlYWQoNTAwKTtcclxuICAgICAgICAgICAgICAgICAgICAgICAgICAgIHJlcy5lbmQoXCJJbnRlcm5hbCBTZXJ2ZXIgRXJyb3JcIik7XHJcbiAgICAgICAgICAgICAgICAgICAgICAgIH1cclxuICAgICAgICAgICAgICAgICAgICB9LFxyXG4gICAgICAgICAgICAgICAgKTtcclxuICAgICAgICAgICAgfVxyXG4gICAgICAgICAgICAvLyDlkIzmraXov5Tlm57ml7blkIzkuIDova7kuovku7blvqrnjq/ph4znm7TmjqXmiorlk43lupTlhpnlm57vvIzkuI3mjpLov5vlvq7ku7vliqHpmJ/liJdcclxuICAgICAgICAgICAgcmVzdWx0ID0gcGVuZGluZ1Jlc3VsdCBhcyBSZXNwb25zZSB8IFJhd1Jlc3BvbnNlUGF5bG9hZDtcclxuICAgICAgICB9IGNhdGNoIChlcnJvcikge1xyXG4gICAgICAgICAgICAvLyDplJnor6/mmL7lvI/mmrTpnLLvvJrkuI3orqnosIPnlKjmlrnlnKjplJnor6/nmoTnirbmgIHkuIvnu6fnu61cclxuICAgICAgICAgICAgY29uc29sZS5lcnJvcihlcnJvcik7XHJcbiAgICAgICAgICAgIGlmICghcmVzLmhlYWRlcnNTZW50ICYmICFyZXMud3JpdGFibGVFbmRlZCkge1xyXG4gICAgICAgICAgICAgICAgcmVzLndyaXRlSGVhZCg1MDApO1xyXG4gICAgICAgICAgICAgICAgcmVzLmVuZChcIkludGVybmFsIFNlcnZlciBFcnJvclwiKTtcclxuICAgICAgICAgICAgfVxyXG4gICAgICAgICAgICByZXR1cm47XHJcbiAgICAgICAgfVxyXG4gICAgICAgIHJldHVybiBkZWxpdmVyQWRhcHRlclJlc3BvbnNlKHN0YXRlLCByZXN1bHQpO1xyXG4gICAgfTtcclxuXHJcbiAgICBjb25zdCBoYW5kbGUgPSAocmVxOiBJbmNvbWluZ01lc3NhZ2UsIHJlczogU2VydmVyUmVzcG9uc2UpOiBQcm9taXNlPHZvaWQ+IHwgdm9pZCA9PiB7XHJcbiAgICAgICAgY29uc3QgYm9keUxpbWl0ID0gb3B0aW9ucy5ib2R5TGltaXQgPz8gTnVtYmVyLlBPU0lUSVZFX0lORklOSVRZO1xyXG4gICAgICAgIGNvbnN0IHN0YXRlOiBBZGFwdGVyU3RhdGUgPSB7XHJcbiAgICAgICAgICAgIGRpc2Nvbm5lY3Q6IGNyZWF0ZURpc2Nvbm5lY3RDb250cm9sbGVyKCksXHJcbiAgICAgICAgICAgIHJlc3BvbnNlUmVhZGVyOiB1bmRlZmluZWQsXHJcbiAgICAgICAgICAgIHJlc3BvbnNlRmluaXNoZWQ6IGZhbHNlLFxyXG4gICAgICAgICAgICByZXEsXHJcbiAgICAgICAgICAgIHJlcyxcclxuICAgICAgICAgICAgYm9keUxpbWl0LFxyXG4gICAgICAgICAgICBib2R5Q2h1bmtzOiB1bmRlZmluZWQsXHJcbiAgICAgICAgICAgIGJvZHlTaXplOiAwLFxyXG4gICAgICAgICAgICBib2R5VG9vTGFyZ2U6IGZhbHNlLFxyXG4gICAgICAgICAgICBib2R5RmluaXNoZWQ6IGZhbHNlLFxyXG4gICAgICAgICAgICBib2R5RGVjbGFyZWRMZW5ndGg6IC0xLFxyXG4gICAgICAgICAgICBjb250aW51ZVJlcXVlc3QsXHJcbiAgICAgICAgfTtcclxuICAgICAgICAocmVxIGFzIGFueSlba0FkYXB0ZXJTdGF0ZV0gPSBzdGF0ZTtcclxuICAgICAgICAocmVzIGFzIGFueSlba0FkYXB0ZXJTdGF0ZV0gPSBzdGF0ZTtcclxuXHJcbiAgICAgICAgLy8g5YWx5Lqr5Zue6LCD77ya5Ye95pWw5byV55So5YWo5bqT5LiA5Lu977yM5q+P6K+35rGC5LiN5YaN5Yib5bu66Zet5YyFXHJcbiAgICAgICAgcmVzLm9uKFwiY2xvc2VcIiwgb25BZGFwdGVyUmVzcG9uc2VDbG9zZSk7XHJcbiAgICAgICAgcmVzLm9uKFwiZXJyb3JcIiwgb25BZGFwdGVyUmVzcG9uc2VFcnJvcik7XHJcbiAgICAgICAgcmVxLm9uKFwiZXJyb3JcIiwgb25BZGFwdGVyUmVxdWVzdEVycm9yKTtcclxuXHJcbiAgICAgICAgY29uc3QgY29udGVudExlbmd0aEhlYWRlciA9IHJlcS5oZWFkZXJzW1wiY29udGVudC1sZW5ndGhcIl07XHJcbiAgICAgICAgY29uc3QgdHJhbnNmZXJFbmNvZGluZyA9IHJlcS5oZWFkZXJzW1widHJhbnNmZXItZW5jb2RpbmdcIl07XHJcbiAgICAgICAgLy8g5rKh5pyJ6ZW/5bqm5LiO5YiG5Z2X5Lyg6L6T5aS055qEIEdFVC9IRUFE44CB5Lul5Y+K5aOw5piO6ZW/5bqm5Li6IDAg55qE6K+35rGC5LiA5a6a5rKh5pyJ6K+35rGC5L2T77ya6Lez6L+H6K+75L2T55uR5ZCs5ZmoXHJcbiAgICAgICAgaWYgKFxyXG4gICAgICAgICAgICB0cmFuc2ZlckVuY29kaW5nID09PSB1bmRlZmluZWQgJiZcclxuICAgICAgICAgICAgKChjb250ZW50TGVuZ3RoSGVhZGVyID09PSB1bmRlZmluZWQgJiYgKHJlcS5tZXRob2QgPT09IFwiR0VUXCIgfHwgcmVxLm1ldGhvZCA9PT0gXCJIRUFEXCIpKVxyXG4gICAgICAgICAgICAgICAgfHwgKGNvbnRlbnRMZW5ndGhIZWFkZXIgIT09IHVuZGVmaW5lZCAmJiBOdW1iZXIoY29udGVudExlbmd0aEhlYWRlcikgPT09IDApKVxyXG4gICAgICAgICkge1xyXG4gICAgICAgICAgICByZXR1cm4gY29udGludWVSZXF1ZXN0KHN0YXRlLCB7IGJ5dGVzOiBudWxsLCB0ZXh0OiBcIlwiLCB0b29MYXJnZTogZmFsc2UgfSk7XHJcbiAgICAgICAgfVxyXG4gICAgICAgIGJlZ2luQWRhcHRlckJvZHlSZWFkKHJlcSwgc3RhdGUpO1xyXG4gICAgICAgIHJldHVybiB1bmRlZmluZWQ7XHJcbiAgICB9O1xyXG5cclxuICAgIHJldHVybiB7IGhhbmRsZSB9O1xyXG59XHJcbiIsIiMhL3Vzci9iaW4vZW52IG5vZGVcbi8vIEB0cy1ub2NoZWNrXG5pbXBvcnQgKiBhcyBodHRwIGZyb20gXCJub2RlOmh0dHBcIjtcbmltcG9ydCB0eXBlIHsgSW5jb21pbmdNZXNzYWdlLCBTZXJ2ZXJSZXNwb25zZSB9IGZyb20gXCJub2RlOmh0dHBcIjtcbmltcG9ydCB7IGNyZWF0ZSB9IGZyb20gXCIuLi9pbmRleC50c1wiO1xuaW1wb3J0IHsgY3JlYXRlTm9kZUFkYXB0ZXIgfSBmcm9tIFwiQG1pbGtpby9ub2RlLWFkYXB0ZXJcIjtcbmltcG9ydCB7IGVudiB9IGZyb20gXCJub2RlOnByb2Nlc3NcIjtcblxuYXN5bmMgZnVuY3Rpb24gYm9vdHN0cmFwKCkge1xuICAvLyBWSVRFX01PREUg57y65aSx5pe25LiN6IO96YCA5YyW5Li6IHRlc3TvvJpsaXN0ZW5lciDku6UgZW52TW9kZSA9PT0gXCJ0ZXN0XCIg5pS+6KGMICRleHBvcnRzIOWGhemDqOerr+eCueS4jiAkZXZlbnQg6YCa6YGT77yMXG4gIC8vIOe8uuecgeWNs+etieS6juaKiuWGhemDqOerr+eCueaatOmcsuWIsOWFrOe9keOAguWQr+WKqOaXtuebtOaOpeWksei0pe+8jOiuqemDqOe9sumFjee9rumUmeivr+eri+WIu+aatOmcsu+8jOiAjOS4jeaYr+mdmem7mOaUvuihjOOAglxuICBjb25zdCBlbnZNb2RlID0gZW52LlZJVEVfTU9ERTtcbiAgaWYgKCFlbnZNb2RlKSB0aHJvdyBuZXcgRXJyb3IoXCJWSVRFX01PREUg5pyq6K6+572u77ya5b+F6aG75pi+5byP5oyH5a6a6L+Q6KGM5qih5byP77yIdGVzdCAvIHByb2QtKiDnrYnvvIlcIik7XG5cbiAgY29uc3Qgd29ybGQgPSBhd2FpdCBjcmVhdGUoe1xuICAgIHBvcnQ6IDkwMDYsXG4gICAgZGV2ZWxvcDogQm9vbGVhbihlbnYuQ09PS0JPT0tfQkFTRV9VUkwpLFxuICAgIGZldGNoRW52OiAoa2V5OiBzdHJpbmcpID0+IGVudltrZXldID8/IHVuZGVmaW5lZCxcbiAgICBvbkV4ZWN1dGVSZXBvcnQ6IGVudi5DT09LQk9PS19CQVNFX1VSTFxuICAgICAgPyAocmVwb3J0OiBhbnkpID0+IHtcbiAgICAgICAgICB0cnkge1xuICAgICAgICAgICAgdm9pZCBmZXRjaChlbnYuQ09PS0JPT0tfQkFTRV9VUkwgKyBcIi9vYnNlcnZlci1hcGkvaW5nZXN0XCIsIHtcbiAgICAgICAgICAgICAgbWV0aG9kOiBcIlBPU1RcIixcbiAgICAgICAgICAgICAgaGVhZGVyczogeyBcImNvbnRlbnQtdHlwZVwiOiBcImFwcGxpY2F0aW9uL2pzb25cIiB9LFxuICAgICAgICAgICAgICBib2R5OiBKU09OLnN0cmluZ2lmeSh7IF9pbmdlc3Q6IFwicmVxdWVzdFwiLCAuLi5yZXBvcnQgfSksXG4gICAgICAgICAgICB9KS5jYXRjaCgoKSA9PiB7fSk7XG4gICAgICAgICAgfSBjYXRjaCB7fVxuICAgICAgICB9XG4gICAgICA6IHVuZGVmaW5lZCxcbiAgfSk7XG5cbiAgLy8g5Y2P6K6u57+76K+R5LiO5pat6L+e6K+t5LmJ57uf5LiA5Lqk57uZ6YCC6YWN5Zmo77yaXG4gIC8vIOivuyBib2R544CB6ZmQ6aKd44CB5ou8IFVSTOOAgemAoCBSZXF1ZXN044CB5Yik5pat6L+e44CB5YaZ5Zue5ZON5bqU6YO95Zyo5LiA5aSE44CCXG4gIGNvbnN0IGFkYXB0ZXIgPSBjcmVhdGVOb2RlQWRhcHRlcihcbiAgICAob3B0aW9ucykgPT4gd29ybGQubGlzdGVuZXIuZmV0Y2gob3B0aW9ucyksXG4gICAge1xuICAgICAgZW52LFxuICAgICAgZW52TW9kZSxcbiAgICAgIHJhd1Jlc3BvbnNlOiB0cnVlLFxuICAgICAgYm9keUxpbWl0OiB3b3JsZC5saXN0ZW5lci5ib2R5TGltaXQsXG4gICAgfSxcbiAgKTtcblxuICBjb25zdCBzZXJ2ZXIgPSBodHRwLmNyZWF0ZVNlcnZlcigocmVxOiBJbmNvbWluZ01lc3NhZ2UsIHJlczogU2VydmVyUmVzcG9uc2UpID0+IHtcbiAgICB2b2lkIGFkYXB0ZXIuaGFuZGxlKHJlcSwgcmVzKTtcbiAgfSk7XG5cbiAgc2VydmVyLmxpc3Rlbih3b3JsZC5saXN0ZW5lci5wb3J0KTtcbn1cblxudm9pZCBib290c3RyYXAoKTsiXSwibWFwcGluZ3MiOiI7Ozs7Ozs7Ozs7Ozs7Ozs7QUFTQSxJQUFJLGFBQTZDO0FBQ2pELElBQUksT0FBOEI7QUFFbEMsSUFBTSxtQkFBbUI7QUFDekIsSUFBTSxvQkFBb0I7QUFDMUIsSUFBTSxrQ0FBa0M7QUFDeEMsSUFBTSxtQ0FBbUM7QUFHekMsSUFBYSxvQkFBb0I7QUFJakMsU0FBUyxpQkFBaUIsaUJBQW1DO0NBQzNELElBQUksUUFBUSxLQUFLLFNBQUEsVUFBMEIsR0FBRyxPQUFPO0NBQ3JELElBQUksUUFBUSxhQUFhLFVBQVUsT0FBTyxtQkFBbUIsU0FBUyxJQUFJLHFCQUFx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