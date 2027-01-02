import { O as readLocalBox, b as pullHostEvents } from "./box-host-O3lhBx0s.js";
import { randomBytes, timingSafeEqual } from "node:crypto";
import * as http from "node:http";
import * as https from "node:https";
//#region app/utils/box-local-direct.ts
/**
* 本机直连数据面（Electron 主进程内）
*
* 观看端与机箱在同一台机器时，数据面不再经 WebRTC 或云端中转，而是直接请求这里，
* 由本进程带 electronToken 转发到已经存在的本机 Milkio 端点，复用全部宿主端点校验与行为。
*
* 安全边界：
* - 只监听 127.0.0.1 的随机端口，并校验 Host 为回环地址，避免局域网与 DNS rebinding；
* - 每个请求都要求 X-Box-Local-Token，令牌随进程启动随机生成、不落盘、不暴露给任意网页；
* - 浏览器来源只放行 app 的已知 origin，并处理预检；未知网页拿不到令牌也过不了预检；
* - 令牌与机箱所有者身份绑定：所有 action 请求的 userId 由服务端强制覆盖，事件流也只用绑定身份，
*   调用方自报的 userId 一律不生效，避免同机其他账号冒充所有者或读取全部用户事件；
* - 只转发机箱数据面白名单路径，设置 / 运行时 / 触发器等领域端点在其它链路里处理；连接器端点按登录用户身份归属。
*/
var BOX_LOCAL_DIRECT_STATIC_ORIGINS = [
	"https://kecream.cn",
	"https://kecream.link",
	"https://app.kecream.cn",
	"https://app.kecream.link",
	"http://localhost:9003"
];
var BOX_LOCAL_DIRECT_ACTION_PATHS = /* @__PURE__ */ new Set([
	"/box/host/status.action.ts",
	"/box/host/chat/history.action.ts",
	"/box/host/chat/send.action.ts",
	"/box/host/chat/abort.action.ts",
	"/box/host/chat/slash-list.action.ts",
	"/box/host/chat/answer-question.action.ts",
	"/box/host/chat/queue.action.ts",
	"/box/host/sessions/list.action.ts",
	"/box/host/sessions/messages.action.ts",
	"/box/host/sessions/records.action.ts",
	"/box/host/sessions/ack.action.ts",
	"/box/host/workspace/list.action.ts",
	"/box/host/workspace/errors.action.ts",
	"/box/host/events/pull.action.ts",
	"/box/host/model-config/read.action.ts",
	"/box/host/model-config/write.action.ts",
	"/box/host/model-config/discover.action.ts",
	"/box/host/connectors/read.action.ts",
	"/box/host/connectors/write.action.ts",
	"/box/host/connectors/status.action.ts",
	"/box/host/connectors/wechat/qrcode.action.ts",
	"/box/host/attachments/begin",
	"/box/host/attachments/chunk",
	"/box/host/attachments/end",
	"/box/host/attachments/abort",
	"/box/host/attachments/image"
]);
var TOKEN_HEADER = "x-box-local-token";
var HELLO_PATH = "/__box_local__/hello";
var EVENTS_PATH = "/__box_local__/events";
/** 事件长轮询：没有新事件时服务端最多挂起这么久再返回空批，客户端随后续轮询 */
var EVENTS_LONG_POLL_TIMEOUT_MS = 1e4;
var EVENTS_LONG_POLL_POLL_MS = 80;
function isAllowedBoxLocalDirectOrigin(origin, electronPort) {
	if (origin === `https://localhost:${String(electronPort)}`) return true;
	return BOX_LOCAL_DIRECT_STATIC_ORIGINS.includes(origin);
}
function isAllowedBoxLocalDirectPath(pathname) {
	return BOX_LOCAL_DIRECT_ACTION_PATHS.has(pathname);
}
function isValidBoxLocalDirectToken(provided, expected) {
	if (typeof provided !== "string" || expected === "") return false;
	const providedBytes = Buffer.from(provided);
	const expectedBytes = Buffer.from(expected);
	if (providedBytes.byteLength !== expectedBytes.byteLength) return false;
	return timingSafeEqual(providedBytes, expectedBytes);
}
function corsHeadersForOrigin(origin) {
	if (origin === null) return {};
	return {
		"Access-Control-Allow-Origin": origin,
		Vary: "Origin"
	};
}
function writeJsonResponse(res, status, body, origin, extraHeaders) {
	const text = JSON.stringify(body);
	res.writeHead(status, {
		"Content-Type": "application/json; charset=utf-8",
		"Cache-Control": "no-store",
		"Content-Length": String(Buffer.byteLength(text)),
		...corsHeadersForOrigin(origin),
		...extraHeaders
	});
	res.end(text);
}
function proxyToLocalMilkio(req, res, origin, body) {
	const electronPort = globalThis.electronPort;
	const upstreamHeaders = {
		Host: `localhost:${String(electronPort)}`,
		"X-Electron-Token": globalThis.electronToken
	};
	for (const key of [
		"content-type",
		"content-length",
		"x-attachment-id"
	]) {
		const value = req.headers[key];
		if (typeof value === "string" && value !== "") upstreamHeaders[key] = value;
	}
	if (body !== null) {
		upstreamHeaders["content-type"] = "application/json";
		upstreamHeaders["content-length"] = String(body.length);
	}
	const upstream = https.request({
		hostname: "127.0.0.1",
		port: electronPort,
		path: req.url ?? "/",
		method: req.method,
		headers: upstreamHeaders,
		rejectUnauthorized: false
	}, (upstreamRes) => {
		const responseHeaders = { ...corsHeadersForOrigin(origin) };
		for (const key of [
			"content-type",
			"content-length",
			"cache-control"
		]) {
			const value = upstreamRes.headers[key];
			if (typeof value === "string") responseHeaders[key] = value;
			else if (Array.isArray(value)) responseHeaders[key] = value;
		}
		res.writeHead(upstreamRes.statusCode ?? 502, responseHeaders);
		upstreamRes.pipe(res);
	});
	upstream.on("error", (error) => {
		console.warn("[box-local-direct] upstream request failed:", error instanceof Error ? error.message : String(error));
		if (res.headersSent) {
			res.destroy();
			return;
		}
		writeJsonResponse(res, 502, {
			success: false,
			error: {
				code: "BOX_LOCAL_DIRECT_UNAVAILABLE",
				message: "本机机箱服务暂时不可用"
			}
		}, origin);
	});
	req.on("aborted", () => {
		upstream.destroy();
	});
	res.on("close", () => {
		if (!res.writableEnded) upstream.destroy();
	});
	if (body !== null) {
		upstream.end(body);
		return;
	}
	req.pipe(upstream);
}
async function handleLocalEventsLongPoll(req, res, origin, url, boundUserId) {
	const cursorText = url.searchParams.get("cursor") ?? "0";
	const cursorParsed = Number(cursorText);
	if (!Number.isInteger(cursorParsed) || cursorParsed < 0) {
		writeJsonResponse(res, 400, {
			success: false,
			error: {
				code: "BOX_LOCAL_BAD_REQUEST",
				message: "cursor 非法"
			}
		}, origin);
		return;
	}
	const userId = boundUserId;
	if (cursorParsed === 0) {
		writeJsonResponse(res, 200, {
			events: [],
			cursor: pullHostEvents(0, userId).cursor
		}, origin);
		return;
	}
	let cursor = cursorParsed;
	const immediate = pullHostEvents(cursor, userId);
	cursor = immediate.cursor;
	if (immediate.events.length > 0) {
		writeJsonResponse(res, 200, {
			events: immediate.events,
			cursor
		}, origin);
		return;
	}
	let closed = false;
	const onClose = () => {
		closed = true;
	};
	res.on("close", onClose);
	const deadlineAt = Date.now() + EVENTS_LONG_POLL_TIMEOUT_MS;
	while (!closed && !res.writableEnded && Date.now() < deadlineAt) {
		await new Promise((resolve) => setTimeout(resolve, EVENTS_LONG_POLL_POLL_MS));
		if (closed || res.writableEnded) return;
		const next = pullHostEvents(cursor, userId);
		cursor = next.cursor;
		if (next.events.length > 0) {
			res.off("close", onClose);
			writeJsonResponse(res, 200, {
				events: next.events,
				cursor
			}, origin);
			return;
		}
	}
	if (closed || res.writableEnded) return;
	res.off("close", onClose);
	writeJsonResponse(res, 200, {
		events: [],
		cursor
	}, origin);
}
function handleRequest(req, res, boundPort) {
	const tokenInfo = globalThis.__boxLocalDirect;
	if (tokenInfo === void 0) {
		res.writeHead(503, { "Content-Type": "text/plain; charset=utf-8" });
		res.end("Service Unavailable");
		return;
	}
	const host = (req.headers.host ?? "").trim().toLowerCase();
	const port = boundPort();
	if (host !== `127.0.0.1:${String(port)}` && host !== `localhost:${String(port)}`) {
		res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
		res.end("Forbidden");
		return;
	}
	const originHeader = req.headers.origin;
	const origin = typeof originHeader === "string" && originHeader !== "" ? originHeader : null;
	if (origin !== null && !isAllowedBoxLocalDirectOrigin(origin, globalThis.electronPort)) {
		res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
		res.end("Forbidden");
		return;
	}
	const method = (req.method ?? "GET").toUpperCase();
	if (method === "OPTIONS") {
		const headers = {
			...corsHeadersForOrigin(origin),
			"Access-Control-Allow-Methods": "GET, POST, OPTIONS",
			"Access-Control-Allow-Headers": "Content-Type, X-Box-Local-Token, X-Attachment-Id",
			"Access-Control-Max-Age": "600"
		};
		if (req.headers["access-control-request-private-network"] === "true") headers["Access-Control-Allow-Private-Network"] = "true";
		res.writeHead(204, headers);
		res.end();
		return;
	}
	const tokenHeader = req.headers[TOKEN_HEADER];
	if (!isValidBoxLocalDirectToken(Array.isArray(tokenHeader) ? tokenHeader[0] : tokenHeader, tokenInfo.token)) {
		writeJsonResponse(res, 401, {
			success: false,
			error: {
				code: "BOX_LOCAL_TOKEN_INVALID",
				message: "本机直连令牌无效"
			}
		}, origin);
		return;
	}
	let url;
	try {
		url = new URL(req.url ?? "/", "http://127.0.0.1");
	} catch {
		writeJsonResponse(res, 400, {
			success: false,
			error: {
				code: "BOX_LOCAL_BAD_REQUEST",
				message: "请求地址无效"
			}
		}, origin);
		return;
	}
	const pathname = url.pathname;
	if (pathname === EVENTS_PATH) {
		if (method !== "GET") {
			writeJsonResponse(res, 405, {
				success: false,
				error: {
					code: "METHOD_NOT_ALLOWED",
					message: "只接受 GET 请求"
				}
			}, origin);
			return;
		}
		if (tokenInfo.userId === "") {
			writeJsonResponse(res, 401, {
				success: false,
				error: {
					code: "BOX_LOCAL_USER_REQUIRED",
					message: "本机直连尚未绑定用户"
				}
			}, origin);
			return;
		}
		handleLocalEventsLongPoll(req, res, origin, url, tokenInfo.userId).catch((error) => {
			console.warn("[box-local-direct] event long poll failed:", error instanceof Error ? error.message : String(error));
			if (!res.headersSent) writeJsonResponse(res, 500, {
				success: false,
				error: {
					code: "BOX_LOCAL_EVENTS_FAILED",
					message: "读取本机事件失败"
				}
			}, origin);
			else if (!res.writableEnded) res.end();
		});
		return;
	}
	if (pathname === HELLO_PATH) {
		if (method !== "GET" && method !== "POST") {
			writeJsonResponse(res, 405, {
				success: false,
				error: {
					code: "METHOD_NOT_ALLOWED",
					message: "只接受 GET 或 POST 请求"
				}
			}, origin);
			return;
		}
		writeJsonResponse(res, 200, {
			ok: true,
			boxId: readLocalBox()?.boxId ?? ""
		}, origin);
		return;
	}
	if (!isAllowedBoxLocalDirectPath(pathname)) {
		writeJsonResponse(res, 404, {
			success: false,
			error: {
				code: "NOT_FOUND",
				message: "未知的本机端点"
			}
		}, origin);
		return;
	}
	if (method !== "POST") {
		writeJsonResponse(res, 405, {
			success: false,
			error: {
				code: "METHOD_NOT_ALLOWED",
				message: "只接受 POST 请求"
			}
		}, origin);
		return;
	}
	if (!pathname.endsWith(".action.ts")) {
		proxyToLocalMilkio(req, res, origin, null);
		return;
	}
	if (tokenInfo.userId === "") {
		writeJsonResponse(res, 401, {
			success: false,
			error: {
				code: "BOX_LOCAL_USER_REQUIRED",
				message: "本机直连尚未绑定用户"
			}
		}, origin);
		return;
	}
	const chunks = [];
	req.on("data", (chunk) => {
		chunks.push(chunk);
	});
	req.on("end", () => {
		const body = rewriteBoxLocalDirectActionBody(Buffer.concat(chunks).toString("utf-8"), tokenInfo.userId);
		if (body === null) {
			writeJsonResponse(res, 400, {
				success: false,
				error: {
					code: "BOX_LOCAL_BAD_REQUEST",
					message: "请求体必须是 JSON 对象"
				}
			}, origin);
			return;
		}
		proxyToLocalMilkio(req, res, origin, body);
	});
}
/** JSON action 请求体强制归属令牌绑定的用户：解析对象并覆盖 userId；非法请求体返回 null */
function rewriteBoxLocalDirectActionBody(rawText, userId) {
	let parsed = {};
	if (rawText.trim() !== "") try {
		parsed = JSON.parse(rawText);
	} catch {
		return null;
	}
	if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return null;
	parsed.userId = userId;
	return Buffer.from(JSON.stringify(parsed), "utf-8");
}
/** 把本机直连令牌绑定到机箱所有者用户；已绑定其他用户时拒绝，保证令牌只代表一个身份 */
function bindBoxLocalDirectUser(userId) {
	const info = globalThis.__boxLocalDirect;
	if (info === void 0 || userId === "") return false;
	if (info.userId !== "" && info.userId !== userId) return false;
	info.userId = userId;
	return true;
}
/** 启动本机直连数据面 HTTP 服务；成功后写入 globalThis.__boxLocalDirect 供信息端点读取 */
async function startBoxLocalDirectServer() {
	if (globalThis.__boxLocalDirect !== void 0) return;
	if (typeof globalThis.electronPort !== "number" || typeof globalThis.electronToken !== "string") return;
	const token = randomBytes(32).toString("hex");
	const storedOwner = readLocalBox()?.ownerUserId ?? "";
	const initialUserId = storedOwner !== "" && storedOwner !== "local-owner" ? storedOwner : "";
	let boundPort = 0;
	const server = http.createServer((req, res) => {
		try {
			handleRequest(req, res, () => boundPort);
		} catch (error) {
			console.warn("[box-local-direct] request failed:", error instanceof Error ? error.message : String(error));
			if (!res.headersSent) res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
			res.end("Internal Server Error");
		}
	});
	await new Promise((resolve, reject) => {
		server.once("error", reject);
		server.listen(0, "127.0.0.1", () => {
			const address = server.address();
			if (address === null || typeof address === "string") {
				reject(/* @__PURE__ */ new Error("本机直连服务未获取到监听端口"));
				return;
			}
			boundPort = address.port;
			globalThis.__boxLocalDirect = {
				port: boundPort,
				token,
				userId: initialUserId
			};
			server.unref();
			console.log(`[box-local-direct] listening http://127.0.0.1:${String(boundPort)}`);
			resolve();
		});
	});
}
//#endregion
export { startBoxLocalDirectServer as n, bindBoxLocalDirectUser as t };

//# sourceMappingURL=data:application/json;charset=utf-8;base64,eyJ2ZXJzaW9uIjozLCJmaWxlIjoiYm94LWxvY2FsLWRpcmVjdC0yV3FPVWZCdy5qcyIsIm5hbWVzIjpbXSwic291cmNlcyI6WyIuLi8uLi9hcHAvdXRpbHMvYm94LWxvY2FsLWRpcmVjdC50cyJdLCJzb3VyY2VzQ29udGVudCI6WyJpbXBvcnQgKiBhcyBodHRwIGZyb20gJ25vZGU6aHR0cCc7XG5pbXBvcnQgKiBhcyBodHRwcyBmcm9tICdub2RlOmh0dHBzJztcbmltcG9ydCB7IHJhbmRvbUJ5dGVzLCB0aW1pbmdTYWZlRXF1YWwgfSBmcm9tICdub2RlOmNyeXB0byc7XG5pbXBvcnQgeyBwdWxsSG9zdEV2ZW50cywgcmVhZExvY2FsQm94IH0gZnJvbSAnLi9ib3gtaG9zdC50cyc7XG5cbi8qKlxuICog5pys5py655u06L+e5pWw5o2u6Z2i77yIRWxlY3Ryb24g5Li76L+b56iL5YaF77yJXG4gKlxuICog6KeC55yL56uv5LiO5py6566x5Zyo5ZCM5LiA5Y+w5py65Zmo5pe277yM5pWw5o2u6Z2i5LiN5YaN57uPIFdlYlJUQyDmiJbkupHnq6/kuK3ovazvvIzogIzmmK/nm7TmjqXor7fmsYLov5nph4zvvIxcbiAqIOeUseacrOi/m+eoi+W4piBlbGVjdHJvblRva2VuIOi9rOWPkeWIsOW3sue7j+WtmOWcqOeahOacrOacuiBNaWxraW8g56uv54K577yM5aSN55So5YWo6YOo5a6/5Li756uv54K55qCh6aqM5LiO6KGM5Li644CCXG4gKlxuICog5a6J5YWo6L6555WM77yaXG4gKiAtIOWPquebkeWQrCAxMjcuMC4wLjEg55qE6ZqP5py656uv5Y+j77yM5bm25qCh6aqMIEhvc3Qg5Li65Zue546v5Zyw5Z2A77yM6YG/5YWN5bGA5Z+f572R5LiOIEROUyByZWJpbmRpbmfvvJtcbiAqIC0g5q+P5Liq6K+35rGC6YO96KaB5rGCIFgtQm94LUxvY2FsLVRva2Vu77yM5Luk54mM6ZqP6L+b56iL5ZCv5Yqo6ZqP5py655Sf5oiQ44CB5LiN6JC955uY44CB5LiN5pq06Zyy57uZ5Lu75oSP572R6aG177ybXG4gKiAtIOa1j+iniOWZqOadpea6kOWPquaUvuihjCBhcHAg55qE5bey55+lIG9yaWdpbu+8jOW5tuWkhOeQhumihOajgO+8m+acquefpee9kemhteaLv+S4jeWIsOS7pOeJjOS5n+i/h+S4jeS6humihOajgO+8m1xuICogLSDku6TniYzkuI7mnLrnrrHmiYDmnInogIXouqvku73nu5HlrprvvJrmiYDmnIkgYWN0aW9uIOivt+axgueahCB1c2VySWQg55Sx5pyN5Yqh56uv5by65Yi26KaG55uW77yM5LqL5Lu25rWB5Lmf5Y+q55So57uR5a6a6Lqr5Lu977yMXG4gKiAgIOiwg+eUqOaWueiHquaKpeeahCB1c2VySWQg5LiA5b6L5LiN55Sf5pWI77yM6YG/5YWN5ZCM5py65YW25LuW6LSm5Y+35YaS5YWF5omA5pyJ6ICF5oiW6K+75Y+W5YWo6YOo55So5oi35LqL5Lu277ybXG4gKiAtIOWPqui9rOWPkeacuueuseaVsOaNrumdoueZveWQjeWNlei3r+W+hO+8jOiuvue9riAvIOi/kOihjOaXtiAvIOinpuWPkeWZqOetiemihuWfn+err+eCueWcqOWFtuWug+mTvui3r+mHjOWkhOeQhu+8m+i/nuaOpeWZqOerr+eCueaMieeZu+W9leeUqOaIt+i6q+S7veW9kuWxnuOAglxuICovXG5cbmNvbnN0IEJPWF9MT0NBTF9ESVJFQ1RfU1RBVElDX09SSUdJTlMgPSBbXG4gICdodHRwczovL2tlY3JlYW0uY24nLFxuICAnaHR0cHM6Ly9rZWNyZWFtLmxpbmsnLFxuICAnaHR0cHM6Ly9hcHAua2VjcmVhbS5jbicsXG4gICdodHRwczovL2FwcC5rZWNyZWFtLmxpbmsnLFxuICAnaHR0cDovL2xvY2FsaG9zdDo5MDAzJyxcbl07XG5cbmNvbnN0IEJPWF9MT0NBTF9ESVJFQ1RfQUNUSU9OX1BBVEhTID0gbmV3IFNldChbXG4gICcvYm94L2hvc3Qvc3RhdHVzLmFjdGlvbi50cycsXG4gICcvYm94L2hvc3QvY2hhdC9oaXN0b3J5LmFjdGlvbi50cycsXG4gICcvYm94L2hvc3QvY2hhdC9zZW5kLmFjdGlvbi50cycsXG4gICcvYm94L2hvc3QvY2hhdC9hYm9ydC5hY3Rpb24udHMnLFxuICAnL2JveC9ob3N0L2NoYXQvc2xhc2gtbGlzdC5hY3Rpb24udHMnLFxuICAnL2JveC9ob3N0L2NoYXQvYW5zd2VyLXF1ZXN0aW9uLmFjdGlvbi50cycsXG4gICcvYm94L2hvc3QvY2hhdC9xdWV1ZS5hY3Rpb24udHMnLFxuICAnL2JveC9ob3N0L3Nlc3Npb25zL2xpc3QuYWN0aW9uLnRzJyxcbiAgJy9ib3gvaG9zdC9zZXNzaW9ucy9tZXNzYWdlcy5hY3Rpb24udHMnLFxuICAnL2JveC9ob3N0L3Nlc3Npb25zL3JlY29yZHMuYWN0aW9uLnRzJyxcbiAgJy9ib3gvaG9zdC9zZXNzaW9ucy9hY2suYWN0aW9uLnRzJyxcbiAgJy9ib3gvaG9zdC93b3Jrc3BhY2UvbGlzdC5hY3Rpb24udHMnLFxuICAnL2JveC9ob3N0L3dvcmtzcGFjZS9lcnJvcnMuYWN0aW9uLnRzJyxcbiAgJy9ib3gvaG9zdC9ldmVudHMvcHVsbC5hY3Rpb24udHMnLFxuICAnL2JveC9ob3N0L21vZGVsLWNvbmZpZy9yZWFkLmFjdGlvbi50cycsXG4gICcvYm94L2hvc3QvbW9kZWwtY29uZmlnL3dyaXRlLmFjdGlvbi50cycsXG4gICcvYm94L2hvc3QvbW9kZWwtY29uZmlnL2Rpc2NvdmVyLmFjdGlvbi50cycsXG4gICcvYm94L2hvc3QvY29ubmVjdG9ycy9yZWFkLmFjdGlvbi50cycsXG4gICcvYm94L2hvc3QvY29ubmVjdG9ycy93cml0ZS5hY3Rpb24udHMnLFxuICAnL2JveC9ob3N0L2Nvbm5lY3RvcnMvc3RhdHVzLmFjdGlvbi50cycsXG4gICcvYm94L2hvc3QvY29ubmVjdG9ycy93ZWNoYXQvcXJjb2RlLmFjdGlvbi50cycsXG4gICcvYm94L2hvc3QvYXR0YWNobWVudHMvYmVnaW4nLFxuICAnL2JveC9ob3N0L2F0dGFjaG1lbnRzL2NodW5rJyxcbiAgJy9ib3gvaG9zdC9hdHRhY2htZW50cy9lbmQnLFxuICAnL2JveC9ob3N0L2F0dGFjaG1lbnRzL2Fib3J0JyxcbiAgJy9ib3gvaG9zdC9hdHRhY2htZW50cy9pbWFnZScsXG5dKTtcblxuY29uc3QgVE9LRU5fSEVBREVSID0gJ3gtYm94LWxvY2FsLXRva2VuJztcbmNvbnN0IEhFTExPX1BBVEggPSAnL19fYm94X2xvY2FsX18vaGVsbG8nO1xuY29uc3QgRVZFTlRTX1BBVEggPSAnL19fYm94X2xvY2FsX18vZXZlbnRzJztcbi8qKiDkuovku7bplb/ova7or6LvvJrmsqHmnInmlrDkuovku7bml7bmnI3liqHnq6/mnIDlpJrmjILotbfov5nkuYjkuYXlho3ov5Tlm57nqbrmibnvvIzlrqLmiLfnq6/pmo/lkI7nu63ova7or6IgKi9cbmNvbnN0IEVWRU5UU19MT05HX1BPTExfVElNRU9VVF9NUyA9IDEwMDAwO1xuY29uc3QgRVZFTlRTX0xPTkdfUE9MTF9QT0xMX01TID0gODA7XG5cbmV4cG9ydCBmdW5jdGlvbiBpc0FsbG93ZWRCb3hMb2NhbERpcmVjdE9yaWdpbihvcmlnaW46IHN0cmluZywgZWxlY3Ryb25Qb3J0OiBudW1iZXIpOiBib29sZWFuIHtcbiAgaWYgKG9yaWdpbiA9PT0gYGh0dHBzOi8vbG9jYWxob3N0OiR7U3RyaW5nKGVsZWN0cm9uUG9ydCl9YCkgcmV0dXJuIHRydWU7XG4gIHJldHVybiBCT1hfTE9DQUxfRElSRUNUX1NUQVRJQ19PUklHSU5TLmluY2x1ZGVzKG9yaWdpbik7XG59XG5cbmV4cG9ydCBmdW5jdGlvbiBpc0FsbG93ZWRCb3hMb2NhbERpcmVjdFBhdGgocGF0aG5hbWU6IHN0cmluZyk6IGJvb2xlYW4ge1xuICByZXR1cm4gQk9YX0xPQ0FMX0RJUkVDVF9BQ1RJT05fUEFUSFMuaGFzKHBhdGhuYW1lKTtcbn1cblxuZXhwb3J0IGZ1bmN0aW9uIGlzVmFsaWRCb3hMb2NhbERpcmVjdFRva2VuKHByb3ZpZGVkOiBzdHJpbmcgfCBudWxsIHwgdW5kZWZpbmVkLCBleHBlY3RlZDogc3RyaW5nKTogYm9vbGVhbiB7XG4gIGlmICh0eXBlb2YgcHJvdmlkZWQgIT09ICdzdHJpbmcnIHx8IGV4cGVjdGVkID09PSAnJykgcmV0dXJuIGZhbHNlO1xuICBjb25zdCBwcm92aWRlZEJ5dGVzID0gQnVmZmVyLmZyb20ocHJvdmlkZWQpO1xuICBjb25zdCBleHBlY3RlZEJ5dGVzID0gQnVmZmVyLmZyb20oZXhwZWN0ZWQpO1xuICBpZiAocHJvdmlkZWRCeXRlcy5ieXRlTGVuZ3RoICE9PSBleHBlY3RlZEJ5dGVzLmJ5dGVMZW5ndGgpIHJldHVybiBmYWxzZTtcbiAgcmV0dXJuIHRpbWluZ1NhZmVFcXVhbChwcm92aWRlZEJ5dGVzLCBleHBlY3RlZEJ5dGVzKTtcbn1cblxuZnVuY3Rpb24gY29yc0hlYWRlcnNGb3JPcmlnaW4ob3JpZ2luOiBzdHJpbmcgfCBudWxsKTogUmVjb3JkPHN0cmluZywgc3RyaW5nPiB7XG4gIGlmIChvcmlnaW4gPT09IG51bGwpIHJldHVybiB7fTtcbiAgcmV0dXJuIHtcbiAgICAnQWNjZXNzLUNvbnRyb2wtQWxsb3ctT3JpZ2luJzogb3JpZ2luLFxuICAgIFZhcnk6ICdPcmlnaW4nLFxuICB9O1xufVxuXG5mdW5jdGlvbiB3cml0ZUpzb25SZXNwb25zZShcbiAgcmVzOiBodHRwLlNlcnZlclJlc3BvbnNlLFxuICBzdGF0dXM6IG51bWJlcixcbiAgYm9keTogdW5rbm93bixcbiAgb3JpZ2luOiBzdHJpbmcgfCBudWxsLFxuICBleHRyYUhlYWRlcnM/OiBSZWNvcmQ8c3RyaW5nLCBzdHJpbmc+LFxuKTogdm9pZCB7XG4gIGNvbnN0IHRleHQgPSBKU09OLnN0cmluZ2lmeShib2R5KTtcbiAgcmVzLndyaXRlSGVhZChzdGF0dXMsIHtcbiAgICAnQ29udGVudC1UeXBlJzogJ2FwcGxpY2F0aW9uL2pzb247IGNoYXJzZXQ9dXRmLTgnLFxuICAgICdDYWNoZS1Db250cm9sJzogJ25vLXN0b3JlJyxcbiAgICAnQ29udGVudC1MZW5ndGgnOiBTdHJpbmcoQnVmZmVyLmJ5dGVMZW5ndGgodGV4dCkpLFxuICAgIC4uLmNvcnNIZWFkZXJzRm9yT3JpZ2luKG9yaWdpbiksXG4gICAgLi4uZXh0cmFIZWFkZXJzLFxuICB9KTtcbiAgcmVzLmVuZCh0ZXh0KTtcbn1cblxuZnVuY3Rpb24gcHJveHlUb0xvY2FsTWlsa2lvKFxuICByZXE6IGh0dHAuSW5jb21pbmdNZXNzYWdlLFxuICByZXM6IGh0dHAuU2VydmVyUmVzcG9uc2UsXG4gIG9yaWdpbjogc3RyaW5nIHwgbnVsbCxcbiAgYm9keTogQnVmZmVyIHwgbnVsbCxcbik6IHZvaWQge1xuICBjb25zdCBlbGVjdHJvblBvcnQgPSBnbG9iYWxUaGlzLmVsZWN0cm9uUG9ydDtcbiAgY29uc3QgdXBzdHJlYW1IZWFkZXJzOiBSZWNvcmQ8c3RyaW5nLCBzdHJpbmc+ID0ge1xuICAgIEhvc3Q6IGBsb2NhbGhvc3Q6JHtTdHJpbmcoZWxlY3Ryb25Qb3J0KX1gLFxuICAgICdYLUVsZWN0cm9uLVRva2VuJzogZ2xvYmFsVGhpcy5lbGVjdHJvblRva2VuLFxuICB9O1xuICAvLyDlj6rovazlv4XopoHnmoTor7fmsYLlpLTvvJtPcmlnaW4g5LiN5b6A5YaF572R56uv54K55bim77yM6YG/5YWNIE1pbGtpbyDlho3lj6DliqDkuIDlpZcgQ09SUyDlk43lupTlpLRcbiAgZm9yIChjb25zdCBrZXkgb2YgWydjb250ZW50LXR5cGUnLCAnY29udGVudC1sZW5ndGgnLCAneC1hdHRhY2htZW50LWlkJ10pIHtcbiAgICBjb25zdCB2YWx1ZSA9IHJlcS5oZWFkZXJzW2tleV07XG4gICAgaWYgKHR5cGVvZiB2YWx1ZSA9PT0gJ3N0cmluZycgJiYgdmFsdWUgIT09ICcnKSB1cHN0cmVhbUhlYWRlcnNba2V5XSA9IHZhbHVlO1xuICB9XG4gIC8vIEpTT04gYWN0aW9uIOivt+axguS9k+W3suiiq+aUueWGmeS4uue7keWumueUqOaIt+eahOeJiOacrO+8jOmVv+W6puS4juexu+Wei+S7peaUueWGmeWQjueahCBib2R5IOS4uuWHhlxuICBpZiAoYm9keSAhPT0gbnVsbCkge1xuICAgIHVwc3RyZWFtSGVhZGVyc1snY29udGVudC10eXBlJ10gPSAnYXBwbGljYXRpb24vanNvbic7XG4gICAgdXBzdHJlYW1IZWFkZXJzWydjb250ZW50LWxlbmd0aCddID0gU3RyaW5nKGJvZHkubGVuZ3RoKTtcbiAgfVxuICBjb25zdCB1cHN0cmVhbSA9IGh0dHBzLnJlcXVlc3QoXG4gICAge1xuICAgICAgaG9zdG5hbWU6ICcxMjcuMC4wLjEnLFxuICAgICAgcG9ydDogZWxlY3Ryb25Qb3J0LFxuICAgICAgcGF0aDogcmVxLnVybCA/PyAnLycsXG4gICAgICBtZXRob2Q6IHJlcS5tZXRob2QsXG4gICAgICBoZWFkZXJzOiB1cHN0cmVhbUhlYWRlcnMsXG4gICAgICByZWplY3RVbmF1dGhvcml6ZWQ6IGZhbHNlLFxuICAgIH0sXG4gICAgKHVwc3RyZWFtUmVzKSA9PiB7XG4gICAgICBjb25zdCByZXNwb25zZUhlYWRlcnM6IFJlY29yZDxzdHJpbmcsIHN0cmluZyB8IHN0cmluZ1tdPiA9IHtcbiAgICAgICAgLi4uY29yc0hlYWRlcnNGb3JPcmlnaW4ob3JpZ2luKSxcbiAgICAgIH07XG4gICAgICBmb3IgKGNvbnN0IGtleSBvZiBbJ2NvbnRlbnQtdHlwZScsICdjb250ZW50LWxlbmd0aCcsICdjYWNoZS1jb250cm9sJ10pIHtcbiAgICAgICAgY29uc3QgdmFsdWUgPSB1cHN0cmVhbVJlcy5oZWFkZXJzW2tleV07XG4gICAgICAgIGlmICh0eXBlb2YgdmFsdWUgPT09ICdzdHJpbmcnKSByZXNwb25zZUhlYWRlcnNba2V5XSA9IHZhbHVlO1xuICAgICAgICBlbHNlIGlmIChBcnJheS5pc0FycmF5KHZhbHVlKSkgcmVzcG9uc2VIZWFkZXJzW2tleV0gPSB2YWx1ZTtcbiAgICAgIH1cbiAgICAgIHJlcy53cml0ZUhlYWQodXBzdHJlYW1SZXMuc3RhdHVzQ29kZSA/PyA1MDIsIHJlc3BvbnNlSGVhZGVycyk7XG4gICAgICB1cHN0cmVhbVJlcy5waXBlKHJlcyk7XG4gICAgfSxcbiAgKTtcbiAgdXBzdHJlYW0ub24oJ2Vycm9yJywgKGVycm9yKSA9PiB7XG4gICAgY29uc29sZS53YXJuKCdbYm94LWxvY2FsLWRpcmVjdF0gdXBzdHJlYW0gcmVxdWVzdCBmYWlsZWQ6JywgZXJyb3IgaW5zdGFuY2VvZiBFcnJvciA/IGVycm9yLm1lc3NhZ2UgOiBTdHJpbmcoZXJyb3IpKTtcbiAgICBpZiAocmVzLmhlYWRlcnNTZW50KSB7XG4gICAgICByZXMuZGVzdHJveSgpO1xuICAgICAgcmV0dXJuO1xuICAgIH1cbiAgICB3cml0ZUpzb25SZXNwb25zZShcbiAgICAgIHJlcyxcbiAgICAgIDUwMixcbiAgICAgIHsgc3VjY2VzczogZmFsc2UsIGVycm9yOiB7IGNvZGU6ICdCT1hfTE9DQUxfRElSRUNUX1VOQVZBSUxBQkxFJywgbWVzc2FnZTogJ+acrOacuuacuueuseacjeWKoeaaguaXtuS4jeWPr+eUqCcgfSB9LFxuICAgICAgb3JpZ2luLFxuICAgICk7XG4gIH0pO1xuICByZXEub24oJ2Fib3J0ZWQnLCAoKSA9PiB7XG4gICAgdXBzdHJlYW0uZGVzdHJveSgpO1xuICB9KTtcbiAgLy8g5a6i5oi356uv5Lit6YCU5pS+5byD77yI5L6L5aaC6aG16Z2i5YWz6Zet5oiW6K+35rGC6LaF5pe277yJ5pe25LiA5bm25Y+W5raI5LiK5ri46K+35rGC77yM6YG/5YWN5pys5Zyw56uv54K557un57ut5Y2g55SoXG4gIHJlcy5vbignY2xvc2UnLCAoKSA9PiB7XG4gICAgaWYgKCFyZXMud3JpdGFibGVFbmRlZCkgdXBzdHJlYW0uZGVzdHJveSgpO1xuICB9KTtcbiAgaWYgKGJvZHkgIT09IG51bGwpIHtcbiAgICB1cHN0cmVhbS5lbmQoYm9keSk7XG4gICAgcmV0dXJuO1xuICB9XG4gIHJlcS5waXBlKHVwc3RyZWFtKTtcbn1cblxuYXN5bmMgZnVuY3Rpb24gaGFuZGxlTG9jYWxFdmVudHNMb25nUG9sbChcbiAgcmVxOiBodHRwLkluY29taW5nTWVzc2FnZSxcbiAgcmVzOiBodHRwLlNlcnZlclJlc3BvbnNlLFxuICBvcmlnaW46IHN0cmluZyB8IG51bGwsXG4gIHVybDogVVJMLFxuICBib3VuZFVzZXJJZDogc3RyaW5nLFxuKTogUHJvbWlzZTx2b2lkPiB7XG4gIGNvbnN0IGN1cnNvclRleHQgPSB1cmwuc2VhcmNoUGFyYW1zLmdldCgnY3Vyc29yJykgPz8gJzAnO1xuICBjb25zdCBjdXJzb3JQYXJzZWQgPSBOdW1iZXIoY3Vyc29yVGV4dCk7XG4gIGlmICghTnVtYmVyLmlzSW50ZWdlcihjdXJzb3JQYXJzZWQpIHx8IGN1cnNvclBhcnNlZCA8IDApIHtcbiAgICB3cml0ZUpzb25SZXNwb25zZShyZXMsIDQwMCwgeyBzdWNjZXNzOiBmYWxzZSwgZXJyb3I6IHsgY29kZTogJ0JPWF9MT0NBTF9CQURfUkVRVUVTVCcsIG1lc3NhZ2U6ICdjdXJzb3Ig6Z2e5rOVJyB9IH0sIG9yaWdpbik7XG4gICAgcmV0dXJuO1xuICB9XG4gIC8vIOS6i+S7tuW9kuWxnuWPquiupOS7pOeJjOe7keWumueahOacuueuseaJgOacieiAhe+8jOW/veeVpeiwg+eUqOaWueWcqCBxdWVyeSDph4zkvKDlhaXnmoQgdXNlcklkXG4gIGNvbnN0IHVzZXJJZCA9IGJvdW5kVXNlcklkO1xuICAvLyBjdXJzb3I8PTAg5Y+q5a+56b2Q5Yiw5b2T5YmN5pyA5paw5ri45qCH77yM5LiN562J5b6F44CB5LiN6YeN5pS+5pen5LqL5Lu2XG4gIGlmIChjdXJzb3JQYXJzZWQgPT09IDApIHtcbiAgICBjb25zdCBhbGlnbmVkID0gcHVsbEhvc3RFdmVudHMoMCwgdXNlcklkKTtcbiAgICB3cml0ZUpzb25SZXNwb25zZShyZXMsIDIwMCwgeyBldmVudHM6IFtdLCBjdXJzb3I6IGFsaWduZWQuY3Vyc29yIH0sIG9yaWdpbik7XG4gICAgcmV0dXJuO1xuICB9XG4gIGxldCBjdXJzb3IgPSBjdXJzb3JQYXJzZWQ7XG4gIGNvbnN0IGltbWVkaWF0ZSA9IHB1bGxIb3N0RXZlbnRzKGN1cnNvciwgdXNlcklkKTtcbiAgY3Vyc29yID0gaW1tZWRpYXRlLmN1cnNvcjtcbiAgaWYgKGltbWVkaWF0ZS5ldmVudHMubGVuZ3RoID4gMCkge1xuICAgIHdyaXRlSnNvblJlc3BvbnNlKHJlcywgMjAwLCB7IGV2ZW50czogaW1tZWRpYXRlLmV2ZW50cywgY3Vyc29yIH0sIG9yaWdpbik7XG4gICAgcmV0dXJuO1xuICB9XG4gIGxldCBjbG9zZWQgPSBmYWxzZTtcbiAgY29uc3Qgb25DbG9zZSA9ICgpID0+IHtcbiAgICBjbG9zZWQgPSB0cnVlO1xuICB9O1xuICByZXMub24oJ2Nsb3NlJywgb25DbG9zZSk7XG4gIGNvbnN0IGRlYWRsaW5lQXQgPSBEYXRlLm5vdygpICsgRVZFTlRTX0xPTkdfUE9MTF9USU1FT1VUX01TO1xuICB3aGlsZSAoIWNsb3NlZCAmJiAhcmVzLndyaXRhYmxlRW5kZWQgJiYgRGF0ZS5ub3coKSA8IGRlYWRsaW5lQXQpIHtcbiAgICBhd2FpdCBuZXcgUHJvbWlzZTx2b2lkPigocmVzb2x2ZSkgPT4gc2V0VGltZW91dChyZXNvbHZlLCBFVkVOVFNfTE9OR19QT0xMX1BPTExfTVMpKTtcbiAgICBpZiAoY2xvc2VkIHx8IHJlcy53cml0YWJsZUVuZGVkKSByZXR1cm47XG4gICAgY29uc3QgbmV4dCA9IHB1bGxIb3N0RXZlbnRzKGN1cnNvciwgdXNlcklkKTtcbiAgICBjdXJzb3IgPSBuZXh0LmN1cnNvcjtcbiAgICBpZiAobmV4dC5ldmVudHMubGVuZ3RoID4gMCkge1xuICAgICAgcmVzLm9mZignY2xvc2UnLCBvbkNsb3NlKTtcbiAgICAgIHdyaXRlSnNvblJlc3BvbnNlKHJlcywgMjAwLCB7IGV2ZW50czogbmV4dC5ldmVudHMsIGN1cnNvciB9LCBvcmlnaW4pO1xuICAgICAgcmV0dXJuO1xuICAgIH1cbiAgfVxuICBpZiAoY2xvc2VkIHx8IHJlcy53cml0YWJsZUVuZGVkKSByZXR1cm47XG4gIHJlcy5vZmYoJ2Nsb3NlJywgb25DbG9zZSk7XG4gIHdyaXRlSnNvblJlc3BvbnNlKHJlcywgMjAwLCB7IGV2ZW50czogW10sIGN1cnNvciB9LCBvcmlnaW4pO1xufVxuXG5mdW5jdGlvbiBoYW5kbGVSZXF1ZXN0KHJlcTogaHR0cC5JbmNvbWluZ01lc3NhZ2UsIHJlczogaHR0cC5TZXJ2ZXJSZXNwb25zZSwgYm91bmRQb3J0OiAoKSA9PiBudW1iZXIpOiB2b2lkIHtcbiAgY29uc3QgdG9rZW5JbmZvID0gZ2xvYmFsVGhpcy5fX2JveExvY2FsRGlyZWN0O1xuICBpZiAodG9rZW5JbmZvID09PSB1bmRlZmluZWQpIHtcbiAgICByZXMud3JpdGVIZWFkKDUwMywgeyAnQ29udGVudC1UeXBlJzogJ3RleHQvcGxhaW47IGNoYXJzZXQ9dXRmLTgnIH0pO1xuICAgIHJlcy5lbmQoJ1NlcnZpY2UgVW5hdmFpbGFibGUnKTtcbiAgICByZXR1cm47XG4gIH1cblxuICAvLyDlj6rmjqXlj5flm57njq8gSG9zdO+8jOaMoeS9jyBETlMgcmViaW5kaW5nIOS4juWxgOWfn+e9keiuv+mXrlxuICBjb25zdCBob3N0ID0gKHJlcS5oZWFkZXJzLmhvc3QgPz8gJycpLnRyaW0oKS50b0xvd2VyQ2FzZSgpO1xuICBjb25zdCBwb3J0ID0gYm91bmRQb3J0KCk7XG4gIGlmIChob3N0ICE9PSBgMTI3LjAuMC4xOiR7U3RyaW5nKHBvcnQpfWAgJiYgaG9zdCAhPT0gYGxvY2FsaG9zdDoke1N0cmluZyhwb3J0KX1gKSB7XG4gICAgcmVzLndyaXRlSGVhZCg0MDMsIHsgJ0NvbnRlbnQtVHlwZSc6ICd0ZXh0L3BsYWluOyBjaGFyc2V0PXV0Zi04JyB9KTtcbiAgICByZXMuZW5kKCdGb3JiaWRkZW4nKTtcbiAgICByZXR1cm47XG4gIH1cblxuICAvLyBPcmlnaW4g5Y+q5a+55bey55+lIGFwcCDmnaXmupDmlL7ooYzvvJvpnZ7mtY/op4jlmajor7fmsYLmsqHmnIkgT3JpZ2lu77yM5LuN5b+F6aG75pC65bim5pyJ5pWI5Luk54mMXG4gIGNvbnN0IG9yaWdpbkhlYWRlciA9IHJlcS5oZWFkZXJzLm9yaWdpbjtcbiAgY29uc3Qgb3JpZ2luID0gdHlwZW9mIG9yaWdpbkhlYWRlciA9PT0gJ3N0cmluZycgJiYgb3JpZ2luSGVhZGVyICE9PSAnJyA/IG9yaWdpbkhlYWRlciA6IG51bGw7XG4gIGlmIChvcmlnaW4gIT09IG51bGwgJiYgIWlzQWxsb3dlZEJveExvY2FsRGlyZWN0T3JpZ2luKG9yaWdpbiwgZ2xvYmFsVGhpcy5lbGVjdHJvblBvcnQpKSB7XG4gICAgcmVzLndyaXRlSGVhZCg0MDMsIHsgJ0NvbnRlbnQtVHlwZSc6ICd0ZXh0L3BsYWluOyBjaGFyc2V0PXV0Zi04JyB9KTtcbiAgICByZXMuZW5kKCdGb3JiaWRkZW4nKTtcbiAgICByZXR1cm47XG4gIH1cblxuICBjb25zdCBtZXRob2QgPSAocmVxLm1ldGhvZCA/PyAnR0VUJykudG9VcHBlckNhc2UoKTtcbiAgaWYgKG1ldGhvZCA9PT0gJ09QVElPTlMnKSB7XG4gICAgY29uc3QgaGVhZGVyczogUmVjb3JkPHN0cmluZywgc3RyaW5nPiA9IHtcbiAgICAgIC4uLmNvcnNIZWFkZXJzRm9yT3JpZ2luKG9yaWdpbiksXG4gICAgICAnQWNjZXNzLUNvbnRyb2wtQWxsb3ctTWV0aG9kcyc6ICdHRVQsIFBPU1QsIE9QVElPTlMnLFxuICAgICAgJ0FjY2Vzcy1Db250cm9sLUFsbG93LUhlYWRlcnMnOiAnQ29udGVudC1UeXBlLCBYLUJveC1Mb2NhbC1Ub2tlbiwgWC1BdHRhY2htZW50LUlkJyxcbiAgICAgICdBY2Nlc3MtQ29udHJvbC1NYXgtQWdlJzogJzYwMCcsXG4gICAgfTtcbiAgICBpZiAocmVxLmhlYWRlcnNbJ2FjY2Vzcy1jb250cm9sLXJlcXVlc3QtcHJpdmF0ZS1uZXR3b3JrJ10gPT09ICd0cnVlJykge1xuICAgICAgaGVhZGVyc1snQWNjZXNzLUNvbnRyb2wtQWxsb3ctUHJpdmF0ZS1OZXR3b3JrJ10gPSAndHJ1ZSc7XG4gICAgfVxuICAgIHJlcy53cml0ZUhlYWQoMjA0LCBoZWFkZXJzKTtcbiAgICByZXMuZW5kKCk7XG4gICAgcmV0dXJuO1xuICB9XG5cbiAgY29uc3QgdG9rZW5IZWFkZXIgPSByZXEuaGVhZGVyc1tUT0tFTl9IRUFERVJdO1xuICBjb25zdCBwcm92aWRlZFRva2VuID0gQXJyYXkuaXNBcnJheSh0b2tlbkhlYWRlcikgPyB0b2tlbkhlYWRlclswXSA6IHRva2VuSGVhZGVyO1xuICBpZiAoIWlzVmFsaWRCb3hMb2NhbERpcmVjdFRva2VuKHByb3ZpZGVkVG9rZW4sIHRva2VuSW5mby50b2tlbikpIHtcbiAgICB3cml0ZUpzb25SZXNwb25zZShyZXMsIDQwMSwgeyBzdWNjZXNzOiBmYWxzZSwgZXJyb3I6IHsgY29kZTogJ0JPWF9MT0NBTF9UT0tFTl9JTlZBTElEJywgbWVzc2FnZTogJ+acrOacuuebtOi/nuS7pOeJjOaXoOaViCcgfSB9LCBvcmlnaW4pO1xuICAgIHJldHVybjtcbiAgfVxuXG4gIGxldCB1cmw6IFVSTDtcbiAgdHJ5IHtcbiAgICB1cmwgPSBuZXcgVVJMKHJlcS51cmwgPz8gJy8nLCAnaHR0cDovLzEyNy4wLjAuMScpO1xuICB9IGNhdGNoIHtcbiAgICB3cml0ZUpzb25SZXNwb25zZShyZXMsIDQwMCwgeyBzdWNjZXNzOiBmYWxzZSwgZXJyb3I6IHsgY29kZTogJ0JPWF9MT0NBTF9CQURfUkVRVUVTVCcsIG1lc3NhZ2U6ICfor7fmsYLlnLDlnYDml6DmlYgnIH0gfSwgb3JpZ2luKTtcbiAgICByZXR1cm47XG4gIH1cbiAgY29uc3QgcGF0aG5hbWUgPSB1cmwucGF0aG5hbWU7XG5cbiAgaWYgKHBhdGhuYW1lID09PSBFVkVOVFNfUEFUSCkge1xuICAgIGlmIChtZXRob2QgIT09ICdHRVQnKSB7XG4gICAgICB3cml0ZUpzb25SZXNwb25zZShyZXMsIDQwNSwgeyBzdWNjZXNzOiBmYWxzZSwgZXJyb3I6IHsgY29kZTogJ01FVEhPRF9OT1RfQUxMT1dFRCcsIG1lc3NhZ2U6ICflj6rmjqXlj5cgR0VUIOivt+axgicgfSB9LCBvcmlnaW4pO1xuICAgICAgcmV0dXJuO1xuICAgIH1cbiAgICBpZiAodG9rZW5JbmZvLnVzZXJJZCA9PT0gJycpIHtcbiAgICAgIHdyaXRlSnNvblJlc3BvbnNlKHJlcywgNDAxLCB7IHN1Y2Nlc3M6IGZhbHNlLCBlcnJvcjogeyBjb2RlOiAnQk9YX0xPQ0FMX1VTRVJfUkVRVUlSRUQnLCBtZXNzYWdlOiAn5pys5py655u06L+e5bCa5pyq57uR5a6a55So5oi3JyB9IH0sIG9yaWdpbik7XG4gICAgICByZXR1cm47XG4gICAgfVxuICAgIHZvaWQgaGFuZGxlTG9jYWxFdmVudHNMb25nUG9sbChyZXEsIHJlcywgb3JpZ2luLCB1cmwsIHRva2VuSW5mby51c2VySWQpLmNhdGNoKChlcnJvcikgPT4ge1xuICAgICAgY29uc29sZS53YXJuKCdbYm94LWxvY2FsLWRpcmVjdF0gZXZlbnQgbG9uZyBwb2xsIGZhaWxlZDonLCBlcnJvciBpbnN0YW5jZW9mIEVycm9yID8gZXJyb3IubWVzc2FnZSA6IFN0cmluZyhlcnJvcikpO1xuICAgICAgaWYgKCFyZXMuaGVhZGVyc1NlbnQpIHtcbiAgICAgICAgd3JpdGVKc29uUmVzcG9uc2UocmVzLCA1MDAsIHsgc3VjY2VzczogZmFsc2UsIGVycm9yOiB7IGNvZGU6ICdCT1hfTE9DQUxfRVZFTlRTX0ZBSUxFRCcsIG1lc3NhZ2U6ICfor7vlj5bmnKzmnLrkuovku7blpLHotKUnIH0gfSwgb3JpZ2luKTtcbiAgICAgIH0gZWxzZSBpZiAoIXJlcy53cml0YWJsZUVuZGVkKSB7XG4gICAgICAgIHJlcy5lbmQoKTtcbiAgICAgIH1cbiAgICB9KTtcbiAgICByZXR1cm47XG4gIH1cblxuICBpZiAocGF0aG5hbWUgPT09IEhFTExPX1BBVEgpIHtcbiAgICBpZiAobWV0aG9kICE9PSAnR0VUJyAmJiBtZXRob2QgIT09ICdQT1NUJykge1xuICAgICAgd3JpdGVKc29uUmVzcG9uc2UocmVzLCA0MDUsIHsgc3VjY2VzczogZmFsc2UsIGVycm9yOiB7IGNvZGU6ICdNRVRIT0RfTk9UX0FMTE9XRUQnLCBtZXNzYWdlOiAn5Y+q5o6l5Y+XIEdFVCDmiJYgUE9TVCDor7fmsYInIH0gfSwgb3JpZ2luKTtcbiAgICAgIHJldHVybjtcbiAgICB9XG4gICAgY29uc3QgYm94SWQgPSByZWFkTG9jYWxCb3goKT8uYm94SWQgPz8gJyc7XG4gICAgd3JpdGVKc29uUmVzcG9uc2UocmVzLCAyMDAsIHsgb2s6IHRydWUsIGJveElkIH0sIG9yaWdpbik7XG4gICAgcmV0dXJuO1xuICB9XG5cbiAgaWYgKCFpc0FsbG93ZWRCb3hMb2NhbERpcmVjdFBhdGgocGF0aG5hbWUpKSB7XG4gICAgd3JpdGVKc29uUmVzcG9uc2UocmVzLCA0MDQsIHsgc3VjY2VzczogZmFsc2UsIGVycm9yOiB7IGNvZGU6ICdOT1RfRk9VTkQnLCBtZXNzYWdlOiAn5pyq55+l55qE5pys5py656uv54K5JyB9IH0sIG9yaWdpbik7XG4gICAgcmV0dXJuO1xuICB9XG4gIGlmIChtZXRob2QgIT09ICdQT1NUJykge1xuICAgIHdyaXRlSnNvblJlc3BvbnNlKHJlcywgNDA1LCB7IHN1Y2Nlc3M6IGZhbHNlLCBlcnJvcjogeyBjb2RlOiAnTUVUSE9EX05PVF9BTExPV0VEJywgbWVzc2FnZTogJ+WPquaOpeWPlyBQT1NUIOivt+axgicgfSB9LCBvcmlnaW4pO1xuICAgIHJldHVybjtcbiAgfVxuICBpZiAoIXBhdGhuYW1lLmVuZHNXaXRoKCcuYWN0aW9uLnRzJykpIHtcbiAgICBwcm94eVRvTG9jYWxNaWxraW8ocmVxLCByZXMsIG9yaWdpbiwgbnVsbCk7XG4gICAgcmV0dXJuO1xuICB9XG4gIC8vIGFjdGlvbiDnq6/ngrnmjInku6TniYznu5HlrprnmoTnlKjmiLflvZLlsZ7vvJror7vlj5YgSlNPTiDor7fmsYLkvZPlubblvLrliLbopobnm5YgdXNlcklk77yM5pyq57uR5a6a55So5oi35pe25ouS57udXG4gIGlmICh0b2tlbkluZm8udXNlcklkID09PSAnJykge1xuICAgIHdyaXRlSnNvblJlc3BvbnNlKHJlcywgNDAxLCB7IHN1Y2Nlc3M6IGZhbHNlLCBlcnJvcjogeyBjb2RlOiAnQk9YX0xPQ0FMX1VTRVJfUkVRVUlSRUQnLCBtZXNzYWdlOiAn5pys5py655u06L+e5bCa5pyq57uR5a6a55So5oi3JyB9IH0sIG9yaWdpbik7XG4gICAgcmV0dXJuO1xuICB9XG4gIGNvbnN0IGNodW5rczogQnVmZmVyW10gPSBbXTtcbiAgcmVxLm9uKCdkYXRhJywgKGNodW5rOiBCdWZmZXIpID0+IHtcbiAgICBjaHVua3MucHVzaChjaHVuayk7XG4gIH0pO1xuICByZXEub24oJ2VuZCcsICgpID0+IHtcbiAgICBjb25zdCByYXdUZXh0ID0gQnVmZmVyLmNvbmNhdChjaHVua3MpLnRvU3RyaW5nKCd1dGYtOCcpO1xuICAgIGNvbnN0IGJvZHkgPSByZXdyaXRlQm94TG9jYWxEaXJlY3RBY3Rpb25Cb2R5KHJhd1RleHQsIHRva2VuSW5mby51c2VySWQpO1xuICAgIGlmIChib2R5ID09PSBudWxsKSB7XG4gICAgICB3cml0ZUpzb25SZXNwb25zZShyZXMsIDQwMCwgeyBzdWNjZXNzOiBmYWxzZSwgZXJyb3I6IHsgY29kZTogJ0JPWF9MT0NBTF9CQURfUkVRVUVTVCcsIG1lc3NhZ2U6ICfor7fmsYLkvZPlv4XpobvmmK8gSlNPTiDlr7nosaEnIH0gfSwgb3JpZ2luKTtcbiAgICAgIHJldHVybjtcbiAgICB9XG4gICAgcHJveHlUb0xvY2FsTWlsa2lvKHJlcSwgcmVzLCBvcmlnaW4sIGJvZHkpO1xuICB9KTtcbn1cblxuLyoqIEpTT04gYWN0aW9uIOivt+axguS9k+W8uuWItuW9kuWxnuS7pOeJjOe7keWumueahOeUqOaIt++8muino+aekOWvueixoeW5tuimhuebliB1c2VySWTvvJvpnZ7ms5Xor7fmsYLkvZPov5Tlm54gbnVsbCAqL1xuZXhwb3J0IGZ1bmN0aW9uIHJld3JpdGVCb3hMb2NhbERpcmVjdEFjdGlvbkJvZHkocmF3VGV4dDogc3RyaW5nLCB1c2VySWQ6IHN0cmluZyk6IEJ1ZmZlciB8IG51bGwge1xuICBsZXQgcGFyc2VkOiB1bmtub3duID0ge307XG4gIGlmIChyYXdUZXh0LnRyaW0oKSAhPT0gJycpIHtcbiAgICB0cnkge1xuICAgICAgcGFyc2VkID0gSlNPTi5wYXJzZShyYXdUZXh0KTtcbiAgICB9IGNhdGNoIHtcbiAgICAgIHJldHVybiBudWxsO1xuICAgIH1cbiAgfVxuICBpZiAocGFyc2VkID09PSBudWxsIHx8IHR5cGVvZiBwYXJzZWQgIT09ICdvYmplY3QnIHx8IEFycmF5LmlzQXJyYXkocGFyc2VkKSkgcmV0dXJuIG51bGw7XG4gIChwYXJzZWQgYXMgUmVjb3JkPHN0cmluZywgdW5rbm93bj4pLnVzZXJJZCA9IHVzZXJJZDtcbiAgcmV0dXJuIEJ1ZmZlci5mcm9tKEpTT04uc3RyaW5naWZ5KHBhcnNlZCksICd1dGYtOCcpO1xufVxuXG4vKiog5oqK5pys5py655u06L+e5Luk54mM57uR5a6a5Yiw5py6566x5omA5pyJ6ICF55So5oi377yb5bey57uR5a6a5YW25LuW55So5oi35pe25ouS57ud77yM5L+d6K+B5Luk54mM5Y+q5Luj6KGo5LiA5Liq6Lqr5Lu9ICovXG5leHBvcnQgZnVuY3Rpb24gYmluZEJveExvY2FsRGlyZWN0VXNlcih1c2VySWQ6IHN0cmluZyk6IGJvb2xlYW4ge1xuICBjb25zdCBpbmZvID0gZ2xvYmFsVGhpcy5fX2JveExvY2FsRGlyZWN0O1xuICBpZiAoaW5mbyA9PT0gdW5kZWZpbmVkIHx8IHVzZXJJZCA9PT0gJycpIHJldHVybiBmYWxzZTtcbiAgaWYgKGluZm8udXNlcklkICE9PSAnJyAmJiBpbmZvLnVzZXJJZCAhPT0gdXNlcklkKSByZXR1cm4gZmFsc2U7XG4gIGluZm8udXNlcklkID0gdXNlcklkO1xuICByZXR1cm4gdHJ1ZTtcbn1cblxuLyoqIOWQr+WKqOacrOacuuebtOi/nuaVsOaNrumdoiBIVFRQIOacjeWKoe+8m+aIkOWKn+WQjuWGmeWFpSBnbG9iYWxUaGlzLl9fYm94TG9jYWxEaXJlY3Qg5L6b5L+h5oGv56uv54K56K+75Y+WICovXG5leHBvcnQgYXN5bmMgZnVuY3Rpb24gc3RhcnRCb3hMb2NhbERpcmVjdFNlcnZlcigpOiBQcm9taXNlPHZvaWQ+IHtcbiAgaWYgKGdsb2JhbFRoaXMuX19ib3hMb2NhbERpcmVjdCAhPT0gdW5kZWZpbmVkKSByZXR1cm47XG4gIGlmICh0eXBlb2YgZ2xvYmFsVGhpcy5lbGVjdHJvblBvcnQgIT09ICdudW1iZXInIHx8IHR5cGVvZiBnbG9iYWxUaGlzLmVsZWN0cm9uVG9rZW4gIT09ICdzdHJpbmcnKSByZXR1cm47XG4gIGNvbnN0IHRva2VuID0gcmFuZG9tQnl0ZXMoMzIpLnRvU3RyaW5nKCdoZXgnKTtcbiAgLy8g5py6566x5omA5pyJ6ICF5bey56Gu5a6a5pe25ZCv5Yqo5Y2z57uR5a6a77yb5bCa5pyq56Gu5a6a5pe255WZ56m677yM562J5omA5pyJ6ICF57uP54q25oCB56uv54K56aaW5qyh5Y+W5b6X5Luk54mM5pe257uR5a6aXG4gIGNvbnN0IHN0b3JlZE93bmVyID0gcmVhZExvY2FsQm94KCk/Lm93bmVyVXNlcklkID8/ICcnO1xuICBjb25zdCBpbml0aWFsVXNlcklkID0gc3RvcmVkT3duZXIgIT09ICcnICYmIHN0b3JlZE93bmVyICE9PSAnbG9jYWwtb3duZXInID8gc3RvcmVkT3duZXIgOiAnJztcbiAgbGV0IGJvdW5kUG9ydCA9IDA7XG4gIGNvbnN0IHNlcnZlciA9IGh0dHAuY3JlYXRlU2VydmVyKChyZXEsIHJlcykgPT4ge1xuICAgIHRyeSB7XG4gICAgICBoYW5kbGVSZXF1ZXN0KHJlcSwgcmVzLCAoKSA9PiBib3VuZFBvcnQpO1xuICAgIH0gY2F0Y2ggKGVycm9yKSB7XG4gICAgICBjb25zb2xlLndhcm4oJ1tib3gtbG9jYWwtZGlyZWN0XSByZXF1ZXN0IGZhaWxlZDonLCBlcnJvciBpbnN0YW5jZW9mIEVycm9yID8gZXJyb3IubWVzc2FnZSA6IFN0cmluZyhlcnJvcikpO1xuICAgICAgaWYgKCFyZXMuaGVhZGVyc1NlbnQpIHJlcy53cml0ZUhlYWQoNTAwLCB7ICdDb250ZW50LVR5cGUnOiAndGV4dC9wbGFpbjsgY2hhcnNldD11dGYtOCcgfSk7XG4gICAgICByZXMuZW5kKCdJbnRlcm5hbCBTZXJ2ZXIgRXJyb3InKTtcbiAgICB9XG4gIH0pO1xuICBhd2FpdCBuZXcgUHJvbWlzZTx2b2lkPigocmVzb2x2ZSwgcmVqZWN0KSA9PiB7XG4gICAgc2VydmVyLm9uY2UoJ2Vycm9yJywgcmVqZWN0KTtcbiAgICBzZXJ2ZXIubGlzdGVuKDAsICcxMjcuMC4wLjEnLCAoKSA9PiB7XG4gICAgICBjb25zdCBhZGRyZXNzID0gc2VydmVyLmFkZHJlc3MoKTtcbiAgICAgIGlmIChhZGRyZXNzID09PSBudWxsIHx8IHR5cGVvZiBhZGRyZXNzID09PSAnc3RyaW5nJykge1xuICAgICAgICByZWplY3QobmV3IEVycm9yKCfmnKzmnLrnm7Tov57mnI3liqHmnKrojrflj5bliLDnm5HlkKznq6/lj6MnKSk7XG4gICAgICAgIHJldHVybjtcbiAgICAgIH1cbiAgICAgIGJvdW5kUG9ydCA9IGFkZHJlc3MucG9ydDtcbiAgICAgIGdsb2JhbFRoaXMuX19ib3hMb2NhbERpcmVjdCA9IHsgcG9ydDogYm91bmRQb3J0LCB0b2tlbiwgdXNlcklkOiBpbml0aWFsVXNlcklkIH07XG4gICAgICAvLyDlj6rnm5HlkKzmnKzmnLrlm57njq/vvJt1bnJlZiDorqnmtYvor5Xov5vnqIvmiJYgRWxlY3Ryb24g6YCA5Ye65rWB56iL5LiN6KKr6L+Z5Liq6L6F5Yqp5pyN5Yqh6aKd5aSW5oyC5L2PXG4gICAgICBzZXJ2ZXIudW5yZWYoKTtcbiAgICAgIGNvbnNvbGUubG9nKGBbYm94LWxvY2FsLWRpcmVjdF0gbGlzdGVuaW5nIGh0dHA6Ly8xMjcuMC4wLjE6JHtTdHJpbmcoYm91bmRQb3J0KX1gKTtcbiAgICAgIHJlc29sdmUoKTtcbiAgICB9KTtcbiAgfSk7XG59XG4iXSwibWFwcGluZ3MiOiI7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7QUFvQkEsSUFBTSxrQ0FBa0M7Q0FDdEM7Q0FDQTtDQUNBO0NBQ0E7Q0FDQTtBQUNGO0FBRUEsSUFBTSxnREFBZ0MsSUFBSSxJQUFJO0NBQzVDO0NBQ0E7Q0FDQTtDQUNBO0NBQ0E7Q0FDQTtDQUNBO0NBQ0E7Q0FDQTtDQUNBO0NBQ0E7Q0FDQTtDQUNBO0NBQ0E7Q0FDQTtDQUNBO0NBQ0E7Q0FDQTtDQUNBO0NBQ0E7Q0FDQTtDQUNBO0NBQ0E7Q0FDQTtDQUNBO0NBQ0E7QUFDRixDQUFDO0FBRUQsSUFBTSxlQUFlO0FBQ3JCLElBQU0sYUFBYTtBQUNuQixJQUFNLGNBQWM7O0FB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