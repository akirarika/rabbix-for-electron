import { existsSync, readdirSync } from "fs";
import { mkdir, readFile, rename, rm, writeFile } from "fs/promises";
import { join } from "path";
import { execFileSync, spawn } from "child_process";
import { createHash } from "crypto";
import { createRequire } from "module";
//#region app/__VERSION__.ts
var __VERSION__ = "1067.0.511967";
//#endregion
//#region app/utils/launcher.ts
var APP_USER_MODEL_ID = "link.kecream.app";
var FOCUS_ONLY_ARG = "--focus-only";
var LAUNCHER_EXE_NAME = "rabbix-launcher.exe";
var LAUNCHER_PID_PREFIX = "--launcher-pid=";
var LAUNCHER_DOWNLOAD_URL = "https://storage-0000.kecream.cn/rabbix/rabbix-launcher.exe";
var LATEST_JSON_BASE_URLS = ["https://zh-cn.electron.app.kecream.cn", "https://storage-0000.kecream.cn/rabbix"];
var UPGRADE_REQUEST_FILENAME = ".upgrade-request";
var RESTART_REQUEST_FILENAME = ".restart-request";
var LAUNCHER_MARKER_FILENAME = ".launcher";
function getRabbixDir() {
	if (process.env.RABBIX_DIR_OVERRIDE) return process.env.RABBIX_DIR_OVERRIDE;
	const username = process.env.USERNAME || process.env.USER;
	if (!username) return "";
	return join("C:", "Users", username, "AppData", "Local", "rabbix");
}
function parseLauncherPid(argv) {
	for (const arg of argv) {
		if (!arg.startsWith(LAUNCHER_PID_PREFIX)) continue;
		const pid = Number.parseInt(arg.slice(15), 10);
		if (Number.isInteger(pid) && pid > 0) return pid;
	}
	return null;
}
function getInstalledLauncherPath() {
	if (process.platform !== "win32" || !electron.app.isPackaged) return null;
	const rabbixDir = getRabbixDir();
	if (!rabbixDir) return null;
	const launcherPath = join(rabbixDir, LAUNCHER_EXE_NAME);
	return existsSync(launcherPath) ? launcherPath : null;
}
function isLocalLauncherCurrent(marker, diskHash) {
	if (!marker || !diskHash) return false;
	return marker.trim().toLowerCase() === diskHash.trim().toLowerCase();
}
function pickDirectLaunchMessage(locale) {
	const normalized = locale.toLowerCase();
	if (normalized === "zh" || normalized === "zh-cn" || normalized === "zh-sg" || normalized.startsWith("zh-hans")) return {
		title: "兔箱",
		message: "需要使用启动器进行启动 (rabbix-launcher.exe)"
	};
	return {
		title: "Rabbix",
		message: "Please start the application using the launcher (rabbix-launcher.exe)"
	};
}
function pickNetworkLaunchMessage(locale) {
	const normalized = locale.toLowerCase();
	if (normalized === "zh" || normalized === "zh-cn" || normalized === "zh-sg" || normalized.startsWith("zh-hans")) return {
		title: "兔箱",
		message: "无法连接更新服务器，请检查网络后重试"
	};
	return {
		title: "Rabbix",
		message: "Unable to reach the update server. Check your network and try again."
	};
}
async function sha256File(path) {
	try {
		const content = await readFile(path);
		return createHash("sha256").update(content).digest("hex");
	} catch {
		return null;
	}
}
function spawnLauncherDetached(launcherPath) {
	spawn(launcherPath, [], {
		detached: true,
		windowsHide: true,
		stdio: "ignore"
	}).unref();
}
async function repairLauncher() {
	const rabbixDir = getRabbixDir();
	if (!rabbixDir) return "failed";
	const launcherPath = join(rabbixDir, LAUNCHER_EXE_NAME);
	const markerPath = join(rabbixDir, LAUNCHER_MARKER_FILENAME);
	const diskHash = await sha256File(launcherPath);
	let marker = null;
	try {
		marker = await readFile(markerPath, "utf-8");
	} catch {}
	if (diskHash && isLocalLauncherCurrent(marker, diskHash)) {
		spawnLauncherDetached(launcherPath);
		return "spawned";
	}
	let remoteHash = null;
	let fetchedAny = false;
	for (const baseUrl of LATEST_JSON_BASE_URLS) try {
		const response = await fetch(`${baseUrl}/latest.json`, { signal: AbortSignal.timeout(8e3) });
		if (!response.ok) continue;
		const json = await response.json();
		fetchedAny = true;
		if (typeof json.launcherHash === "string" && json.launcherHash.length > 0) {
			remoteHash = json.launcherHash;
			break;
		}
	} catch {
		continue;
	}
	if (!fetchedAny) return "network";
	if (remoteHash && diskHash && remoteHash.toLowerCase() === diskHash.toLowerCase()) {
		try {
			await writeFile(markerPath, diskHash, "utf-8");
		} catch {}
		spawnLauncherDetached(launcherPath);
		return "spawned";
	}
	let data;
	try {
		const response = await fetch(LAUNCHER_DOWNLOAD_URL, { signal: AbortSignal.timeout(6e4) });
		if (!response.ok) return "network";
		data = Buffer.from(await response.arrayBuffer());
	} catch {
		return "network";
	}
	try {
		await mkdir(rabbixDir, { recursive: true });
		const newHash = createHash("sha256").update(data).digest("hex");
		if (remoteHash) {
			if (newHash.toLowerCase() !== remoteHash.toLowerCase()) return "failed";
		} else console.warn("[launcher] latest.json lacks launcherHash, skipping hash verification");
		const tempPath = join(rabbixDir, "rabbix-launcher.exe.download");
		await writeFile(tempPath, data);
		if (existsSync(launcherPath)) await rename(launcherPath, `${launcherPath}.old`).catch(() => {});
		await rename(tempPath, launcherPath);
		await writeFile(markerPath, newHash, "utf-8").catch(() => {});
		spawnLauncherDetached(launcherPath);
		return "spawned";
	} catch {
		return "failed";
	}
}
async function startKoffiWatch(pid) {
	try {
		const mod = await import("koffi");
		if (!(mod.default ?? mod).load("kernel32.dll").func("void *OpenProcess(uint32 access, bool inherit, uint32 pid)")(1048576, false, pid)) {
			electron.app.exit(0);
			return true;
		}
		const koffiEntry = createRequire(import.meta.url).resolve("koffi");
		const waitSliceMs = 200;
		const stopFlag = new Int32Array(new SharedArrayBuffer(4));
		process.once("exit", () => {
			Atomics.store(stopFlag, 0, 1);
		});
		const { Worker } = await import("worker_threads");
		const worker = new Worker(`
      const { parentPort, workerData } = require('worker_threads');
      try {
        const koffi = require(workerData.koffiEntry);
        const kernel32 = koffi.load('kernel32.dll');
        const openProcess = kernel32.func('void *OpenProcess(uint32 access, bool inherit, uint32 pid)');
        const waitForSingleObject = kernel32.func('uint32 WaitForSingleObject(void *handle, uint32 ms)');
        const stopFlag = new Int32Array(workerData.stopFlagBuffer);
        const WAIT_TIMEOUT = 0x102;
        const handle = openProcess(0x00100000, false, workerData.pid);
        if (!handle) {
          parentPort.postMessage('gone');
        } else {
          for (;;) {
            const result = waitForSingleObject(handle, workerData.waitSliceMs);
            if (result !== WAIT_TIMEOUT) {
              parentPort.postMessage('gone');
              break;
            }
            if (Atomics.load(stopFlag, 0) === 1) break;
          }
        }
      } catch (error) {
        parentPort.postMessage('error');
      }
      `, {
			eval: true,
			workerData: {
				pid,
				koffiEntry,
				stopFlagBuffer: stopFlag.buffer,
				waitSliceMs
			}
		});
		worker.unref();
		worker.on("message", (message) => {
			if (message === "gone") electron.app.exit(0);
		});
		return true;
	} catch {
		return false;
	}
}
function startFallbackWatch(pid) {
	let missingCount = 0;
	const timer = setInterval(() => {
		let alive = true;
		try {
			process.kill(pid, 0);
		} catch {
			alive = false;
		}
		if (!alive) {
			missingCount += 1;
			if (missingCount >= 2) {
				clearInterval(timer);
				electron.app.exit(0);
			}
			return;
		}
		missingCount = 0;
		try {
			const match = (execFileSync("tasklist", [
				"/FI",
				`PID eq ${pid}`,
				"/FO",
				"CSV",
				"/NH"
			], {
				encoding: "utf-8",
				windowsHide: true
			}).trim().split("\n")[0] ?? "").match(/^"([^"]+)"/);
			if (match?.[1] && match[1].toLowerCase() !== "rabbix-launcher.exe") {
				clearInterval(timer);
				electron.app.exit(0);
			}
		} catch {}
	}, 1e4);
	timer.unref();
}
function watchLauncherProcess(pid) {
	startKoffiWatch(pid).then((started) => {
		if (!started) startFallbackWatch(pid);
	});
}
function watchUpgradeRequest() {
	const rabbixDir = getRabbixDir();
	if (!rabbixDir) return;
	const markerPath = join(rabbixDir, UPGRADE_REQUEST_FILENAME);
	setInterval(() => {
		(async () => {
			let targetVersion = "";
			try {
				const content = JSON.parse(await readFile(markerPath, "utf-8"));
				if (typeof content.version === "string") targetVersion = content.version;
			} catch {
				return;
			}
			if (!targetVersion || targetVersion === "1067.0.511967") return;
			await rm(markerPath, { force: true }).catch(() => {});
			electron.app.quit();
		})();
	}, 8e3).unref();
}
function listVersionDirNames(dir) {
	let names = [];
	try {
		for (const entry of readdirSync(dir, { withFileTypes: true })) {
			if (!entry.name.startsWith("v") || !entry.isDirectory()) continue;
			const version = entry.name.slice(1);
			if (!/^\d+(\.\d+)*([-+][0-9A-Za-z.-]+)?$/.test(version)) continue;
			names.push(version);
		}
	} catch {
		return [];
	}
	return names;
}
function compareNumericVersions(a, b) {
	const left = a.replace(/[-+].*$/, "").split(".");
	const right = b.replace(/[-+].*$/, "").split(".");
	const length = Math.max(left.length, right.length);
	for (let i = 0; i < length; i += 1) {
		const l = Number.parseInt(left[i] ?? "0", 10);
		const r = Number.parseInt(right[i] ?? "0", 10);
		if (l > r) return 1;
		if (l < r) return -1;
	}
	return 0;
}
function findActiveVersion(rabbixDir) {
	let best = null;
	for (const version of listVersionDirNames(rabbixDir)) {
		if (!existsSync(join(rabbixDir, `v${version}`, "rabbix.exe"))) continue;
		if (!best || compareNumericVersions(version, best) > 0) best = version;
	}
	return best;
}
function findStagedUpdate() {
	const rabbixDir = getRabbixDir();
	if (!rabbixDir) return {
		ready: false,
		version: null
	};
	const active = findActiveVersion(rabbixDir);
	const staging = join(rabbixDir, ".staging");
	let best = null;
	for (const version of listVersionDirNames(staging)) {
		if (!existsSync(join(staging, `v${version}`, "rabbix.exe"))) continue;
		if (active && compareNumericVersions(version, active) <= 0) continue;
		if (!best || compareNumericVersions(version, best) > 0) best = version;
	}
	return {
		ready: best !== null,
		version: best
	};
}
var stagedUpdateCache = {
	ready: false,
	version: null
};
function getStagedUpdate() {
	return stagedUpdateCache;
}
function startStagedUpdatePolling() {
	const refresh = () => {
		try {
			stagedUpdateCache = findStagedUpdate();
		} catch {}
	};
	refresh();
	setInterval(refresh, 6e4).unref();
}
async function requestLauncherRestart() {
	const rabbixDir = getRabbixDir();
	if (!rabbixDir) return false;
	try {
		const tmp = join(rabbixDir, `${RESTART_REQUEST_FILENAME}.tmp`);
		await writeFile(tmp, JSON.stringify({ requestedAt: Date.now() }), "utf-8");
		await rename(tmp, join(rabbixDir, RESTART_REQUEST_FILENAME));
		return true;
	} catch {
		return false;
	}
}
async function applyWindowRelaunchProperties(window) {
	if (process.platform !== "win32") return;
	try {
		const mod = await import("koffi");
		const koffi = mod.default ?? mod;
		const ptrSize = process.arch === "x64" ? 8 : 4;
		const getStore = koffi.load("shell32.dll").func("long __stdcall SHGetPropertyStoreForWindow(uintptr_t hwnd, void *riid, void **ppv)");
		const iid = Buffer.from([
			235,
			142,
			109,
			136,
			242,
			140,
			70,
			68,
			141,
			2,
			205,
			186,
			29,
			189,
			207,
			153
		]);
		const ppv = Buffer.alloc(ptrSize);
		const hwndBuf = window.getNativeWindowHandle();
		if (getStore(hwndBuf.length <= 4 ? hwndBuf.readUInt32LE(0) : hwndBuf.readBigUInt64LE(0), iid, ppv) !== 0) return;
		const storePtr = koffi.decode(ppv, 0, "void *");
		if (!storePtr) return;
		const vtable = koffi.decode(storePtr, 0, "void *");
		if (!vtable) return;
		const releasePtr = koffi.decode(vtable, 2 * ptrSize, "void *");
		const setValuePtr = koffi.decode(vtable, 6 * ptrSize, "void *");
		const commitPtr = koffi.decode(vtable, 7 * ptrSize, "void *");
		const releaseProto = koffi.proto("__stdcall", "IPropertyStore_Release", "uint32", ["void *"]);
		const setValueProto = koffi.proto("__stdcall", "IPropertyStore_SetValue", "long", [
			"void *",
			"void *",
			"void *"
		]);
		const commitProto = koffi.proto("__stdcall", "IPropertyStore_Commit", "long", ["void *"]);
		const GUID = koffi.struct("WindowPropGUID", {
			data1: "uint32",
			data2: "uint16",
			data3: "uint16",
			data4: koffi.array("uint8", 8)
		});
		const PROPERTYKEY = koffi.struct("WindowPropKEY", {
			fmtid: GUID,
			pid: "uint32"
		});
		const PROPVARIANT = koffi.struct("WindowPropVARIANT", {
			vt: "uint16",
			wReserved1: "uint16",
			wReserved2: "uint16",
			wReserved3: "uint16",
			pwszVal: "str16"
		});
		const VT_LPWSTR = 31;
		const fmtid = {
			data1: 2672568405,
			data2: 40825,
			data3: 19257,
			data4: [
				168,
				208,
				225,
				212,
				45,
				225,
				213,
				243
			]
		};
		const rabbixDir = getRabbixDir();
		const launcherPath = join(rabbixDir, LAUNCHER_EXE_NAME);
		const iconPath = join(rabbixDir, "favicon.ico");
		const locale = electron.app.getLocale().toLowerCase();
		const appName = locale === "zh" || locale === "zh-cn" || locale === "zh-sg" || locale.startsWith("zh-hans") ? "兔箱" : "Rabbix";
		const entries = [
			[5, APP_USER_MODEL_ID],
			[2, `"${launcherPath}"`],
			[4, appName],
			[3, `${iconPath},0`]
		];
		for (const [pid, value] of entries) {
			const key = koffi.alloc(PROPERTYKEY, 1);
			koffi.encode(key, PROPERTYKEY, {
				fmtid,
				pid
			});
			const pv = koffi.alloc(PROPVARIANT, 1);
			koffi.encode(pv, PROPVARIANT, {
				vt: VT_LPWSTR,
				wReserved1: 0,
				wReserved2: 0,
				wReserved3: 0,
				pwszVal: value
			});
			koffi.call(setValuePtr, setValueProto, storePtr, key, pv);
			koffi.free(key);
			koffi.free(pv);
		}
		koffi.call(commitPtr, commitProto, storePtr);
		koffi.call(releasePtr, releaseProto, storePtr);
	} catch {}
}
//#endregion
export { getStagedUpdate as a, pickNetworkLaunchMessage as c, startStagedUpdatePolling as d, watchLauncherProcess as f, getInstalledLauncherPath as i, repairLauncher as l, __VERSION__ as m, FOCUS_ONLY_ARG as n, parseLauncherPid as o, watchUpgradeRequest as p, applyWindowRelaunchProperties as r, pickDirectLaunchMessage as s, APP_USER_MODEL_ID as t, requestLauncherRestart as u };

//# sourceMappingURL=data:application/json;charset=utf-8;base64,eyJ2ZXJzaW9uIjozLCJmaWxlIjoibGF1bmNoZXItQnljNkxYMWwuanMiLCJuYW1lcyI6W10sInNvdXJjZXMiOlsiLi4vLi4vYXBwL19fVkVSU0lPTl9fLnRzIiwiLi4vLi4vYXBwL3V0aWxzL2xhdW5jaGVyLnRzIl0sInNvdXJjZXNDb250ZW50IjpbImV4cG9ydCBjb25zdCBfX1ZFUlNJT05fXyA9ICcxMDY3LjAuNTExOTY3JztcbiIsImltcG9ydCB7IGV4ZWNGaWxlU3luYywgc3Bhd24gfSBmcm9tICdjaGlsZF9wcm9jZXNzJztcclxuaW1wb3J0IHsgY3JlYXRlSGFzaCB9IGZyb20gJ2NyeXB0byc7XHJcbmltcG9ydCB7IGV4aXN0c1N5bmMsIHJlYWRkaXJTeW5jIH0gZnJvbSAnZnMnO1xyXG5pbXBvcnQgeyBta2RpciwgcmVhZEZpbGUsIHJlbmFtZSwgcm0sIHdyaXRlRmlsZSB9IGZyb20gJ2ZzL3Byb21pc2VzJztcclxuaW1wb3J0IHsgY3JlYXRlUmVxdWlyZSB9IGZyb20gJ21vZHVsZSc7XHJcbmltcG9ydCB7IGpvaW4gfSBmcm9tICdwYXRoJztcclxuaW1wb3J0IHsgX19WRVJTSU9OX18gfSBmcm9tICcuLi9fX1ZFUlNJT05fXyc7XHJcblxyXG5leHBvcnQgY29uc3QgQVBQX1VTRVJfTU9ERUxfSUQgPSAnbGluay5rZWNyZWFtLmFwcCc7XHJcbmV4cG9ydCBjb25zdCBGT0NVU19PTkxZX0FSRyA9ICctLWZvY3VzLW9ubHknO1xyXG5leHBvcnQgY29uc3QgTEFVTkNIRVJfRVhFX05BTUUgPSAncmFiYml4LWxhdW5jaGVyLmV4ZSc7XHJcbmNvbnN0IExBVU5DSEVSX1BJRF9QUkVGSVggPSAnLS1sYXVuY2hlci1waWQ9JztcclxuLy8g6YOo572y5LqL5a6e77ya5Li76IqC54K577yIRWRnZU9uZe+8ieWPquaJmOeuoSBsYXRlc3QuanNvbiDkuI7liIbljbfvvIxsYXVuY2hlci91bmluc3RhbGxlciDkuIDlvovku47lpIfnlKjoioLngrnkuIvovb1cclxuZXhwb3J0IGNvbnN0IExBVU5DSEVSX0RPV05MT0FEX1VSTCA9ICdodHRwczovL3N0b3JhZ2UtMDAwMC5rZWNyZWFtLmNuL3JhYmJpeC9yYWJiaXgtbGF1bmNoZXIuZXhlJztcclxuZXhwb3J0IGNvbnN0IExBVEVTVF9KU09OX0JBU0VfVVJMUyA9IFsnaHR0cHM6Ly96aC1jbi5lbGVjdHJvbi5hcHAua2VjcmVhbS5jbicsICdodHRwczovL3N0b3JhZ2UtMDAwMC5rZWNyZWFtLmNuL3JhYmJpeCddO1xyXG5jb25zdCBVUEdSQURFX1JFUVVFU1RfRklMRU5BTUUgPSAnLnVwZ3JhZGUtcmVxdWVzdCc7XHJcbmNvbnN0IFJFU1RBUlRfUkVRVUVTVF9GSUxFTkFNRSA9ICcucmVzdGFydC1yZXF1ZXN0JztcclxuY29uc3QgTEFVTkNIRVJfTUFSS0VSX0ZJTEVOQU1FID0gJy5sYXVuY2hlcic7XHJcblxyXG5leHBvcnQgZnVuY3Rpb24gZ2V0UmFiYml4RGlyKCk6IHN0cmluZyB7XHJcbiAgaWYgKHByb2Nlc3MuZW52LlJBQkJJWF9ESVJfT1ZFUlJJREUpIHJldHVybiBwcm9jZXNzLmVudi5SQUJCSVhfRElSX09WRVJSSURFO1xyXG4gIGNvbnN0IHVzZXJuYW1lID0gcHJvY2Vzcy5lbnYuVVNFUk5BTUUgfHwgcHJvY2Vzcy5lbnYuVVNFUjtcclxuICBpZiAoIXVzZXJuYW1lKSByZXR1cm4gJyc7XHJcbiAgcmV0dXJuIGpvaW4oJ0M6JywgJ1VzZXJzJywgdXNlcm5hbWUsICdBcHBEYXRhJywgJ0xvY2FsJywgJ3JhYmJpeCcpO1xyXG59XHJcblxyXG5leHBvcnQgZnVuY3Rpb24gcGFyc2VMYXVuY2hlclBpZChhcmd2OiBzdHJpbmdbXSk6IG51bWJlciB8IG51bGwge1xyXG4gIGZvciAoY29uc3QgYXJnIG9mIGFyZ3YpIHtcclxuICAgIGlmICghYXJnLnN0YXJ0c1dpdGgoTEFVTkNIRVJfUElEX1BSRUZJWCkpIGNvbnRpbnVlO1xyXG4gICAgY29uc3QgcGlkID0gTnVtYmVyLnBhcnNlSW50KGFyZy5zbGljZShMQVVOQ0hFUl9QSURfUFJFRklYLmxlbmd0aCksIDEwKTtcclxuICAgIGlmIChOdW1iZXIuaXNJbnRlZ2VyKHBpZCkgJiYgcGlkID4gMCkgcmV0dXJuIHBpZDtcclxuICB9XHJcbiAgcmV0dXJuIG51bGw7XHJcbn1cclxuXHJcbi8vIOeZu+W9lemhueW/hemhu+aMh+WQkeW4uOmpu+WQr+WKqOWZqOiAjOmdnueJiOacrOebruW9lemHjOeahOacrOS9k++8m+WQr+WKqOWZqOS4jeWtmOWcqOaXtui/lOWbniBudWxs77yM6LCD55So5pa55Zue6YCA6buY6K6k6KGM5Li6XHJcbmV4cG9ydCBmdW5jdGlvbiBnZXRJbnN0YWxsZWRMYXVuY2hlclBhdGgoKTogc3RyaW5nIHwgbnVsbCB7XHJcbiAgaWYgKHByb2Nlc3MucGxhdGZvcm0gIT09ICd3aW4zMicgfHwgIWVsZWN0cm9uLmFwcC5pc1BhY2thZ2VkKSByZXR1cm4gbnVsbDtcclxuICBjb25zdCByYWJiaXhEaXIgPSBnZXRSYWJiaXhEaXIoKTtcclxuICBpZiAoIXJhYmJpeERpcikgcmV0dXJuIG51bGw7XHJcbiAgY29uc3QgbGF1bmNoZXJQYXRoID0gam9pbihyYWJiaXhEaXIsIExBVU5DSEVSX0VYRV9OQU1FKTtcclxuICByZXR1cm4gZXhpc3RzU3luYyhsYXVuY2hlclBhdGgpID8gbGF1bmNoZXJQYXRoIDogbnVsbDtcclxufVxyXG5cclxuZXhwb3J0IGZ1bmN0aW9uIHNob3VsZFJlcGFpckxhdW5jaGVyKGFyZ3Y6IHN0cmluZ1tdKTogYm9vbGVhbiB7XHJcbiAgaWYgKGFyZ3YuaW5jbHVkZXMoRk9DVVNfT05MWV9BUkcpKSByZXR1cm4gZmFsc2U7XHJcbiAgcmV0dXJuIHBhcnNlTGF1bmNoZXJQaWQoYXJndikgPT09IG51bGw7XHJcbn1cclxuXHJcbmV4cG9ydCBmdW5jdGlvbiBpc0xvY2FsTGF1bmNoZXJDdXJyZW50KG1hcmtlcjogc3RyaW5nIHwgbnVsbCB8IHVuZGVmaW5lZCwgZGlza0hhc2g6IHN0cmluZyB8IG51bGwpOiBib29sZWFuIHtcclxuICBpZiAoIW1hcmtlciB8fCAhZGlza0hhc2gpIHJldHVybiBmYWxzZTtcclxuICByZXR1cm4gbWFya2VyLnRyaW0oKS50b0xvd2VyQ2FzZSgpID09PSBkaXNrSGFzaC50cmltKCkudG9Mb3dlckNhc2UoKTtcclxufVxyXG5cclxuZXhwb3J0IGZ1bmN0aW9uIHBpY2tEaXJlY3RMYXVuY2hNZXNzYWdlKGxvY2FsZTogc3RyaW5nKTogeyB0aXRsZTogc3RyaW5nOyBtZXNzYWdlOiBzdHJpbmcgfSB7XHJcbiAgY29uc3Qgbm9ybWFsaXplZCA9IGxvY2FsZS50b0xvd2VyQ2FzZSgpO1xyXG4gIGNvbnN0IGNoaW5lc2UgPSBub3JtYWxpemVkID09PSAnemgnIHx8IG5vcm1hbGl6ZWQgPT09ICd6aC1jbicgfHwgbm9ybWFsaXplZCA9PT0gJ3poLXNnJyB8fCBub3JtYWxpemVkLnN0YXJ0c1dpdGgoJ3poLWhhbnMnKTtcclxuICBpZiAoY2hpbmVzZSkgcmV0dXJuIHsgdGl0bGU6ICflhZTnrrEnLCBtZXNzYWdlOiAn6ZyA6KaB5L2/55So5ZCv5Yqo5Zmo6L+b6KGM5ZCv5YqoIChyYWJiaXgtbGF1bmNoZXIuZXhlKScgfTtcclxuICByZXR1cm4geyB0aXRsZTogJ1JhYmJpeCcsIG1lc3NhZ2U6ICdQbGVhc2Ugc3RhcnQgdGhlIGFwcGxpY2F0aW9uIHVzaW5nIHRoZSBsYXVuY2hlciAocmFiYml4LWxhdW5jaGVyLmV4ZSknIH07XHJcbn1cclxuXHJcbi8vIOaWree9keaXtuS/ruWkjeWksei0peS4juWQr+WKqOWZqOe8uuWkseaYr+S4pOWbnuS6i++8jOaPkOekuuW/hemhu+WMuuWIhu+8jOWQpuWImeeUqOaIt+S8muWOu+aJvuWQr+WKqOWZqOiAjOS4jeaYr+ajgOafpee9kee7nFxyXG5leHBvcnQgZnVuY3Rpb24gcGlja05ldHdvcmtMYXVuY2hNZXNzYWdlKGxvY2FsZTogc3RyaW5nKTogeyB0aXRsZTogc3RyaW5nOyBtZXNzYWdlOiBzdHJpbmcgfSB7XHJcbiAgY29uc3Qgbm9ybWFsaXplZCA9IGxvY2FsZS50b0xvd2VyQ2FzZSgpO1xyXG4gIGNvbnN0IGNoaW5lc2UgPSBub3JtYWxpemVkID09PSAnemgnIHx8IG5vcm1hbGl6ZWQgPT09ICd6aC1jbicgfHwgbm9ybWFsaXplZCA9PT0gJ3poLXNnJyB8fCBub3JtYWxpemVkLnN0YXJ0c1dpdGgoJ3poLWhhbnMnKTtcclxuICBpZiAoY2hpbmVzZSkgcmV0dXJuIHsgdGl0bGU6ICflhZTnrrEnLCBtZXNzYWdlOiAn5peg5rOV6L+e5o6l5pu05paw5pyN5Yqh5Zmo77yM6K+35qOA5p+l572R57uc5ZCO6YeN6K+VJyB9O1xyXG4gIHJldHVybiB7IHRpdGxlOiAnUmFiYml4JywgbWVzc2FnZTogJ1VuYWJsZSB0byByZWFjaCB0aGUgdXBkYXRlIHNlcnZlci4gQ2hlY2sgeW91ciBuZXR3b3JrIGFuZCB0cnkgYWdhaW4uJyB9O1xyXG59XHJcblxyXG5leHBvcnQgdHlwZSBMYXVuY2hlclJlcGFpclJlc3VsdCA9ICdzcGF3bmVkJyB8ICduZXR3b3JrJyB8ICdmYWlsZWQnO1xyXG5cclxuYXN5bmMgZnVuY3Rpb24gc2hhMjU2RmlsZShwYXRoOiBzdHJpbmcpOiBQcm9taXNlPHN0cmluZyB8IG51bGw+IHtcclxuICB0cnkge1xyXG4gICAgY29uc3QgY29udGVudCA9IGF3YWl0IHJlYWRGaWxlKHBhdGgpO1xyXG4gICAgcmV0dXJuIGNyZWF0ZUhhc2goJ3NoYTI1NicpLnVwZGF0ZShjb250ZW50KS5kaWdlc3QoJ2hleCcpO1xyXG4gIH0gY2F0Y2gge1xyXG4gICAgcmV0dXJuIG51bGw7XHJcbiAgfVxyXG59XHJcblxyXG5mdW5jdGlvbiBzcGF3bkxhdW5jaGVyRGV0YWNoZWQobGF1bmNoZXJQYXRoOiBzdHJpbmcpOiB2b2lkIHtcclxuICBjb25zdCBjaGlsZCA9IHNwYXduKGxhdW5jaGVyUGF0aCwgW10sIHsgZGV0YWNoZWQ6IHRydWUsIHdpbmRvd3NIaWRlOiB0cnVlLCBzdGRpbzogJ2lnbm9yZScgfSk7XHJcbiAgY2hpbGQudW5yZWYoKTtcclxufVxyXG5cclxuLy8g5L+u5aSN6Lev5b6E77ya5pyq5bimIC0tbGF1bmNoZXItcGlkIOWQr+WKqOaXtu+8jOehruS/neacrOWcsOWQr+WKqOWZqOS4uuacgOaWsOWQjueUseWug+mHjeaWsOaLiei1t+acrOS9k+OAglxyXG4vLyBzcGF3bmVkIOihqOekuuW3siBzcGF3biDlkK/liqjlmajvvIjosIPnlKjmlrnlupTnq4vljbPpgIDlh7rvvInvvJtuZXR3b3JrIOihqOekuue9kee7nOaVhemanO+8m2ZhaWxlZCDooajnpLrlhbbkvZnkv67lpI3lpLHotKXvvIjosIPnlKjmlrnotbDlhZzlupXlvLnnqpfvvInjgIJcclxuZXhwb3J0IGFzeW5jIGZ1bmN0aW9uIHJlcGFpckxhdW5jaGVyKCk6IFByb21pc2U8TGF1bmNoZXJSZXBhaXJSZXN1bHQ+IHtcclxuICBjb25zdCByYWJiaXhEaXIgPSBnZXRSYWJiaXhEaXIoKTtcclxuICBpZiAoIXJhYmJpeERpcikgcmV0dXJuICdmYWlsZWQnO1xyXG4gIGNvbnN0IGxhdW5jaGVyUGF0aCA9IGpvaW4ocmFiYml4RGlyLCBMQVVOQ0hFUl9FWEVfTkFNRSk7XHJcbiAgY29uc3QgbWFya2VyUGF0aCA9IGpvaW4ocmFiYml4RGlyLCBMQVVOQ0hFUl9NQVJLRVJfRklMRU5BTUUpO1xyXG5cclxuICBjb25zdCBkaXNrSGFzaCA9IGF3YWl0IHNoYTI1NkZpbGUobGF1bmNoZXJQYXRoKTtcclxuICBsZXQgbWFya2VyOiBzdHJpbmcgfCBudWxsID0gbnVsbDtcclxuICB0cnkge1xyXG4gICAgbWFya2VyID0gYXdhaXQgcmVhZEZpbGUobWFya2VyUGF0aCwgJ3V0Zi04Jyk7XHJcbiAgfSBjYXRjaCB7fVxyXG5cclxuICAvLyDmnKzlnLDmoIforrDlkb3kuK3vvJrnprvnur/kuZ/lj6/nm7TmjqXnlKjlkK/liqjlmajmi4notbdcclxuICBpZiAoZGlza0hhc2ggJiYgaXNMb2NhbExhdW5jaGVyQ3VycmVudChtYXJrZXIsIGRpc2tIYXNoKSkge1xyXG4gICAgc3Bhd25MYXVuY2hlckRldGFjaGVkKGxhdW5jaGVyUGF0aCk7XHJcbiAgICByZXR1cm4gJ3NwYXduZWQnO1xyXG4gIH1cclxuXHJcbiAgbGV0IHJlbW90ZUhhc2g6IHN0cmluZyB8IG51bGwgPSBudWxsO1xyXG4gIGxldCBmZXRjaGVkQW55ID0gZmFsc2U7XHJcbiAgZm9yIChjb25zdCBiYXNlVXJsIG9mIExBVEVTVF9KU09OX0JBU0VfVVJMUykge1xyXG4gICAgdHJ5IHtcclxuICAgICAgY29uc3QgcmVzcG9uc2UgPSBhd2FpdCBmZXRjaChgJHtiYXNlVXJsfS9sYXRlc3QuanNvbmAsIHsgc2lnbmFsOiBBYm9ydFNpZ25hbC50aW1lb3V0KDgwMDApIH0pO1xyXG4gICAgICBpZiAoIXJlc3BvbnNlLm9rKSBjb250aW51ZTtcclxuICAgICAgY29uc3QganNvbiA9IChhd2FpdCByZXNwb25zZS5qc29uKCkpIGFzIHsgbGF1bmNoZXJIYXNoPzogdW5rbm93biB9O1xyXG4gICAgICBmZXRjaGVkQW55ID0gdHJ1ZTtcclxuICAgICAgaWYgKHR5cGVvZiBqc29uLmxhdW5jaGVySGFzaCA9PT0gJ3N0cmluZycgJiYganNvbi5sYXVuY2hlckhhc2gubGVuZ3RoID4gMCkge1xyXG4gICAgICAgIHJlbW90ZUhhc2ggPSBqc29uLmxhdW5jaGVySGFzaDtcclxuICAgICAgICBicmVhaztcclxuICAgICAgfVxyXG4gICAgfSBjYXRjaCB7XHJcbiAgICAgIGNvbnRpbnVlO1xyXG4gICAgfVxyXG4gIH1cclxuICBpZiAoIWZldGNoZWRBbnkpIHJldHVybiAnbmV0d29yayc7XHJcblxyXG4gIGlmIChyZW1vdGVIYXNoICYmIGRpc2tIYXNoICYmIHJlbW90ZUhhc2gudG9Mb3dlckNhc2UoKSA9PT0gZGlza0hhc2gudG9Mb3dlckNhc2UoKSkge1xyXG4gICAgdHJ5IHtcclxuICAgICAgYXdhaXQgd3JpdGVGaWxlKG1hcmtlclBhdGgsIGRpc2tIYXNoLCAndXRmLTgnKTtcclxuICAgIH0gY2F0Y2gge31cclxuICAgIHNwYXduTGF1bmNoZXJEZXRhY2hlZChsYXVuY2hlclBhdGgpO1xyXG4gICAgcmV0dXJuICdzcGF3bmVkJztcclxuICB9XHJcblxyXG4gIC8vIOS4i+i9vemYtuauteWNleeLrOWIpOWumu+8mmZldGNoIOS4juWTjeW6lOS9k+ivu+WPluWksei0peW9kuS4uue9kee7nOaVhemanO+8jOiQveebmOS4juWTiOW4jOagoemqjOWksei0peW9kuS4uuS/ruWkjeWksei0pVxyXG4gIGxldCBkYXRhOiBCdWZmZXI7XHJcbiAgdHJ5IHtcclxuICAgIGNvbnN0IHJlc3BvbnNlID0gYXdhaXQgZmV0Y2goTEFVTkNIRVJfRE9XTkxPQURfVVJMLCB7IHNpZ25hbDogQWJvcnRTaWduYWwudGltZW91dCg2MDAwMCkgfSk7XHJcbiAgICBpZiAoIXJlc3BvbnNlLm9rKSByZXR1cm4gJ25ldHdvcmsnO1xyXG4gICAgZGF0YSA9IEJ1ZmZlci5mcm9tKGF3YWl0IHJlc3BvbnNlLmFycmF5QnVmZmVyKCkpO1xyXG4gIH0gY2F0Y2gge1xyXG4gICAgcmV0dXJuICduZXR3b3JrJztcclxuICB9XHJcblxyXG4gIHRyeSB7XHJcbiAgICBhd2FpdCBta2RpcihyYWJiaXhEaXIsIHsgcmVjdXJzaXZlOiB0cnVlIH0pO1xyXG4gICAgY29uc3QgbmV3SGFzaCA9IGNyZWF0ZUhhc2goJ3NoYTI1NicpLnVwZGF0ZShkYXRhKS5kaWdlc3QoJ2hleCcpO1xyXG4gICAgaWYgKHJlbW90ZUhhc2gpIHtcclxuICAgICAgaWYgKG5ld0hhc2gudG9Mb3dlckNhc2UoKSAhPT0gcmVtb3RlSGFzaC50b0xvd2VyQ2FzZSgpKSByZXR1cm4gJ2ZhaWxlZCc7XHJcbiAgICB9IGVsc2Uge1xyXG4gICAgICAvLyDml6fniYggbGF0ZXN0Lmpzb24g5Y+v6IO95rKh5pyJIGxhdW5jaGVySGFzaCDlrZfmrrXvvIzmraTml7bku4Xkvp3otZYgSFRUUFMg5L+d5oqk5Lyg6L6TXHJcbiAgICAgIGNvbnNvbGUud2FybignW2xhdW5jaGVyXSBsYXRlc3QuanNvbiBsYWNrcyBsYXVuY2hlckhhc2gsIHNraXBwaW5nIGhhc2ggdmVyaWZpY2F0aW9uJyk7XHJcbiAgICB9XHJcbiAgICBjb25zdCB0ZW1wUGF0aCA9IGpvaW4ocmFiYml4RGlyLCAncmFiYml4LWxhdW5jaGVyLmV4ZS5kb3dubG9hZCcpO1xyXG4gICAgYXdhaXQgd3JpdGVGaWxlKHRlbXBQYXRoLCBkYXRhKTtcclxuICAgIGlmIChleGlzdHNTeW5jKGxhdW5jaGVyUGF0aCkpIHtcclxuICAgICAgLy8g5q2j5Zyo6L+Q6KGM55qEIGV4ZSDlj6/ku6Xph43lkb3lkI3kvYbkuI3og73opobnm5bvvIzlhYjmlLnlkI3orqnkvY3vvJsub2xkIOaui+eVmeeUseWQr+WKqOWZqOS4i+asoeWQr+WKqOa4heeQhlxyXG4gICAgICBhd2FpdCByZW5hbWUobGF1bmNoZXJQYXRoLCBgJHtsYXVuY2hlclBhdGh9Lm9sZGApLmNhdGNoKCgpID0+IHt9KTtcclxuICAgIH1cclxuICAgIGF3YWl0IHJlbmFtZSh0ZW1wUGF0aCwgbGF1bmNoZXJQYXRoKTtcclxuICAgIGF3YWl0IHdyaXRlRmlsZShtYXJrZXJQYXRoLCBuZXdIYXNoLCAndXRmLTgnKS5jYXRjaCgoKSA9PiB7fSk7XHJcbiAgICBzcGF3bkxhdW5jaGVyRGV0YWNoZWQobGF1bmNoZXJQYXRoKTtcclxuICAgIHJldHVybiAnc3Bhd25lZCc7XHJcbiAgfSBjYXRjaCB7XHJcbiAgICByZXR1cm4gJ2ZhaWxlZCc7XHJcbiAgfVxyXG59XHJcblxyXG5hc3luYyBmdW5jdGlvbiBzdGFydEtvZmZpV2F0Y2gocGlkOiBudW1iZXIpOiBQcm9taXNlPGJvb2xlYW4+IHtcclxuICB0cnkge1xyXG4gICAgY29uc3QgbW9kID0gYXdhaXQgaW1wb3J0KCdrb2ZmaScpO1xyXG4gICAgY29uc3Qga29mZmkgPSAobW9kIGFzIHsgZGVmYXVsdD86IHR5cGVvZiBpbXBvcnQoJ2tvZmZpJykgfSkuZGVmYXVsdCA/PyBtb2Q7XHJcbiAgICBjb25zdCBrZXJuZWwzMiA9IGtvZmZpLmxvYWQoJ2tlcm5lbDMyLmRsbCcpO1xyXG4gICAgY29uc3Qgb3BlblByb2Nlc3MgPSBrZXJuZWwzMi5mdW5jKCd2b2lkICpPcGVuUHJvY2Vzcyh1aW50MzIgYWNjZXNzLCBib29sIGluaGVyaXQsIHVpbnQzMiBwaWQpJyk7XHJcbiAgICBjb25zdCBTWU5DSFJPTklaRSA9IDB4MDAxMDAwMDA7XHJcbiAgICBjb25zdCBoYW5kbGUgPSBvcGVuUHJvY2VzcyhTWU5DSFJPTklaRSwgZmFsc2UsIHBpZCk7XHJcbiAgICBpZiAoIWhhbmRsZSkge1xyXG4gICAgICAvLyDlj6Xmn4Tlj5bkuI3liLDor7TmmI7lkK/liqjlmajlt7LpgIDlh7rvvIzmnKzkvZPlv4Xpobvnq4vljbPpmo/kuYvpgIDlh7pcclxuICAgICAgZWxlY3Ryb24uYXBwLmV4aXQoMCk7XHJcbiAgICAgIHJldHVybiB0cnVlO1xyXG4gICAgfVxyXG4gICAgY29uc3Qga29mZmlFbnRyeSA9IGNyZWF0ZVJlcXVpcmUoaW1wb3J0Lm1ldGEudXJsKS5yZXNvbHZlKCdrb2ZmaScpO1xyXG5cclxuICAgIC8vIOetieW+heW/hemhu+WIhuaJuei/m+ihjO+8mkVsZWN0cm9uIOmAgOWHuuaXtuS8miBqb2luIOacrOe6v+eoi++8jOiLpee6v+eoi+WBnOWcqCBXYWl0Rm9yU2luZ2xlT2JqZWN0IOeahOaXoOmZkOetieW+hemHjO+8jFxyXG4gICAgLy8gam9pbiDmsLjkuI3ov5Tlm57vvIzkuLvov5vnqIvkvJrluKbnnYDlhajpg6jlrZDov5vnqIvkuIDotbfmu57nlZnjgIJzdG9wRmxhZyDlnKjkuLvov5vnqIvpgIDlh7rml7bnva7kvY3vvIzorqnmnKzova7nq4vljbPmlLbmiYvjgIJcclxuICAgIGNvbnN0IHdhaXRTbGljZU1zID0gMjAwO1xyXG4gICAgY29uc3Qgc3RvcEZsYWcgPSBuZXcgSW50MzJBcnJheShuZXcgU2hhcmVkQXJyYXlCdWZmZXIoNCkpO1xyXG4gICAgcHJvY2Vzcy5vbmNlKCdleGl0JywgKCkgPT4ge1xyXG4gICAgICBBdG9taWNzLnN0b3JlKHN0b3BGbGFnLCAwLCAxKTtcclxuICAgIH0pO1xyXG5cclxuICAgIGNvbnN0IHsgV29ya2VyIH0gPSBhd2FpdCBpbXBvcnQoJ3dvcmtlcl90aHJlYWRzJyk7XHJcbiAgICBjb25zdCB3b3JrZXIgPSBuZXcgV29ya2VyKFxyXG4gICAgICBgXHJcbiAgICAgIGNvbnN0IHsgcGFyZW50UG9ydCwgd29ya2VyRGF0YSB9ID0gcmVxdWlyZSgnd29ya2VyX3RocmVhZHMnKTtcclxuICAgICAgdHJ5IHtcclxuICAgICAgICBjb25zdCBrb2ZmaSA9IHJlcXVpcmUod29ya2VyRGF0YS5rb2ZmaUVudHJ5KTtcclxuICAgICAgICBjb25zdCBrZXJuZWwzMiA9IGtvZmZpLmxvYWQoJ2tlcm5lbDMyLmRsbCcpO1xyXG4gICAgICAgIGNvbnN0IG9wZW5Qcm9jZXNzID0ga2VybmVsMzIuZnVuYygndm9pZCAqT3BlblByb2Nlc3ModWludDMyIGFjY2VzcywgYm9vbCBpbmhlcml0LCB1aW50MzIgcGlkKScpO1xyXG4gICAgICAgIGNvbnN0IHdhaXRGb3JTaW5nbGVPYmplY3QgPSBrZXJuZWwzMi5mdW5jKCd1aW50MzIgV2FpdEZvclNpbmdsZU9iamVjdCh2b2lkICpoYW5kbGUsIHVpbnQzMiBtcyknKTtcclxuICAgICAgICBjb25zdCBzdG9wRmxhZyA9IG5ldyBJbnQzMkFycmF5KHdvcmtlckRhdGEuc3RvcEZsYWdCdWZmZXIpO1xyXG4gICAgICAgIGNvbnN0IFdBSVRfVElNRU9VVCA9IDB4MTAyO1xyXG4gICAgICAgIGNvbnN0IGhhbmRsZSA9IG9wZW5Qcm9jZXNzKDB4MDAxMDAwMDAsIGZhbHNlLCB3b3JrZXJEYXRhLnBpZCk7XHJcbiAgICAgICAgaWYgKCFoYW5kbGUpIHtcclxuICAgICAgICAgIHBhcmVudFBvcnQucG9zdE1lc3NhZ2UoJ2dvbmUnKTtcclxuICAgICAgICB9IGVsc2Uge1xyXG4gICAgICAgICAgZm9yICg7Oykge1xyXG4gICAgICAgICAgICBjb25zdCByZXN1bHQgPSB3YWl0Rm9yU2luZ2xlT2JqZWN0KGhhbmRsZSwgd29ya2VyRGF0YS53YWl0U2xpY2VNcyk7XHJcbiAgICAgICAgICAgIGlmIChyZXN1bHQgIT09IFdBSVRfVElNRU9VVCkge1xyXG4gICAgICAgICAgICAgIHBhcmVudFBvcnQucG9zdE1lc3NhZ2UoJ2dvbmUnKTtcclxuICAgICAgICAgICAgICBicmVhaztcclxuICAgICAgICAgICAgfVxyXG4gICAgICAgICAgICBpZiAoQXRvbWljcy5sb2FkKHN0b3BGbGFnLCAwKSA9PT0gMSkgYnJlYWs7XHJcbiAgICAgICAgICB9XHJcbiAgICAgICAgfVxyXG4gICAgICB9IGNhdGNoIChlcnJvcikge1xyXG4gICAgICAgIHBhcmVudFBvcnQucG9zdE1lc3NhZ2UoJ2Vycm9yJyk7XHJcbiAgICAgIH1cclxuICAgICAgYCxcclxuICAgICAgeyBldmFsOiB0cnVlLCB3b3JrZXJEYXRhOiB7IHBpZCwga29mZmlFbnRyeSwgc3RvcEZsYWdCdWZmZXI6IHN0b3BGbGFnLmJ1ZmZlciwgd2FpdFNsaWNlTXMgfSB9LFxyXG4gICAgKTtcclxuICAgIHdvcmtlci51bnJlZigpO1xyXG4gICAgd29ya2VyLm9uKCdtZXNzYWdlJywgKG1lc3NhZ2U6IHN0cmluZykgPT4ge1xyXG4gICAgICBpZiAobWVzc2FnZSA9PT0gJ2dvbmUnKSBlbGVjdHJvbi5hcHAuZXhpdCgwKTtcclxuICAgIH0pO1xyXG4gICAgcmV0dXJuIHRydWU7XHJcbiAgfSBjYXRjaCB7XHJcbiAgICByZXR1cm4gZmFsc2U7XHJcbiAgfVxyXG59XHJcblxyXG5mdW5jdGlvbiBzdGFydEZhbGxiYWNrV2F0Y2gocGlkOiBudW1iZXIpOiB2b2lkIHtcclxuICBsZXQgbWlzc2luZ0NvdW50ID0gMDtcclxuICBjb25zdCB0aW1lciA9IHNldEludGVydmFsKCgpID0+IHtcclxuICAgIGxldCBhbGl2ZSA9IHRydWU7XHJcbiAgICB0cnkge1xyXG4gICAgICBwcm9jZXNzLmtpbGwocGlkLCAwKTtcclxuICAgIH0gY2F0Y2gge1xyXG4gICAgICBhbGl2ZSA9IGZhbHNlO1xyXG4gICAgfVxyXG4gICAgaWYgKCFhbGl2ZSkge1xyXG4gICAgICAvLyDov57nu63kuKTmrKHnvLrlpLHmiY3pgIDlh7rvvIzop4Tpgb/ljZXmrKHmjqLmtYvlvILluLjlr7zoh7Tor6/mnYBcclxuICAgICAgbWlzc2luZ0NvdW50ICs9IDE7XHJcbiAgICAgIGlmIChtaXNzaW5nQ291bnQgPj0gMikge1xyXG4gICAgICAgIGNsZWFySW50ZXJ2YWwodGltZXIpO1xyXG4gICAgICAgIGVsZWN0cm9uLmFwcC5leGl0KDApO1xyXG4gICAgICB9XHJcbiAgICAgIHJldHVybjtcclxuICAgIH1cclxuICAgIG1pc3NpbmdDb3VudCA9IDA7XHJcbiAgICB0cnkge1xyXG4gICAgICBjb25zdCBvdXRwdXQgPSBleGVjRmlsZVN5bmMoJ3Rhc2tsaXN0JywgWycvRkknLCBgUElEIGVxICR7cGlkfWAsICcvRk8nLCAnQ1NWJywgJy9OSCddLCB7IGVuY29kaW5nOiAndXRmLTgnLCB3aW5kb3dzSGlkZTogdHJ1ZSB9KTtcclxuICAgICAgY29uc3QgZmlyc3RMaW5lID0gb3V0cHV0LnRyaW0oKS5zcGxpdCgnXFxuJylbMF0gPz8gJyc7XHJcbiAgICAgIGNvbnN0IG1hdGNoID0gZmlyc3RMaW5lLm1hdGNoKC9eXCIoW15cIl0rKVwiLyk7XHJcbiAgICAgIC8vIOWQjeWtl+WPluS4jeWIsOinhuS4uuWtmOa0u++8m+WPluWIsOS4lOS4jeaYr+WQr+WKqOWZqOivtOaYjiBQSUQg5bey6KKr5aSN55SoXHJcbiAgICAgIGlmIChtYXRjaD8uWzFdICYmIG1hdGNoWzFdLnRvTG93ZXJDYXNlKCkgIT09IExBVU5DSEVSX0VYRV9OQU1FKSB7XHJcbiAgICAgICAgY2xlYXJJbnRlcnZhbCh0aW1lcik7XHJcbiAgICAgICAgZWxlY3Ryb24uYXBwLmV4aXQoMCk7XHJcbiAgICAgIH1cclxuICAgIH0gY2F0Y2gge31cclxuICB9LCAxMDAwMCk7XHJcbiAgdGltZXIudW5yZWYoKTtcclxufVxyXG5cclxuZXhwb3J0IGZ1bmN0aW9uIHdhdGNoTGF1bmNoZXJQcm9jZXNzKHBpZDogbnVtYmVyKTogdm9pZCB7XHJcbiAgdm9pZCBzdGFydEtvZmZpV2F0Y2gocGlkKS50aGVuKChzdGFydGVkKSA9PiB7XHJcbiAgICBpZiAoIXN0YXJ0ZWQpIHN0YXJ0RmFsbGJhY2tXYXRjaChwaWQpO1xyXG4gIH0pO1xyXG59XHJcblxyXG5leHBvcnQgZnVuY3Rpb24gd2F0Y2hVcGdyYWRlUmVxdWVzdCgpOiB2b2lkIHtcclxuICBjb25zdCByYWJiaXhEaXIgPSBnZXRSYWJiaXhEaXIoKTtcclxuICBpZiAoIXJhYmJpeERpcikgcmV0dXJuO1xyXG4gIGNvbnN0IG1hcmtlclBhdGggPSBqb2luKHJhYmJpeERpciwgVVBHUkFERV9SRVFVRVNUX0ZJTEVOQU1FKTtcclxuICBjb25zdCB0aW1lciA9IHNldEludGVydmFsKCgpID0+IHtcclxuICAgIHZvaWQgKGFzeW5jICgpID0+IHtcclxuICAgICAgbGV0IHRhcmdldFZlcnNpb24gPSAnJztcclxuICAgICAgdHJ5IHtcclxuICAgICAgICBjb25zdCBjb250ZW50ID0gSlNPTi5wYXJzZShhd2FpdCByZWFkRmlsZShtYXJrZXJQYXRoLCAndXRmLTgnKSkgYXMgeyB2ZXJzaW9uPzogdW5rbm93biB9O1xyXG4gICAgICAgIGlmICh0eXBlb2YgY29udGVudC52ZXJzaW9uID09PSAnc3RyaW5nJykgdGFyZ2V0VmVyc2lvbiA9IGNvbnRlbnQudmVyc2lvbjtcclxuICAgICAgfSBjYXRjaCB7XHJcbiAgICAgICAgcmV0dXJuO1xyXG4gICAgICB9XHJcbiAgICAgIC8vIOebruagh+eJiOacrOS4juiHqui6q+S4gOiHtOaXtuaMieaui+eVmeWkhOeQhu+8jOS4jemAgOWHulxyXG4gICAgICBpZiAoIXRhcmdldFZlcnNpb24gfHwgdGFyZ2V0VmVyc2lvbiA9PT0gX19WRVJTSU9OX18pIHJldHVybjtcclxuICAgICAgYXdhaXQgcm0obWFya2VyUGF0aCwgeyBmb3JjZTogdHJ1ZSB9KS5jYXRjaCgoKSA9PiB7fSk7XHJcbiAgICAgIGVsZWN0cm9uLmFwcC5xdWl0KCk7XHJcbiAgICB9KSgpO1xyXG4gIH0sIDgwMDApO1xyXG4gIHRpbWVyLnVucmVmKCk7XHJcbn1cclxuXHJcbmV4cG9ydCB0eXBlIFN0YWdlZFVwZGF0ZSA9IHtcclxuICByZWFkeTogYm9vbGVhbjtcclxuICB2ZXJzaW9uOiBzdHJpbmcgfCBudWxsO1xyXG59O1xyXG5cclxuZnVuY3Rpb24gbGlzdFZlcnNpb25EaXJOYW1lcyhkaXI6IHN0cmluZyk6IHN0cmluZ1tdIHtcclxuICBsZXQgbmFtZXM6IHN0cmluZ1tdID0gW107XHJcbiAgdHJ5IHtcclxuICAgIGZvciAoY29uc3QgZW50cnkgb2YgcmVhZGRpclN5bmMoZGlyLCB7IHdpdGhGaWxlVHlwZXM6IHRydWUgfSkpIHtcclxuICAgICAgaWYgKCFlbnRyeS5uYW1lLnN0YXJ0c1dpdGgoJ3YnKSB8fCAhZW50cnkuaXNEaXJlY3RvcnkoKSkgY29udGludWU7XHJcbiAgICAgIGNvbnN0IHZlcnNpb24gPSBlbnRyeS5uYW1lLnNsaWNlKDEpO1xyXG4gICAgICAvLyDlhYHorrggc2VtdmVyIOeahOmihOWPkeW4gy/mnoTlu7rlkI7nvIDvvIjlpoIgMS4yLjMtYmV0YS4x77yJ77yM5LiOIGtlcm5lbCDnmoQgc2VtdmVyIOino+aekOWPo+W+hOWvuem9kFxyXG4gICAgICBpZiAoIS9eXFxkKyhcXC5cXGQrKSooWy0rXVswLTlBLVphLXouLV0rKT8kLy50ZXN0KHZlcnNpb24pKSBjb250aW51ZTtcclxuICAgICAgbmFtZXMucHVzaCh2ZXJzaW9uKTtcclxuICAgIH1cclxuICB9IGNhdGNoIHtcclxuICAgIHJldHVybiBbXTtcclxuICB9XHJcbiAgcmV0dXJuIG5hbWVzO1xyXG59XHJcblxyXG5mdW5jdGlvbiBjb21wYXJlTnVtZXJpY1ZlcnNpb25zKGE6IHN0cmluZywgYjogc3RyaW5nKTogbnVtYmVyIHtcclxuICAvLyDlj6rmr5TovoPkuLvniYjmnKzmrrXvvJvpooTlj5HluIMv5p6E5bu65ZCO57yA5LiN5Y+C5LiO5q+U6L6D77yI5b2T5YmN5Y+R5biD5Y+35Li657qv5pWw5a2X77yM5LiN5Lya6Kem5Y+R6K+l5YiG5pSv77yJXHJcbiAgY29uc3QgbGVmdCA9IGEucmVwbGFjZSgvWy0rXS4qJC8sICcnKS5zcGxpdCgnLicpO1xyXG4gIGNvbnN0IHJpZ2h0ID0gYi5yZXBsYWNlKC9bLStdLiokLywgJycpLnNwbGl0KCcuJyk7XHJcbiAgY29uc3QgbGVuZ3RoID0gTWF0aC5tYXgobGVmdC5sZW5ndGgsIHJpZ2h0Lmxlbmd0aCk7XHJcbiAgZm9yIChsZXQgaSA9IDA7IGkgPCBsZW5ndGg7IGkgKz0gMSkge1xyXG4gICAgY29uc3QgbCA9IE51bWJlci5wYXJzZUludChsZWZ0W2ldID8/ICcwJywgMTApO1xyXG4gICAgY29uc3QgciA9IE51bWJlci5wYXJzZUludChyaWdodFtpXSA/PyAnMCcsIDEwKTtcclxuICAgIGlmIChsID4gcikgcmV0dXJuIDE7XHJcbiAgICBpZiAobCA8IHIpIHJldHVybiAtMTtcclxuICB9XHJcbiAgcmV0dXJuIDA7XHJcbn1cclxuXHJcbi8vIGFjdGl2ZSDniYjmnKzvvJrniYjmnKznm67lvZXkuK3lj7fmnIDlpKfjgIHkuJTnm67lvZXlhoXlkKsgcmFiYml4LmV4ZSDnmoTpgqPkuKpcclxuZnVuY3Rpb24gZmluZEFjdGl2ZVZlcnNpb24ocmFiYml4RGlyOiBzdHJpbmcpOiBzdHJpbmcgfCBudWxsIHtcclxuICBsZXQgYmVzdDogc3RyaW5nIHwgbnVsbCA9IG51bGw7XHJcbiAgZm9yIChjb25zdCB2ZXJzaW9uIG9mIGxpc3RWZXJzaW9uRGlyTmFtZXMocmFiYml4RGlyKSkge1xyXG4gICAgaWYgKCFleGlzdHNTeW5jKGpvaW4ocmFiYml4RGlyLCBgdiR7dmVyc2lvbn1gLCAncmFiYml4LmV4ZScpKSkgY29udGludWU7XHJcbiAgICBpZiAoIWJlc3QgfHwgY29tcGFyZU51bWVyaWNWZXJzaW9ucyh2ZXJzaW9uLCBiZXN0KSA+IDApIGJlc3QgPSB2ZXJzaW9uO1xyXG4gIH1cclxuICByZXR1cm4gYmVzdDtcclxufVxyXG5cclxuLy8g5ZCv5Yqo5Zmo5ZCO5Y+w6aKE5LiL6L295a6M5oiQ5ZCO5Lya5ZyoIC5zdGFnaW5nL3Y8eD4g6JC95LiL5bey6Kej5Y6L55qE54mI5pys77ybXHJcbi8vIOi/memHjOaJvuWHuuOAjOW3suWwsee7quS4lOmrmOS6jiBhY3RpdmXjgI3nmoTmnIDpq5jniYjmnKzvvIzkvpvliY3nq6/lsZXnpLrjgIzph43lkK/mm7TmlrDjgI1cclxuZXhwb3J0IGZ1bmN0aW9uIGZpbmRTdGFnZWRVcGRhdGUoKTogU3RhZ2VkVXBkYXRlIHtcclxuICBjb25zdCByYWJiaXhEaXIgPSBnZXRSYWJiaXhEaXIoKTtcclxuICBpZiAoIXJhYmJpeERpcikgcmV0dXJuIHsgcmVhZHk6IGZhbHNlLCB2ZXJzaW9uOiBudWxsIH07XHJcbiAgY29uc3QgYWN0aXZlID0gZmluZEFjdGl2ZVZlcnNpb24ocmFiYml4RGlyKTtcclxuICBjb25zdCBzdGFnaW5nID0gam9pbihyYWJiaXhEaXIsICcuc3RhZ2luZycpO1xyXG4gIGxldCBiZXN0OiBzdHJpbmcgfCBudWxsID0gbnVsbDtcclxuICBmb3IgKGNvbnN0IHZlcnNpb24gb2YgbGlzdFZlcnNpb25EaXJOYW1lcyhzdGFnaW5nKSkge1xyXG4gICAgaWYgKCFleGlzdHNTeW5jKGpvaW4oc3RhZ2luZywgYHYke3ZlcnNpb259YCwgJ3JhYmJpeC5leGUnKSkpIGNvbnRpbnVlO1xyXG4gICAgaWYgKGFjdGl2ZSAmJiBjb21wYXJlTnVtZXJpY1ZlcnNpb25zKHZlcnNpb24sIGFjdGl2ZSkgPD0gMCkgY29udGludWU7XHJcbiAgICBpZiAoIWJlc3QgfHwgY29tcGFyZU51bWVyaWNWZXJzaW9ucyh2ZXJzaW9uLCBiZXN0KSA+IDApIGJlc3QgPSB2ZXJzaW9uO1xyXG4gIH1cclxuICByZXR1cm4geyByZWFkeTogYmVzdCAhPT0gbnVsbCwgdmVyc2lvbjogYmVzdCB9O1xyXG59XHJcblxyXG5sZXQgc3RhZ2VkVXBkYXRlQ2FjaGU6IFN0YWdlZFVwZGF0ZSA9IHsgcmVhZHk6IGZhbHNlLCB2ZXJzaW9uOiBudWxsIH07XHJcblxyXG5leHBvcnQgZnVuY3Rpb24gZ2V0U3RhZ2VkVXBkYXRlKCk6IFN0YWdlZFVwZGF0ZSB7XHJcbiAgcmV0dXJuIHN0YWdlZFVwZGF0ZUNhY2hlO1xyXG59XHJcblxyXG4vLyDmr4/liIbpkp/ph43miavkuIDmrKHlkK/liqjlmajnm67lvZXvvJrlkI7lj7DpooTkuIvovb3lrozmiJDkvJrlnKggLnN0YWdpbmcg5LiL5paw5aKe54mI5pys55uu5b2VXHJcbmV4cG9ydCBmdW5jdGlvbiBzdGFydFN0YWdlZFVwZGF0ZVBvbGxpbmcoKTogdm9pZCB7XHJcbiAgY29uc3QgcmVmcmVzaCA9ICgpID0+IHtcclxuICAgIHRyeSB7XHJcbiAgICAgIHN0YWdlZFVwZGF0ZUNhY2hlID0gZmluZFN0YWdlZFVwZGF0ZSgpO1xyXG4gICAgfSBjYXRjaCB7fVxyXG4gIH07XHJcbiAgcmVmcmVzaCgpO1xyXG4gIGNvbnN0IHRpbWVyID0gc2V0SW50ZXJ2YWwocmVmcmVzaCwgNjBfMDAwKTtcclxuICB0aW1lci51bnJlZigpO1xyXG59XHJcblxyXG4vLyDlhpkgLnJlc3RhcnQtcmVxdWVzdCDor7fmsYLlkK/liqjlmajnq4vljbPliIfliLDlt7LmmoLlrZjniYjmnKzlubbph43lkK/mnKzkvZPjgIJcclxuLy8g5YWI5YaZ5Li05pe25paH5Lu25YaNIHJlbmFtZe+8jOmBv+WFjeWQr+WKqOWZqOivu+WIsOepuuaWh+S7tlxyXG5leHBvcnQgYXN5bmMgZnVuY3Rpb24gcmVxdWVzdExhdW5jaGVyUmVzdGFydCgpOiBQcm9taXNlPGJvb2xlYW4+IHtcclxuICBjb25zdCByYWJiaXhEaXIgPSBnZXRSYWJiaXhEaXIoKTtcclxuICBpZiAoIXJhYmJpeERpcikgcmV0dXJuIGZhbHNlO1xyXG4gIHRyeSB7XHJcbiAgICBjb25zdCB0bXAgPSBqb2luKHJhYmJpeERpciwgYCR7UkVTVEFSVF9SRVFVRVNUX0ZJTEVOQU1FfS50bXBgKTtcclxuICAgIGF3YWl0IHdyaXRlRmlsZSh0bXAsIEpTT04uc3RyaW5naWZ5KHsgcmVxdWVzdGVkQXQ6IERhdGUubm93KCkgfSksICd1dGYtOCcpO1xyXG4gICAgYXdhaXQgcmVuYW1lKHRtcCwgam9pbihyYWJiaXhEaXIsIFJFU1RBUlRfUkVRVUVTVF9GSUxFTkFNRSkpO1xyXG4gICAgcmV0dXJuIHRydWU7XHJcbiAgfSBjYXRjaCB7XHJcbiAgICByZXR1cm4gZmFsc2U7XHJcbiAgfVxyXG59XHJcblxyXG4vLyDpgJrov4fnqpflj6PlsZ7mgKfmiorku7vliqHmoI/lm7rlrprpobnph43mjIfliLDlkK/liqjlmajvvIzkvb/ot6jniYjmnKzlm7rlrprku43nhLbmnInmlYjjgIJcclxuLy8g5Lu75L2V5LiA5q2l5aSx6LSl6YO96Z2Z6buY6ZmN57qn77ya5bGe5oCn57y65aSx5Y+q5piv5Zu65a6a6aG55L2T6aqM6ZmN57qn77yM5LiN5b2x5ZON5ZCv5Yqo44CCXHJcbmV4cG9ydCBhc3luYyBmdW5jdGlvbiBhcHBseVdpbmRvd1JlbGF1bmNoUHJvcGVydGllcyh3aW5kb3c6IHsgZ2V0TmF0aXZlV2luZG93SGFuZGxlKCk6IEJ1ZmZlciB9KTogUHJvbWlzZTx2b2lkPiB7XHJcbiAgaWYgKHByb2Nlc3MucGxhdGZvcm0gIT09ICd3aW4zMicpIHJldHVybjtcclxuICB0cnkge1xyXG4gICAgY29uc3QgbW9kID0gYXdhaXQgaW1wb3J0KCdrb2ZmaScpO1xyXG4gICAgY29uc3Qga29mZmkgPSAobW9kIGFzIHsgZGVmYXVsdD86IHR5cGVvZiBpbXBvcnQoJ2tvZmZpJykgfSkuZGVmYXVsdCA/PyBtb2Q7XHJcbiAgICBjb25zdCBwdHJTaXplID0gcHJvY2Vzcy5hcmNoID09PSAneDY0JyA/IDggOiA0O1xyXG5cclxuICAgIGNvbnN0IHNoZWxsMzIgPSBrb2ZmaS5sb2FkKCdzaGVsbDMyLmRsbCcpO1xyXG4gICAgY29uc3QgZ2V0U3RvcmUgPSBzaGVsbDMyLmZ1bmMoJ2xvbmcgX19zdGRjYWxsIFNIR2V0UHJvcGVydHlTdG9yZUZvcldpbmRvdyh1aW50cHRyX3QgaHduZCwgdm9pZCAqcmlpZCwgdm9pZCAqKnBwdiknKTtcclxuXHJcbiAgICAvLyBJSURfSVByb3BlcnR5U3RvcmUgezg4NkQ4RUVCLThDRjItNDQ0Ni04RDAyLUNEQkExREJEQ0Y5OX0g55qE5YaF5a2Y5a2X6IqC5bqPXHJcbiAgICBjb25zdCBpaWQgPSBCdWZmZXIuZnJvbShbMHhlYiwgMHg4ZSwgMHg2ZCwgMHg4OCwgMHhmMiwgMHg4YywgMHg0NiwgMHg0NCwgMHg4ZCwgMHgwMiwgMHhjZCwgMHhiYSwgMHgxZCwgMHhiZCwgMHhjZiwgMHg5OV0pO1xyXG4gICAgY29uc3QgcHB2ID0gQnVmZmVyLmFsbG9jKHB0clNpemUpO1xyXG4gICAgY29uc3QgaHduZEJ1ZiA9IHdpbmRvdy5nZXROYXRpdmVXaW5kb3dIYW5kbGUoKTtcclxuICAgIGNvbnN0IGh3bmQgPSBod25kQnVmLmxlbmd0aCA8PSA0ID8gaHduZEJ1Zi5yZWFkVUludDMyTEUoMCkgOiBod25kQnVmLnJlYWRCaWdVSW50NjRMRSgwKTtcclxuICAgIGlmIChnZXRTdG9yZShod25kLCBpaWQsIHBwdikgIT09IDApIHJldHVybjtcclxuXHJcbiAgICBjb25zdCBzdG9yZVB0ciA9IGtvZmZpLmRlY29kZShwcHYsIDAsICd2b2lkIConKSBhcyB1bmtub3duO1xyXG4gICAgaWYgKCFzdG9yZVB0cikgcmV0dXJuO1xyXG4gICAgY29uc3QgdnRhYmxlID0ga29mZmkuZGVjb2RlKHN0b3JlUHRyLCAwLCAndm9pZCAqJykgYXMgdW5rbm93bjtcclxuICAgIGlmICghdnRhYmxlKSByZXR1cm47XHJcbiAgICAvLyBJUHJvcGVydHlTdG9yZSDomZrooajvvJpRdWVyeUludGVyZmFjZS9BZGRSZWYvUmVsZWFzZS9HZXRDb3VudC9HZXRBdC9HZXRWYWx1ZS9TZXRWYWx1ZS9Db21taXRcclxuICAgIGNvbnN0IHJlbGVhc2VQdHIgPSBrb2ZmaS5kZWNvZGUodnRhYmxlLCAyICogcHRyU2l6ZSwgJ3ZvaWQgKicpIGFzIHVua25vd247XHJcbiAgICBjb25zdCBzZXRWYWx1ZVB0ciA9IGtvZmZpLmRlY29kZSh2dGFibGUsIDYgKiBwdHJTaXplLCAndm9pZCAqJykgYXMgdW5rbm93bjtcclxuICAgIGNvbnN0IGNvbW1pdFB0ciA9IGtvZmZpLmRlY29kZSh2dGFibGUsIDcgKiBwdHJTaXplLCAndm9pZCAqJykgYXMgdW5rbm93bjtcclxuICAgIGNvbnN0IHJlbGVhc2VQcm90byA9IGtvZmZpLnByb3RvKCdfX3N0ZGNhbGwnLCAnSVByb3BlcnR5U3RvcmVfUmVsZWFzZScsICd1aW50MzInLCBbJ3ZvaWQgKiddKTtcclxuICAgIGNvbnN0IHNldFZhbHVlUHJvdG8gPSBrb2ZmaS5wcm90bygnX19zdGRjYWxsJywgJ0lQcm9wZXJ0eVN0b3JlX1NldFZhbHVlJywgJ2xvbmcnLCBbJ3ZvaWQgKicsICd2b2lkIConLCAndm9pZCAqJ10pO1xyXG4gICAgY29uc3QgY29tbWl0UHJvdG8gPSBrb2ZmaS5wcm90bygnX19zdGRjYWxsJywgJ0lQcm9wZXJ0eVN0b3JlX0NvbW1pdCcsICdsb25nJywgWyd2b2lkIConXSk7XHJcblxyXG4gICAgY29uc3QgR1VJRCA9IGtvZmZpLnN0cnVjdCgnV2luZG93UHJvcEdVSUQnLCB7IGRhdGExOiAndWludDMyJywgZGF0YTI6ICd1aW50MTYnLCBkYXRhMzogJ3VpbnQxNicsIGRhdGE0OiBrb2ZmaS5hcnJheSgndWludDgnLCA4KSB9KTtcclxuICAgIGNvbnN0IFBST1BFUlRZS0VZID0ga29mZmkuc3RydWN0KCdXaW5kb3dQcm9wS0VZJywgeyBmbXRpZDogR1VJRCwgcGlkOiAndWludDMyJyB9KTtcclxuICAgIC8vIFZUX0xQV1NUUiDlnosgUFJPUFZBUklBTlTvvJo0IOS4qiB1aW50MTYg5ZCO57Sn6LefIDgg5a2X6IqC5a+56b2Q55qE5a695a2X56ym5Liy5oyH6ZKIXHJcbiAgICBjb25zdCBQUk9QVkFSSUFOVCA9IGtvZmZpLnN0cnVjdCgnV2luZG93UHJvcFZBUklBTlQnLCB7IHZ0OiAndWludDE2Jywgd1Jlc2VydmVkMTogJ3VpbnQxNicsIHdSZXNlcnZlZDI6ICd1aW50MTYnLCB3UmVzZXJ2ZWQzOiAndWludDE2JywgcHdzelZhbDogJ3N0cjE2JyB9KTtcclxuICAgIGNvbnN0IFZUX0xQV1NUUiA9IDMxO1xyXG4gICAgLy8gUEtFWSDnmoQgZm10aWQgezlGNEMyODU1LTlGNzktNEIzOS1BOEQwLUUxRDQyREUxRDVGM31cclxuICAgIGNvbnN0IGZtdGlkID0geyBkYXRhMTogMHg5ZjRjMjg1NSwgZGF0YTI6IDB4OWY3OSwgZGF0YTM6IDB4NGIzOSwgZGF0YTQ6IFsweGE4LCAweGQwLCAweGUxLCAweGQ0LCAweDJkLCAweGUxLCAweGQ1LCAweGYzXSB9O1xyXG5cclxuICAgIGNvbnN0IHJhYmJpeERpciA9IGdldFJhYmJpeERpcigpO1xyXG4gICAgY29uc3QgbGF1bmNoZXJQYXRoID0gam9pbihyYWJiaXhEaXIsIExBVU5DSEVSX0VYRV9OQU1FKTtcclxuICAgIGNvbnN0IGljb25QYXRoID0gam9pbihyYWJiaXhEaXIsICdmYXZpY29uLmljbycpO1xyXG4gICAgY29uc3QgbG9jYWxlID0gZWxlY3Ryb24uYXBwLmdldExvY2FsZSgpLnRvTG93ZXJDYXNlKCk7XHJcbiAgICBjb25zdCBhcHBOYW1lID0gbG9jYWxlID09PSAnemgnIHx8IGxvY2FsZSA9PT0gJ3poLWNuJyB8fCBsb2NhbGUgPT09ICd6aC1zZycgfHwgbG9jYWxlLnN0YXJ0c1dpdGgoJ3poLWhhbnMnKSA/ICflhZTnrrEnIDogJ1JhYmJpeCc7XHJcblxyXG4gICAgY29uc3QgZW50cmllczogQXJyYXk8W251bWJlciwgc3RyaW5nXT4gPSBbXHJcbiAgICAgIFs1LCBBUFBfVVNFUl9NT0RFTF9JRF0sXHJcbiAgICAgIFsyLCBgXCIke2xhdW5jaGVyUGF0aH1cImBdLFxyXG4gICAgICBbNCwgYXBwTmFtZV0sXHJcbiAgICAgIFszLCBgJHtpY29uUGF0aH0sMGBdLFxyXG4gICAgXTtcclxuICAgIGZvciAoY29uc3QgW3BpZCwgdmFsdWVdIG9mIGVudHJpZXMpIHtcclxuICAgICAgY29uc3Qga2V5ID0ga29mZmkuYWxsb2MoUFJPUEVSVFlLRVksIDEpO1xyXG4gICAgICBrb2ZmaS5lbmNvZGUoa2V5LCBQUk9QRVJUWUtFWSwgeyBmbXRpZCwgcGlkIH0pO1xyXG4gICAgICBjb25zdCBwdiA9IGtvZmZpLmFsbG9jKFBST1BWQVJJQU5ULCAxKTtcclxuICAgICAga29mZmkuZW5jb2RlKHB2LCBQUk9QVkFSSUFOVCwgeyB2dDogVlRfTFBXU1RSLCB3UmVzZXJ2ZWQxOiAwLCB3UmVzZXJ2ZWQyOiAwLCB3UmVzZXJ2ZWQzOiAwLCBwd3N6VmFsOiB2YWx1ZSB9KTtcclxuICAgICAga29mZmkuY2FsbChzZXRWYWx1ZVB0ciwgc2V0VmFsdWVQcm90bywgc3RvcmVQdHIsIGtleSwgcHYpO1xyXG4gICAgICBrb2ZmaS5mcmVlKGtleSk7XHJcbiAgICAgIGtvZmZpLmZyZWUocHYpO1xyXG4gICAgfVxyXG4gICAga29mZmkuY2FsbChjb21taXRQdHIsIGNvbW1pdFByb3RvLCBzdG9yZVB0cik7XHJcbiAgICBrb2ZmaS5jYWxsKHJlbGVhc2VQdHIsIHJlbGVhc2VQcm90bywgc3RvcmVQdHIpO1xyXG4gIH0gY2F0Y2gge31cclxufVxyXG5cclxuIl0sIm1hcHBpbmdzIjoiOzs7Ozs7O0FBQUEsSUFBYSxjQUFjOzs7QUNRM0IsSUFBYSxvQkFBb0I7QUFDakMsSUFBYSxpQkFBaUI7QUFDOUIsSUFBYSxvQkFBb0I7QUFDakMsSUFBTSxzQkFBc0I7QUFFNUIsSUFBYSx3QkFBd0I7QUFDckMsSUFBYSx3QkFBd0IsQ0FBQyx5Q0FBeUMsd0NBQXdDO0FBQ3ZILElBQU0sMkJBQTJCO0FBQ2pDLElBQU0sMkJBQTJCO0FBQ2pDLElBQU0sMkJBQTJCO0FBRWpDLFNBQWdCLGVBQXVCO0NBQ3JDLElBQUksUUFBUSxJQUFJLHFCQUFxQixPQUFPLFFBQVEsSUFBSTtDQUN4RCxNQUFNLFdBQVcsUUFBUSxJQUFJLFlBQVksUUFBUSxJQUFJO0NBQ3JELElBQUksQ0FBQyxVQUFVLE9BQU87Q0FDdEIsT0FBTyxLQUFLLE1BQU0sU0FBUyxVQUFVLFdBQVcsU0FBUyxRQUFRO0FBQ25FO0FBRUEsU0FBZ0IsaUJBQWlCLE1BQStCO0NBQzlELEtBQUssTUFBTSxPQUFPLE1BQU07RUFDdEIsSUFBSSxDQUFDLElBQUksV0FBVyxtQkFBbUIsR0FBRztFQUMxQyxNQUFNLE1BQU0sT0FBTyxTQUFTLElBQUksTUFBTSxFQUEwQixHQUFHLEVBQUU7RUFDckUsSUFBSSxPQUFPLFVBQVUsR0FBRyxLQUFLLE1BQU0sR0FBRyxPQUFPO0NBQy9DO0NBQ0EsT0FBTztBQUNUO0FBR0EsU0FBZ0IsMkJBQTBDO0NBQ3hELElBQUksUUFBUSxhQUFhLFdBQVcsQ0FBQyxTQUFTLElBQUksWUFBWSxPQUFPO0NBQ3JFLE1BQU0sWUFBWSxhQUFhO0NBQy9CLElBQUksQ0FBQyxXQUFXLE9BQU87Q0FDdkIsTUFBTSxlQUFlLEtBQUssV0FBVyxpQkFBaUI7Q0FDdEQsT0FBTyxXQUFXLFlBQVksSUFBSSxlQUFlO0FBQ25EO0FBT0EsU0FBZ0IsdUJBQXVCLFFBQW1DLFVBQWtDO0NBQzFHLElBQUksQ0FBQyxVQUFVLENBQUMsVUFBVSxPQUFPO0NBQ2pDLE9BQU8sT0FBTyxLQUFLLENBQUMsQ0FBQyxZQUFZLE1BQU0sU0FBUyxLQUFLLENBQUMsQ0FBQyxZQUFZO0FBQ3JFO0FBRUEsU0FBZ0Isd0JBQXdCLFFBQW9EO0NBQzFGLE1BQU0sYUFBYSxPQUFPLFlBQVk7Q0FFdEMsSUFEZ0IsZUFBZSxRQUFRLGVBQWUsV0FBVyxlQUFlLFdBQVcsV0FBVyxXQUFXLFNBQVMsR0FDN0csT0FBTztFQUFFLE9BQU87RUFBTSxTQUFTO0NBQW9DO0NBQ2hGLE9BQU87RUFBRSxPQUFPO0VBQVUsU0FBUztDQUF3RTtBQUM3RztBQUdBLFNBQWdCLHlCQUF5QixRQUFvRDtDQUMzRixNQUFNLGFBQWEsT0FBTyxZQUFZO0NBRXRDLElBRGdCLGVBQWUsUUFBUSxlQUFlLFdBQVcsZUFBZSxXQUFXLFdBQVcsV0FBVyxTQUFTLEdBQzdHLE9BQU87RUFBRSxPQUFPO0VBQU0sU0FBUztDQUFxQjtDQUNqRSxPQUFPO0VBQUUsT0FBTztFQUFVLFNBQVM7Q0FBdUU7QUFDNUc7QUFJQSxlQUFlLFdBQVcsTUFBc0M7Q0FDOUQsSUFBSTtFQUNGLE1BQU0sVUFBVSxNQUFNLFNBQVMsSUFBSTtFQUNuQyxPQUFPLFdBQVcsUUFBUSxDQUFDLENBQUMsT0FBTyxPQUFPLENBQUMsQ0FBQyxPQUFPLEtBQUs7Q0FDMUQsUUFBUTtFQUNOLE9BQU87Q0FDVDtBQUNGO0FBRUEsU0FBUyxzQkFBc0IsY0FBNEI7Q0FFekQsTUFEb0IsY0FBYyxDQUFDLEdBQUc7RUFBRSxVQUFVO0VBQU0sYUFBYTtFQUFNLE9BQU87Q0FBUyxDQUMzRixDQUFBLENBQU0sTUFBTTtBQUNkO0FBSUEsZUFBc0IsaUJBQWdEO0NBQ3BFLE1BQU0sWUFBWSxhQUFhO0NBQy9CLElBQUksQ0FBQyxXQUFXLE9BQU87Q0FDdkIsTUFBTSxlQUFlLEtBQUssV0FBVyxpQkFBaUI7Q0FDdEQsTUFBTSxhQUFhLEtBQUssV0FBVyx3QkFBd0I7Q0FFM0QsTUFBTSxXQUFXLE1BQU0sV0FBVyxZQUFZO0NBQzlDLElBQUksU0FBd0I7Q0FDNUIsSUFBSTtFQUNGLFNBQVMsTUFBTSxTQUFTLFlBQVksT0FBTztDQUM3QyxRQUFRLENBQUM7Q0FHVCxJQUFJLFlBQVksdUJBQXVCLFFBQVEsUUFBUSxHQUFHO0VBQ3hELHNCQUFzQixZQUFZO0VBQ2xDLE9BQU87Q0FDVDtDQUVBLElBQUksYUFBNEI7Q0FDaEMsSUFBSSxhQUFhO0NBQ2pCLEtBQUssTUFBTSxXQUFXLHVCQUNwQixJQUFJO0VBQ0YsTUFBTSxXQUFXLE1BQU0sTUFBTSxHQUFHLFFBQVEsZUFBZSxFQUFFLFFBQVEsWUFBWSxRQUFRLEdBQUksRUFBRSxDQUFDO0VBQzVGLElBQUksQ0FBQyxTQUFTLElBQUk7RUFDbEIsTUFBTSxPQUFRLE1BQU0sU0FBUyxLQUFLO0VBQ2xDLGFBQWE7RUFDYixJQUFJLE9BQU8sS0FBSyxpQkFBaUIsWUFBWSxLQUFLLGFBQWEsU0FBUyxHQUFHO0dBQ3pFLGFBQWEsS0FBSztHQUNsQjtFQUNGO0NBQ0YsUUFBUTtFQUNOO0NBQ0Y7Q0FFRixJQUFJLENBQUMsWUFBWSxPQUFPO0NBRXhCLElBQUksY0FBYyxZQUFZLFdBQVcsWUFBWSxNQUFNLFNBQVMsWUFBWSxHQUFHO0VBQ2pGLElBQUk7R0FDRixNQUFNLFVBQVUsWUFBWSxVQUFVLE9BQU87RUFDL0MsUUFBUSxDQUFDO0VBQ1Qsc0JBQXNCLFlBQVk7RUFDbEMsT0FBTztDQUNUO0NBR0EsSUFBSTtDQUNKLElBQUk7RUFDRixNQUFNLFdBQVcsTUFBTSxNQUFNLHVCQUF1QixFQUFFLFFBQVEsWUFBWSxRQUFRLEdBQUssRUFBRSxDQUFDO0VBQzFGLElBQUksQ0FBQyxTQUFTLElBQUksT0FBTztFQUN6QixPQUFPLE9BQU8sS0FBSyxNQUFNLFNBQVMsWUFBWSxDQUFDO0NBQ2pELFFBQVE7RUFDTixPQUFPO0NBQ1Q7Q0FFQSxJQUFJO0VBQ0YsTUFBTSxNQUFNLFdBQVcsRUFBRSxXQUFXLEtBQUssQ0FBQztFQUMxQyxNQUFNLFVBQVUsV0FBVyxRQUFRLENBQUMsQ0FBQyxPQUFPLElBQUksQ0FBQyxDQUFDLE9BQU8sS0FBSztFQUM5RCxJQUFJO09BQ0UsUUFBUSxZQUFZLE1BQU0sV0FBVyxZQUFZLEdBQUcsT0FBTztFQUFBLE9BRy9ELFFBQVEsS0FBSyx1RUFBdUU7RUFFdEYsTUFBTSxXQUFXLEtBQUssV0FBVyw4QkFBOEI7RUFDL0QsTUFBTSxVQUFVLFVBQVUsSUFBSTtFQUM5QixJQUFJLFdBQVcsWUFBWSxHQUV6QixNQUFNLE9BQU8sY0FBYyxHQUFHLGFBQWEsS0FBSyxDQUFDLENBQUMsWUFBWSxDQUFDLENBQUM7RUFFbEUsTUFBTSxPQUFPLFVBQVUsWUFBWTtFQUNuQyxNQUFNLFVBQVUsWUFBWSxTQUFTLE9BQU8sQ0FBQyxDQUFDLFlBQVksQ0FBQyxDQUFDO0VBQzVELHNCQUFzQixZQUFZO0VBQ2xDLE9BQU87Q0FDVCxRQUFRO0VBQ04sT0FBTztDQUNUO0FBQ0Y7QUFFQSxlQUFlLGdCQUFnQixLQUErQjtDQUM1RCxJQUFJO0VBQ0YsTUFBTSxNQUFNLE1BQU0sT0FBTztFQU16QixJQUFJLEVBTFcsSUFBNkMsV0FBVyxJQUFBLENBQ2hELEtBQUssY0FDUixDQUFBLENBQVMsS0FBSyw0REFFbkIsQ0FBQSxDQUFZLFNBQWEsT0FBTyxHQUMxQyxHQUFRO0dBRVgsU0FBUyxJQUFJLEtBQUssQ0FBQztHQUNuQixPQUFPO0VBQ1Q7RUFDQSxNQUFNLGFBQWEsY0FBYyxPQUFPLEtBQUssR0FBRyxDQUFDLENBQUMsUUFBUSxPQUFPO0VBSWpFLE1BQU0sY0FBYztFQUNwQixNQUFNLFdBQVcsSUFBSSxXQUFXLElBQUksa0JBQWtCLENBQUMsQ0FBQztFQUN4RCxRQUFRLEtBQUssY0FBYztHQUN6QixRQUFRLE1BQU0sVUFBVSxHQUFHLENBQUM7RUFDOUIsQ0FBQztFQUVELE1BQU0sRUFBRSxXQUFXLE1BQU0sT0FBTztFQUNoQyxNQUFNLFNBQVMsSUFBSSxPQUNqQjs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7OztTQTBCQTtHQUFFLE1BQU07R0FBTSxZQUFZO0lBQUU7SUFBSztJQUFZLGdCQUFnQixTQUFTO0lBQVE7R0FBWTtFQUFFLENBQzlGO0VBQ0EsT0FBTyxNQUFNO0VBQ2IsT0FBTyxHQUFHLFlBQVksWUFBb0I7R0FDeEMsSUFBSSxZQUFZLFFBQVEsU0FBUyxJQUFJLEtBQUssQ0FBQztFQUM3QyxDQUFDO0VBQ0QsT0FBTztDQUNULFFBQVE7RUFDTixPQUFPO0NBQ1Q7QUFDRjtBQUVBLFNBQVMsbUJBQW1CLEtBQW1CO0NBQzdDLElBQUksZUFBZTtDQUNuQixNQUFNLFFBQVEsa0JBQWtCO0VBQzlCLElBQUksUUFBUTtFQUNaLElBQUk7R0FDRixRQUFRLEtBQUssS0FBSyxDQUFDO0VBQ3JCLFFBQVE7R0FDTixRQUFRO0VBQ1Y7RUFDQSxJQUFJLENBQUMsT0FBTztHQUVWLGdCQUFnQjtHQUNoQixJQUFJLGdCQUFnQixHQUFHO0lBQ3JCLGNBQWMsS0FBSztJQUNuQixTQUFTLElBQUksS0FBSyxDQUFDO0dBQ3JCO0dBQ0E7RUFDRjtFQUNBLGVBQWU7RUFDZixJQUFJO0dBR0YsTUFBTSxTQUZTLGFBQWEsWUFBWTtJQUFDO0lBQU8sVUFBVTtJQUFPO0lBQU87SUFBTztHQUFLLEdBQUc7SUFBRSxVQUFVO0lBQVMsYUFBYTtHQUFLLENBQzVHLENBQUEsQ0FBTyxLQUFLLENBQUMsQ0FBQyxNQUFNLElBQUksQ0FBQyxDQUFDLE1BQU0sR0FBQSxDQUMxQixNQUFNLFlBQVk7R0FFMUMsSUFBSSxRQUFRLE1BQU0sTUFBTSxFQUFFLENBQUMsWUFBWSxNQUFBLHVCQUF5QjtJQUM5RCxjQUFjLEtBQUs7SUFDbkIsU0FBUyxJQUFJLEtBQUssQ0FBQztHQUNyQjtFQUNGLFFBQVEsQ0FBQztDQUNYLEdBQUcsR0FBSztDQUNSLE1BQU0sTUFBTTtBQUNkO0FBRUEsU0FBZ0IscUJBQXFCLEtBQW1CO0NBQ3RELGdCQUFxQixHQUFHLENBQUMsQ0FBQyxNQUFNLFlBQVk7RUFDMUMsSUFBSSxDQUFDLFNBQVMsbUJBQW1CLEdBQUc7Q0FDdEMsQ0FBQztBQUNIO0FBRUEsU0FBZ0Isc0JBQTRCO0NBQzFDLE1BQU0sWUFBWSxhQUFhO0NBQy9CLElBQUksQ0FBQyxXQUFXO0NBQ2hCLE1BQU0sYUFBYSxLQUFLLFdBQVcsd0JBQXdCO0NBZ0IzRCxrQkFmZ0M7RUFDOUIsQ0FBTSxZQUFZO0dBQ2hCLElBQUksZ0JBQWdCO0dBQ3BCLElBQUk7SUFDRixNQUFNLFVBQVUsS0FBSyxNQUFNLE1BQU0sU0FBUyxZQUFZLE9BQU8sQ0FBQztJQUM5RCxJQUFJLE9BQU8sUUFBUSxZQUFZLFVBQVUsZ0JBQWdCLFFBQVE7R0FDbkUsUUFBUTtJQUNOO0dBQ0Y7R0FFQSxJQUFJLENBQUMsaUJBQWlCLGtCQUFBLGlCQUErQjtHQUNyRCxNQUFNLEdBQUcsWUFBWSxFQUFFLE9BQU8sS0FBSyxDQUFDLENBQUMsQ0FBQyxZQUFZLENBQUMsQ0FBQztHQUNwRCxTQUFTLElBQUksS0FBSztFQUNwQixFQUFBLENBQUc7Q0FDTCxHQUFHLEdBQ0gsQ0FBQSxDQUFNLE1BQU07QUFDZDtBQU9BLFNBQVMsb0JBQW9CLEtBQXVCO0NBQ2xELElBQUksUUFBa0IsQ0FBQztDQUN2QixJQUFJO0VBQ0YsS0FBSyxNQUFNLFNBQVMsWUFBWSxLQUFLLEVBQUUsZUFBZSxLQUFLLENBQUMsR0FBRztHQUM3RCxJQUFJLENBQUMsTUFBTSxLQUFLLFdBQVcsR0FBRyxLQUFLLENBQUMsTUFBTSxZQUFZLEdBQUc7R0FDekQsTUFBTSxVQUFVLE1BQU0sS0FBSyxNQUFNLENBQUM7R0FFbEMsSUFBSSxDQUFDLHFDQUFxQyxLQUFLLE9BQU8sR0FBRztHQUN6RCxNQUFNLEtBQUssT0FBTztFQUNwQjtDQUNGLFFBQVE7RUFDTixPQUFPLENBQUM7Q0FDVjtDQUNBLE9BQU87QUFDVDtBQUVBLFNBQVMsdUJBQXVCLEdBQVcsR0FBbUI7Q0FFNUQsTUFBTSxPQUFPLEVBQUUsUUFBUSxXQUFXLEVBQUUsQ0FBQyxDQUFDLE1BQU0sR0FBRztDQUMvQyxNQUFNLFFBQVEsRUFBRSxRQUFRLFdBQVcsRUFBRSxDQUFDLENBQUMsTUFBTSxHQUFHO0NBQ2hELE1BQU0sU0FBUyxLQUFLLElBQUksS0FBSyxRQUFRLE1BQU0sTUFBTTtDQUNqRCxLQUFLLElBQUksSUFBSSxHQUFHLElBQUksUUFBUSxLQUFLLEdBQUc7RUFDbEMsTUFBTSxJQUFJLE9BQU8sU0FBUyxLQUFLLE1BQU0sS0FBSyxFQUFFO0VBQzVDLE1BQU0sSUFBSSxPQUFPLFNBQVMsTUFBTSxNQUFNLEtBQUssRUFBRTtFQUM3QyxJQUFJLElBQUksR0FBRyxPQUFPO0VBQ2xCLElBQUksSUFBSSxHQUFHLE9BQU87Q0FDcEI7Q0FDQSxPQUFPO0FBQ1Q7QUFHQSxTQUFTLGtCQUFrQixXQUFrQztDQUMzRCxJQUFJLE9BQXNCO0NBQzFCLEtBQUssTUFBTSxXQUFXLG9CQUFvQixTQUFTLEdBQUc7RUFDcEQsSUFBSSxDQUFDLFdBQVcsS0FBSyxXQUFXLElBQUksV0FBVyxZQUFZLENBQUMsR0FBRztFQUMvRCxJQUFJLENBQUMsUUFBUSx1QkFBdUIsU0FBUyxJQUFJLElBQUksR0FBRyxPQUFPO0NBQ2pFO0NBQ0EsT0FBTztBQUNUO0FBSUEsU0FBZ0IsbUJBQWlDO0NBQy9DLE1BQU0sWUFBWSxhQUFhO0NBQy9CLElBQUksQ0FBQyxXQUFXLE9BQU87RUFBRSxPQUFPO0VBQU8sU0FBUztDQUFLO0NBQ3JELE1BQU0sU0FBUyxrQkFBa0IsU0FBUztDQUMxQyxNQUFNLFVBQVUsS0FBSyxXQUFXLFVBQVU7Q0FDMUMsSUFBSSxPQUFzQjtDQUMxQixLQUFLLE1BQU0sV0FBVyxvQkFBb0IsT0FBTyxHQUFHO0VBQ2xELElBQUksQ0FBQyxXQUFXLEtBQUssU0FBUyxJQUFJLFdBQVcsWUFBWSxDQUFDLEdBQUc7RUFDN0QsSUFBSSxVQUFVLHVCQUF1QixTQUFTLE1BQU0sS0FBSyxHQUFHO0VBQzVELElBQUksQ0FBQyxRQUFRLHVCQUF1QixTQUFTLElBQUksSUFBSSxHQUFHLE9BQU87Q0FDakU7Q0FDQSxPQUFPO0VBQUUsT0FBTyxTQUFTO0VBQU0sU0FBUztDQUFLO0FBQy9DO0FBRUEsSUFBSSxvQkFBa0M7Q0FBRSxPQUFPO0NBQU8sU0FBUztBQUFLO0FBRXBFLFNBQWdCLGtCQUFnQztDQUM5QyxPQUFPO0FBQ1Q7QUFHQSxTQUFnQiwyQkFBaUM7Q0FDL0MsTUFBTSxnQkFBZ0I7RUFDcEIsSUFBSTtHQUNGLG9CQUFvQixpQkFBaUI7RUFDdkMsUUFBUSxDQUFDO0NBQ1g7Q0FDQSxRQUFRO0NBRVIsWUFEMEIsU0FBUyxHQUNuQyxDQUFBLENBQU0sTUFBTTtBQUNkO0FBSUEsZUFBc0IseUJBQTJDO0NBQy9ELE1BQU0sWUFBWSxhQUFhO0NBQy9CLElBQUksQ0FBQyxXQUFXLE9BQU87Q0FDdkIsSUFBSTtFQUNGLE1BQU0sTUFBTSxLQUFLLFdBQVcsR0FBRyx5QkFBeUIsS0FBSztFQUM3RCxNQUFNLFVBQVUsS0FBSyxLQUFLLFVBQVUsRUFBRSxhQUFhLEtBQUssSUFBSSxFQUFFLENBQUMsR0FBRyxPQUFPO0VBQ3pFLE1BQU0sT0FBTyxLQUFLLEtBQUssV0FBVyx3QkFBd0IsQ0FBQztFQUMzRCxPQUFPO0NBQ1QsUUFBUTtFQUNOLE9BQU87Q0FDVDtBQUNGO0FBSUEsZUFBc0IsOEJBQThCLFFBQTREO0NBQzlHLElBQUksUUFBUSxhQUFhLFNBQVM7Q0FDbEMsSUFBSTtFQUNGLE1BQU0sTUFBTSxNQUFNLE9BQU87RUFDekIsTUFBTSxRQUFTLElBQTZDLFdBQVc7RUFDdkUsTUFBTSxVQUFVLFFBQVEsU0FBUyxRQUFRLElBQUk7RUFHN0MsTUFBTSxXQURVLE1BQU0sS0FBSyxhQUNWLENBQUEsQ0FBUSxLQUFLLG9GQUFvRjtFQUdsSCxNQUFNLE1BQU0sT0FBTyxLQUFLO0dBQUM7R0FBTTtHQUFNO0dBQU07R0FBTTtHQUFNO0dBQU07R0FBTTtHQUFNO0dBQU07R0FBTTtHQUFNO0dBQU07R0FBTTtHQUFNO0dBQU07RUFBSSxDQUFDO0VBQ3hILE1BQU0sTUFBTSxPQUFPLE1BQU0sT0FBTztFQUNoQyxNQUFNLFVBQVUsT0FBTyxzQkFBc0I7RUFFN0MsSUFBSSxTQURTLFFBQVEsVUFBVSxJQUFJLFFBQVEsYUFBYSxDQUFDLElBQUksUUFBUSxnQkFBZ0IsQ0FBQyxHQUNuRSxLQUFLLEdBQUcsTUFBTSxHQUFHO0VBRXBDLE1BQU0sV0FBVyxNQUFNLE9BQU8sS0FBSyxHQUFHLFFBQVE7RUFDOUMsSUFBSSxDQUFDLFVBQVU7RUFDZixNQUFNLFNBQVMsTUFBTSxPQUFPLFVBQVUsR0FBRyxRQUFRO0VBQ2pELElBQUksQ0FBQyxRQUFRO0VBRWIsTUFBTSxhQUFhLE1BQU0sT0FBTyxRQUFRLElBQUksU0FBUyxRQUFRO0VBQzdELE1BQU0sY0FBYyxNQUFNLE9BQU8sUUFBUSxJQUFJLFNBQVMsUUFBUTtFQUM5RCxNQUFNLFlBQVksTUFBTSxPQUFPLFFBQVEsSUFBSSxTQUFTLFFBQVE7RUFDNUQsTUFBTSxlQUFlLE1BQU0sTUFBTSxhQUFhLDBCQUEwQixVQUFVLENBQUMsUUFBUSxDQUFDO0VBQzVGLE1BQU0sZ0JBQWdCLE1BQU0sTUFBTSxhQUFhLDJCQUEyQixRQUFRO0dBQUM7R0FBVTtHQUFVO0VBQVEsQ0FBQztFQUNoSCxNQUFNLGNBQWMsTUFBTSxNQUFNLGFBQWEseUJBQXlCLFFBQVEsQ0FBQyxRQUFRLENBQUM7RUFFeEYsTUFBTSxPQUFPLE1BQU0sT0FBTyxrQkFBa0I7R0FBRSxPQUFPO0dBQVUsT0FBTztHQUFVLE9BQU87R0FBVSxPQUFPLE1BQU0sTUFBTSxTQUFTLENBQUM7RUFBRSxDQUFDO0VBQ2pJLE1BQU0sY0FBYyxNQUFNLE9BQU8saUJBQWlCO0dBQUUsT0FBTztHQUFNLEtBQUs7RUFBUyxDQUFDO0VBRWhGLE1BQU0sY0FBYyxNQUFNLE9BQU8scUJBQXFCO0dBQUUsSUFBSTtHQUFVLFlBQVk7R0FBVSxZQUFZO0dBQVUsWUFBWTtHQUFVLFNBQVM7RUFBUSxDQUFDO0VBQzFKLE1BQU0sWUFBWTtFQUVsQixNQUFNLFFBQVE7R0FBRSxPQUFPO0dBQVksT0FBTztHQUFRLE9BQU87R0FBUSxPQUFPO0lBQUM7SUFBTTtJQUFNO0lBQU07SUFBTTtJQUFNO0lBQU07SUFBTTtHQUFJO0VBQUU7RUFFekgsTUFBTSxZQUFZLGFBQWE7RUFDL0IsTUFBTSxlQUFlLEtBQUssV0FBVyxpQkFBaUI7RUFDdEQsTUFBTSxXQUFXLEtBQUssV0FBVyxhQUFhO0VBQzlDLE1BQU0sU0FBUyxTQUFTLElBQUksVUFBVSxDQUFDLENBQUMsWUFBWTtFQUNwRCxNQUFNLFVBQVUsV0FBVyxRQUFRLFdBQVcsV0FBVyxXQUFXLFdBQVcsT0FBTyxXQUFXLFNBQVMsSUFBSSxPQUFPO0VBRXJILE1BQU0sVUFBbUM7R0FDdkMsQ0FBQyxHQUFHLGlCQUFpQjtHQUNyQixDQUFDLEdBQUcsSUFBSSxhQUFhLEVBQUU7R0FDdkIsQ0FBQyxHQUFHLE9BQU87R0FDWCxDQUFDLEdBQUcsR0FBRyxTQUFTLEdBQUc7RUFDckI7RUFDQSxLQUFLLE1BQU0sQ0FBQyxLQUFLLFVBQVUsU0FBUztHQUNsQyxNQUFNLE1BQU0sTUFBTSxNQUFNLGFBQWEsQ0FBQztHQUN0QyxNQUFNLE9BQU8sS0FBSyxhQUFhO0lBQUU7SUFBTztHQUFJLENBQUM7R0FDN0MsTUFBTSxLQUFLLE1BQU0sTUFBTSxhQUFhLENBQUM7R0FDckMsTUFBTSxPQUFPLElBQUksYUFBYTtJQUFFLElBQUk7SUFBVyxZQUFZO0lBQUcsWUFBWTtJQUFHLFlBQVk7SUFBRyxTQUFTO0dBQU0sQ0FBQztHQUM1RyxNQUFNLEtBQUssYUFBYSxlQUFlLFVBQVUsS0FBSyxFQUFFO0dBQ3hELE1BQU0sS0FBSyxHQUFHO0dBQ2QsTUFBTSxLQUFLLEVBQUU7RUFDZjtFQUNBLE1BQU0sS0FBSyxXQUFXLGFBQWEsUUFBUTtFQUMzQyxNQUFNLEtBQUssWUFBWSxjQUFjLFFBQVE7Q0FDL0MsUUFBUSxDQUFDO0FBQ1gifQ==