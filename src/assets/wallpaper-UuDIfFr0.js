import { m as __VERSION__ } from "./launcher-CpbhSg1e.js";
import { i as getWebviewWindow, r as getWebviewOrigin } from "./electron-DQoA083K.js";
//#region app/utils/wallpaper.ts
var wallpaperWindows = /* @__PURE__ */ new Map();
var win32Lib = null;
var kernel32Lib = null;
var dwmLib = null;
var enumWindowsProcProto = null;
async function loadKoffi() {
	const mod = await import("koffi");
	return mod.default ?? mod;
}
async function loadWin32Lib() {
	if (process.platform !== "win32") return null;
	if (!win32Lib) win32Lib = (await loadKoffi()).load("user32.dll");
	return win32Lib;
}
/**
* 判定桌面 wallpaper 是否被前台窗口完全覆盖（最大化窗口、独占全屏、Win+D 后的全屏应用等）。
* 任何 Win32 调用失败时返回 false（保持原透传行为，宁可多浪费 CPU 也不要误判导致壁纸失活）。
*/
var desktopObscureCheckLib = null;
var gfwFn = null;
var gwrFn = null;
var mfwFn = null;
var gmiFn = null;
var gcnFn = null;
async function isDesktopObscured() {
	if (process.platform !== "win32") return false;
	try {
		if (!desktopObscureCheckLib) desktopObscureCheckLib = await loadWin32Lib();
		if (!desktopObscureCheckLib) return false;
		if (!gfwFn) gfwFn = desktopObscureCheckLib.func("uintptr_t GetForegroundWindow()");
		if (!gwrFn) gwrFn = desktopObscureCheckLib.func("int32 GetWindowRect(uintptr_t hWnd, _Out_ void *lpRect)");
		if (!mfwFn) mfwFn = desktopObscureCheckLib.func("uintptr_t MonitorFromWindow(uintptr_t hwnd, uint32 dwFlags)");
		if (!gmiFn) gmiFn = desktopObscureCheckLib.func("int32 GetMonitorInfoW(uintptr_t hMonitor, _Out_ void *lpmi)");
		if (!gcnFn) gcnFn = desktopObscureCheckLib.func("int32 GetClassNameW(uintptr_t hWnd, void *lpClassName, int32 nMaxCount)");
		const fgRaw = gfwFn();
		if (!fgRaw || fgRaw === 0) return false;
		const fg = toBigInt(fgRaw);
		const clsBuf = Buffer.alloc(512);
		clsBuf.fill(0);
		const clsLen = gcnFn(fg, clsBuf, 256);
		if (clsLen > 0) {
			const cls = clsBuf.toString("utf16le", 0, clsLen * 2);
			if (cls === "Progman" || cls === "WorkerW") return false;
		}
		const miBuf = Buffer.alloc(40);
		miBuf.writeUInt32LE(40, 0);
		const monRaw = mfwFn(fg, 0);
		if (!monRaw || monRaw === 0) return false;
		const mon = toBigInt(monRaw);
		if (gmiFn(mon, miBuf) === 0) return false;
		const monLeft = miBuf.readInt32LE(20);
		const monTop = miBuf.readInt32LE(24);
		const monRight = miBuf.readInt32LE(28);
		const monBottom = miBuf.readInt32LE(32);
		const rectBuf = Buffer.alloc(16);
		if (gwrFn(fg, rectBuf) === 0) return false;
		const wLeft = rectBuf.readInt32LE(0);
		const wTop = rectBuf.readInt32LE(4);
		const wRight = rectBuf.readInt32LE(8);
		const wBottom = rectBuf.readInt32LE(12);
		return wLeft <= monLeft && wTop <= monTop && wRight >= monRight && wBottom >= monBottom;
	} catch {
		return false;
	}
}
/**
* 从 Buffer 读取 HWND 指针值
* Electron 的 getNativeWindowHandle 在 64 位系统返回 8 字节 Buffer，32 位返回 4 字节
* 统一返回 BigInt 避免精度问题
*/
function readHwnd(buf) {
	if (buf.length <= 4) return BigInt(buf.readUInt32LE(0));
	return buf.readBigUInt64LE(0);
}
/**
* 将值转换为 BigInt（koffi 的 uintptr_t 在 64 位系统返回 number 或 BigInt）
*/
function toBigInt(v) {
	return typeof v === "bigint" ? v : BigInt(v);
}
/**
* 禁用 Win11 DWM 默认圆角，避免壁纸窗口边缘被裁切
*/
async function disableWindowRoundedCorners(hwnd) {
	if (process.platform !== "win32") return;
	try {
		const koffi = await loadKoffi();
		if (!dwmLib) dwmLib = koffi.load("dwmapi.dll");
		const DwmSetWindowAttribute = dwmLib.func("long DwmSetWindowAttribute(uintptr_t hwnd, uint32 attr, void *value, uint32 cbAttribute)");
		const DWMWA_WINDOW_CORNER_PREFERENCE = 33;
		const DWMWCP_DONOTROUND = 1;
		const valueBuf = Buffer.alloc(4);
		valueBuf.writeUInt32LE(DWMWCP_DONOTROUND, 0);
		DwmSetWindowAttribute(hwnd, DWMWA_WINDOW_CORNER_PREFERENCE, valueBuf, 4);
	} catch (e) {
		console.warn("[wallpaper] Failed to disable rounded corners:", e);
	}
}
/**
* 设置窗口为无边框、无圆角、铺满父窗口
* 必须在 SetParent 之后调用，设置 WS_CHILD 等样式
*/
async function setupWindowStyle(hwnd, parentHwnd) {
	if (process.platform !== "win32") return;
	const lib = await loadWin32Lib();
	if (!lib) return;
	const GetWindowLongPtrW = lib.func("intptr_t GetWindowLongPtrW(uintptr_t hWnd, int32 nIndex)");
	const SetWindowLongPtrW = lib.func("intptr_t SetWindowLongPtrW(uintptr_t hWnd, int32 nIndex, intptr_t dwNewLong)");
	const SetWindowPos = lib.func("int32 SetWindowPos(uintptr_t hWnd, uintptr_t hWndInsertAfter, int32 X, int32 Y, int32 cx, int32 cy, uint32 uFlags)");
	const GetClientRect = lib.func("int32 GetClientRect(uintptr_t hWnd, _Out_ void *lpRect)");
	const GWL_STYLE = -16;
	const GWL_EXSTYLE = -20;
	const removeMask = -2160852993n;
	const HWND_BOTTOM = 1;
	let newStyle = BigInt(GetWindowLongPtrW(hwnd, GWL_STYLE)) & removeMask;
	newStyle = newStyle | 1442840576n;
	SetWindowLongPtrW(hwnd, GWL_STYLE, newStyle);
	let newExStyle = BigInt(GetWindowLongPtrW(hwnd, GWL_EXSTYLE)) & -786433n;
	newExStyle = newExStyle | 134217856n;
	SetWindowLongPtrW(hwnd, GWL_EXSTYLE, newExStyle);
	await disableWindowRoundedCorners(hwnd);
	const rectBuf = Buffer.alloc(16);
	GetClientRect(parentHwnd, rectBuf);
	const rectRight = rectBuf.readInt32LE(8);
	const rectBottom = rectBuf.readInt32LE(12);
	console.log(`[wallpaper] Parent client rect: ${rectRight}x${rectBottom}`);
	SetWindowPos(hwnd, HWND_BOTTOM, 0, 0, rectRight, rectBottom, 96);
}
/**
* 查找壁纸层 WorkerW
*
* Windows 11 上 0x052C 可能不触发分裂，但 Progman 内部通常已有一个 WorkerW 子窗口
* （用于壁纸渲染）。这个 WorkerW 就是我们要 SetParent 的目标。
*
* 策略：
* 1. 先在 Progman 内部查找 WorkerW 子窗口
* 2. 如果找不到，发送 0x052C 触发分裂，再在顶层 WorkerW 中查找
*/
async function findWallpaperWorkerW(lib, koffi, progman) {
	const FindWindowExW = lib.func("uintptr_t FindWindowExW(uintptr_t hwndParent, uintptr_t hwndChildAfter, str16 lpszClass, str16 lpszWindow)");
	const workerWInProgmanRaw = FindWindowExW(progman, 0, "WorkerW", 0);
	if (workerWInProgmanRaw) {
		const workerW = toBigInt(workerWInProgmanRaw);
		console.log(`[wallpaper] Found WorkerW inside Progman: ${workerW}`);
		return workerW;
	}
	console.log("[wallpaper] No WorkerW in Progman, sending 0x052C to trigger split...");
	const SendMessageTimeoutW = lib.func("intptr_t SendMessageTimeoutW(uintptr_t hWnd, uint32 msg, uintptr_t wParam, intptr_t lParam, uint32 fuFlags, uint32 uTimeout, _Out_ intptr_t *lpdwResult)");
	const result = [0n];
	SendMessageTimeoutW(progman, 1324, 0n, 0n, 0, 2e3, result);
	console.log(`[wallpaper] SendMessageTimeoutW 0x052C result: ${result[0]}`);
	await new Promise((resolve) => setTimeout(resolve, 200));
	const workerWInProgmanRaw2 = FindWindowExW(progman, 0, "WorkerW", 0);
	if (workerWInProgmanRaw2) {
		const workerW = toBigInt(workerWInProgmanRaw2);
		console.log(`[wallpaper] Found WorkerW inside Progman after 0x052C: ${workerW}`);
		return workerW;
	}
	if (!enumWindowsProcProto) enumWindowsProcProto = koffi.proto("bool __stdcall EnumWindowsProc(uintptr_t hwnd, long lParam)");
	const EnumWindows = lib.func("bool EnumWindows(EnumWindowsProc *cb, long lParam)");
	let defViewParent = null;
	const findCb = (topHandleRaw) => {
		const topHandle = toBigInt(topHandleRaw);
		if (FindWindowExW(topHandle, 0, "SHELLDLL_DefView", 0)) {
			defViewParent = topHandle;
			return false;
		}
		return true;
	};
	const cbReg = koffi.register(findCb, koffi.pointer(enumWindowsProcProto));
	EnumWindows(cbReg, 0);
	koffi.unregister(cbReg);
	if (!defViewParent) {
		console.warn("[wallpaper] SHELLDLL_DefView not found");
		return null;
	}
	console.log(`[wallpaper] SHELLDLL_DefView parent: ${defViewParent}`);
	let current = defViewParent;
	for (let i = 0; i < 32; i++) {
		const nextRaw = FindWindowExW(0, current, "WorkerW", 0);
		if (!nextRaw) break;
		const next = toBigInt(nextRaw);
		if (!FindWindowExW(next, 0, "SHELLDLL_DefView", 0)) {
			console.log(`[wallpaper] Found wallpaper WorkerW (top-level): ${next}`);
			return next;
		}
		current = next;
	}
	console.warn("[wallpaper] Wallpaper WorkerW not found");
	return null;
}
/**
* Windows：将壁纸窗口 SetParent 到桌面壁纸层 WorkerW
*
* 正确流程（Wallpaper Engine 标准做法）：
* 1. 向 Progman 发送 0x052C 消息，触发分裂出 WorkerW
* 2. 找到壁纸层 WorkerW（SHELLDLL_DefView 的兄弟 WorkerW，不含 DefView）
* 3. SetParent 到这个 WorkerW
*
* 分裂后桌面图标层（SHELLDLL_DefView）和壁纸层（WorkerW）是兄弟关系，
* 壁纸层在图标层下方，用户看到的是壁纸 + 图标叠加
*/
async function attachToDesktopLayer(win) {
	if (process.platform !== "win32") return;
	const lib = await loadWin32Lib();
	if (!lib) return;
	const koffi = await loadKoffi();
	const FindWindowW = lib.func("uintptr_t FindWindowW(str16 className, str16 windowName)");
	lib.func("uintptr_t FindWindowExW(uintptr_t hwndParent, uintptr_t hwndChildAfter, str16 lpszClass, str16 lpszWindow)");
	lib.func("intptr_t SendMessageTimeoutW(uintptr_t hWnd, uint32 msg, uintptr_t wParam, intptr_t lParam, uint32 fuFlags, uint32 uTimeout, _Out_ intptr_t *lpdwResult)");
	const SetParent = lib.func("uintptr_t SetParent(uintptr_t hWndChild, uintptr_t hWndNewParent)");
	if (!kernel32Lib) kernel32Lib = koffi.load("kernel32.dll");
	const GetLastError = kernel32Lib.func("uint32 GetLastError()");
	const hwnd = readHwnd(win.getNativeWindowHandle());
	console.log(`[wallpaper] Attaching window HWND=${hwnd}`);
	const progmanRaw = FindWindowW("Progman", 0);
	if (!progmanRaw) {
		console.warn("[wallpaper] Progman not found");
		return;
	}
	const progman = toBigInt(progmanRaw);
	console.log(`[wallpaper] Progman: ${progman}`);
	const workerW = await findWallpaperWorkerW(lib, koffi, progman);
	if (!workerW) {
		console.warn("[wallpaper] WorkerW not found, abort");
		return;
	}
	console.log(`[wallpaper] SetParent to WorkerW: ${workerW}`);
	const prevParent = SetParent(hwnd, workerW);
	const err1 = GetLastError();
	console.log(`[wallpaper] SetParent: prev=${prevParent}, err=${err1}`);
	await setupWindowStyle(hwnd, workerW);
}
/**
* 构建壁纸窗口加载的 URL（携带与主窗口相同的 electron 凭据 + wallpaper=1 标记）
*/
function buildWallpaperUrl(display) {
	const url = new URL(getWebviewOrigin());
	url.pathname = "/oc/";
	url.searchParams.set("mode", "electron");
	url.searchParams.set("shellVersion", __VERSION__);
	url.searchParams.set("electronPort", electronPort.toString());
	url.searchParams.set("electronToken", globalThis.electronToken);
	if (globalThis.milkioTestEnv) url.searchParams.set("milkioTestEnv", globalThis.milkioTestEnv);
	url.searchParams.set("wallpaper", "1");
	url.searchParams.set("displayId", String(display.id));
	return url.toString();
}
/**
* 为指定显示器创建壁纸窗口（不立即 show）
*/
function createWallpaperWindow(display) {
	const { x, y, width, height } = display.bounds;
	const baseOptions = {
		x,
		y,
		width,
		height,
		frame: false,
		thickFrame: false,
		show: false,
		skipTaskbar: true,
		hasShadow: false,
		focusable: false,
		movable: false,
		resizable: false,
		minimizable: false,
		maximizable: false,
		fullscreenable: false,
		webPreferences: {
			devTools: false,
			nodeIntegration: false,
			contextIsolation: true,
			sandbox: true,
			backgroundThrottling: false
		}
	};
	if (process.platform === "darwin") {
		baseOptions.type = "desktop";
		baseOptions.enableLargerThanScreen = true;
	}
	const win = new electron.BrowserWindow(baseOptions);
	win.webContents.on("will-navigate", (event, url) => {
		if (url.startsWith(getWebviewOrigin())) return;
		event.preventDefault();
		electron.shell.openExternal(url);
	});
	win.webContents.setWindowOpenHandler(({ url }) => {
		electron.shell.openExternal(url);
		return { action: "deny" };
	});
	win.loadURL(buildWallpaperUrl(display));
	return win;
}
/**
* 设置壁纸：为所有显示器创建壁纸窗口
*/
async function setWallpaper() {
	await cancelWallpaper();
	const displays = electron.screen.getAllDisplays();
	for (const display of displays) {
		const win = createWallpaperWindow(display);
		wallpaperWindows.set(display.id, win);
		if (process.platform === "win32") await attachToDesktopLayer(win);
		win.showInactive();
	}
	if (process.platform === "win32") {
		await installMouseHook();
		await installWheelHook();
	}
}
/**
* 取消壁纸：销毁所有壁纸窗口
*/
async function cancelWallpaper() {
	if (process.platform === "win32") await uninstallMouseHook();
	for (const win of wallpaperWindows.values()) if (!win.isDestroyed()) win.destroy();
	wallpaperWindows.clear();
}
/**
* 处理显示器变化：壁纸激活时动态增删、重排窗口
*/
async function handleDisplayChange() {
	if (wallpaperWindows.size === 0) return;
	const displays = electron.screen.getAllDisplays();
	const currentIds = new Set(wallpaperWindows.keys());
	const newIds = new Set(displays.map((d) => d.id));
	for (const id of currentIds) if (!newIds.has(id)) {
		const win = wallpaperWindows.get(id);
		if (win && !win.isDestroyed()) win.destroy();
		wallpaperWindows.delete(id);
	}
	for (const display of displays) if (!wallpaperWindows.has(display.id)) {
		const win = createWallpaperWindow(display);
		wallpaperWindows.set(display.id, win);
		if (process.platform === "win32") await attachToDesktopLayer(win);
		win.showInactive();
	} else {
		const win = wallpaperWindows.get(display.id);
		if (!win.isDestroyed()) {
			const { x, y, width, height } = display.bounds;
			win.setBounds({
				x,
				y,
				width,
				height
			});
		}
	}
}
/**
* 获取当前壁纸状态
*/
function isWallpaperActive() {
	return wallpaperWindows.size > 0;
}
/**
* 安装鼠标事件透传
*
* 方案：用 GetAsyncKeyState 轮询鼠标按键状态 + screen.getCursorScreenPoint 获取鼠标位置，
* 通过 Electron webContents.sendInputEvent 注入到壁纸窗口。
*
* 不使用 WH_MOUSE_LL 全局钩子，因为 koffi 回调在 Electron 主进程消息循环中无法被正确调度。
* 轮询方案简单可靠，且兼容触摸屏（触摸会被系统转为鼠标状态）。
*/
var mousePollTimer = null;
var obscureCheckTimer = null;
var lastCursorPos = {
	x: -1,
	y: -1
};
var lastButtonStates = {
	left: false,
	right: false,
	middle: false
};
async function installMouseHook() {
	if (process.platform !== "win32") return;
	if (mousePollTimer) return;
	const lib = await loadWin32Lib();
	if (!lib) return;
	const GetAsyncKeyState = lib.func("int16 GetAsyncKeyState(int32 vKey)");
	const GetForegroundWindow = lib.func("uintptr_t GetForegroundWindow()");
	const GetClassNameW = lib.func("int32 GetClassNameW(uintptr_t hWnd, void *lpClassName, int32 nMaxCount)");
	const classNameBuf = Buffer.alloc(512);
	const isDesktopForeground = () => {
		classNameBuf.fill(0);
		const fg = GetForegroundWindow();
		if (!fg || fg === 0n) return false;
		const len = GetClassNameW(fg, classNameBuf, 256);
		if (len <= 0) return false;
		const cls = classNameBuf.toString("utf16le", 0, len * 2);
		return cls === "Progman" || cls === "WorkerW";
	};
	let desktopObscured = false;
	const pollInterval = 40;
	obscureCheckTimer = setInterval(() => {
		isDesktopObscured().then((v) => {
			desktopObscured = v;
		});
	}, 250);
	mousePollTimer = setInterval(() => {
		if (wallpaperWindows.size === 0) return;
		if (!isDesktopForeground()) {
			lastCursorPos = {
				x: -1,
				y: -1
			};
			lastButtonStates = {
				left: false,
				right: false,
				middle: false
			};
			if (desktopObscured) return;
			for (const win of wallpaperWindows.values()) {
				if (win.isDestroyed()) continue;
				const bounds = win.getBounds();
				const centerX = Math.floor(bounds.width / 2);
				const centerY = Math.floor(bounds.height / 2);
				win.webContents.sendInputEvent({
					type: "mouseMove",
					x: centerX,
					y: centerY
				});
			}
			return;
		}
		const leftDown = (GetAsyncKeyState(1) & 32768) !== 0;
		const rightDown = (GetAsyncKeyState(2) & 32768) !== 0;
		const middleDown = (GetAsyncKeyState(4) & 32768) !== 0;
		const pos = electron.screen.getCursorScreenPoint();
		let targetWin = null;
		for (const win of wallpaperWindows.values()) {
			if (win.isDestroyed()) continue;
			const bounds = win.getBounds();
			if (pos.x >= bounds.x && pos.x < bounds.x + bounds.width && pos.y >= bounds.y && pos.y < bounds.y + bounds.height) {
				targetWin = win;
				break;
			}
		}
		if (!targetWin) {
			lastCursorPos = pos;
			lastButtonStates = {
				left: leftDown,
				right: rightDown,
				middle: middleDown
			};
			return;
		}
		const bounds = targetWin.getBounds();
		const x = pos.x - bounds.x;
		const y = pos.y - bounds.y;
		if (pos.x !== lastCursorPos.x || pos.y !== lastCursorPos.y) targetWin.webContents.sendInputEvent({
			type: "mouseMove",
			x,
			y
		});
		if (leftDown !== lastButtonStates.left) targetWin.webContents.sendInputEvent({
			type: leftDown ? "mouseDown" : "mouseUp",
			x,
			y,
			button: "left",
			clickCount: 1
		});
		if (rightDown !== lastButtonStates.right) targetWin.webContents.sendInputEvent({
			type: rightDown ? "mouseDown" : "mouseUp",
			x,
			y,
			button: "right",
			clickCount: 1
		});
		if (middleDown !== lastButtonStates.middle) targetWin.webContents.sendInputEvent({
			type: middleDown ? "mouseDown" : "mouseUp",
			x,
			y,
			button: "middle",
			clickCount: 1
		});
		lastCursorPos = pos;
		lastButtonStates = {
			left: leftDown,
			right: rightDown,
			middle: middleDown
		};
	}, pollInterval);
	console.log("[wallpaper] Mouse poll started (40ms interval, desktop-only)");
}
/**
* 安装鼠标滚轮透传
*
* 滚轮无法通过 GetAsyncKeyState 轮询获取（是事件而非状态）。
* 方案：用 RawInput + hookWindowMessage(WM_INPUT) + GetRawInputData。
*
* 关键点：
* - 用 RIDEV_INPUTSINK 注册 RawInput 到主窗口（即使主窗口不在前台也接收输入）
* - MSDN 明确规定 RIDEV_NOQUEUE 不能与 RIDEV_INPUTSINK 组合，所以事件会以 WM_INPUT 投递
* - Electron 的 hookWindowMessage callback 在 UI 线程同步执行（通过 v8::Locker），
*   HRAWINPUT 句柄在 callback 期间仍然有效，可以安全调用 GetRawInputData
* - callback 中再次检查前台窗口是否为桌面（Progman/WorkerW），避免非桌面场景误触发
*
* 主窗口永远存在（close 被拦截为 hide），是注册 RawInput 的理想载体。
*/
var wheelHookInstalled = false;
var wheelHookMainWin = null;
var getRawInputDataFn = null;
var getForegroundWindowFn = null;
var getClassNameWFn = null;
var WM_INPUT = 255;
var RID_INPUT = 268435459;
var RIM_TYPEMOUSE = 0;
var RAWINPUTHEADER_SIZE = 24;
var rawInputDataBuf = Buffer.alloc(1024);
var rawInputSizeBuf = Buffer.alloc(4);
var classNameBufWheel = Buffer.alloc(512);
function isDesktopForegroundByWin32() {
	if (!getForegroundWindowFn || !getClassNameWFn) return false;
	const fg = getForegroundWindowFn();
	if (!fg || fg === 0n) return false;
	classNameBufWheel.fill(0);
	const len = getClassNameWFn(fg, classNameBufWheel, 256);
	if (len <= 0) return false;
	const cls = classNameBufWheel.toString("utf16le", 0, len * 2);
	return cls === "Progman" || cls === "WorkerW";
}
async function installWheelHook() {
	if (process.platform !== "win32") return;
	if (wheelHookInstalled) return;
	const mainWin = await getWebviewWindow();
	if (mainWin.isDestroyed()) return;
	const lib = await loadWin32Lib();
	if (!lib) return;
	const RegisterRawInputDevices = lib.func("uint32 RegisterRawInputDevices(void *pRawInputDevices, uint32 uiNumDevices, uint32 cbSize)");
	getRawInputDataFn = lib.func("uint32 GetRawInputData(uintptr_t hRawInput, uint32 uiCommand, void *pData, void *pcbSize, uint32 cbSizeHeader)");
	getForegroundWindowFn = lib.func("uintptr_t GetForegroundWindow()");
	getClassNameWFn = lib.func("int32 GetClassNameW(uintptr_t hWnd, void *lpClassName, int32 nMaxCount)");
	const koffiForErr = await loadKoffi();
	if (!kernel32Lib) kernel32Lib = koffiForErr.load("kernel32.dll");
	const GetLastError = kernel32Lib.func("uint32 GetLastError()");
	const mainHwnd = readHwnd(mainWin.getNativeWindowHandle());
	const rid = Buffer.alloc(16);
	rid.writeUInt16LE(1, 0);
	rid.writeUInt16LE(2, 2);
	rid.writeUInt32LE(256, 4);
	rid.writeBigUInt64LE(mainHwnd, 8);
	const ok = RegisterRawInputDevices(rid, 1, 16);
	const err = GetLastError();
	console.log(`[wallpaper] RegisterRawInputDevices: ok=${ok} err=${err}`);
	if (ok === 0) {
		console.warn(`[wallpaper] RegisterRawInputDevices failed`);
		return;
	}
	wheelHookMainWin = mainWin;
	let wheelEventCount = 0;
	mainWin.hookWindowMessage(WM_INPUT, (wParam, lParam) => {
		try {
			if (wallpaperWindows.size === 0) return;
			if (!isDesktopForegroundByWin32()) return;
			if (!getRawInputDataFn) return;
			const hRawInput = lParam.length >= 8 ? lParam.readBigUInt64LE(0) : BigInt(lParam.readUInt32LE(0));
			rawInputSizeBuf.writeUInt32LE(rawInputDataBuf.length, 0);
			const result = getRawInputDataFn(hRawInput, RID_INPUT, rawInputDataBuf, rawInputSizeBuf, RAWINPUTHEADER_SIZE);
			if (result === 0 || result === 4294967295) {
				if (wheelEventCount === 0) {
					const lastErr = GetLastError();
					console.warn(`[wallpaper] GetRawInputData failed: result=${result} err=${lastErr}`);
				}
				return;
			}
			if (rawInputDataBuf.readUInt32LE(0) !== RIM_TYPEMOUSE) return;
			const ulButtons = rawInputDataBuf.readUInt32LE(28);
			if ((ulButtons & 1024) !== 0) {
				const usButtonDataRaw = ulButtons >>> 16 & 65535;
				const delta = usButtonDataRaw > 32767 ? usButtonDataRaw - 65536 : usButtonDataRaw;
				wheelEventCount++;
				if (wheelEventCount <= 3) console.log(`[wallpaper] Wheel event: delta=${delta} (count=${wheelEventCount})`);
				const pos = electron.screen.getCursorScreenPoint();
				for (const win of wallpaperWindows.values()) {
					if (win.isDestroyed()) continue;
					const bounds = win.getBounds();
					if (pos.x >= bounds.x && pos.x < bounds.x + bounds.width && pos.y >= bounds.y && pos.y < bounds.y + bounds.height) {
						win.webContents.sendInputEvent({
							type: "mouseWheel",
							x: pos.x - bounds.x,
							y: pos.y - bounds.y,
							deltaX: 0,
							deltaY: delta
						});
						break;
					}
				}
			}
		} catch (e) {
			console.error("[wallpaper] WM_INPUT callback error:", e);
		}
	});
	wheelHookInstalled = true;
	console.log("[wallpaper] Wheel hook installed (WM_INPUT hook mode)");
}
/**
* 卸载鼠标轮询
*/
async function uninstallMouseHook() {
	if (process.platform !== "win32") return;
	if (mousePollTimer) {
		clearInterval(mousePollTimer);
		mousePollTimer = null;
	}
	if (obscureCheckTimer) {
		clearInterval(obscureCheckTimer);
		obscureCheckTimer = null;
	}
	lastCursorPos = {
		x: -1,
		y: -1
	};
	lastButtonStates = {
		left: false,
		right: false,
		middle: false
	};
	if (wheelHookMainWin && !wheelHookMainWin.isDestroyed()) try {
		wheelHookMainWin.unhookWindowMessage(WM_INPUT);
	} catch {}
	wheelHookInstalled = false;
	wheelHookMainWin = null;
	getRawInputDataFn = null;
	getForegroundWindowFn = null;
	getClassNameWFn = null;
	console.log("[wallpaper] Mouse poll stopped");
}
//#endregion
export { cancelWallpaper, handleDisplayChange, isWallpaperActive, setWallpaper };

//# sourceMappingURL=data:application/json;charset=utf-8;base64,eyJ2ZXJzaW9uIjozLCJmaWxlIjoid2FsbHBhcGVyLVV1RElmRnIwLmpzIiwibmFtZXMiOltdLCJzb3VyY2VzIjpbIi4uLy4uL2FwcC91dGlscy93YWxscGFwZXIudHMiXSwic291cmNlc0NvbnRlbnQiOlsiaW1wb3J0IHR5cGUgKiBhcyBfZWxlY3Ryb24gZnJvbSAnZWxlY3Ryb24nO1xuaW1wb3J0IHsgX19WRVJTSU9OX18gfSBmcm9tICcuLi9fX1ZFUlNJT05fXyc7XG5pbXBvcnQgeyBnZXRXZWJ2aWV3T3JpZ2luLCBnZXRXZWJ2aWV3V2luZG93IH0gZnJvbSAnLi9lbGVjdHJvbi50cyc7XG5cbi8vIOWjgee6uOeql+WPoyBNYXDvvJpkaXNwbGF5SWQg4oaSIEJyb3dzZXJXaW5kb3dcbmNvbnN0IHdhbGxwYXBlcldpbmRvd3MgPSBuZXcgTWFwPG51bWJlciwgX2VsZWN0cm9uLkJyb3dzZXJXaW5kb3c+KCk7XG5cbi8vIFdpbmRvd3Mg5LiT55So77yaa29mZmkg5bu26L+f5Yqg6L2977yI5LuFIFdpbmRvd3Mg5bmz5Y+w5L2/55So77yJXG5sZXQgd2luMzJMaWI6IFJldHVyblR5cGU8dHlwZW9mIGltcG9ydCgna29mZmknKS5sb2FkPiB8IG51bGwgPSBudWxsO1xubGV0IGtlcm5lbDMyTGliOiBSZXR1cm5UeXBlPHR5cGVvZiBpbXBvcnQoJ2tvZmZpJykubG9hZD4gfCBudWxsID0gbnVsbDtcbmxldCBkd21MaWI6IFJldHVyblR5cGU8dHlwZW9mIGltcG9ydCgna29mZmknKS5sb2FkPiB8IG51bGwgPSBudWxsO1xuXG4vLyBrb2ZmaSDnsbvlnovlrprkuYnnvJPlrZjvvIjpgb/lhY3ph43lpI3ms6jlhozlr7zoh7QgRHVwbGljYXRlIHR5cGUgbmFtZSDplJnor6/vvIlcbmxldCBlbnVtV2luZG93c1Byb2NQcm90bzogUmV0dXJuVHlwZTx0eXBlb2YgaW1wb3J0KCdrb2ZmaScpLnByb3RvPiB8IG51bGwgPSBudWxsO1xuXG5hc3luYyBmdW5jdGlvbiBsb2FkS29mZmkoKSB7XG4gIGNvbnN0IG1vZCA9IGF3YWl0IGltcG9ydCgna29mZmknKTtcbiAgLy8gQ0pTIOaooeWdl+WcqCBFU00g5Lit6YCa6L+HIGRlZmF1bHQg6K6/6ZeuIG1vZHVsZS5leHBvcnRzXG4gIHJldHVybiAobW9kIGFzIHsgZGVmYXVsdD86IHR5cGVvZiBpbXBvcnQoJ2tvZmZpJykgfSkuZGVmYXVsdCA/PyBtb2Q7XG59XG5cbmFzeW5jIGZ1bmN0aW9uIGxvYWRXaW4zMkxpYigpIHtcbiAgaWYgKHByb2Nlc3MucGxhdGZvcm0gIT09ICd3aW4zMicpIHJldHVybiBudWxsO1xuICBpZiAoIXdpbjMyTGliKSB7XG4gICAgY29uc3Qga29mZmkgPSBhd2FpdCBsb2FkS29mZmkoKTtcbiAgICB3aW4zMkxpYiA9IGtvZmZpLmxvYWQoJ3VzZXIzMi5kbGwnKTtcbiAgfVxuICByZXR1cm4gd2luMzJMaWI7XG59XG5cbi8qKlxuICog5Yik5a6a5qGM6Z2iIHdhbGxwYXBlciDmmK/lkKbooqvliY3lj7Dnqpflj6Plrozlhajopobnm5bvvIjmnIDlpKfljJbnqpflj6PjgIHni6zljaDlhajlsY/jgIFXaW4rRCDlkI7nmoTlhajlsY/lupTnlKjnrYnvvInjgIJcbiAqIOS7u+S9lSBXaW4zMiDosIPnlKjlpLHotKXml7bov5Tlm54gZmFsc2XvvIjkv53mjIHljp/pgI/kvKDooYzkuLrvvIzlroHlj6/lpJrmtarotLkgQ1BVIOS5n+S4jeimgeivr+WIpOWvvOiHtOWjgee6uOWksea0u++8ieOAglxuICovXG5sZXQgZGVza3RvcE9ic2N1cmVDaGVja0xpYjogUmV0dXJuVHlwZTx0eXBlb2YgaW1wb3J0KCdrb2ZmaScpLmxvYWQ+IHwgbnVsbCA9IG51bGw7XG5sZXQgZ2Z3Rm46ICgoLi4uYXJnczogdW5rbm93bltdKSA9PiBudW1iZXIpIHwgbnVsbCA9IG51bGw7XG5sZXQgZ3dyRm46ICgoLi4uYXJnczogdW5rbm93bltdKSA9PiBudW1iZXIpIHwgbnVsbCA9IG51bGw7XG5sZXQgbWZ3Rm46ICgoLi4uYXJnczogdW5rbm93bltdKSA9PiBudW1iZXIpIHwgbnVsbCA9IG51bGw7XG5sZXQgZ21pRm46ICgoLi4uYXJnczogdW5rbm93bltdKSA9PiBudW1iZXIpIHwgbnVsbCA9IG51bGw7XG5sZXQgZ2NuRm46ICgoLi4uYXJnczogdW5rbm93bltdKSA9PiBudW1iZXIpIHwgbnVsbCA9IG51bGw7XG5cbmFzeW5jIGZ1bmN0aW9uIGlzRGVza3RvcE9ic2N1cmVkKCk6IFByb21pc2U8Ym9vbGVhbj4ge1xuICBpZiAocHJvY2Vzcy5wbGF0Zm9ybSAhPT0gJ3dpbjMyJykgcmV0dXJuIGZhbHNlO1xuICB0cnkge1xuICAgIGlmICghZGVza3RvcE9ic2N1cmVDaGVja0xpYikgZGVza3RvcE9ic2N1cmVDaGVja0xpYiA9IGF3YWl0IGxvYWRXaW4zMkxpYigpO1xuICAgIGlmICghZGVza3RvcE9ic2N1cmVDaGVja0xpYikgcmV0dXJuIGZhbHNlO1xuICAgIGlmICghZ2Z3Rm4pIGdmd0ZuID0gZGVza3RvcE9ic2N1cmVDaGVja0xpYi5mdW5jKCd1aW50cHRyX3QgR2V0Rm9yZWdyb3VuZFdpbmRvdygpJyk7XG4gICAgaWYgKCFnd3JGbikgZ3dyRm4gPSBkZXNrdG9wT2JzY3VyZUNoZWNrTGliLmZ1bmMoJ2ludDMyIEdldFdpbmRvd1JlY3QodWludHB0cl90IGhXbmQsIF9PdXRfIHZvaWQgKmxwUmVjdCknKTtcbiAgICBpZiAoIW1md0ZuKSBtZndGbiA9IGRlc2t0b3BPYnNjdXJlQ2hlY2tMaWIuZnVuYygndWludHB0cl90IE1vbml0b3JGcm9tV2luZG93KHVpbnRwdHJfdCBod25kLCB1aW50MzIgZHdGbGFncyknKTtcbiAgICBpZiAoIWdtaUZuKSBnbWlGbiA9IGRlc2t0b3BPYnNjdXJlQ2hlY2tMaWIuZnVuYygnaW50MzIgR2V0TW9uaXRvckluZm9XKHVpbnRwdHJfdCBoTW9uaXRvciwgX091dF8gdm9pZCAqbHBtaSknKTtcbiAgICBpZiAoIWdjbkZuKSBnY25GbiA9IGRlc2t0b3BPYnNjdXJlQ2hlY2tMaWIuZnVuYygnaW50MzIgR2V0Q2xhc3NOYW1lVyh1aW50cHRyX3QgaFduZCwgdm9pZCAqbHBDbGFzc05hbWUsIGludDMyIG5NYXhDb3VudCknKTtcblxuICAgIGNvbnN0IGZnUmF3ID0gZ2Z3Rm4oKTtcbiAgICBpZiAoIWZnUmF3IHx8IGZnUmF3ID09PSAwKSByZXR1cm4gZmFsc2U7XG4gICAgY29uc3QgZmcgPSB0b0JpZ0ludChmZ1Jhdyk7XG5cbiAgICAvLyDmoYzpnaLoh6rouqvlnKjliY3lj7DvvJrmnKrpga7kvY9cbiAgICBjb25zdCBjbHNCdWYgPSBCdWZmZXIuYWxsb2MoNTEyKTtcbiAgICBjbHNCdWYuZmlsbCgwKTtcbiAgICBjb25zdCBjbHNMZW4gPSBnY25GbihmZywgY2xzQnVmLCAyNTYpO1xuICAgIGlmIChjbHNMZW4gPiAwKSB7XG4gICAgICBjb25zdCBjbHMgPSBjbHNCdWYudG9TdHJpbmcoJ3V0ZjE2bGUnLCAwLCBjbHNMZW4gKiAyKTtcbiAgICAgIGlmIChjbHMgPT09ICdQcm9nbWFuJyB8fCBjbHMgPT09ICdXb3JrZXJXJykgcmV0dXJuIGZhbHNlO1xuICAgIH1cblxuICAgIC8vIE1PTklUT1JJTkZPOiBEV09SRCBjYlNpemUoNCkgKyBSRUNUIHJjTW9uaXRvcigxNikgKyBSRUNUIHJjV29yaygxNikgKyBEV09SRCBkd0ZsYWdzKDQpID0gNDAgYnl0ZXNcbiAgICBjb25zdCBtaUJ1ZiA9IEJ1ZmZlci5hbGxvYyg0MCk7XG4gICAgbWlCdWYud3JpdGVVSW50MzJMRSg0MCwgMCk7XG4gICAgY29uc3QgbW9uUmF3ID0gbWZ3Rm4oZmcsIDAgLyogTU9OSVRPUl9ERUZBVUxUVE9OVUxMICovKTtcbiAgICBpZiAoIW1vblJhdyB8fCBtb25SYXcgPT09IDApIHJldHVybiBmYWxzZTtcbiAgICBjb25zdCBtb24gPSB0b0JpZ0ludChtb25SYXcpO1xuICAgIGlmIChnbWlGbihtb24sIG1pQnVmKSA9PT0gMCkgcmV0dXJuIGZhbHNlO1xuICAgIC8vIHJjV29yayDkvY3kuo4gcmNNb25pdG9yIOS5i+WQju+8iOWBj+enuyAyMO+8ie+8muacgOWkp+WMlueql+WPo+eahCBHZXRXaW5kb3dSZWN0IOetieS6jiByY1dvcmvvvIjkuI3lkKvku7vliqHmoI/vvInvvIxcbiAgICAvLyDnlKggcmNNb25pdG9yIOavlOWvueS8muaKiuacgOWkp+WMlueql+WPo+WIpOS4uuacqumBruaMoe+8jOaVheS7pSByY1dvcmsg5Li65YeGXG4gICAgY29uc3QgbW9uTGVmdCA9IG1pQnVmLnJlYWRJbnQzMkxFKDIwKTtcbiAgICBjb25zdCBtb25Ub3AgPSBtaUJ1Zi5yZWFkSW50MzJMRSgyNCk7XG4gICAgY29uc3QgbW9uUmlnaHQgPSBtaUJ1Zi5yZWFkSW50MzJMRSgyOCk7XG4gICAgY29uc3QgbW9uQm90dG9tID0gbWlCdWYucmVhZEludDMyTEUoMzIpO1xuXG4gICAgLy8gUkVDVDogbGVmdCg0KSArIHRvcCg0KSArIHJpZ2h0KDQpICsgYm90dG9tKDQpXG4gICAgY29uc3QgcmVjdEJ1ZiA9IEJ1ZmZlci5hbGxvYygxNik7XG4gICAgaWYgKGd3ckZuKGZnLCByZWN0QnVmKSA9PT0gMCkgcmV0dXJuIGZhbHNlO1xuICAgIGNvbnN0IHdMZWZ0ID0gcmVjdEJ1Zi5yZWFkSW50MzJMRSgwKTtcbiAgICBjb25zdCB3VG9wID0gcmVjdEJ1Zi5yZWFkSW50MzJMRSg0KTtcbiAgICBjb25zdCB3UmlnaHQgPSByZWN0QnVmLnJlYWRJbnQzMkxFKDgpO1xuICAgIGNvbnN0IHdCb3R0b20gPSByZWN0QnVmLnJlYWRJbnQzMkxFKDEyKTtcblxuICAgIC8vIOWJjeWPsOeql+WPo+efqeW9ouWujOWFqOimhuebluWFtuaJgOWcqOaYvuekuuWZqOeahCByY1dvcmvvvIjlkKvmnIDlpKfljJbnqpflj6PvvInvvJrliKTlrprkuLrlrozlhajpga7mjKHmoYzpnaJcbiAgICByZXR1cm4gd0xlZnQgPD0gbW9uTGVmdCAmJiB3VG9wIDw9IG1vblRvcCAmJiB3UmlnaHQgPj0gbW9uUmlnaHQgJiYgd0JvdHRvbSA+PSBtb25Cb3R0b207XG4gIH0gY2F0Y2gge1xuICAgIHJldHVybiBmYWxzZTtcbiAgfVxufVxuXG4vKipcbiAqIOS7jiBCdWZmZXIg6K+75Y+WIEhXTkQg5oyH6ZKI5YC8XG4gKiBFbGVjdHJvbiDnmoQgZ2V0TmF0aXZlV2luZG93SGFuZGxlIOWcqCA2NCDkvY3ns7vnu5/ov5Tlm54gOCDlrZfoioIgQnVmZmVy77yMMzIg5L2N6L+U5ZueIDQg5a2X6IqCXG4gKiDnu5/kuIDov5Tlm54gQmlnSW50IOmBv+WFjeeyvuW6pumXrumimFxuICovXG5mdW5jdGlvbiByZWFkSHduZChidWY6IEJ1ZmZlcik6IGJpZ2ludCB7XG4gIGlmIChidWYubGVuZ3RoIDw9IDQpIHtcbiAgICByZXR1cm4gQmlnSW50KGJ1Zi5yZWFkVUludDMyTEUoMCkpO1xuICB9XG4gIHJldHVybiBidWYucmVhZEJpZ1VJbnQ2NExFKDApO1xufVxuXG4vKipcbiAqIOWwhuWAvOi9rOaNouS4uiBCaWdJbnTvvIhrb2ZmaSDnmoQgdWludHB0cl90IOWcqCA2NCDkvY3ns7vnu5/ov5Tlm54gbnVtYmVyIOaIliBCaWdJbnTvvIlcbiAqL1xuZnVuY3Rpb24gdG9CaWdJbnQodjogYmlnaW50IHwgbnVtYmVyKTogYmlnaW50IHtcbiAgcmV0dXJuIHR5cGVvZiB2ID09PSAnYmlnaW50JyA/IHYgOiBCaWdJbnQodik7XG59XG5cbi8qKlxuICog56aB55SoIFdpbjExIERXTSDpu5jorqTlnIbop5LvvIzpgb/lhY3lo4Hnurjnqpflj6PovrnnvJjooqvoo4HliIdcbiAqL1xuYXN5bmMgZnVuY3Rpb24gZGlzYWJsZVdpbmRvd1JvdW5kZWRDb3JuZXJzKGh3bmQ6IGJpZ2ludCk6IFByb21pc2U8dm9pZD4ge1xuICBpZiAocHJvY2Vzcy5wbGF0Zm9ybSAhPT0gJ3dpbjMyJykgcmV0dXJuO1xuXG4gIHRyeSB7XG4gICAgY29uc3Qga29mZmkgPSBhd2FpdCBsb2FkS29mZmkoKTtcbiAgICBpZiAoIWR3bUxpYikgZHdtTGliID0ga29mZmkubG9hZCgnZHdtYXBpLmRsbCcpO1xuICAgIGNvbnN0IER3bVNldFdpbmRvd0F0dHJpYnV0ZSA9IGR3bUxpYi5mdW5jKCdsb25nIER3bVNldFdpbmRvd0F0dHJpYnV0ZSh1aW50cHRyX3QgaHduZCwgdWludDMyIGF0dHIsIHZvaWQgKnZhbHVlLCB1aW50MzIgY2JBdHRyaWJ1dGUpJyk7XG5cbiAgICBjb25zdCBEV01XQV9XSU5ET1dfQ09STkVSX1BSRUZFUkVOQ0UgPSAzMztcbiAgICBjb25zdCBEV01XQ1BfRE9OT1RST1VORCA9IDE7XG4gICAgY29uc3QgdmFsdWVCdWYgPSBCdWZmZXIuYWxsb2MoNCk7XG4gICAgdmFsdWVCdWYud3JpdGVVSW50MzJMRShEV01XQ1BfRE9OT1RST1VORCwgMCk7XG4gICAgRHdtU2V0V2luZG93QXR0cmlidXRlKGh3bmQsIERXTVdBX1dJTkRPV19DT1JORVJfUFJFRkVSRU5DRSwgdmFsdWVCdWYsIDQpO1xuICB9IGNhdGNoIChlKSB7XG4gICAgY29uc29sZS53YXJuKCdbd2FsbHBhcGVyXSBGYWlsZWQgdG8gZGlzYWJsZSByb3VuZGVkIGNvcm5lcnM6JywgZSk7XG4gIH1cbn1cblxuLyoqXG4gKiDorr7nva7nqpflj6PkuLrml6DovrnmoYbjgIHml6DlnIbop5LjgIHpk7rmu6HniLbnqpflj6NcbiAqIOW/hemhu+WcqCBTZXRQYXJlbnQg5LmL5ZCO6LCD55So77yM6K6+572uIFdTX0NISUxEIOetieagt+W8j1xuICovXG5hc3luYyBmdW5jdGlvbiBzZXR1cFdpbmRvd1N0eWxlKGh3bmQ6IGJpZ2ludCwgcGFyZW50SHduZDogYmlnaW50KTogUHJvbWlzZTx2b2lkPiB7XG4gIGlmIChwcm9jZXNzLnBsYXRmb3JtICE9PSAnd2luMzInKSByZXR1cm47XG5cbiAgY29uc3QgbGliID0gYXdhaXQgbG9hZFdpbjMyTGliKCk7XG4gIGlmICghbGliKSByZXR1cm47XG5cbiAgY29uc3QgR2V0V2luZG93TG9uZ1B0clcgPSBsaWIuZnVuYygnaW50cHRyX3QgR2V0V2luZG93TG9uZ1B0clcodWludHB0cl90IGhXbmQsIGludDMyIG5JbmRleCknKTtcbiAgY29uc3QgU2V0V2luZG93TG9uZ1B0clcgPSBsaWIuZnVuYygnaW50cHRyX3QgU2V0V2luZG93TG9uZ1B0clcodWludHB0cl90IGhXbmQsIGludDMyIG5JbmRleCwgaW50cHRyX3QgZHdOZXdMb25nKScpO1xuICBjb25zdCBTZXRXaW5kb3dQb3MgPSBsaWIuZnVuYygnaW50MzIgU2V0V2luZG93UG9zKHVpbnRwdHJfdCBoV25kLCB1aW50cHRyX3QgaFduZEluc2VydEFmdGVyLCBpbnQzMiBYLCBpbnQzMiBZLCBpbnQzMiBjeCwgaW50MzIgY3ksIHVpbnQzMiB1RmxhZ3MpJyk7XG4gIGNvbnN0IEdldENsaWVudFJlY3QgPSBsaWIuZnVuYygnaW50MzIgR2V0Q2xpZW50UmVjdCh1aW50cHRyX3QgaFduZCwgX091dF8gdm9pZCAqbHBSZWN0KScpO1xuXG4gIGNvbnN0IEdXTF9TVFlMRSA9IC0xNjtcbiAgY29uc3QgR1dMX0VYU1RZTEUgPSAtMjA7XG5cbiAgLy8g56qX5Y+j5qC35byP5L2NXG4gIGNvbnN0IFdTX0NISUxEID0gMHg0MDAwMDAwMG47XG4gIGNvbnN0IFdTX1ZJU0lCTEUgPSAweDEwMDAwMDAwbjtcbiAgY29uc3QgV1NfQ0xJUFNJQkxJTkdTID0gMHgwNDAwMDAwMG47XG4gIGNvbnN0IFdTX0NMSVBDSElMRFJFTiA9IDB4MDIwMDAwMDBuO1xuICAvLyDpnIDopoHnp7vpmaTnmoTmoLflvI/vvJpXU19QT1BVUCB8IFdTX0JPUkRFUiB8IFdTX1RISUNLRlJBTUUgfCBXU19ETEdGUkFNRSB8IFdTX1NZU01FTlUg562JXG4gIGNvbnN0IHJlbW92ZU1hc2sgPSB+KDB4ODAwMDAwMDBuIHwgMHgwMDgwMDAwMG4gfCAweDAwMDQwMDAwbiB8IDB4MDBjMDAwMDBuIHwgMHgwMDA4MDAwMG4pO1xuXG4gIC8vIOaJqeWxleagt+W8j1xuICBjb25zdCBXU19FWF9UT09MV0lORE9XID0gMHgwMDAwMDA4MG47XG4gIGNvbnN0IFdTX0VYX05PQUNUSVZBVEUgPSAweDA4MDAwMDAwbjtcbiAgY29uc3QgV1NfRVhfQVBQV0lORE9XX01BU0sgPSB+MHgwMDA0MDAwMG47XG4gIGNvbnN0IFdTX0VYX0xBWUVSRURfTUFTSyA9IH4weDAwMDgwMDAwbjtcblxuICAvLyBTZXRXaW5kb3dQb3Mg5qCH5b+XXG4gIGNvbnN0IFNXUF9GUkFNRUNIQU5HRSA9IDB4MDAyMDtcbiAgY29uc3QgU1dQX1NIT1dXSU5ET1cgPSAweDAwNDA7XG4gIC8vIEhXTkRfQk9UVE9NID0gMe+8jOWwhueql+WPo+aUvuWIsCBaIOmhuuW6j+W6lemDqO+8iOWcqCBTSEVMTERMTF9EZWZWaWV3IOS5i+S4i++8iVxuICBjb25zdCBIV05EX0JPVFRPTSA9IDE7XG5cbiAgLy8gMS4g5L+u5pS556qX5Y+j5qC35byP77ya56e76Zmk5qCH6aKYL+i+ueahhu+8jOa3u+WKoCBXU19DSElMRO+8iFNldFBhcmVudCDlkI7miY3og73orr7nva7vvIlcbiAgY29uc3QgY3VycmVudFN0eWxlID0gQmlnSW50KEdldFdpbmRvd0xvbmdQdHJXKGh3bmQsIEdXTF9TVFlMRSkpO1xuICBsZXQgbmV3U3R5bGUgPSBjdXJyZW50U3R5bGUgJiByZW1vdmVNYXNrO1xuICBuZXdTdHlsZSA9IG5ld1N0eWxlIHwgV1NfQ0hJTEQgfCBXU19WSVNJQkxFIHwgV1NfQ0xJUFNJQkxJTkdTIHwgV1NfQ0xJUENISUxEUkVOO1xuICBTZXRXaW5kb3dMb25nUHRyVyhod25kLCBHV0xfU1RZTEUsIG5ld1N0eWxlKTtcblxuICAvLyAyLiDkv67mlLnmianlsZXmoLflvI9cbiAgY29uc3QgY3VycmVudEV4U3R5bGUgPSBCaWdJbnQoR2V0V2luZG93TG9uZ1B0clcoaHduZCwgR1dMX0VYU1RZTEUpKTtcbiAgbGV0IG5ld0V4U3R5bGUgPSAoY3VycmVudEV4U3R5bGUgJiBXU19FWF9BUFBXSU5ET1dfTUFTSykgJiBXU19FWF9MQVlFUkVEX01BU0s7XG4gIG5ld0V4U3R5bGUgPSBuZXdFeFN0eWxlIHwgV1NfRVhfVE9PTFdJTkRPVyB8IFdTX0VYX05PQUNUSVZBVEU7XG4gIFNldFdpbmRvd0xvbmdQdHJXKGh3bmQsIEdXTF9FWFNUWUxFLCBuZXdFeFN0eWxlKTtcblxuICAvLyAzLiDnpoHnlKjlnIbop5JcbiAgYXdhaXQgZGlzYWJsZVdpbmRvd1JvdW5kZWRDb3JuZXJzKGh3bmQpO1xuXG4gIC8vIDQuIOiOt+WPlueItueql+WPo+WuouaIt+WMuuWwuuWvuO+8jOmTuua7oVxuICBjb25zdCByZWN0QnVmID0gQnVmZmVyLmFsbG9jKDE2KTtcbiAgR2V0Q2xpZW50UmVjdChwYXJlbnRId25kLCByZWN0QnVmKTtcbiAgY29uc3QgcmVjdFJpZ2h0ID0gcmVjdEJ1Zi5yZWFkSW50MzJMRSg4KTtcbiAgY29uc3QgcmVjdEJvdHRvbSA9IHJlY3RCdWYucmVhZEludDMyTEUoMTIpO1xuICBjb25zb2xlLmxvZyhgW3dhbGxwYXBlcl0gUGFyZW50IGNsaWVudCByZWN0OiAke3JlY3RSaWdodH14JHtyZWN0Qm90dG9tfWApO1xuXG4gIC8vIDUuIOiwg+aVtOeql+WPo+S9jee9ruWSjOWwuuWvuO+8jOW5tuaUvuWIsCBaIOmhuuW6j+W6lemDqO+8iEhXTkRfQk9UVE9N77yJXG4gIC8vIOS4jeS9v+eUqCBTV1BfTk9aT1JERVLvvIzorqkgaFduZEluc2VydEFmdGVyID0gSFdORF9CT1RUT00g55Sf5pWIXG4gIC8vIOi/meagt+Wjgee6uOeql+WPo+WcqCBTSEVMTERMTF9EZWZWaWV377yI5qGM6Z2i5Zu+5qCH77yJ5LmL5LiLXG4gIFNldFdpbmRvd1Bvcyhod25kLCBIV05EX0JPVFRPTSwgMCwgMCwgcmVjdFJpZ2h0LCByZWN0Qm90dG9tLCBTV1BfRlJBTUVDSEFOR0UgfCBTV1BfU0hPV1dJTkRPVyk7XG59XG5cbi8qKlxuICog5p+l5om+5aOB57q45bGCIFdvcmtlcldcbiAqXG4gKiBXaW5kb3dzIDExIOS4iiAweDA1MkMg5Y+v6IO95LiN6Kem5Y+R5YiG6KOC77yM5L2GIFByb2dtYW4g5YaF6YOo6YCa5bi45bey5pyJ5LiA5LiqIFdvcmtlclcg5a2Q56qX5Y+jXG4gKiDvvIjnlKjkuo7lo4HnurjmuLLmn5PvvInjgILov5nkuKogV29ya2VyVyDlsLHmmK/miJHku6zopoEgU2V0UGFyZW50IOeahOebruagh+OAglxuICpcbiAqIOetlueVpe+8mlxuICogMS4g5YWI5ZyoIFByb2dtYW4g5YaF6YOo5p+l5om+IFdvcmtlclcg5a2Q56qX5Y+jXG4gKiAyLiDlpoLmnpzmib7kuI3liLDvvIzlj5HpgIEgMHgwNTJDIOinpuWPkeWIhuijgu+8jOWGjeWcqOmhtuWxgiBXb3JrZXJXIOS4reafpeaJvlxuICovXG5hc3luYyBmdW5jdGlvbiBmaW5kV2FsbHBhcGVyV29ya2VyVyhcbiAgbGliOiBSZXR1cm5UeXBlPHR5cGVvZiBpbXBvcnQoJ2tvZmZpJykubG9hZD4sXG4gIGtvZmZpOiB0eXBlb2YgaW1wb3J0KCdrb2ZmaScpLFxuICBwcm9nbWFuOiBiaWdpbnRcbik6IFByb21pc2U8YmlnaW50IHwgbnVsbD4ge1xuICBjb25zdCBGaW5kV2luZG93RXhXID0gbGliLmZ1bmMoJ3VpbnRwdHJfdCBGaW5kV2luZG93RXhXKHVpbnRwdHJfdCBod25kUGFyZW50LCB1aW50cHRyX3QgaHduZENoaWxkQWZ0ZXIsIHN0cjE2IGxwc3pDbGFzcywgc3RyMTYgbHBzeldpbmRvdyknKTtcblxuICAvLyAxLiDlhYjlnKggUHJvZ21hbiDlhoXpg6jmn6Xmib4gV29ya2VyVyDlrZDnqpflj6PvvIhXaW5kb3dzIDExIOW4uOingeaDheWGte+8iVxuICBjb25zdCB3b3JrZXJXSW5Qcm9nbWFuUmF3ID0gRmluZFdpbmRvd0V4Vyhwcm9nbWFuLCAwLCAnV29ya2VyVycsIDApO1xuICBpZiAod29ya2VyV0luUHJvZ21hblJhdykge1xuICAgIGNvbnN0IHdvcmtlclcgPSB0b0JpZ0ludCh3b3JrZXJXSW5Qcm9nbWFuUmF3KTtcbiAgICBjb25zb2xlLmxvZyhgW3dhbGxwYXBlcl0gRm91bmQgV29ya2VyVyBpbnNpZGUgUHJvZ21hbjogJHt3b3JrZXJXfWApO1xuICAgIHJldHVybiB3b3JrZXJXO1xuICB9XG5cbiAgLy8gMi4gUHJvZ21hbiDlhoXpg6jmsqHmnIkgV29ya2VyV++8jOWwneivleWPkemAgSAweDA1MkMg6Kem5Y+R5YiG6KOCXG4gIGNvbnNvbGUubG9nKCdbd2FsbHBhcGVyXSBObyBXb3JrZXJXIGluIFByb2dtYW4sIHNlbmRpbmcgMHgwNTJDIHRvIHRyaWdnZXIgc3BsaXQuLi4nKTtcbiAgY29uc3QgU2VuZE1lc3NhZ2VUaW1lb3V0VyA9IGxpYi5mdW5jKCdpbnRwdHJfdCBTZW5kTWVzc2FnZVRpbWVvdXRXKHVpbnRwdHJfdCBoV25kLCB1aW50MzIgbXNnLCB1aW50cHRyX3Qgd1BhcmFtLCBpbnRwdHJfdCBsUGFyYW0sIHVpbnQzMiBmdUZsYWdzLCB1aW50MzIgdVRpbWVvdXQsIF9PdXRfIGludHB0cl90ICpscGR3UmVzdWx0KScpO1xuICBjb25zdCByZXN1bHQgPSBbMG5dO1xuICBTZW5kTWVzc2FnZVRpbWVvdXRXKHByb2dtYW4sIDB4MDUyYywgMG4sIDBuLCAweDAwMDAsIDIwMDAsIHJlc3VsdCk7XG4gIGNvbnNvbGUubG9nKGBbd2FsbHBhcGVyXSBTZW5kTWVzc2FnZVRpbWVvdXRXIDB4MDUyQyByZXN1bHQ6ICR7cmVzdWx0WzBdfWApO1xuXG4gIGF3YWl0IG5ldyBQcm9taXNlKChyZXNvbHZlKSA9PiBzZXRUaW1lb3V0KHJlc29sdmUsIDIwMCkpO1xuXG4gIC8vIDMuIOWGjeasoeafpeaJviBQcm9nbWFuIOWGhemDqOeahCBXb3JrZXJXXG4gIGNvbnN0IHdvcmtlcldJblByb2dtYW5SYXcyID0gRmluZFdpbmRvd0V4Vyhwcm9nbWFuLCAwLCAnV29ya2VyVycsIDApO1xuICBpZiAod29ya2VyV0luUHJvZ21hblJhdzIpIHtcbiAgICBjb25zdCB3b3JrZXJXID0gdG9CaWdJbnQod29ya2VyV0luUHJvZ21hblJhdzIpO1xuICAgIGNvbnNvbGUubG9nKGBbd2FsbHBhcGVyXSBGb3VuZCBXb3JrZXJXIGluc2lkZSBQcm9nbWFuIGFmdGVyIDB4MDUyQzogJHt3b3JrZXJXfWApO1xuICAgIHJldHVybiB3b3JrZXJXO1xuICB9XG5cbiAgLy8gNC4g5pyA5ZCO5Zue6YCA77ya5Zyo6aG25bGC56qX5Y+j5Lit5p+l5om+5LiN5ZCrIFNIRUxMRExMX0RlZlZpZXcg55qEIFdvcmtlcldcbiAgaWYgKCFlbnVtV2luZG93c1Byb2NQcm90bykge1xuICAgIGVudW1XaW5kb3dzUHJvY1Byb3RvID0ga29mZmkucHJvdG8oJ2Jvb2wgX19zdGRjYWxsIEVudW1XaW5kb3dzUHJvYyh1aW50cHRyX3QgaHduZCwgbG9uZyBsUGFyYW0pJyk7XG4gIH1cbiAgY29uc3QgRW51bVdpbmRvd3MgPSBsaWIuZnVuYygnYm9vbCBFbnVtV2luZG93cyhFbnVtV2luZG93c1Byb2MgKmNiLCBsb25nIGxQYXJhbSknKTtcblxuICBsZXQgZGVmVmlld1BhcmVudDogYmlnaW50IHwgbnVsbCA9IG51bGw7XG4gIGNvbnN0IGZpbmRDYiA9ICh0b3BIYW5kbGVSYXc6IGJpZ2ludCB8IG51bWJlcikgPT4ge1xuICAgIGNvbnN0IHRvcEhhbmRsZSA9IHRvQmlnSW50KHRvcEhhbmRsZVJhdyk7XG4gICAgY29uc3Qgc2hlbGxWaWV3ID0gRmluZFdpbmRvd0V4Vyh0b3BIYW5kbGUsIDAsICdTSEVMTERMTF9EZWZWaWV3JywgMCk7XG4gICAgaWYgKHNoZWxsVmlldykge1xuICAgICAgZGVmVmlld1BhcmVudCA9IHRvcEhhbmRsZTtcbiAgICAgIHJldHVybiBmYWxzZTtcbiAgICB9XG4gICAgcmV0dXJuIHRydWU7XG4gIH07XG4gIGNvbnN0IGNiUmVnID0ga29mZmkucmVnaXN0ZXIoZmluZENiLCBrb2ZmaS5wb2ludGVyKGVudW1XaW5kb3dzUHJvY1Byb3RvKSk7XG4gIEVudW1XaW5kb3dzKGNiUmVnLCAwKTtcbiAga29mZmkudW5yZWdpc3RlcihjYlJlZyk7XG5cbiAgaWYgKCFkZWZWaWV3UGFyZW50KSB7XG4gICAgY29uc29sZS53YXJuKCdbd2FsbHBhcGVyXSBTSEVMTERMTF9EZWZWaWV3IG5vdCBmb3VuZCcpO1xuICAgIHJldHVybiBudWxsO1xuICB9XG4gIGNvbnNvbGUubG9nKGBbd2FsbHBhcGVyXSBTSEVMTERMTF9EZWZWaWV3IHBhcmVudDogJHtkZWZWaWV3UGFyZW50fWApO1xuXG4gIGxldCBjdXJyZW50OiBiaWdpbnQgPSBkZWZWaWV3UGFyZW50O1xuICBmb3IgKGxldCBpID0gMDsgaSA8IDMyOyBpKyspIHtcbiAgICBjb25zdCBuZXh0UmF3ID0gRmluZFdpbmRvd0V4VygwLCBjdXJyZW50LCAnV29ya2VyVycsIDApO1xuICAgIGlmICghbmV4dFJhdykgYnJlYWs7XG4gICAgY29uc3QgbmV4dCA9IHRvQmlnSW50KG5leHRSYXcpO1xuICAgIGNvbnN0IGNoaWxkID0gRmluZFdpbmRvd0V4VyhuZXh0LCAwLCAnU0hFTExETExfRGVmVmlldycsIDApO1xuICAgIGlmICghY2hpbGQpIHtcbiAgICAgIGNvbnNvbGUubG9nKGBbd2FsbHBhcGVyXSBGb3VuZCB3YWxscGFwZXIgV29ya2VyVyAodG9wLWxldmVsKTogJHtuZXh0fWApO1xuICAgICAgcmV0dXJuIG5leHQ7XG4gICAgfVxuICAgIGN1cnJlbnQgPSBuZXh0O1xuICB9XG5cbiAgY29uc29sZS53YXJuKCdbd2FsbHBhcGVyXSBXYWxscGFwZXIgV29ya2VyVyBub3QgZm91bmQnKTtcbiAgcmV0dXJuIG51bGw7XG59XG5cbi8qKlxuICogV2luZG93c++8muWwhuWjgee6uOeql+WPoyBTZXRQYXJlbnQg5Yiw5qGM6Z2i5aOB57q45bGCIFdvcmtlcldcbiAqXG4gKiDmraPnoa7mtYHnqIvvvIhXYWxscGFwZXIgRW5naW5lIOagh+WHhuWBmuazle+8ie+8mlxuICogMS4g5ZCRIFByb2dtYW4g5Y+R6YCBIDB4MDUyQyDmtojmga/vvIzop6blj5HliIboo4Llh7ogV29ya2VyV1xuICogMi4g5om+5Yiw5aOB57q45bGCIFdvcmtlclfvvIhTSEVMTERMTF9EZWZWaWV3IOeahOWFhOW8nyBXb3JrZXJX77yM5LiN5ZCrIERlZlZpZXfvvIlcbiAqIDMuIFNldFBhcmVudCDliLDov5nkuKogV29ya2VyV1xuICpcbiAqIOWIhuijguWQjuahjOmdouWbvuagh+Wxgu+8iFNIRUxMRExMX0RlZlZpZXfvvInlkozlo4HnurjlsYLvvIhXb3JrZXJX77yJ5piv5YWE5byf5YWz57O777yMXG4gKiDlo4HnurjlsYLlnKjlm77moIflsYLkuIvmlrnvvIznlKjmiLfnnIvliLDnmoTmmK/lo4HnurggKyDlm77moIflj6DliqBcbiAqL1xuYXN5bmMgZnVuY3Rpb24gYXR0YWNoVG9EZXNrdG9wTGF5ZXIod2luOiBfZWxlY3Ryb24uQnJvd3NlcldpbmRvdyk6IFByb21pc2U8dm9pZD4ge1xuICBpZiAocHJvY2Vzcy5wbGF0Zm9ybSAhPT0gJ3dpbjMyJykgcmV0dXJuO1xuXG4gIGNvbnN0IGxpYiA9IGF3YWl0IGxvYWRXaW4zMkxpYigpO1xuICBpZiAoIWxpYikgcmV0dXJuO1xuXG4gIGNvbnN0IGtvZmZpID0gYXdhaXQgbG9hZEtvZmZpKCk7XG4gIGNvbnN0IEZpbmRXaW5kb3dXID0gbGliLmZ1bmMoJ3VpbnRwdHJfdCBGaW5kV2luZG93VyhzdHIxNiBjbGFzc05hbWUsIHN0cjE2IHdpbmRvd05hbWUpJyk7XG4gIGNvbnN0IEZpbmRXaW5kb3dFeFcgPSBsaWIuZnVuYygndWludHB0cl90IEZpbmRXaW5kb3dFeFcodWludHB0cl90IGh3bmRQYXJlbnQsIHVpbnRwdHJfdCBod25kQ2hpbGRBZnRlciwgc3RyMTYgbHBzekNsYXNzLCBzdHIxNiBscHN6V2luZG93KScpO1xuICBjb25zdCBTZW5kTWVzc2FnZVRpbWVvdXRXID0gbGliLmZ1bmMoJ2ludHB0cl90IFNlbmRNZXNzYWdlVGltZW91dFcodWludHB0cl90IGhXbmQsIHVpbnQzMiBtc2csIHVpbnRwdHJfdCB3UGFyYW0sIGludHB0cl90IGxQYXJhbSwgdWludDMyIGZ1RmxhZ3MsIHVpbnQzMiB1VGltZW91dCwgX091dF8gaW50cHRyX3QgKmxwZHdSZXN1bHQpJyk7XG4gIGNvbnN0IFNldFBhcmVudCA9IGxpYi5mdW5jKCd1aW50cHRyX3QgU2V0UGFyZW50KHVpbnRwdHJfdCBoV25kQ2hpbGQsIHVpbnRwdHJfdCBoV25kTmV3UGFyZW50KScpO1xuXG4gIGlmICgha2VybmVsMzJMaWIpIHtcbiAgICBrZXJuZWwzMkxpYiA9IGtvZmZpLmxvYWQoJ2tlcm5lbDMyLmRsbCcpO1xuICB9XG4gIGNvbnN0IEdldExhc3RFcnJvciA9IGtlcm5lbDMyTGliLmZ1bmMoJ3VpbnQzMiBHZXRMYXN0RXJyb3IoKScpO1xuXG4gIC8vIOa1i+ivleeUqO+8muWcqCB3YWxscGFwZXIg5r+A5rS75pe26I635Y+W5LiA5qyhIEdldExhc3RFcnJvciDln7rnur9cblxuICBjb25zdCBod25kID0gcmVhZEh3bmQod2luLmdldE5hdGl2ZVdpbmRvd0hhbmRsZSgpKTtcbiAgY29uc29sZS5sb2coYFt3YWxscGFwZXJdIEF0dGFjaGluZyB3aW5kb3cgSFdORD0ke2h3bmR9YCk7XG5cbiAgLy8gMS4g5om+5YiwIFByb2dtYW5cbiAgY29uc3QgcHJvZ21hblJhdyA9IEZpbmRXaW5kb3dXKCdQcm9nbWFuJywgMCk7XG4gIGlmICghcHJvZ21hblJhdykge1xuICAgIGNvbnNvbGUud2FybignW3dhbGxwYXBlcl0gUHJvZ21hbiBub3QgZm91bmQnKTtcbiAgICByZXR1cm47XG4gIH1cbiAgY29uc3QgcHJvZ21hbiA9IHRvQmlnSW50KHByb2dtYW5SYXcpO1xuICBjb25zb2xlLmxvZyhgW3dhbGxwYXBlcl0gUHJvZ21hbjogJHtwcm9nbWFufWApO1xuXG4gIC8vIDIuIOafpeaJvuWjgee6uOWxgiBXb3JrZXJXXG4gIGNvbnN0IHdvcmtlclcgPSBhd2FpdCBmaW5kV2FsbHBhcGVyV29ya2VyVyhsaWIsIGtvZmZpLCBwcm9nbWFuKTtcblxuICBpZiAoIXdvcmtlclcpIHtcbiAgICBjb25zb2xlLndhcm4oJ1t3YWxscGFwZXJdIFdvcmtlclcgbm90IGZvdW5kLCBhYm9ydCcpO1xuICAgIHJldHVybjtcbiAgfVxuXG4gIGNvbnNvbGUubG9nKGBbd2FsbHBhcGVyXSBTZXRQYXJlbnQgdG8gV29ya2VyVzogJHt3b3JrZXJXfWApO1xuXG4gIC8vIDMuIFNldFBhcmVudCDliLAgV29ya2VyV1xuICBjb25zdCBwcmV2UGFyZW50ID0gU2V0UGFyZW50KGh3bmQsIHdvcmtlclcpO1xuICBjb25zdCBlcnIxID0gR2V0TGFzdEVycm9yKCk7XG4gIGNvbnNvbGUubG9nKGBbd2FsbHBhcGVyXSBTZXRQYXJlbnQ6IHByZXY9JHtwcmV2UGFyZW50fSwgZXJyPSR7ZXJyMX1gKTtcblxuICAvLyA0LiBTZXRQYXJlbnQg5ZCO6K6+572u56qX5Y+j5qC35byPXG4gIGF3YWl0IHNldHVwV2luZG93U3R5bGUoaHduZCwgd29ya2VyVyk7XG59XG5cbi8qKlxuICog5p6E5bu65aOB57q456qX5Y+j5Yqg6L2955qEIFVSTO+8iOaQuuW4puS4juS4u+eql+WPo+ebuOWQjOeahCBlbGVjdHJvbiDlh63mja4gKyB3YWxscGFwZXI9MSDmoIforrDvvIlcbiAqL1xuZnVuY3Rpb24gYnVpbGRXYWxscGFwZXJVcmwoZGlzcGxheTogX2VsZWN0cm9uLkRpc3BsYXkpOiBzdHJpbmcge1xuICBjb25zdCB1cmwgPSBuZXcgVVJMKGdldFdlYnZpZXdPcmlnaW4oKSk7XG4gIHVybC5wYXRobmFtZSA9ICcvb2MvJztcbiAgdXJsLnNlYXJjaFBhcmFtcy5zZXQoJ21vZGUnLCAnZWxlY3Ryb24nKTtcbiAgdXJsLnNlYXJjaFBhcmFtcy5zZXQoJ3NoZWxsVmVyc2lvbicsIF9fVkVSU0lPTl9fKTtcbiAgdXJsLnNlYXJjaFBhcmFtcy5zZXQoJ2VsZWN0cm9uUG9ydCcsIGVsZWN0cm9uUG9ydC50b1N0cmluZygpKTtcbiAgdXJsLnNlYXJjaFBhcmFtcy5zZXQoJ2VsZWN0cm9uVG9rZW4nLCBnbG9iYWxUaGlzLmVsZWN0cm9uVG9rZW4pO1xuICBpZiAoZ2xvYmFsVGhpcy5taWxraW9UZXN0RW52KSB1cmwuc2VhcmNoUGFyYW1zLnNldCgnbWlsa2lvVGVzdEVudicsIGdsb2JhbFRoaXMubWlsa2lvVGVzdEVudik7XG4gIHVybC5zZWFyY2hQYXJhbXMuc2V0KCd3YWxscGFwZXInLCAnMScpO1xuICB1cmwuc2VhcmNoUGFyYW1zLnNldCgnZGlzcGxheUlkJywgU3RyaW5nKGRpc3BsYXkuaWQpKTtcbiAgcmV0dXJuIHVybC50b1N0cmluZygpO1xufVxuXG4vKipcbiAqIOS4uuaMh+WumuaYvuekuuWZqOWIm+W7uuWjgee6uOeql+WPo++8iOS4jeeri+WNsyBzaG9377yJXG4gKi9cbmZ1bmN0aW9uIGNyZWF0ZVdhbGxwYXBlcldpbmRvdyhkaXNwbGF5OiBfZWxlY3Ryb24uRGlzcGxheSk6IF9lbGVjdHJvbi5Ccm93c2VyV2luZG93IHtcbiAgY29uc3QgeyB4LCB5LCB3aWR0aCwgaGVpZ2h0IH0gPSBkaXNwbGF5LmJvdW5kcztcblxuICBjb25zdCBiYXNlT3B0aW9uczogX2VsZWN0cm9uLkJyb3dzZXJXaW5kb3dDb25zdHJ1Y3Rvck9wdGlvbnMgPSB7XG4gICAgeCxcbiAgICB5LFxuICAgIHdpZHRoLFxuICAgIGhlaWdodCxcbiAgICBmcmFtZTogZmFsc2UsXG4gICAgLy8gRWxlY3Ryb24g5peg6L655qGG56qX5Y+j6buY6K6kIHRoaWNrRnJhbWU6IHRydWXvvIxXaW5kb3dzIOS8muS/neeVmeS4jeWPr+ingeeahOe8qeaUvui+ueahhu+8iOmdnuWuouaIt+WMuu+8ieOAglxuICAgIC8vIFNldFBhcmVudCDliLAgV29ya2VyVyDlkI7lrqLmiLfljLrku43mr5Tnqpflj6Pnn6nlvaLlsI8gN3B477yM5aOB57q45bem5L6nL+WPs+S+py/lupXpg6jkvJrmvI/lh7rmoYzpnaLog4zmma/jgIJcbiAgICB0aGlja0ZyYW1lOiBmYWxzZSxcbiAgICBzaG93OiBmYWxzZSxcbiAgICBza2lwVGFza2JhcjogdHJ1ZSxcbiAgICBoYXNTaGFkb3c6IGZhbHNlLFxuICAgIGZvY3VzYWJsZTogZmFsc2UsXG4gICAgbW92YWJsZTogZmFsc2UsXG4gICAgcmVzaXphYmxlOiBmYWxzZSxcbiAgICBtaW5pbWl6YWJsZTogZmFsc2UsXG4gICAgbWF4aW1pemFibGU6IGZhbHNlLFxuICAgIGZ1bGxzY3JlZW5hYmxlOiBmYWxzZSxcbiAgICB3ZWJQcmVmZXJlbmNlczoge1xuICAgICAgZGV2VG9vbHM6IGZhbHNlLFxuICAgICAgbm9kZUludGVncmF0aW9uOiBmYWxzZSxcbiAgICAgIGNvbnRleHRJc29sYXRpb246IHRydWUsXG4gICAgICBzYW5kYm94OiB0cnVlLFxuICAgICAgLy8g5aOB57q456qX5Y+jIFNldFBhcmVudCDliLAgV29ya2VyVyDkuYvkuIvvvIxDaHJvbWl1bSDkvJrmjIkgaGlkZGVuIOWkhOeQhuW5tuaKiiByQUYg6IqC5rWB5YiwIDFIeu+8jFxuICAgICAgLy8g5a+86Ie0IGNhbnZhcy52dWUg55qEIGRyYXcg5q+P56eS5Y+q6IO96LeR5LiA5qyh44CB5Y2V5bin6KaB5YGa5a6M5pW0IDcg5bGC6YeN57uY77yM6KeG6KeJ6ZmN5YiwIDF+M2Zwc+OAglxuICAgICAgLy8g5YWz5o6JIGJhY2tncm91bmRUaHJvdHRsaW5nIOiuqSB2aXNpYmlsaXR5U3RhdGUg57u05oyBIHZpc2libGXjgIFyQUYg5Zue5YiwIH42MEh644CCXG4gICAgICAvLyB3YWxscGFwZXIg5Zy65pmv5LiL5oyB57ut57uY5Yi25piv6aKE5pyf6KGM5Li677yIV2FsbHBhcGVyIEVuZ2luZSDlkIznkIbvvInvvIxjYW52YXMudnVlIOW3suacieiKgua1geOAglxuICAgICAgYmFja2dyb3VuZFRocm90dGxpbmc6IGZhbHNlLFxuICAgIH0sXG4gIH07XG5cbiAgLy8gbWFjT1PvvJp0eXBlOiAnZGVza3RvcCcg5bCG56qX5Y+j572u5LqO5qGM6Z2i5Zu+5qCH5LiL5bGCXG4gIGlmIChwcm9jZXNzLnBsYXRmb3JtID09PSAnZGFyd2luJykge1xuICAgIGJhc2VPcHRpb25zLnR5cGUgPSAnZGVza3RvcCc7XG4gICAgYmFzZU9wdGlvbnMuZW5hYmxlTGFyZ2VyVGhhblNjcmVlbiA9IHRydWU7XG4gIH1cblxuICBjb25zdCB3aW4gPSBuZXcgZWxlY3Ryb24uQnJvd3NlcldpbmRvdyhiYXNlT3B0aW9ucyk7XG5cbiAgd2luLndlYkNvbnRlbnRzLm9uKCd3aWxsLW5hdmlnYXRlJywgKGV2ZW50LCB1cmwpID0+IHtcbiAgICBpZiAodXJsLnN0YXJ0c1dpdGgoZ2V0V2Vidmlld09yaWdpbigpKSkgcmV0dXJuO1xuICAgIGV2ZW50LnByZXZlbnREZWZhdWx0KCk7XG4gICAgZWxlY3Ryb24uc2hlbGwub3BlbkV4dGVybmFsKHVybCk7XG4gIH0pO1xuICB3aW4ud2ViQ29udGVudHMuc2V0V2luZG93T3BlbkhhbmRsZXIoKHsgdXJsIH0pID0+IHtcbiAgICBlbGVjdHJvbi5zaGVsbC5vcGVuRXh0ZXJuYWwodXJsKTtcbiAgICByZXR1cm4geyBhY3Rpb246ICdkZW55JyB9O1xuICB9KTtcblxuICB3aW4ubG9hZFVSTChidWlsZFdhbGxwYXBlclVybChkaXNwbGF5KSk7XG5cbiAgcmV0dXJuIHdpbjtcbn1cblxuLyoqXG4gKiDorr7nva7lo4HnurjvvJrkuLrmiYDmnInmmL7npLrlmajliJvlu7rlo4Hnurjnqpflj6NcbiAqL1xuZXhwb3J0IGFzeW5jIGZ1bmN0aW9uIHNldFdhbGxwYXBlcigpOiBQcm9taXNlPHZvaWQ+IHtcbiAgYXdhaXQgY2FuY2VsV2FsbHBhcGVyKCk7XG5cbiAgY29uc3QgZGlzcGxheXMgPSBlbGVjdHJvbi5zY3JlZW4uZ2V0QWxsRGlzcGxheXMoKTtcbiAgZm9yIChjb25zdCBkaXNwbGF5IG9mIGRpc3BsYXlzKSB7XG4gICAgY29uc3Qgd2luID0gY3JlYXRlV2FsbHBhcGVyV2luZG93KGRpc3BsYXkpO1xuICAgIHdhbGxwYXBlcldpbmRvd3Muc2V0KGRpc3BsYXkuaWQsIHdpbik7XG5cbiAgICAvLyBXaW5kb3dz77ya5YWIIFNldFBhcmVudCDliLDmoYzpnaLlsYLvvIzlho0gc2hvd1xuICAgIC8vIOi/meagt+eql+WPo+S7juWHuueUn+WwseaYr+ahjOmdouWxgueahOWtkOeql+WPo++8jOS4jeS8muiiqyBXaW4rRCDmnIDlsI/ljJZcbiAgICBpZiAocHJvY2Vzcy5wbGF0Zm9ybSA9PT0gJ3dpbjMyJykge1xuICAgICAgYXdhaXQgYXR0YWNoVG9EZXNrdG9wTGF5ZXIod2luKTtcbiAgICB9XG5cbiAgICB3aW4uc2hvd0luYWN0aXZlKCk7XG4gIH1cblxuICAvLyBXaW5kb3dz77ya5a6J6KOF6byg5qCH6ZKp5a2Q77yM6L2s5Y+R6byg5qCH5LqL5Lu25Yiw5aOB57q456qX5Y+jXG4gIGlmIChwcm9jZXNzLnBsYXRmb3JtID09PSAnd2luMzInKSB7XG4gICAgYXdhaXQgaW5zdGFsbE1vdXNlSG9vaygpO1xuICAgIGF3YWl0IGluc3RhbGxXaGVlbEhvb2soKTtcbiAgfVxufVxuXG4vKipcbiAqIOWPlua2iOWjgee6uO+8mumUgOavgeaJgOacieWjgee6uOeql+WPo1xuICovXG5leHBvcnQgYXN5bmMgZnVuY3Rpb24gY2FuY2VsV2FsbHBhcGVyKCk6IFByb21pc2U8dm9pZD4ge1xuICAvLyDlhYjljbjovb3pvKDmoIfpkqnlrZBcbiAgaWYgKHByb2Nlc3MucGxhdGZvcm0gPT09ICd3aW4zMicpIHtcbiAgICBhd2FpdCB1bmluc3RhbGxNb3VzZUhvb2soKTtcbiAgfVxuXG4gIGZvciAoY29uc3Qgd2luIG9mIHdhbGxwYXBlcldpbmRvd3MudmFsdWVzKCkpIHtcbiAgICBpZiAoIXdpbi5pc0Rlc3Ryb3llZCgpKSB3aW4uZGVzdHJveSgpO1xuICB9XG4gIHdhbGxwYXBlcldpbmRvd3MuY2xlYXIoKTtcbn1cblxuLyoqXG4gKiDlpITnkIbmmL7npLrlmajlj5jljJbvvJrlo4Hnurjmv4DmtLvml7bliqjmgIHlop7liKDjgIHph43mjpLnqpflj6NcbiAqL1xuZXhwb3J0IGFzeW5jIGZ1bmN0aW9uIGhhbmRsZURpc3BsYXlDaGFuZ2UoKTogUHJvbWlzZTx2b2lkPiB7XG4gIGlmICh3YWxscGFwZXJXaW5kb3dzLnNpemUgPT09IDApIHJldHVybjtcblxuICBjb25zdCBkaXNwbGF5cyA9IGVsZWN0cm9uLnNjcmVlbi5nZXRBbGxEaXNwbGF5cygpO1xuICBjb25zdCBjdXJyZW50SWRzID0gbmV3IFNldCh3YWxscGFwZXJXaW5kb3dzLmtleXMoKSk7XG4gIGNvbnN0IG5ld0lkcyA9IG5ldyBTZXQoZGlzcGxheXMubWFwKChkKSA9PiBkLmlkKSk7XG5cbiAgZm9yIChjb25zdCBpZCBvZiBjdXJyZW50SWRzKSB7XG4gICAgaWYgKCFuZXdJZHMuaGFzKGlkKSkge1xuICAgICAgY29uc3Qgd2luID0gd2FsbHBhcGVyV2luZG93cy5nZXQoaWQpO1xuICAgICAgaWYgKHdpbiAmJiAhd2luLmlzRGVzdHJveWVkKCkpIHdpbi5kZXN0cm95KCk7XG4gICAgICB3YWxscGFwZXJXaW5kb3dzLmRlbGV0ZShpZCk7XG4gICAgfVxuICB9XG5cbiAgZm9yIChjb25zdCBkaXNwbGF5IG9mIGRpc3BsYXlzKSB7XG4gICAgaWYgKCF3YWxscGFwZXJXaW5kb3dzLmhhcyhkaXNwbGF5LmlkKSkge1xuICAgICAgY29uc3Qgd2luID0gY3JlYXRlV2FsbHBhcGVyV2luZG93KGRpc3BsYXkpO1xuICAgICAgd2FsbHBhcGVyV2luZG93cy5zZXQoZGlzcGxheS5pZCwgd2luKTtcblxuICAgICAgaWYgKHByb2Nlc3MucGxhdGZvcm0gPT09ICd3aW4zMicpIHtcbiAgICAgICAgYXdhaXQgYXR0YWNoVG9EZXNrdG9wTGF5ZXIod2luKTtcbiAgICAgIH1cblxuICAgICAgd2luLnNob3dJbmFjdGl2ZSgpO1xuICAgIH0gZWxzZSB7XG4gICAgICBjb25zdCB3aW4gPSB3YWxscGFwZXJXaW5kb3dzLmdldChkaXNwbGF5LmlkKSE7XG4gICAgICBpZiAoIXdpbi5pc0Rlc3Ryb3llZCgpKSB7XG4gICAgICAgIGNvbnN0IHsgeCwgeSwgd2lkdGgsIGhlaWdodCB9ID0gZGlzcGxheS5ib3VuZHM7XG4gICAgICAgIHdpbi5zZXRCb3VuZHMoeyB4LCB5LCB3aWR0aCwgaGVpZ2h0IH0pO1xuICAgICAgfVxuICAgIH1cbiAgfVxufVxuXG4vKipcbiAqIOiOt+WPluW9k+WJjeWjgee6uOeKtuaAgVxuICovXG5leHBvcnQgZnVuY3Rpb24gaXNXYWxscGFwZXJBY3RpdmUoKTogYm9vbGVhbiB7XG4gIHJldHVybiB3YWxscGFwZXJXaW5kb3dzLnNpemUgPiAwO1xufVxuXG4vLyA9PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09XG4vLyDpvKDmoIfkuovku7bpgI/kvKBcbi8vID09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT1cbi8vIOWjgee6uOeql+WPo+S9jeS6juahjOmdouWbvuagh+WxguS4i+aWue+8jOm7mOiupOaOpeaUtuS4jeWIsOm8oOagh+S6i+S7tuOAglxuLy8g6YCa6L+H6L2u6K+iIEdldEFzeW5jS2V5U3RhdGUgKyBzY3JlZW4uZ2V0Q3Vyc29yU2NyZWVuUG9pbnQg6I635Y+W6byg5qCH54q25oCB77yMXG4vLyDnlKggd2ViQ29udGVudHMuc2VuZElucHV0RXZlbnQg5rOo5YWl5Yiw5aOB57q456qX5Y+j44CCXG5cbi8qKlxuICog5a6J6KOF6byg5qCH5LqL5Lu26YCP5LygXG4gKlxuICog5pa55qGI77ya55SoIEdldEFzeW5jS2V5U3RhdGUg6L2u6K+i6byg5qCH5oyJ6ZSu54q25oCBICsgc2NyZWVuLmdldEN1cnNvclNjcmVlblBvaW50IOiOt+WPlum8oOagh+S9jee9ru+8jFxuICog6YCa6L+HIEVsZWN0cm9uIHdlYkNvbnRlbnRzLnNlbmRJbnB1dEV2ZW50IOazqOWFpeWIsOWjgee6uOeql+WPo+OAglxuICpcbiAqIOS4jeS9v+eUqCBXSF9NT1VTRV9MTCDlhajlsYDpkqnlrZDvvIzlm6DkuLoga29mZmkg5Zue6LCD5ZyoIEVsZWN0cm9uIOS4u+i/m+eoi+a2iOaBr+W+queOr+S4reaXoOazleiiq+ato+ehruiwg+W6puOAglxuICog6L2u6K+i5pa55qGI566A5Y2V5Y+v6Z2g77yM5LiU5YW85a656Kem5pG45bGP77yI6Kem5pG45Lya6KKr57O757uf6L2s5Li66byg5qCH54q25oCB77yJ44CCXG4gKi9cblxubGV0IG1vdXNlUG9sbFRpbWVyOiBOb2RlSlMuVGltZW91dCB8IG51bGwgPSBudWxsO1xubGV0IG9ic2N1cmVDaGVja1RpbWVyOiBOb2RlSlMuVGltZW91dCB8IG51bGwgPSBudWxsO1xubGV0IGxhc3RDdXJzb3JQb3MgPSB7IHg6IC0xLCB5OiAtMSB9O1xubGV0IGxhc3RCdXR0b25TdGF0ZXMgPSB7IGxlZnQ6IGZhbHNlLCByaWdodDogZmFsc2UsIG1pZGRsZTogZmFsc2UgfTtcblxuYXN5bmMgZnVuY3Rpb24gaW5zdGFsbE1vdXNlSG9vaygpOiBQcm9taXNlPHZvaWQ+IHtcbiAgaWYgKHByb2Nlc3MucGxhdGZvcm0gIT09ICd3aW4zMicpIHJldHVybjtcbiAgaWYgKG1vdXNlUG9sbFRpbWVyKSByZXR1cm47XG5cbiAgY29uc3QgbGliID0gYXdhaXQgbG9hZFdpbjMyTGliKCk7XG4gIGlmICghbGliKSByZXR1cm47XG5cbiAgY29uc3QgR2V0QXN5bmNLZXlTdGF0ZSA9IGxpYi5mdW5jKCdpbnQxNiBHZXRBc3luY0tleVN0YXRlKGludDMyIHZLZXkpJyk7XG4gIGNvbnN0IEdldEZvcmVncm91bmRXaW5kb3cgPSBsaWIuZnVuYygndWludHB0cl90IEdldEZvcmVncm91bmRXaW5kb3coKScpO1xuICBjb25zdCBHZXRDbGFzc05hbWVXID0gbGliLmZ1bmMoJ2ludDMyIEdldENsYXNzTmFtZVcodWludHB0cl90IGhXbmQsIHZvaWQgKmxwQ2xhc3NOYW1lLCBpbnQzMiBuTWF4Q291bnQpJyk7XG5cbiAgLy8g5qOA5p+l5YmN5Y+w56qX5Y+j5piv5ZCm5piv5qGM6Z2i77yIUHJvZ21hbiDmiJYgV29ya2VyV++8iVxuICAvLyDlj6rmnInmoYzpnaLlnKjliY3lj7Dml7bvvIzlo4HnurjmiY3pnIDopoHmjqXmlLbpvKDmoIfkuovku7ZcbiAgY29uc3QgY2xhc3NOYW1lQnVmID0gQnVmZmVyLmFsbG9jKDUxMik7XG4gIGNvbnN0IGlzRGVza3RvcEZvcmVncm91bmQgPSAoKTogYm9vbGVhbiA9PiB7XG4gICAgY2xhc3NOYW1lQnVmLmZpbGwoMCk7XG4gICAgY29uc3QgZmcgPSBHZXRGb3JlZ3JvdW5kV2luZG93KCk7XG4gICAgaWYgKCFmZyB8fCBmZyA9PT0gMG4pIHJldHVybiBmYWxzZTtcbiAgICBjb25zdCBsZW4gPSBHZXRDbGFzc05hbWVXKGZnLCBjbGFzc05hbWVCdWYsIDI1Nik7XG4gICAgaWYgKGxlbiA8PSAwKSByZXR1cm4gZmFsc2U7XG4gICAgY29uc3QgY2xzID0gY2xhc3NOYW1lQnVmLnRvU3RyaW5nKCd1dGYxNmxlJywgMCwgbGVuICogMik7XG4gICAgcmV0dXJuIGNscyA9PT0gJ1Byb2dtYW4nIHx8IGNscyA9PT0gJ1dvcmtlclcnO1xuICB9O1xuXG4gIC8vIOW8guatpeWIpOWumueahOWQjuWPsOmBruiUveeKtuaAge+8mum7mOiupCBmYWxzZe+8iOacqumBruS9j++8ie+8jOeUseWumuaXtuWZqOavjyAyNTBtcyDosIPnlKggaXNEZXNrdG9wT2JzY3VyZWQg5pu05paw44CCXG4gIC8vIOW8guatpeWIpOWumuaciSB+MjUwbXMg5bu26L+f5LiN5b2x5ZON5Lqk5LqS5oSf55+l77yI6byg5qCH6YCP5Lyg55Sx5YmN5Y+w54q25oCB5b+r6YCf6Lev5b6E5Yaz5a6a77yJ44CCXG4gIGxldCBkZXNrdG9wT2JzY3VyZWQgPSBmYWxzZTtcblxuICAvLyBWS19MQlVUVE9OPTB4MDEsIFZLX1JCVVRUT049MHgwMiwgVktfTUJVVFRPTj0weDA0XG4gIGNvbnN0IHBvbGxJbnRlcnZhbCA9IDQwOyAvLyB+MjVmcHNcblxuICAvLyDni6znq4vmhaLova7or6LvvJoyNTBtcyDkuIDmrKHvvIzmm7TmlrAgZGVza3RvcE9ic2N1cmVk44CCXG4gIC8vIOWNleeLrOW8guatpeiAjOS4jeaxoeafk+S4u+i9ruivouiKguWlj++8jFdpbjMyIOWksei0peaXtuS/neaMgSBmYWxzZe+8iOaMieeUqOaIt+imgeaxguWugeWPr+Wkmua1qui0uSBDUFXvvInjgIJcbiAgb2JzY3VyZUNoZWNrVGltZXIgPSBzZXRJbnRlcnZhbCgoKSA9PiB7XG4gICAgdm9pZCBpc0Rlc2t0b3BPYnNjdXJlZCgpLnRoZW4oKHYpID0+IHtcbiAgICAgIGRlc2t0b3BPYnNjdXJlZCA9IHY7XG4gICAgfSk7XG4gIH0sIDI1MCk7XG5cbiAgbW91c2VQb2xsVGltZXIgPSBzZXRJbnRlcnZhbCgoKSA9PiB7XG4gICAgaWYgKHdhbGxwYXBlcldpbmRvd3Muc2l6ZSA9PT0gMCkgcmV0dXJuO1xuXG4gICAgaWYgKCFpc0Rlc2t0b3BGb3JlZ3JvdW5kKCkpIHtcbiAgICAgIC8vIOahjOmdoumdnuWJjeWPsO+8muS/neeVmVwi5Zue5q2jXCLor63kuYnvvIzms6jlhaUgbW91c2VNb3ZlIOWIsOeql+WPo+S4reW/g+inpuWPkSBjYW52YXMg5Zue5q2j5Yqo55S777yMXG4gICAgICAvLyDkvYbku4XlnKggd2FsbHBhcGVyIOacquiiq+WJjeWPsOeql+WPo+WujOWFqOimhuebluaXtuaJp+ihjOOAguiiq+mBruaMoe+8iOacgOWkp+WMli/lhajlsY/vvInml7bnm7TmjqXlgZzmraLpgI/kvKDvvIxcbiAgICAgIC8vIOmBv+WFjeWQkSBoaWRkZW4gd2ViQ29udGVudHMg5oyB57ut5rOo5YWlIGdob3N0IG1vdXNlTW92ZSDop6blj5Hml6DmhI/kuYnnmoTph43nu5jjgIJcbiAgICAgIGxhc3RDdXJzb3JQb3MgPSB7IHg6IC0xLCB5OiAtMSB9O1xuICAgICAgbGFzdEJ1dHRvblN0YXRlcyA9IHsgbGVmdDogZmFsc2UsIHJpZ2h0OiBmYWxzZSwgbWlkZGxlOiBmYWxzZSB9O1xuICAgICAgaWYgKGRlc2t0b3BPYnNjdXJlZCkgcmV0dXJuO1xuICAgICAgZm9yIChjb25zdCB3aW4gb2Ygd2FsbHBhcGVyV2luZG93cy52YWx1ZXMoKSkge1xuICAgICAgICBpZiAod2luLmlzRGVzdHJveWVkKCkpIGNvbnRpbnVlO1xuICAgICAgICBjb25zdCBib3VuZHMgPSB3aW4uZ2V0Qm91bmRzKCk7XG4gICAgICAgIGNvbnN0IGNlbnRlclggPSBNYXRoLmZsb29yKGJvdW5kcy53aWR0aCAvIDIpO1xuICAgICAgICBjb25zdCBjZW50ZXJZID0gTWF0aC5mbG9vcihib3VuZHMuaGVpZ2h0IC8gMik7XG4gICAgICAgIHdpbi53ZWJDb250ZW50cy5zZW5kSW5wdXRFdmVudCh7IHR5cGU6ICdtb3VzZU1vdmUnLCB4OiBjZW50ZXJYLCB5OiBjZW50ZXJZIH0pO1xuICAgICAgfVxuICAgICAgcmV0dXJuO1xuICAgIH1cblxuICAgIC8vIOivu+WPluaMiemUrueKtuaAge+8iEdldEFzeW5jS2V5U3RhdGUg5pyA6auY5L2N5Li6IDEg6KGo56S65oyJ5LiL77yJXG4gICAgY29uc3QgbGVmdERvd24gPSAoR2V0QXN5bmNLZXlTdGF0ZSgweDAxKSAmIDB4ODAwMCkgIT09IDA7XG4gICAgY29uc3QgcmlnaHREb3duID0gKEdldEFzeW5jS2V5U3RhdGUoMHgwMikgJiAweDgwMDApICE9PSAwO1xuICAgIGNvbnN0IG1pZGRsZURvd24gPSAoR2V0QXN5bmNLZXlTdGF0ZSgweDA0KSAmIDB4ODAwMCkgIT09IDA7XG5cbiAgICAvLyDojrflj5bpvKDmoIfkvY3nva5cbiAgICBjb25zdCBwb3MgPSBlbGVjdHJvbi5zY3JlZW4uZ2V0Q3Vyc29yU2NyZWVuUG9pbnQoKTtcblxuICAgIC8vIOaJvuWIsOm8oOagh+aJgOWcqOaYvuekuuWZqOeahOWjgee6uOeql+WPo1xuICAgIGxldCB0YXJnZXRXaW46IF9lbGVjdHJvbi5Ccm93c2VyV2luZG93IHwgbnVsbCA9IG51bGw7XG4gICAgZm9yIChjb25zdCB3aW4gb2Ygd2FsbHBhcGVyV2luZG93cy52YWx1ZXMoKSkge1xuICAgICAgaWYgKHdpbi5pc0Rlc3Ryb3llZCgpKSBjb250aW51ZTtcbiAgICAgIGNvbnN0IGJvdW5kcyA9IHdpbi5nZXRCb3VuZHMoKTtcbiAgICAgIGlmIChwb3MueCA+PSBib3VuZHMueCAmJiBwb3MueCA8IGJvdW5kcy54ICsgYm91bmRzLndpZHRoICYmXG4gICAgICAgICAgcG9zLnkgPj0gYm91bmRzLnkgJiYgcG9zLnkgPCBib3VuZHMueSArIGJvdW5kcy5oZWlnaHQpIHtcbiAgICAgICAgdGFyZ2V0V2luID0gd2luO1xuICAgICAgICBicmVhaztcbiAgICAgIH1cbiAgICB9XG5cbiAgICBpZiAoIXRhcmdldFdpbikge1xuICAgICAgLy8g6byg5qCH5LiN5Zyo5Lu75L2V5aOB57q456qX5Y+j5LiK77yM5pu05paw54q25oCB5L2G5LiN6L2s5Y+RXG4gICAgICBsYXN0Q3Vyc29yUG9zID0gcG9zO1xuICAgICAgbGFzdEJ1dHRvblN0YXRlcyA9IHsgbGVmdDogbGVmdERvd24sIHJpZ2h0OiByaWdodERvd24sIG1pZGRsZTogbWlkZGxlRG93biB9O1xuICAgICAgcmV0dXJuO1xuICAgIH1cblxuICAgIGNvbnN0IGJvdW5kcyA9IHRhcmdldFdpbi5nZXRCb3VuZHMoKTtcbiAgICBjb25zdCB4ID0gcG9zLnggLSBib3VuZHMueDtcbiAgICBjb25zdCB5ID0gcG9zLnkgLSBib3VuZHMueTtcblxuICAgIC8vIOm8oOagh+enu+WKqFxuICAgIGlmIChwb3MueCAhPT0gbGFzdEN1cnNvclBvcy54IHx8IHBvcy55ICE9PSBsYXN0Q3Vyc29yUG9zLnkpIHtcbiAgICAgIHRhcmdldFdpbi53ZWJDb250ZW50cy5zZW5kSW5wdXRFdmVudCh7IHR5cGU6ICdtb3VzZU1vdmUnLCB4LCB5IH0pO1xuICAgIH1cblxuICAgIC8vIOW3pumUrlxuICAgIGlmIChsZWZ0RG93biAhPT0gbGFzdEJ1dHRvblN0YXRlcy5sZWZ0KSB7XG4gICAgICB0YXJnZXRXaW4ud2ViQ29udGVudHMuc2VuZElucHV0RXZlbnQoe1xuICAgICAgICB0eXBlOiBsZWZ0RG93biA/ICdtb3VzZURvd24nIDogJ21vdXNlVXAnLFxuICAgICAgICB4LCB5LFxuICAgICAgICBidXR0b246ICdsZWZ0JyxcbiAgICAgICAgY2xpY2tDb3VudDogMSxcbiAgICAgIH0pO1xuICAgIH1cbiAgICAvLyDlj7PplK5cbiAgICBpZiAocmlnaHREb3duICE9PSBsYXN0QnV0dG9uU3RhdGVzLnJpZ2h0KSB7XG4gICAgICB0YXJnZXRXaW4ud2ViQ29udGVudHMuc2VuZElucHV0RXZlbnQoe1xuICAgICAgICB0eXBlOiByaWdodERvd24gPyAnbW91c2VEb3duJyA6ICdtb3VzZVVwJyxcbiAgICAgICAgeCwgeSxcbiAgICAgICAgYnV0dG9uOiAncmlnaHQnLFxuICAgICAgICBjbGlja0NvdW50OiAxLFxuICAgICAgfSk7XG4gICAgfVxuICAgIC8vIOS4remUrlxuICAgIGlmIChtaWRkbGVEb3duICE9PSBsYXN0QnV0dG9uU3RhdGVzLm1pZGRsZSkge1xuICAgICAgdGFyZ2V0V2luLndlYkNvbnRlbnRzLnNlbmRJbnB1dEV2ZW50KHtcbiAgICAgICAgdHlwZTogbWlkZGxlRG93biA/ICdtb3VzZURvd24nIDogJ21vdXNlVXAnLFxuICAgICAgICB4LCB5LFxuICAgICAgICBidXR0b246ICdtaWRkbGUnLFxuICAgICAgICBjbGlja0NvdW50OiAxLFxuICAgICAgfSk7XG4gICAgfVxuXG4gICAgbGFzdEN1cnNvclBvcyA9IHBvcztcbiAgICBsYXN0QnV0dG9uU3RhdGVzID0geyBsZWZ0OiBsZWZ0RG93biwgcmlnaHQ6IHJpZ2h0RG93biwgbWlkZGxlOiBtaWRkbGVEb3duIH07XG4gIH0sIHBvbGxJbnRlcnZhbCk7XG5cbiAgY29uc29sZS5sb2coJ1t3YWxscGFwZXJdIE1vdXNlIHBvbGwgc3RhcnRlZCAoNDBtcyBpbnRlcnZhbCwgZGVza3RvcC1vbmx5KScpO1xufVxuXG4vKipcbiAqIOWuieijhem8oOagh+a7mui9rumAj+S8oFxuICpcbiAqIOa7mui9ruaXoOazlemAmui/hyBHZXRBc3luY0tleVN0YXRlIOi9ruivouiOt+WPlu+8iOaYr+S6i+S7tuiAjOmdnueKtuaAge+8ieOAglxuICog5pa55qGI77ya55SoIFJhd0lucHV0ICsgaG9va1dpbmRvd01lc3NhZ2UoV01fSU5QVVQpICsgR2V0UmF3SW5wdXREYXRh44CCXG4gKlxuICog5YWz6ZSu54K577yaXG4gKiAtIOeUqCBSSURFVl9JTlBVVFNJTksg5rOo5YaMIFJhd0lucHV0IOWIsOS4u+eql+WPo++8iOWNs+S9v+S4u+eql+WPo+S4jeWcqOWJjeWPsOS5n+aOpeaUtui+k+WFpe+8iVxuICogLSBNU0ROIOaYjuehruinhOWumiBSSURFVl9OT1FVRVVFIOS4jeiDveS4jiBSSURFVl9JTlBVVFNJTksg57uE5ZCI77yM5omA5Lul5LqL5Lu25Lya5LulIFdNX0lOUFVUIOaKlemAklxuICogLSBFbGVjdHJvbiDnmoQgaG9va1dpbmRvd01lc3NhZ2UgY2FsbGJhY2sg5ZyoIFVJIOe6v+eoi+WQjOatpeaJp+ihjO+8iOmAmui/hyB2ODo6TG9ja2Vy77yJ77yMXG4gKiAgIEhSQVdJTlBVVCDlj6Xmn4TlnKggY2FsbGJhY2sg5pyf6Ze05LuN54S25pyJ5pWI77yM5Y+v5Lul5a6J5YWo6LCD55SoIEdldFJhd0lucHV0RGF0YVxuICogLSBjYWxsYmFjayDkuK3lho3mrKHmo4Dmn6XliY3lj7Dnqpflj6PmmK/lkKbkuLrmoYzpnaLvvIhQcm9nbWFuL1dvcmtlclfvvInvvIzpgb/lhY3pnZ7moYzpnaLlnLrmma/or6/op6blj5FcbiAqXG4gKiDkuLvnqpflj6PmsLjov5zlrZjlnKjvvIhjbG9zZSDooqvmi6bmiKrkuLogaGlkZe+8ie+8jOaYr+azqOWGjCBSYXdJbnB1dCDnmoTnkIbmg7Povb3kvZPjgIJcbiAqL1xubGV0IHdoZWVsSG9va0luc3RhbGxlZCA9IGZhbHNlO1xubGV0IHdoZWVsSG9va01haW5XaW46IF9lbGVjdHJvbi5Ccm93c2VyV2luZG93IHwgbnVsbCA9IG51bGw7XG5sZXQgZ2V0UmF3SW5wdXREYXRhRm46ICgoaFJhd0lucHV0OiBiaWdpbnQsIHVpQ29tbWFuZDogbnVtYmVyLCBwRGF0YTogQnVmZmVyIHwgbnVsbCwgcGNiU2l6ZTogQnVmZmVyLCBjYlNpemVIZWFkZXI6IG51bWJlcikgPT4gbnVtYmVyKSB8IG51bGwgPSBudWxsO1xubGV0IGdldEZvcmVncm91bmRXaW5kb3dGbjogKCgpID0+IGJpZ2ludCkgfCBudWxsID0gbnVsbDtcbmxldCBnZXRDbGFzc05hbWVXRm46ICgoaFduZDogYmlnaW50LCBscENsYXNzTmFtZTogQnVmZmVyLCBuTWF4Q291bnQ6IG51bWJlcikgPT4gbnVtYmVyKSB8IG51bGwgPSBudWxsO1xuY29uc3QgV01fSU5QVVQgPSAweDAwRkY7XG5jb25zdCBSSURfSU5QVVQgPSAweDEwMDAwMDAzO1xuY29uc3QgUklNX1RZUEVNT1VTRSA9IDA7XG5jb25zdCBSSV9NT1VTRV9XSEVFTCA9IDB4MDQwMDtcbmNvbnN0IFJBV0lOUFVUSEVBREVSX1NJWkUgPSAyNDtcblxuLy8g5aSN55SoIEJ1ZmZlciDpgb/lhY3mr4/mrKEgY2FsbGJhY2sg5YiG6YWNXG5jb25zdCByYXdJbnB1dERhdGFCdWYgPSBCdWZmZXIuYWxsb2MoMTAyNCk7XG5jb25zdCByYXdJbnB1dFNpemVCdWYgPSBCdWZmZXIuYWxsb2MoNCk7XG5jb25zdCBjbGFzc05hbWVCdWZXaGVlbCA9IEJ1ZmZlci5hbGxvYyg1MTIpO1xuXG5mdW5jdGlvbiBpc0Rlc2t0b3BGb3JlZ3JvdW5kQnlXaW4zMigpOiBib29sZWFuIHtcbiAgaWYgKCFnZXRGb3JlZ3JvdW5kV2luZG93Rm4gfHwgIWdldENsYXNzTmFtZVdGbikgcmV0dXJuIGZhbHNlO1xuICBjb25zdCBmZyA9IGdldEZvcmVncm91bmRXaW5kb3dGbigpO1xuICBpZiAoIWZnIHx8IGZnID09PSAwbikgcmV0dXJuIGZhbHNlO1xuICBjbGFzc05hbWVCdWZXaGVlbC5maWxsKDApO1xuICBjb25zdCBsZW4gPSBnZXRDbGFzc05hbWVXRm4oZmcsIGNsYXNzTmFtZUJ1ZldoZWVsLCAyNTYpO1xuICBpZiAobGVuIDw9IDApIHJldHVybiBmYWxzZTtcbiAgY29uc3QgY2xzID0gY2xhc3NOYW1lQnVmV2hlZWwudG9TdHJpbmcoJ3V0ZjE2bGUnLCAwLCBsZW4gKiAyKTtcbiAgcmV0dXJuIGNscyA9PT0gJ1Byb2dtYW4nIHx8IGNscyA9PT0gJ1dvcmtlclcnO1xufVxuXG5hc3luYyBmdW5jdGlvbiBpbnN0YWxsV2hlZWxIb29rKCk6IFByb21pc2U8dm9pZD4ge1xuICBpZiAocHJvY2Vzcy5wbGF0Zm9ybSAhPT0gJ3dpbjMyJykgcmV0dXJuO1xuICBpZiAod2hlZWxIb29rSW5zdGFsbGVkKSByZXR1cm47XG5cbiAgY29uc3QgbWFpbldpbiA9IGF3YWl0IGdldFdlYnZpZXdXaW5kb3coKTtcbiAgaWYgKG1haW5XaW4uaXNEZXN0cm95ZWQoKSkgcmV0dXJuO1xuXG4gIGNvbnN0IGxpYiA9IGF3YWl0IGxvYWRXaW4zMkxpYigpO1xuICBpZiAoIWxpYikgcmV0dXJuO1xuXG4gIGNvbnN0IFJlZ2lzdGVyUmF3SW5wdXREZXZpY2VzID0gbGliLmZ1bmMoJ3VpbnQzMiBSZWdpc3RlclJhd0lucHV0RGV2aWNlcyh2b2lkICpwUmF3SW5wdXREZXZpY2VzLCB1aW50MzIgdWlOdW1EZXZpY2VzLCB1aW50MzIgY2JTaXplKScpO1xuICBnZXRSYXdJbnB1dERhdGFGbiA9IGxpYi5mdW5jKCd1aW50MzIgR2V0UmF3SW5wdXREYXRhKHVpbnRwdHJfdCBoUmF3SW5wdXQsIHVpbnQzMiB1aUNvbW1hbmQsIHZvaWQgKnBEYXRhLCB2b2lkICpwY2JTaXplLCB1aW50MzIgY2JTaXplSGVhZGVyKScpO1xuICBnZXRGb3JlZ3JvdW5kV2luZG93Rm4gPSBsaWIuZnVuYygndWludHB0cl90IEdldEZvcmVncm91bmRXaW5kb3coKScpO1xuICBnZXRDbGFzc05hbWVXRm4gPSBsaWIuZnVuYygnaW50MzIgR2V0Q2xhc3NOYW1lVyh1aW50cHRyX3QgaFduZCwgdm9pZCAqbHBDbGFzc05hbWUsIGludDMyIG5NYXhDb3VudCknKTtcblxuICBjb25zdCBrb2ZmaUZvckVyciA9IGF3YWl0IGxvYWRLb2ZmaSgpO1xuICBpZiAoIWtlcm5lbDMyTGliKSBrZXJuZWwzMkxpYiA9IGtvZmZpRm9yRXJyLmxvYWQoJ2tlcm5lbDMyLmRsbCcpO1xuICBjb25zdCBHZXRMYXN0RXJyb3IgPSBrZXJuZWwzMkxpYi5mdW5jKCd1aW50MzIgR2V0TGFzdEVycm9yKCknKTtcblxuICBjb25zdCBtYWluSHduZCA9IHJlYWRId25kKG1haW5XaW4uZ2V0TmF0aXZlV2luZG93SGFuZGxlKCkpO1xuXG4gIC8vIFJBV0lOUFVUREVWSUNFOiB1c1VzYWdlUGFnZSgyKSArIHVzVXNhZ2UoMikgKyBkd0ZsYWdzKDQpICsgaHduZFRhcmdldCg4KSA9IDE2IGJ5dGVzXG4gIGNvbnN0IHJpZCA9IEJ1ZmZlci5hbGxvYygxNik7XG4gIHJpZC53cml0ZVVJbnQxNkxFKDB4MDEsIDApOyAvLyB1c1VzYWdlUGFnZSA9IEdlbmVyaWMgRGVza3RvcFxuICByaWQud3JpdGVVSW50MTZMRSgweDAyLCAyKTsgLy8gdXNVc2FnZSA9IE1vdXNlXG4gIHJpZC53cml0ZVVJbnQzMkxFKDB4MDAwMDAxMDAsIDQpOyAvLyBSSURFVl9JTlBVVFNJTksgb25seVxuICByaWQud3JpdGVCaWdVSW50NjRMRShtYWluSHduZCwgOCk7IC8vIGh3bmRUYXJnZXRcblxuICBjb25zdCBvayA9IFJlZ2lzdGVyUmF3SW5wdXREZXZpY2VzKHJpZCwgMSwgMTYpO1xuICBjb25zdCBlcnIgPSBHZXRMYXN0RXJyb3IoKTtcbiAgY29uc29sZS5sb2coYFt3YWxscGFwZXJdIFJlZ2lzdGVyUmF3SW5wdXREZXZpY2VzOiBvaz0ke29rfSBlcnI9JHtlcnJ9YCk7XG4gIGlmIChvayA9PT0gMCkge1xuICAgIGNvbnNvbGUud2FybihgW3dhbGxwYXBlcl0gUmVnaXN0ZXJSYXdJbnB1dERldmljZXMgZmFpbGVkYCk7XG4gICAgcmV0dXJuO1xuICB9XG5cbiAgd2hlZWxIb29rTWFpbldpbiA9IG1haW5XaW47XG4gIGxldCB3aGVlbEV2ZW50Q291bnQgPSAwO1xuXG4gIG1haW5XaW4uaG9va1dpbmRvd01lc3NhZ2UoV01fSU5QVVQsICh3UGFyYW06IEJ1ZmZlciwgbFBhcmFtOiBCdWZmZXIpID0+IHtcbiAgICB0cnkge1xuICAgICAgaWYgKHdhbGxwYXBlcldpbmRvd3Muc2l6ZSA9PT0gMCkgcmV0dXJuO1xuICAgICAgLy8g5Y+q5Zyo5qGM6Z2i5Li65YmN5Y+w5pe26L2s5Y+R5rua6L2u77yI5LiO6byg5qCH6YCP5Lyg5L+d5oyB5LiA6Ie077yJXG4gICAgICBpZiAoIWlzRGVza3RvcEZvcmVncm91bmRCeVdpbjMyKCkpIHJldHVybjtcbiAgICAgIGlmICghZ2V0UmF3SW5wdXREYXRhRm4pIHJldHVybjtcblxuICAgICAgLy8gbFBhcmFtIOaYryBIUkFXSU5QVVQg5Y+l5p+E77yINjQg5L2N57O757uf5Li6IDgg5a2X6IqC77yJXG4gICAgICBjb25zdCBoUmF3SW5wdXQgPSBsUGFyYW0ubGVuZ3RoID49IDggPyBsUGFyYW0ucmVhZEJpZ1VJbnQ2NExFKDApIDogQmlnSW50KGxQYXJhbS5yZWFkVUludDMyTEUoMCkpO1xuXG4gICAgICAvLyDosIPnlKggR2V0UmF3SW5wdXREYXRhIOivu+WPluaVsOaNrlxuICAgICAgcmF3SW5wdXRTaXplQnVmLndyaXRlVUludDMyTEUocmF3SW5wdXREYXRhQnVmLmxlbmd0aCwgMCk7XG4gICAgICBjb25zdCByZXN1bHQgPSBnZXRSYXdJbnB1dERhdGFGbihoUmF3SW5wdXQsIFJJRF9JTlBVVCwgcmF3SW5wdXREYXRhQnVmLCByYXdJbnB1dFNpemVCdWYsIFJBV0lOUFVUSEVBREVSX1NJWkUpO1xuXG4gICAgICBpZiAocmVzdWx0ID09PSAwIHx8IHJlc3VsdCA9PT0gMHhGRkZGRkZGRikge1xuICAgICAgICAvLyDku4XlnKjliJ3mrKHlpLHotKXml7borrDlvZXvvIzpgb/lhY3ml6Xlv5fliLflsY9cbiAgICAgICAgaWYgKHdoZWVsRXZlbnRDb3VudCA9PT0gMCkge1xuICAgICAgICAgIGNvbnN0IGxhc3RFcnIgPSBHZXRMYXN0RXJyb3IoKTtcbiAgICAgICAgICBjb25zb2xlLndhcm4oYFt3YWxscGFwZXJdIEdldFJhd0lucHV0RGF0YSBmYWlsZWQ6IHJlc3VsdD0ke3Jlc3VsdH0gZXJyPSR7bGFzdEVycn1gKTtcbiAgICAgICAgfVxuICAgICAgICByZXR1cm47XG4gICAgICB9XG5cbiAgICAgIGNvbnN0IGR3VHlwZSA9IHJhd0lucHV0RGF0YUJ1Zi5yZWFkVUludDMyTEUoMCk7XG4gICAgICBpZiAoZHdUeXBlICE9PSBSSU1fVFlQRU1PVVNFKSByZXR1cm47XG5cbiAgICAgIC8vIFJBV01PVVNFIOe0p+aOpSBSQVdJTlBVVEhFQURFUu+8mlxuICAgICAgLy8gICB1c0ZsYWdzKDAtMikgKyBwYWRkaW5nKDItNCkgKyB1bEJ1dHRvbnMg6IGU5ZCI5L2TKDQtOCkgKyB1bFJhd0J1dHRvbnMoOC0xMikgKyBsTGFzdFgoMTItMTYpICsgbExhc3RZKDE2LTIwKSArIGR3RXh0cmFJbmZvKDIwLTI0KVxuICAgICAgY29uc3QgdWxCdXR0b25zID0gcmF3SW5wdXREYXRhQnVmLnJlYWRVSW50MzJMRShSQVdJTlBVVEhFQURFUl9TSVpFICsgNCk7XG4gICAgICBjb25zdCB1c0J1dHRvbkZsYWdzID0gdWxCdXR0b25zICYgMHhmZmZmO1xuXG4gICAgICBpZiAoKHVzQnV0dG9uRmxhZ3MgJiBSSV9NT1VTRV9XSEVFTCkgIT09IDApIHtcbiAgICAgICAgY29uc3QgdXNCdXR0b25EYXRhUmF3ID0gKHVsQnV0dG9ucyA+Pj4gMTYpICYgMHhmZmZmO1xuICAgICAgICBjb25zdCBkZWx0YSA9IHVzQnV0dG9uRGF0YVJhdyA+IDB4N2ZmZiA/IHVzQnV0dG9uRGF0YVJhdyAtIDB4MTAwMDAgOiB1c0J1dHRvbkRhdGFSYXc7XG5cbiAgICAgICAgd2hlZWxFdmVudENvdW50Kys7XG4gICAgICAgIGlmICh3aGVlbEV2ZW50Q291bnQgPD0gMykge1xuICAgICAgICAgIGNvbnNvbGUubG9nKGBbd2FsbHBhcGVyXSBXaGVlbCBldmVudDogZGVsdGE9JHtkZWx0YX0gKGNvdW50PSR7d2hlZWxFdmVudENvdW50fSlgKTtcbiAgICAgICAgfVxuXG4gICAgICAgIC8vIOi9rOWPkeWIsOm8oOagh+aJgOWcqOaYvuekuuWZqOeahOWjgee6uOeql+WPo1xuICAgICAgICBjb25zdCBwb3MgPSBlbGVjdHJvbi5zY3JlZW4uZ2V0Q3Vyc29yU2NyZWVuUG9pbnQoKTtcbiAgICAgICAgZm9yIChjb25zdCB3aW4gb2Ygd2FsbHBhcGVyV2luZG93cy52YWx1ZXMoKSkge1xuICAgICAgICAgIGlmICh3aW4uaXNEZXN0cm95ZWQoKSkgY29udGludWU7XG4gICAgICAgICAgY29uc3QgYm91bmRzID0gd2luLmdldEJvdW5kcygpO1xuICAgICAgICAgIGlmIChwb3MueCA+PSBib3VuZHMueCAmJiBwb3MueCA8IGJvdW5kcy54ICsgYm91bmRzLndpZHRoICYmXG4gICAgICAgICAgICAgIHBvcy55ID49IGJvdW5kcy55ICYmIHBvcy55IDwgYm91bmRzLnkgKyBib3VuZHMuaGVpZ2h0KSB7XG4gICAgICAgICAgICB3aW4ud2ViQ29udGVudHMuc2VuZElucHV0RXZlbnQoe1xuICAgICAgICAgICAgICB0eXBlOiAnbW91c2VXaGVlbCcsXG4gICAgICAgICAgICAgIHg6IHBvcy54IC0gYm91bmRzLngsXG4gICAgICAgICAgICAgIHk6IHBvcy55IC0gYm91bmRzLnksXG4gICAgICAgICAgICAgIGRlbHRhWDogMCxcbiAgICAgICAgICAgICAgZGVsdGFZOiBkZWx0YSxcbiAgICAgICAgICAgIH0pO1xuICAgICAgICAgICAgYnJlYWs7XG4gICAgICAgICAgfVxuICAgICAgICB9XG4gICAgICB9XG4gICAgfSBjYXRjaCAoZSkge1xuICAgICAgY29uc29sZS5lcnJvcignW3dhbGxwYXBlcl0gV01fSU5QVVQgY2FsbGJhY2sgZXJyb3I6JywgZSk7XG4gICAgfVxuICB9KTtcblxuICB3aGVlbEhvb2tJbnN0YWxsZWQgPSB0cnVlO1xuICBjb25zb2xlLmxvZygnW3dhbGxwYXBlcl0gV2hlZWwgaG9vayBpbnN0YWxsZWQgKFdNX0lOUFVUIGhvb2sgbW9kZSknKTtcbn1cblxuLyoqXG4gKiDljbjovb3pvKDmoIfova7or6JcbiAqL1xuYXN5bmMgZnVuY3Rpb24gdW5pbnN0YWxsTW91c2VIb29rKCk6IFByb21pc2U8dm9pZD4ge1xuICBpZiAocHJvY2Vzcy5wbGF0Zm9ybSAhPT0gJ3dpbjMyJykgcmV0dXJuO1xuICBpZiAobW91c2VQb2xsVGltZXIpIHtcbiAgICBjbGVhckludGVydmFsKG1vdXNlUG9sbFRpbWVyKTtcbiAgICBtb3VzZVBvbGxUaW1lciA9IG51bGw7XG4gIH1cbiAgaWYgKG9ic2N1cmVDaGVja1RpbWVyKSB7XG4gICAgY2xlYXJJbnRlcnZhbChvYnNjdXJlQ2hlY2tUaW1lcik7XG4gICAgb2JzY3VyZUNoZWNrVGltZXIgPSBudWxsO1xuICB9XG4gIGxhc3RDdXJzb3JQb3MgPSB7IHg6IC0xLCB5OiAtMSB9O1xuICBsYXN0QnV0dG9uU3RhdGVzID0geyBsZWZ0OiBmYWxzZSwgcmlnaHQ6IGZhbHNlLCBtaWRkbGU6IGZhbHNlIH07XG5cbiAgLy8g5Y246L295rua6L2uIGhvb2tcbiAgaWYgKHdoZWVsSG9va01haW5XaW4gJiYgIXdoZWVsSG9va01haW5XaW4uaXNEZXN0cm95ZWQoKSkge1xuICAgIHRyeSB7XG4gICAgICB3aGVlbEhvb2tNYWluV2luLnVuaG9va1dpbmRvd01lc3NhZ2UoV01fSU5QVVQpO1xuICAgIH0gY2F0Y2gge31cbiAgfVxuICB3aGVlbEhvb2tJbnN0YWxsZWQgPSBmYWxzZTtcbiAgd2hlZWxIb29rTWFpbldpbiA9IG51bGw7XG4gIGdldFJhd0lucHV0RGF0YUZuID0gbnVsbDtcbiAgZ2V0Rm9yZWdyb3VuZFdpbmRvd0ZuID0gbnVsbDtcbiAgZ2V0Q2xhc3NOYW1lV0ZuID0gbnVsbDtcbiAgY29uc29sZS5sb2coJ1t3YWxscGFwZXJdIE1vdXNlIHBvbGwgc3RvcHBlZCcpO1xufVxuIl0sIm1hcHBpbmdzIjoiOzs7QUFLQSxJQUFNLG1DQUFtQixJQUFJLElBQXFDO0FBR2xFLElBQUksV0FBMkQ7QUFDL0QsSUFBSSxjQUE4RDtBQUNsRSxJQUFJLFNBQXlEO0FBRzdELElBQUksdUJBQXdFO0FBRTVFLGVBQWUsWUFBWTtDQUN6QixNQUFNLE1BQU0sTUFBTSxPQUFPO0NBRXpCLE9BQVEsSUFBNkMsV0FBVztBQUNsRTtBQUVBLGVBQWUsZUFBZTtDQUM1QixJQUFJLFFBQVEsYUFBYSxTQUFTLE9BQU87Q0FDekMsSUFBSSxDQUFDLFVBRUgsWUFBVyxNQURTLFVBQVUsRUFBQSxDQUNiLEtBQUssWUFBWTtDQUVwQyxPQUFPO0FBQ1Q7Ozs7O0FBTUEsSUFBSSx5QkFBeUU7QUFDN0UsSUFBSSxRQUFpRDtBQUNyRCxJQUFJLFFBQWlEO0FBQ3JELElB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