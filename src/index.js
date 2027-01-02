import { A as fail } from "./assets/Schema-AFBGdvft.js";
import { n as setTestEnv, o as fail$1, t as createWorld } from "./assets/milkio-BSOtZcOS.js";
import { n as createElectronApp } from "./assets/electron-DQoA083K.js";
import { t as useAiHarnessState } from "./assets/queue.state-yzS-JFaU.js";
import { n as startBoxLocalDirectServer } from "./assets/box-local-direct-2WqOUfBw.js";
import * as http2 from "node:http2";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { env } from "node:process";
import { dirname as dirname$1 } from "path";
import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { fileURLToPath as fileURLToPath$1 } from "url";
import net from "node:net";
//#region ../../packages/milkio/logger/transport.ts
function createLogRecordReporter(options) {
	const batchSize = options.batchSize ?? 50;
	const flushIntervalMs = options.flushIntervalMs ?? 500;
	const fetchImpl = options.fetchImpl ?? fetch;
	const MAX_QUEUE = 2e3;
	let queue = [];
	let timer = null;
	let sending = false;
	const schedule = () => {
		if (timer !== null) return;
		timer = setTimeout(() => {
			timer = null;
			flush();
		}, flushIntervalMs);
		timer.unref?.();
	};
	const flush = () => {
		if (sending || queue.length === 0) return;
		const batch = queue;
		queue = [];
		sending = true;
		const lines = [];
		for (const record of batch) try {
			lines.push(JSON.stringify(record));
		} catch {}
		if (lines.length === 0) {
			sending = false;
			return;
		}
		try {
			const body = "{\"records\":[" + lines.join(",") + "]}";
			Promise.resolve(fetchImpl(options.url, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body
			})).catch(() => {}).finally(() => {
				sending = false;
				if (queue.length >= batchSize) flush();
				else if (queue.length > 0) schedule();
			});
		} catch {
			sending = false;
		}
	};
	return (record) => {
		const merged = options.tags === void 0 ? record : {
			...record,
			tags: {
				...options.tags,
				...record.tags
			}
		};
		queue.push(merged);
		if (queue.length > MAX_QUEUE) queue.splice(0, queue.length - MAX_QUEUE);
		if (queue.length >= batchSize) flush();
		else schedule();
	};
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
			module: () => import("./assets/index.action-QfJjQqWl.js")
		},
		"/window/close.action.ts": {
			type: "action",
			types: void 0,
			module: () => import("./assets/close.action-CSZosjmc.js")
		},
		"/window/get-state.action.ts": {
			type: "action",
			types: void 0,
			module: () => import("./assets/get-state.action-DPBAXpN9.js")
		},
		"/window/maximize.action.ts": {
			type: "action",
			types: void 0,
			module: () => import("./assets/maximize.action-B3D-tf1B.js")
		},
		"/window/minimize.action.ts": {
			type: "action",
			types: void 0,
			module: () => import("./assets/minimize.action-1pVvfKWj.js")
		},
		"/window/show.action.ts": {
			type: "action",
			types: void 0,
			module: () => import("./assets/show.action-CmllHlvO.js")
		},
		"/wallpaper/cancel.action.ts": {
			type: "action",
			types: void 0,
			module: () => import("./assets/cancel.action-BYBUlHHJ.js")
		},
		"/wallpaper/set.action.ts": {
			type: "action",
			types: void 0,
			module: () => import("./assets/set.action-DtUAnmb3.js")
		},
		"/local-file/delete-file.action.ts": {
			type: "action",
			types: void 0,
			module: () => import("./assets/delete-file.action-BjhZKS43.js")
		},
		"/local-file/exists.action.ts": {
			type: "action",
			types: void 0,
			module: () => import("./assets/exists.action-DGGnrm5E.js")
		},
		"/local-file/list-directory.action.ts": {
			type: "action",
			types: void 0,
			module: () => import("./assets/list-directory.action-DwwLQzHB.js")
		},
		"/local-file/pick-directory.action.ts": {
			type: "action",
			types: void 0,
			module: () => import("./assets/pick-directory.action-BnPTEnaO.js")
		},
		"/local-file/read-binary.action.ts": {
			type: "action",
			types: void 0,
			module: () => import("./assets/read-binary.action-BiQ7yfYK.js")
		},
		"/local-file/read-file.action.ts": {
			type: "action",
			types: void 0,
			module: () => import("./assets/read-file.action-Ci-FYoy_.js")
		},
		"/local-file/write-file.action.ts": {
			type: "action",
			types: void 0,
			module: () => import("./assets/write-file.action-CEqJrClY.js")
		},
		"/launcher/restart.action.ts": {
			type: "action",
			types: void 0,
			module: () => import("./assets/restart.action-D8l_08Vp.js")
		},
		"/extension-background/run.action.ts": {
			type: "action",
			types: void 0,
			module: () => import("./assets/run.action-BxOWdcrs.js")
		},
		"/extension/browse.action.ts": {
			type: "action",
			types: void 0,
			module: () => import("./assets/browse.action-CbeYaKLt.js")
		},
		"/extension/create.action.ts": {
			type: "action",
			types: void 0,
			module: () => import("./assets/create.action-C_tzAWie.js")
		},
		"/extension/open-directory.action.ts": {
			type: "action",
			types: void 0,
			module: () => import("./assets/open-directory.action-Gm2Kx_Ip.js")
		},
		"/extension/refresh.action.ts": {
			type: "action",
			types: void 0,
			module: () => import("./assets/refresh.action-CRbK414w.js")
		},
		"/extension/set-background-enabled.action.ts": {
			type: "action",
			types: void 0,
			module: () => import("./assets/set-background-enabled.action-ivf13dou.js")
		},
		"/extension/set-disabled.action.ts": {
			type: "action",
			types: void 0,
			module: () => import("./assets/set-disabled.action-C8Hhwa9n.js")
		},
		"/desktop-setting/get.action.ts": {
			type: "action",
			types: void 0,
			module: () => import("./assets/get.action-CMgd_OOV.js")
		},
		"/desktop-setting/set-launch-at-startup.action.ts": {
			type: "action",
			types: void 0,
			module: () => import("./assets/set-launch-at-startup.action-C9o1UQNI.js")
		},
		"/desktop-setting/set-run-in-background.action.ts": {
			type: "action",
			types: void 0,
			module: () => import("./assets/set-run-in-background.action-DFl6kU4w.js")
		},
		"/box/host/create.action.ts": {
			type: "action",
			types: void 0,
			module: () => import("./assets/create.action-DLbuI61e.js")
		},
		"/box/host/delete.action.ts": {
			type: "action",
			types: void 0,
			module: () => import("./assets/delete.action-D2Uc-YDa.js")
		},
		"/box/host/device.action.ts": {
			type: "action",
			types: void 0,
			module: () => import("./assets/device.action-DLzyWOx8.js")
		},
		"/box/host/read-local.action.ts": {
			type: "action",
			types: void 0,
			module: () => import("./assets/read-local.action-KHk3CuGT.js")
		},
		"/box/host/status.action.ts": {
			type: "action",
			types: void 0,
			module: () => import("./assets/status.action-CVI30pWN.js")
		},
		"/box/host/workspace/errors.action.ts": {
			type: "action",
			types: void 0,
			module: () => import("./assets/errors.action-CGlqe6ur.js")
		},
		"/box/host/workspace/list.action.ts": {
			type: "action",
			types: void 0,
			module: () => import("./assets/list.action-BsayOsEa.js")
		},
		"/box/host/triggers/read.action.ts": {
			type: "action",
			types: void 0,
			module: () => import("./assets/read.action-Dq-WR5Ur.js")
		},
		"/box/host/triggers/status.action.ts": {
			type: "action",
			types: void 0,
			module: () => import("./assets/status.action-CxJc8IS2.js")
		},
		"/box/host/triggers/write.action.ts": {
			type: "action",
			types: void 0,
			module: () => import("./assets/write.action-BFeep-oA.js")
		},
		"/box/host/skills/list.action.ts": {
			type: "action",
			types: void 0,
			module: () => import("./assets/list.action-DHYsrlti.js")
		},
		"/box/host/signal/deliver.action.ts": {
			type: "action",
			types: void 0,
			module: () => import("./assets/deliver.action-B2I7DpnP.js")
		},
		"/box/host/signal/pull.action.ts": {
			type: "action",
			types: void 0,
			module: () => import("./assets/pull.action-D5WBevBO.js")
		},
		"/box/host/signal/push.action.ts": {
			type: "action",
			types: void 0,
			module: () => import("./assets/push.action-yaidbCPl.js")
		},
		"/box/host/signal/take.action.ts": {
			type: "action",
			types: void 0,
			module: () => import("./assets/take.action-GvcYI-86.js")
		},
		"/box/host/settings/read.action.ts": {
			type: "action",
			types: void 0,
			module: () => import("./assets/read.action-P-S-k4CN.js")
		},
		"/box/host/settings/write.action.ts": {
			type: "action",
			types: void 0,
			module: () => import("./assets/write.action-szbaY5zc.js")
		},
		"/box/host/sessions/ack.action.ts": {
			type: "action",
			types: void 0,
			module: () => import("./assets/ack.action-BG0lVueF.js")
		},
		"/box/host/sessions/list.action.ts": {
			type: "action",
			types: void 0,
			module: () => import("./assets/list.action-DREagu4r.js")
		},
		"/box/host/sessions/messages.action.ts": {
			type: "action",
			types: void 0,
			module: () => import("./assets/messages.action-DcrHjopZ.js")
		},
		"/box/host/sessions/records.action.ts": {
			type: "action",
			types: void 0,
			module: () => import("./assets/records.action-ChM_SDyK.js")
		},
		"/box/host/runtime-config/read.action.ts": {
			type: "action",
			types: void 0,
			module: () => import("./assets/read.action-CeukDFQH.js")
		},
		"/box/host/runtime-config/write.action.ts": {
			type: "action",
			types: void 0,
			module: () => import("./assets/write.action-DJGx7di7.js")
		},
		"/box/host/plugins/read.action.ts": {
			type: "action",
			types: void 0,
			module: () => import("./assets/read.action-BlaAXbVs.js")
		},
		"/box/host/plugins/write.action.ts": {
			type: "action",
			types: void 0,
			module: () => import("./assets/write.action-9rv78iaB.js")
		},
		"/box/host/model-config/discover.action.ts": {
			type: "action",
			types: void 0,
			module: () => import("./assets/discover.action-BhoPwcio.js")
		},
		"/box/host/model-config/read.action.ts": {
			type: "action",
			types: void 0,
			module: () => import("./assets/read.action-DXJ0J4us.js")
		},
		"/box/host/model-config/write.action.ts": {
			type: "action",
			types: void 0,
			module: () => import("./assets/write.action-BN1lAyx_.js")
		},
		"/box/host/memes/read-image.action.ts": {
			type: "action",
			types: void 0,
			module: () => import("./assets/read-image.action-CWG_cPuX.js")
		},
		"/box/host/memes/read.action.ts": {
			type: "action",
			types: void 0,
			module: () => import("./assets/read.action-PYBFmK5Z.js")
		},
		"/box/host/memes/upload.action.ts": {
			type: "action",
			types: void 0,
			module: () => import("./assets/upload.action-Ds4iKyaM.js")
		},
		"/box/host/memes/write.action.ts": {
			type: "action",
			types: void 0,
			module: () => import("./assets/write.action-8shvEVIi.js")
		},
		"/box/host/events/pull.action.ts": {
			type: "action",
			types: void 0,
			module: () => import("./assets/pull.action-Dw4XviCn.js")
		},
		"/box/host/connectors/read.action.ts": {
			type: "action",
			types: void 0,
			module: () => import("./assets/read.action-DENVn9Ag.js")
		},
		"/box/host/connectors/status.action.ts": {
			type: "action",
			types: void 0,
			module: () => import("./assets/status.action-8ZdZI5sP.js")
		},
		"/box/host/connectors/write.action.ts": {
			type: "action",
			types: void 0,
			module: () => import("./assets/write.action-C0fKkfHE.js")
		},
		"/box/host/connectors/wechat/qrcode.action.ts": {
			type: "action",
			types: void 0,
			module: () => import("./assets/qrcode.action-BDWiOXdT.js")
		},
		"/box/host/chat/abort.action.ts": {
			type: "action",
			types: void 0,
			module: () => import("./assets/abort.action-BNM_t_11.js")
		},
		"/box/host/chat/answer-question.action.ts": {
			type: "action",
			types: void 0,
			module: () => import("./assets/answer-question.action-HjGHJdJN.js")
		},
		"/box/host/chat/history.action.ts": {
			type: "action",
			types: void 0,
			module: () => import("./assets/history.action-QAocpveP.js")
		},
		"/box/host/chat/queue.action.ts": {
			type: "action",
			types: void 0,
			module: () => import("./assets/queue.action-7uAU93_l.js")
		},
		"/box/host/chat/send.action.ts": {
			type: "action",
			types: void 0,
			module: () => import("./assets/send.action-Boh7g5k_.js")
		},
		"/box/host/chat/slash-list.action.ts": {
			type: "action",
			types: void 0,
			module: () => import("./assets/slash-list.action-C0wiOtU1.js")
		},
		"/box/host/attachments/fetch-remote.action.ts": {
			type: "action",
			types: void 0,
			module: () => import("./assets/fetch-remote.action-CuaGUCjb.js")
		},
		"/box/host/attachments/read-image.action.ts": {
			type: "action",
			types: void 0,
			module: () => import("./assets/read-image.action-CLIUk6KF.js")
		},
		"/background-work/report-active.action.ts": {
			type: "action",
			types: void 0,
			module: () => import("./assets/report-active.action-pCC2gViv.js")
		},
		"/ai-harness/respond.action.ts": {
			type: "action",
			types: void 0,
			module: () => import("./assets/respond.action-6WK1wyiP.js")
		},
		"/ai-harness/watch.stream.ts": {
			type: "stream",
			types: void 0,
			module: () => import("./assets/watch.stream-B7C0vbjA.js")
		}
	},
	rawSchema: {
		rawPaths: /* @__PURE__ */ new Set([
			"/*",
			"/extensions/*",
			"/box/host/attachments/*"
		]),
		routes: {
			"/*": {
				type: "raw",
				module: () => import("./assets/_..._.raw-D71zTPk4.js")
			},
			"/extensions/*": {
				type: "raw",
				module: () => import("./assets/_..._.raw-CPGaOlNQ.js")
			},
			"/box/host/attachments/*": {
				type: "raw",
				module: () => import("./assets/_..._.raw-H9f55Eha.js")
			}
		}
	},
	handlerSchema: { loadHandlers: (world) => [] }
};
//#endregion
//#region app/bootstrap/electron-token/index.ts
/** 端点路径（action / stream）始终要求 token；它们全部带这些后缀（含彩蛋别名） */
function isMilkioEndpointPath(path) {
	return path.endsWith(".action.ts") || path.endsWith(".stream.ts") || path.endsWith(".php") || path.endsWith(".aspx");
}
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
		const pathString = String(event.http.path.string);
		if ((method === "GET" || method === "HEAD") && isLocalElectronHost(event.http.request.headers.get("Host"))) {
			if (pathString.startsWith("/extensions/")) return;
			if (!isMilkioEndpointPath(pathString)) return;
		}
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
globalThis.appRootPath = dirname$1(fileURLToPath$1(import.meta.url));
{
	const electronApp = globalThis.electron?.app;
	const resourcesPath = process.resourcesPath;
	globalThis.appPublicPath = electronApp?.isPackaged === true && typeof resourcesPath === "string" && resourcesPath !== "" ? resourcesPath : globalThis.appRootPath;
}
async function create(options) {
	await createElectronApp();
	setTestEnv(globalThis.milkioTestEnv);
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
//#region server.ts
globalThis.appRootPath = dirname(fileURLToPath(import.meta.url));
{
	const electronApp = globalThis.electron?.app;
	const resourcesPath = process.resourcesPath;
	globalThis.appPublicPath = electronApp?.isPackaged === true && typeof resourcesPath === "string" && resourcesPath !== "" ? resourcesPath : globalThis.appRootPath;
}
async function bootstrap() {
	const envMode = env.VITE_MODE;
	if (!envMode) throw new Error("VITE_MODE 未设置：必须显式指定运行模式（test / prod-* 等）");
	const world = await create({
		port: globalThis.electronPort ?? 9006,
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
		} : void 0,
		onLoggerRecord: env.COOKBOOK_BASE_URL ? createLogRecordReporter({
			url: env.COOKBOOK_BASE_URL + "/observer-api/logs/ingest",
			tags: { project: env.COOKBOOK_PROJECT ?? "" }
		}) : void 0
	});
	if (globalThis.__electronSingleInstanceLost) {
		console.log("[local-server] single instance lost, skip listening");
		return;
	}
	const tls = globalThis.localTls;
	if (!tls) throw new Error("local tls material is not prepared");
	const adapter = createNodeAdapter((options) => world.listener.fetch(options), {
		env,
		envMode,
		rawResponse: true,
		bodyLimit: world.listener.bodyLimit
	});
	const server = http2.createSecureServer({
		key: tls.key,
		cert: tls.cert,
		allowHTTP1: true
	});
	server.on("request", (req, res) => {
		if (req.httpVersionMajor >= 2) {
			const method = req.method;
			const url = req.url;
			const originalHeaders = req.headers;
			const normalizedHeaders = {};
			for (const key of Object.keys(originalHeaders)) {
				if (key.startsWith(":")) continue;
				normalizedHeaders[key] = originalHeaders[key];
			}
			const authority = originalHeaders[":authority"];
			if (typeof authority === "string" && normalizedHeaders.host === void 0) normalizedHeaders.host = authority;
			Object.defineProperty(req, "headers", {
				value: normalizedHeaders,
				configurable: true,
				writable: true
			});
			Object.defineProperty(req, "method", {
				value: method,
				configurable: true,
				writable: true
			});
			Object.defineProperty(req, "url", {
				value: url,
				configurable: true,
				writable: true
			});
		}
		req.encrypted = true;
		adapter.handle(req, res);
	});
	server.on("error", (error) => {
		const port = world.listener.port;
		console.error(`[local-server] failed to listen on 127.0.0.1:${port}:`, error);
		const electron = globalThis.electron;
		const message = error.code === "EADDRINUSE" ? `本地服务端口 ${port} 已被其他程序占用，兔箱无法启动。请关闭占用该端口的程序后重试。` : `本地服务启动失败（端口 ${port}）：${error.message}`;
		try {
			electron?.dialog.showErrorBox("兔箱启动失败", message);
		} catch {}
		electron?.app.exit(1);
	});
	let markLocalServerReady;
	globalThis.__localServerReady = new Promise((resolve) => {
		markLocalServerReady = resolve;
	});
	server.listen(world.listener.port, "127.0.0.1", () => {
		console.log(`[local-server] listening https://localhost:${world.listener.port} (HTTP/2)`);
		startBoxLocalDirectServer().catch((error) => {
			console.error("[box-local-direct] failed to start:", error);
		}).finally(() => markLocalServerReady());
	});
}
bootstrap();
//#endregion
export {};

//# sourceMappingURL=data:application/json;charset=utf-8;base64,eyJ2ZXJzaW9uIjozLCJmaWxlIjoiaW5kZXguanMiLCJuYW1lcyI6W10sInNvdXJjZXMiOlsiLi4vLi4vLi4vcGFja2FnZXMvbWlsa2lvL2xvZ2dlci90cmFuc3BvcnQudHMiLCIuLi8uLi8uLi9wYWNrYWdlcy9taWxraW8tbm9kZS1hZGFwdGVyL2Rpc2Nvbm5lY3QudHMiLCIuLi8uLi8uLi9wYWNrYWdlcy9taWxraW8tbm9kZS1hZGFwdGVyL3JlcXVlc3QudHMiLCIuLi8uLi8uLi9wYWNrYWdlcy9taWxraW8tbm9kZS1hZGFwdGVyL2luZGV4LnRzIiwiLi4vLm1pbGtpby9jb25maWctc2NoZW1hLnRzIiwiLi4vLm1pbGtpby9nZW5lcmF0ZWQvcm91dGVzL21vZHVsZXNfX2luZGV4VGFjdGlvbi8ySmJheWJSdUpqYmRzVWM0TGhrOGpRNDZrU24tZWRyWUQ1WEU4Ykt4dU5jL3NjaGVtYS50cyIsIi4uLy5taWxraW8vZ2VuZXJhdGVkL3JvdXRlcy9tb2R1bGVzX193aW5kb3dfX2Nsb3NlVGFjdGlvbi9WYzJtX2hsQWYwOTMxY3VsRFowcWIydEVlRndoMmNrbGVNYUUtREJfTG5rL3NjaGVtYS50cyIsIi4uLy5taWxraW8vZ2VuZXJhdGVkL3JvdXRlcy9tb2R1bGVzX193aW5kb3dfX2dldF9zdGF0ZVRhY3Rpb24vbGZtYUR3YjBjSjNVaW5UcFZRMjNoUGpXd0IwcnhsQnQ0ZjE2RnNzWGRKby9zY2hlbWEudHMiLCIuLi8ubWlsa2lvL2dlbmVyYXRlZC9yb3V0ZXMvbW9kdWxlc19fd2luZG93X19tYXhpbWl6ZVRhY3Rpb24vdW5uVDJWNG90MzlDcElITEJNbTRITmNlU19va0ZueXZJbkZmRWVETUp0Yy9zY2hlbWEudHMiLCIuLi8ubWlsa2lvL2dlbmVyYXRlZC9yb3V0ZXMvbW9kdWxlc19fd2luZG93X19taW5pbWl6ZVRhY3Rpb24vZGRjSUFJRXVBeUhIcDVMTUpqdkk2cDA0OXFIREFmMEVJNUh6dEp6LTRsby9zY2hlbWEudHMiLCIuLi8ubWlsa2lvL2dlbmVyYXRlZC9yb3V0ZXMvbW9kdWxlc19fd2luZG93X19zaG93VGFjdGlvbi9abFV5V1F3VGRUbTBJcGl2Yy15ZURCTlFTY2s2WXZoR21rNlEwakozYXljL3NjaGVtYS50cyIsIi4uLy5taWxraW8vZ2VuZXJhdGVkL3JvdXRlcy9tb2R1bGVzX193YWxscGFwZXJfX2NhbmNlbFRhY3Rpb24vXzhON2VNY2tFSThtdHo4cFp0RklyWmpDWDhKRFZtOS1FWXI4a0RnMnhWZy9zY2hlbWEudHMiLCIuLi8ubWlsa2lvL2dlbmVyYXRlZC9yb3V0ZXMvbW9kdWxlc19fd2FsbHBhcGVyX19zZXRUYWN0aW9uL2NZUjYzTEpxYWVXYnUtM0QxNm90aFZueC1kdi1VRU9NV0k5ZG5EUE1FaEEvc2NoZW1hLnRzIiwiLi4vLm1pbGtpby9nZW5lcmF0ZWQvcm91dGVzL21vZHVsZXNfX2xvY2FsX2ZpbGVfX2RlbGV0ZV9maWxlVGFjdGlvbi9EeXAwY3BDc1dZdHF2VnI5Mmw4NVNTbm12eUdDVURwa3ZTYWh5N19FRGdZL3NjaGVtYS50cyIsIi4uLy5taWxraW8vZ2VuZXJhdGVkL3JvdXRlcy9tb2R1bGVzX19sb2NhbF9maWxlX19leGlzdHNUYWN0aW9uLzhUd09VYnhUYXJTLS12M0JFaGFjZE9NRXkwLUdCRkZ1M2VESWg4aG5ka2svc2NoZW1hLnRzIiwiLi4vLm1pbGtpby9nZW5lcmF0ZWQvcm91dGVzL21vZHVsZXNfX2xvY2FsX2ZpbGVfX2xpc3RfZGlyZWN0b3J5VGFjdGlvbi9oMUlJNzdyVWVPOGcyNUpUS0NwZ1V6N0FsM1lBLVhpUnlWLXduRzJpZzY4L3NjaGVtYS50cyIsIi4uLy5taWxraW8vZ2VuZXJhdGVkL3JvdXRlcy9tb2R1bGVzX19sb2NhbF9maWxlX19waWNrX2RpcmVjdG9yeVRhY3Rpb24vemMtT3FfZE5aQU1YamlXeG9Ybm0tZVRaYlJxNUgyYTUwOExCaTMxUVN1MC9zY2hlbWEudHMiLCIuLi8ubWlsa2lvL2dlbmVyYXRlZC9yb3V0ZXMvbW9kdWxlc19fbG9jYWxfZmlsZV9fcmVhZF9iaW5hcnlUYWN0aW9uL1BfVUtiN3pyQW93WHVPU3RfTzBwajhDbDc2WFh4OHJ6ZkxfMmdzZGM0ek0vc2NoZW1hLnRzIiwiLi4vLm1pbGtpby9nZW5lcmF0ZWQvcm91dGVzL21vZHVsZXNfX2xvY2FsX2ZpbGVfX3JlYWRfZmlsZVRhY3Rpb24vbnNFalFlZHhVbmpDaHNRY0ZyOFFpakUwYzg1Z3g1QWVVUDZOekxnNUpkdy9zY2hlbWEudHMiLCIuLi8ubWlsa2lvL2dlbmVyYXRlZC9yb3V0ZXMvbW9kdWxlc19fbG9jYWxfZmlsZV9fd3JpdGVfZmlsZVRhY3Rpb24vMWxXRy1Rci1Pd3UtaHVaSFQ0bXl2RjlBdVk5MmZDQ0ZnckdVb1NqMDJXOC9zY2hlbWEudHMiLCIuLi8ubWlsa2lvL2dlbmVyYXRlZC9yb3V0ZXMvbW9kdWxlc19fbGF1bmNoZXJfX3Jlc3RhcnRUYWN0aW9uLzdqb1pSZVJ2WVFYYVZoTlg5Z0oweUpwQ0p2bHJwbURPX3JEQ1FEeTVyZjQvc2NoZW1hLnRzIiwiLi4vLm1pbGtpby9nZW5lcmF0ZWQvcm91dGVzL21vZHVsZXNfX2V4dGVuc2lvbl9iYWNrZ3JvdW5kX19ydW5UYWN0aW9uL2FUeWoweWtXbGR2RTV2OWw5VGJyZENIbTBQUmpYaE5RU1VyOFFzWTEtUk0vc2NoZW1hLnRzIiwiLi4vLm1pbGtpby9nZW5lcmF0ZWQvcm91dGVzL21vZHVsZXNfX2V4dGVuc2lvbl9fYnJvd3NlVGFjdGlvbi91aEpodzh5YzBjRkJBZGJGS3lzQjFhOU1OWnpTbmxCRW84Z3Q4X0JYem9RL3NjaGVtYS50cyIsIi4uLy5taWxraW8vZ2VuZXJhdGVkL3JvdXRlcy9tb2R1bGVzX19leHRlbnNpb25fX2NyZWF0ZVRhY3Rpb24vVjl6QzdjQVA3U3lLaDNneDlTSDZzek0tRkFqSXF1UHdsZXFUbUZtV20wNC9zY2hlbWEudHMiLCIuLi8ubWlsa2lvL2dlbmVyYXRlZC9yb3V0ZXMvbW9kdWxlc19fZXh0ZW5zaW9uX19vcGVuX2RpcmVjdG9yeVRhY3Rpb24vQ3JvbloteUpPRGhKX3lHU21oME5KSjRCU1owZ2dRWDRZTVpwQVNUYUJIdy9zY2hlbWEudHMiLCIuLi8ubWlsa2lvL2dlbmVyYXRlZC9yb3V0ZXMvbW9kdWxlc19fZXh0ZW5zaW9uX19yZWZyZXNoVGFjdGlvbi9zZG5SaWV5cm54WjNlU0dWOWRIUUdxbTdkNGRaRGNWdE5IdEI2MkpZSk5ZL3NjaGVtYS50cyIsIi4uLy5taWxraW8vZ2VuZXJhdGVkL3JvdXRlcy9tb2R1bGVzX19leHRlbnNpb25fX3NldF9iYWNrZ3JvdW5kX2VuYWJsZWRUYWN0aW9uL2ZWQWhjeGd6bGYzZFBSVVZ1ZGpaT1ptQ3dLeFlyb3Q3NG8tSUlQcVAyNlkvc2NoZW1hLnRzIiwiLi4vLm1pbGtpby9nZW5lcmF0ZWQvcm91dGVzL21vZHVsZXNfX2V4dGVuc2lvbl9fc2V0X2Rpc2FibGVkVGFjdGlvbi9XSUdvYkowVC0tSXJjamY0RWVzckZEb3FsYjVaNl9kR2R0eTNsQ2txckhBL3NjaGVtYS50cyIsIi4uLy5taWxraW8vZ2VuZXJhdGVkL3JvdXRlcy9tb2R1bGVzX19kZXNrdG9wX3NldHRpbmdfX2dldFRhY3Rpb24vTXE0SmFMVlY1M1g0U3AtUmhzODN6Y1JlX1RwZVFnYWlwYTgzbFg2UHdpOC9zY2hlbWEudHMiLCIuLi8ubWlsa2lvL2dlbmVyYXRlZC9yb3V0ZXMvbW9kdWxlc19fZGVza3RvcF9zZXR0aW5nX19zZXRfbGF1bmNoX2F0X3N0YXJ0dXBUYWN0aW9uL2k2ZENoU2NJS2RrbU9zQmZpVWFsYnVqZUt5aGJORFV3TEhBUjZGNHpJQ2cvc2NoZW1hLnRzIiwiLi4vLm1pbGtpby9nZW5lcmF0ZWQvcm91dGVzL21vZHVsZXNfX2Rlc2t0b3Bfc2V0dGluZ19fc2V0X3J1bl9pbl9iYWNrZ3JvdW5kVGFjdGlvbi9HSEVZTEs0bHI1SUxEYmtlSEVnMXdsZm00M0tEM252eGQ2ckpmY2NmNVhVL3NjaGVtYS50cyIsIi4uLy5taWxraW8vZ2VuZXJhdGVkL3JvdXRlcy9tb2R1bGVzX19ib3hfX2hvc3RfX2NyZWF0ZVRhY3Rpb24vNWhscnFBS1lpLWZCaDFLc2RJc29oMDA3X1lQUVowS3B6LUM3R2NEMXEtYy9zY2hlbWEudHMiLCIuLi8ubWlsa2lvL2dlbmVyYXRlZC9yb3V0ZXMvbW9kdWxlc19fYm94X19ob3N0X19kZWxldGVUYWN0aW9uL2ZKdjcwbTVndVptRzhEZ3U2RVJ6eExzMjF5QTFWS1FHaTVzdnc5VEg1UlUvc2NoZW1hLnRzIiwiLi4vLm1pbGtpby9nZW5lcmF0ZWQvcm91dGVzL21vZHVsZXNfX2JveF9faG9zdF9fZGV2aWNlVGFjdGlvbi9NOTZ2dUROclMwbDM1NWkyd2M5Q0tjMWVJWEFSemVrY0p2UW1KeWxXQWxNL3NjaGVtYS50cyIsIi4uLy5taWxraW8vZ2VuZXJhdGVkL3JvdXRlcy9tb2R1bGVzX19ib3hfX2hvc3RfX3JlYWRfbG9jYWxUYWN0aW9uL3VqMGtkUUJ2RDdqNUlSVS1QY291T2VFd0N3RG83MUc4U2x5eENCWUZ1cEEvc2NoZW1hLnRzIiwiLi4vLm1pbGtpby9nZW5lcmF0ZWQvcm91dGVzL21vZHVsZXNfX2JveF9faG9zdF9fc3RhdHVzVGFjdGlvbi9wamF4eERUOWQzSnRFVnRjVlVhdmhLNlJZQ1RpVkV2QUlFM2d1QkR2dDk0L3NjaGVtYS50cyIsIi4uLy5taWxraW8vZ2VuZXJhdGVkL3JvdXRlcy9tb2R1bGVzX19ib3hfX2hvc3RfX3dvcmtzcGFjZV9fZXJyb3JzVGFjdGlvbi9saDd3SVVscTlNRXNpczdZd3I5R2UzSmN4UnYyQWM1SXdaR3Z5VE9tRGlVL3NjaGVtYS50cyIsIi4uLy5taWxraW8vZ2VuZXJhdGVkL3JvdXRlcy9tb2R1bGVzX19ib3hfX2hvc3RfX3dvcmtzcGFjZV9fbGlzdFRhY3Rpb24vaGdqTnFNdDRNSHJiTHRGd2Y1TkZxVlpQRUx5YjIxSmktZWs5R0lHbkRvUS9zY2hlbWEudHMiLCIuLi8ubWlsa2lvL2dlbmVyYXRlZC9yb3V0ZXMvbW9kdWxlc19fYm94X19ob3N0X190cmlnZ2Vyc19fcmVhZFRhY3Rpb24vSmRVQUxRLVY4QUU2ZHJCeHBublJjWnZNWTB4YUV0UE45N1NqOWN3Z0FuOC9zY2hlbWEudHMiLCIuLi8ubWlsa2lvL2dlbmVyYXRlZC9yb3V0ZXMvbW9kdWxlc19fYm94X19ob3N0X190cmlnZ2Vyc19fc3RhdHVzVGFjdGlvbi9RVGVtZnUweGUwZ2xXSkdwNy11Y0pfaUNOdEVzWFpoNDlySHh3YWp3WlFRL3NjaGVtYS50cyIsIi4uLy5taWxraW8vZ2VuZXJhdGVkL3JvdXRlcy9tb2R1bGVzX19ib3hfX2hvc3RfX3RyaWdnZXJzX193cml0ZVRhY3Rpb24vZFI4aFVvZnNvRGh4OGdQaTF0dEVwTlBaSXdDWFZlLTFwRFFLcWJXRkVzQS9zY2hlbWEudHMiLCIuLi8ubWlsa2lvL2dlbmVyYXRlZC9yb3V0ZXMvbW9kdWxlc19fYm94X19ob3N0X19za2lsbHNfX2xpc3RUYWN0aW9uL1hFcExzdVZjSUlHLTQzRlA4VngxQ3k3dXhFdzJJeXRtcE1FWkttUkxpLUkvc2NoZW1hLnRzIiwiLi4vLm1pbGtpby9nZW5lcmF0ZWQvcm91dGVzL21vZHVsZXNfX2JveF9faG9zdF9fc2lnbmFsX19kZWxpdmVyVGFjdGlvbi9UbnkwUWRuX3VWS3dRdWg1ZzRYOGY2dEd1U1Q5dzV4UUJRbm0zb25pbHIwL3NjaGVtYS50cyIsIi4uLy5taWxraW8vZ2VuZXJhdGVkL3JvdXRlcy9tb2R1bGVzX19ib3hfX2hvc3RfX3NpZ25hbF9fcHVsbFRhY3Rpb24vS1F5d0xUYndfZmRkcEkxMDJhdTBWUEJTbFIzV29Eb3RHQWwzVGI3emkyby9zY2hlbWEudHMiLCIuLi8ubWlsa2lvL2dlbmVyYXRlZC9yb3V0ZXMvbW9kdWxlc19fYm94X19ob3N0X19zaWduYWxfX3B1c2hUYWN0aW9uLzQ4d3hUbU01T2x2LWZ4MC1mY2xmM1Vnek00ZEdWcTFTS3JIVUJ5SzVva00vc2NoZW1hLnRzIiwiLi4vLm1pbGtpby9nZW5lcmF0ZWQvcm91dGVzL21vZHVsZXNfX2JveF9faG9zdF9fc2lnbmFsX190YWtlVGFjdGlvbi95aUh4cHFQQW05Q05BMGtIWUpCU1g2bEk0ZFpXNk94dVZ5VHdUVXNsU2ZNL3NjaGVtYS50cyIsIi4uLy5taWxraW8vZ2VuZXJhdGVkL3JvdXRlcy9tb2R1bGVzX19ib3hfX2hvc3RfX3NldHRpbmdzX19yZWFkVGFjdGlvbi9aUGdkVUlrR3g3bXlILUR1OERsRWkzeWt2U0hEZDllbmpvbDhLakwtYzc4L3NjaGVtYS50cyIsIi4uLy5taWxraW8vZ2VuZXJhdGVkL3JvdXRlcy9tb2R1bGVzX19ib3hfX2hvc3RfX3NldHRpbmdzX193cml0ZVRhY3Rpb24vejRYWGxxYXB5MlNZTWIzS2hmTEpwZXoyak5PMVdnbUJFSC1WZmdLdVoxYy9zY2hlbWEudHMiLCIuLi8ubWlsa2lvL2dlbmVyYXRlZC9yb3V0ZXMvbW9kdWxlc19fYm94X19ob3N0X19zZXNzaW9uc19fYWNrVGFjdGlvbi9jRFI1NXlzUm1Sb3Q5czhaRklWdUdSTUw2V1lpbTE5bTBkNFNJVlRFaXJjL3NjaGVtYS50cyIsIi4uLy5taWxraW8vZ2VuZXJhdGVkL3JvdXRlcy9tb2R1bGVzX19ib3hfX2hvc3RfX3Nlc3Npb25zX19saXN0VGFjdGlvbi9NVWotclhZMEJybF9Qb3dqX3ZPN2Z5Q2c2MGF5OHFzV2NhdENRdE1KcE9FL3NjaGVtYS50cyIsIi4uLy5taWxraW8vZ2VuZXJhdGVkL3JvdXRlcy9tb2R1bGVzX19ib3hfX2hvc3RfX3Nlc3Npb25zX19tZXNzYWdlc1RhY3Rpb24vcjd5RTFWTDZuOGFIamwwSG5INW9yUnQ1Q29YdXFEQXIzRy1FYVFSR19yMC9zY2hlbWEudHMiLCIuLi8ubWlsa2lvL2dlbmVyYXRlZC9yb3V0ZXMvbW9kdWxlc19fYm94X19ob3N0X19zZXNzaW9uc19fcmVjb3Jkc1RhY3Rpb24vOVU2NGM3U2tCSmthTUktQms1TTBSa1hyNkFxTVl3aXZuS2ZTZWcxSXU1NC9zY2hlbWEudHMiLCIuLi8ubWlsa2lvL2dlbmVyYXRlZC9yb3V0ZXMvbW9kdWxlc19fYm94X19ob3N0X19ydW50aW1lX2NvbmZpZ19fcmVhZFRhY3Rpb24vVVQ1Rk0zVzVYNmNseENXbTk1VHFRWFpZMFp1bnIxcEYwSWltUC16dW14dy9zY2hlbWEudHMiLCIuLi8ubWlsa2lvL2dlbmVyYXRlZC9yb3V0ZXMvbW9kdWxlc19fYm94X19ob3N0X19ydW50aW1lX2NvbmZpZ19fd3JpdGVUYWN0aW9uL1ZobE1NOWdtcmhDZURNWmYxaXN4WXRYTnhtRnloU0Uyb0M5amR2RnpnMmMvc2NoZW1hLnRzIiwiLi4vLm1pbGtpby9nZW5lcmF0ZWQvcm91dGVzL21vZHVsZXNfX2JveF9faG9zdF9fcGx1Z2luc19fcmVhZFRhY3Rpb24vMTV5NmJhQU9SQ2ttd3dCWFVQcDlidUZUZ1pobW5rdDVxUU9FRmc0dWZzVS9zY2hlbWEudHMiLCIuLi8ubWlsa2lvL2dlbmVyYXRlZC9yb3V0ZXMvbW9kdWxlc19fYm94X19ob3N0X19wbHVnaW5zX193cml0ZVRhY3Rpb24veDRQLWVxaTV2bGpod3hZV2V6V2ozS0lyUjNoYkkwckJzOTBWTFNlVGlJby9zY2hlbWEudHMiLCIuLi8ubWlsa2lvL2dlbmVyYXRlZC9yb3V0ZXMvbW9kdWxlc19fYm94X19ob3N0X19tb2RlbF9jb25maWdfX2Rpc2NvdmVyVGFjdGlvbi9XWk1FM2EzTXZ0SV9NUDQ3ODc2emhBZG5Fejk4dWk3aERqM0VuU2JPR29JL3NjaGVtYS50cyIsIi4uLy5taWxraW8vZ2VuZXJhdGVkL3JvdXRlcy9tb2R1bGVzX19ib3hfX2hvc3RfX21vZGVsX2NvbmZpZ19fcmVhZFRhY3Rpb24vN1lBX296Qm5zVUplaHBQN3VpeVdNOXdQSTVNTGVIelUwVEM5THhWNmJySS9zY2hlbWEudHMiLCIuLi8ubWlsa2lvL2dlbmVyYXRlZC9yb3V0ZXMvbW9kdWxlc19fYm94X19ob3N0X19tb2RlbF9jb25maWdfX3dyaXRlVGFjdGlvbi9kbFN4bVQ2YjJBZHZObVJNd1lXRGJXM21tME90cFJUYUIxSHBvbTlSdkZrL3NjaGVtYS50cyIsIi4uLy5taWxraW8vZ2VuZXJhdGVkL3JvdXRlcy9tb2R1bGVzX19ib3hfX2hvc3RfX21lbWVzX19yZWFkX2ltYWdlVGFjdGlvbi9RSnBUT21rcDZVa0ZUOWRaX290QThWejM5QXItd20zM2RFYWxUTm9JQy1vL3NjaGVtYS50cyIsIi4uLy5taWxraW8vZ2VuZXJhdGVkL3JvdXRlcy9tb2R1bGVzX19ib3hfX2hvc3RfX21lbWVzX19yZWFkVGFjdGlvbi9JMWxKZ0tJRDJJT0ZJOU5xMVgtc3ZHazh0V2NHMk55dm50clFlbTh3ODlVL3NjaGVtYS50cyIsIi4uLy5taWxraW8vZ2VuZXJhdGVkL3JvdXRlcy9tb2R1bGVzX19ib3hfX2hvc3RfX21lbWVzX191cGxvYWRUYWN0aW9uL2h0dHN4TjZBWmJWVnVsTWlxN0lpcXFYODJXUkRmU1VVaHJNTVJjbHcyN2Mvc2NoZW1hLnRzIiwiLi4vLm1pbGtpby9nZW5lcmF0ZWQvcm91dGVzL21vZHVsZXNfX2JveF9faG9zdF9fbWVtZXNfX3dyaXRlVGFjdGlvbi92WVF0ZTNIYVY0TGdHRmJ4NFMtQmR2RF9fdTVRZGQzLVVfeUFfUnRnMzJZL3NjaGVtYS50cyIsIi4uLy5taWxraW8vZ2VuZXJhdGVkL3JvdXRlcy9tb2R1bGVzX19ib3hfX2hvc3RfX2V2ZW50c19fcHVsbFRhY3Rpb24vZzNjazVSUDBzS1FXcU0ybzRJVFF1LVhFMTlnTGZuRnVqWEY2TG9YaDZWYy9zY2hlbWEudHMiLCIuLi8ubWlsa2lvL2dlbmVyYXRlZC9yb3V0ZXMvbW9kdWxlc19fYm94X19ob3N0X19jb25uZWN0b3JzX19yZWFkVGFjdGlvbi9yMmY5R1FQc1h6VlN1aGVyang4SnBqcGRIMUl5TUtSRGt4YVp1cS0zb0U4L3NjaGVtYS50cyIsIi4uLy5taWxraW8vZ2VuZXJhdGVkL3JvdXRlcy9tb2R1bGVzX19ib3hfX2hvc3RfX2Nvbm5lY3RvcnNfX3N0YXR1c1RhY3Rpb24vMkxOV01MZ1lEOUQtV0UzSDlESmVZV2E0ZGRxdi04Zlk1aVlfVG52MFNfRS9zY2hlbWEudHMiLCIuLi8ubWlsa2lvL2dlbmVyYXRlZC9yb3V0ZXMvbW9kdWxlc19fYm94X19ob3N0X19jb25uZWN0b3JzX193cml0ZVRhY3Rpb24vUm5SSmlTRlV5c1dtbWRoc3poZ21lcjZDY0FnMWtCRWpRSjJFSGFSX3U3WS9zY2hlbWEudHMiLCIuLi8ubWlsa2lvL2dlbmVyYXRlZC9yb3V0ZXMvbW9kdWxlc19fYm94X19ob3N0X19jb25uZWN0b3JzX193ZWNoYXRfX3FyY29kZVRhY3Rpb24vT0wxY1Fwc3l6YXlzbFZOTzkwek5PTk85Yms0amtDaWJfSGwtYmNuTnQtTS9zY2hlbWEudHMiLCIuLi8ubWlsa2lvL2dlbmVyYXRlZC9yb3V0ZXMvbW9kdWxlc19fYm94X19ob3N0X19jaGF0X19hYm9ydFRhY3Rpb24vb3RlM19DTHpwcXA2enlsSUxiTWF5eUxXQVc2UDZfLV9aeTg3R1RjNUpqWS9zY2hlbWEudHMiLCIuLi8ubWlsa2lvL2dlbmVyYXRlZC9yb3V0ZXMvbW9kdWxlc19fYm94X19ob3N0X19jaGF0X19hbnN3ZXJfcXVlc3Rpb25UYWN0aW9uL1k5SXdGNWZLajdTQjJya3JWREVzcXE5b0g1bjhnRmloRUZ0Nm53ZVhBMzgvc2NoZW1hLnRzIiwiLi4vLm1pbGtpby9nZW5lcmF0ZWQvcm91dGVzL21vZHVsZXNfX2JveF9faG9zdF9fY2hhdF9faGlzdG9yeVRhY3Rpb24vWU5Cd2VxRlljMmRLREQ2dFo2WkkxTm1GRzY4cHEzSmpYbEh3SFcxWDF5US9zY2hlbWEudHMiLCIuLi8ubWlsa2lvL2dlbmVyYXRlZC9yb3V0ZXMvbW9kdWxlc19fYm94X19ob3N0X19jaGF0X19xdWV1ZVRhY3Rpb24vVlFFV3V5NndaaTU0VWJfMENXV1pzUGxaaFlUcHpOTmFCbzhKYkJTR3hqZy9zY2hlbWEudHMiLCIuLi8ubWlsa2lvL2dlbmVyYXRlZC9yb3V0ZXMvbW9kdWxlc19fYm94X19ob3N0X19jaGF0X19zZW5kVGFjdGlvbi9rNjdoV2puR052MDVCZTQ3OGl6eDNhZFY1OXBVakZqMzhrSV85Rk5TR0JVL3NjaGVtYS50cyIsIi4uLy5taWxraW8vZ2VuZXJhdGVkL3JvdXRlcy9tb2R1bGVzX19ib3hfX2hvc3RfX2NoYXRfX3NsYXNoX2xpc3RUYWN0aW9uL2tYM1cwN0FIY1U4TFh3LXZLWS1GSHgyNXlveTlSUmFzRGl6eV9Hbm11a2Mvc2NoZW1hLnRzIiwiLi4vLm1pbGtpby9nZW5lcmF0ZWQvcm91dGVzL21vZHVsZXNfX2JveF9faG9zdF9fYXR0YWNobWVudHNfX2ZldGNoX3JlbW90ZVRhY3Rpb24vT3ppbUs4Yl9XcHBxREhLaHlPTC00UDFGT0dPNE5wWEJmREhTQXRLakk1WS9zY2hlbWEudHMiLCIuLi8ubWlsa2lvL2dlbmVyYXRlZC9yb3V0ZXMvbW9kdWxlc19fYm94X19ob3N0X19hdHRhY2htZW50c19fcmVhZF9pbWFnZVRhY3Rpb24vWmFMXzBNdTk1VlJVY1A3VzNVSG5objhNb09fdWlFeENGTUg2eGVjc2w0cy9zY2hlbWEudHMiLCIuLi8ubWlsa2lvL2dlbmVyYXRlZC9yb3V0ZXMvbW9kdWxlc19fYmFja2dyb3VuZF93b3JrX19yZXBvcnRfYWN0aXZlVGFjdGlvbi9FS3RqY2E0VUt2eDNLMG1qSDV4WHl5cUZtSHZGbWVaeDN6aURZbThHd2NBL3NjaGVtYS50cyIsIi4uLy5taWxraW8vZ2VuZXJhdGVkL3JvdXRlcy9tb2R1bGVzX19haV9oYXJuZXNzX19yZXNwb25kVGFjdGlvbi8xZ0c1ek9QVW9CMWVpclYxLXRnaURrZDhIMHhKcUE4OHBxMzU0R3VmQlZjL3NjaGVtYS50cyIsIi4uLy5taWxraW8vZ2VuZXJhdGVkL3JvdXRlcy9tb2R1bGVzX19haV9oYXJuZXNzX193YXRjaFRzdHJlYW0vNlJ3SW5fQVNpeEt4cnBvRnZWdWszUXVIOTZvNlNadHBFdjYxbzNWZmZvby9zY2hlbWEudHMiLCIuLi8ubWlsa2lvL3JvdXRlLXNjaGVtYS50cyIsIi4uLy5taWxraW8vcmF3LXNjaGVtYS50cyIsIi4uLy5taWxraW8vaGFuZGxlci1zY2hlbWEudHMiLCIuLi8ubWlsa2lvL2luZGV4LnRzIiwiLi4vYXBwL2Jvb3RzdHJhcC9lbGVjdHJvbi10b2tlbi9pbmRleC50cyIsIi4uL2FwcC9tb2R1bGVzL2FpLWhhcm5lc3MvJGRhdGEvcHJvdG9jb2wuZGF0YS50cyIsIi4uL2FwcC9ib290c3RyYXAvYWktaGFybmVzcy9pbmRleC50cyIsIi4uL2luZGV4LnRzIiwiLi4vc2VydmVyLnRzIl0sInNvdXJjZXNDb250ZW50IjpbImltcG9ydCB0eXBlIHsgTG9nUmVjb3JkLCBMb2dnZXJSZWNvcmRIYW5kbGVyIH0gZnJvbSBcIi4vaW5kZXgudHNcIjtcblxuLyoqXG4gKiDml6Xlv5fkuIrmiqXlmajvvJrmioogb25Mb2dnZXJSZWNvcmQg5Lqn55Sf55qE6K6w5b2V5om56YePIFBPU1Qg5YiwIGNvb2tib29rIOeahOaXpeW/l+aOpeaUtuerr1xuICog77yIPENPT0tCT09LX0JBU0VfVVJMPi9vYnNlcnZlci1hcGkvbG9ncy9pbmdlc3TvvInjgIJcbiAqXG4gKiDnlJ/miJDnmoTlt6XnqIsgcnVuLnRzIOS4jiB2aXRlIOaPkuS7tumDveeUqOWug+aKiue7k+aehOWMluaXpeW/l+mAgeWHuiB3b3JrZXIv5byA5Y+R6L+b56iL44CCXG4gKiDkvKDovpPmmK8gYmVzdC1lZmZvcnTvvJrlpLHotKXpnZnpu5jkuKLlvIPvvIzpmJ/liJfmnInkuIrpmZDvvIznu53kuI3og73orqnml6Xlv5fmi5blnq7kuJrliqHvvJtcbiAqIOi/m+eoi+mAgOWHuuWJjeeahOacgOWQjuS4gOaJueWPr+iDveS4ouWkse+8iOWPr+aOpeWPl++8jOaXpeW/l+aYr+ingua1i+aVsOaNruiAjOmdnuS6i+Wunuadpea6kOeahOWUr+S4gOWJr+acrO+8ieOAglxuICovXG5leHBvcnQgaW50ZXJmYWNlIExvZ1JlY29yZFJlcG9ydGVyT3B0aW9ucyB7XG4gICAgLyoqIOaOpeaUtuerr+eCueWujOaVtOWcsOWdgCAqL1xuICAgIHVybDogc3RyaW5nO1xuICAgIC8qKiDmr4/mibnmnaHmlbDkuIrpmZDvvIzovr7liLDljbPlj5HpgIHvvIjpu5jorqQgNTDvvIkgKi9cbiAgICBiYXRjaFNpemU/OiBudW1iZXI7XG4gICAgLyoqIOacqua7oeS4gOaJueaXtueahOacgOWkp+etieW+he+8iOavq+enku+8jOm7mOiupCA1MDDvvIkgKi9cbiAgICBmbHVzaEludGVydmFsTXM/OiBudW1iZXI7XG4gICAgLyoqIOmZhOWKoC/lkIjlubbliLDmr4/mnaHorrDlvZXkuIrnmoQgdGFnc++8iOiwg+eUqOaWueeahCB0YWdzIOS8mOWFiO+8iSAqL1xuICAgIHRhZ3M/OiBSZWNvcmQ8c3RyaW5nLCB1bmtub3duPjtcbiAgICBmZXRjaEltcGw/OiB0eXBlb2YgZmV0Y2g7XG59XG5cbmV4cG9ydCBmdW5jdGlvbiBjcmVhdGVMb2dSZWNvcmRSZXBvcnRlcihvcHRpb25zOiBMb2dSZWNvcmRSZXBvcnRlck9wdGlvbnMpOiBMb2dnZXJSZWNvcmRIYW5kbGVyIHtcbiAgICBjb25zdCBiYXRjaFNpemUgPSBvcHRpb25zLmJhdGNoU2l6ZSA/PyA1MDtcbiAgICBjb25zdCBmbHVzaEludGVydmFsTXMgPSBvcHRpb25zLmZsdXNoSW50ZXJ2YWxNcyA/PyA1MDA7XG4gICAgY29uc3QgZmV0Y2hJbXBsID0gb3B0aW9ucy5mZXRjaEltcGwgPz8gZmV0Y2g7XG4gICAgY29uc3QgTUFYX1FVRVVFID0gMjAwMDtcbiAgICBsZXQgcXVldWU6IEFycmF5PExvZ1JlY29yZD4gPSBbXTtcbiAgICBsZXQgdGltZXI6IFJldHVyblR5cGU8dHlwZW9mIHNldFRpbWVvdXQ+IHwgbnVsbCA9IG51bGw7XG4gICAgbGV0IHNlbmRpbmcgPSBmYWxzZTtcblxuICAgIGNvbnN0IHNjaGVkdWxlID0gKCk6IHZvaWQgPT4ge1xuICAgICAgICBpZiAodGltZXIgIT09IG51bGwpIHJldHVybjtcbiAgICAgICAgdGltZXIgPSBzZXRUaW1lb3V0KCgpID0+IHtcbiAgICAgICAgICAgIHRpbWVyID0gbnVsbDtcbiAgICAgICAgICAgIGZsdXNoKCk7XG4gICAgICAgIH0sIGZsdXNoSW50ZXJ2YWxNcyk7XG4gICAgICAgICh0aW1lciBhcyB1bmtub3duIGFzIHsgdW5yZWY/OiAoKSA9PiB2b2lkIH0pLnVucmVmPy4oKTtcbiAgICB9O1xuXG4gICAgY29uc3QgZmx1c2ggPSAoKTogdm9pZCA9PiB7XG4gICAgICAgIGlmIChzZW5kaW5nIHx8IHF1ZXVlLmxlbmd0aCA9PT0gMCkgcmV0dXJuO1xuICAgICAgICBjb25zdCBiYXRjaCA9IHF1ZXVlO1xuICAgICAgICBxdWV1ZSA9IFtdO1xuICAgICAgICBzZW5kaW5nID0gdHJ1ZTtcbiAgICAgICAgLy8g6YCQ5p2h5bqP5YiX5YyW77ya5p+Q5p2h6K6w5b2V5ZCrIEJpZ0ludCAvIOW+queOr+W8leeUqOaXtuWPquS4oui/meS4gOadoe+8jOS4jeiDveiuqeaVtOaJueaXpeW/l+majyBKU09OLnN0cmluZ2lmeSDmipvplJnkuIDotbfkuKLmjolcbiAgICAgICAgY29uc3QgbGluZXM6IEFycmF5PHN0cmluZz4gPSBbXTtcbiAgICAgICAgZm9yIChjb25zdCByZWNvcmQgb2YgYmF0Y2gpIHtcbiAgICAgICAgICAgIHRyeSB7XG4gICAgICAgICAgICAgICAgbGluZXMucHVzaChKU09OLnN0cmluZ2lmeShyZWNvcmQpKTtcbiAgICAgICAgICAgIH0gY2F0Y2gge1xuICAgICAgICAgICAgICAgIC8vIOS4ouW8g+aXoOazleW6j+WIl+WMlueahOWNleadoeiusOW9lVxuICAgICAgICAgICAgfVxuICAgICAgICB9XG4gICAgICAgIGlmIChsaW5lcy5sZW5ndGggPT09IDApIHtcbiAgICAgICAgICAgIHNlbmRpbmcgPSBmYWxzZTtcbiAgICAgICAgICAgIHJldHVybjtcbiAgICAgICAgfVxuICAgICAgICB0cnkge1xuICAgICAgICAgICAgY29uc3QgYm9keSA9IFwie1xcXCJyZWNvcmRzXFxcIjpbXCIgKyBsaW5lcy5qb2luKFwiLFwiKSArIFwiXX1cIjtcbiAgICAgICAgICAgIHZvaWQgUHJvbWlzZS5yZXNvbHZlKFxuICAgICAgICAgICAgICAgIGZldGNoSW1wbChvcHRpb25zLnVybCwge1xuICAgICAgICAgICAgICAgICAgICBtZXRob2Q6IFwiUE9TVFwiLFxuICAgICAgICAgICAgICAgICAgICBoZWFkZXJzOiB7IFwiY29udGVudC10eXBlXCI6IFwiYXBwbGljYXRpb24vanNvblwiIH0sXG4gICAgICAgICAgICAgICAgICAgIGJvZHksXG4gICAgICAgICAgICAgICAgfSksXG4gICAgICAgICAgICApXG4gICAgICAgICAgICAgICAgLmNhdGNoKCgpID0+IHt9KVxuICAgICAgICAgICAgICAgIC5maW5hbGx5KCgpID0+IHtcbiAgICAgICAgICAgICAgICAgICAgc2VuZGluZyA9IGZhbHNlO1xuICAgICAgICAgICAgICAgICAgICBpZiAocXVldWUubGVuZ3RoID49IGJhdGNoU2l6ZSkgZmx1c2goKTtcbiAgICAgICAgICAgICAgICAgICAgZWxzZSBpZiAocXVldWUubGVuZ3RoID4gMCkgc2NoZWR1bGUoKTtcbiAgICAgICAgICAgICAgICB9KTtcbiAgICAgICAgfSBjYXRjaCB7XG4gICAgICAgICAgICBzZW5kaW5nID0gZmFsc2U7XG4gICAgICAgIH1cbiAgICB9O1xuXG4gICAgcmV0dXJuIChyZWNvcmQ6IExvZ1JlY29yZCkgPT4ge1xuICAgICAgICBjb25zdCBtZXJnZWQgPSBvcHRpb25zLnRhZ3MgPT09IHVuZGVmaW5lZCA/IHJlY29yZCA6IHsgLi4ucmVjb3JkLCB0YWdzOiB7IC4uLm9wdGlvbnMudGFncywgLi4ucmVjb3JkLnRhZ3MgfSB9O1xuICAgICAgICBxdWV1ZS5wdXNoKG1lcmdlZCk7XG4gICAgICAgIGlmIChxdWV1ZS5sZW5ndGggPiBNQVhfUVVFVUUpIHF1ZXVlLnNwbGljZSgwLCBxdWV1ZS5sZW5ndGggLSBNQVhfUVVFVUUpO1xuICAgICAgICBpZiAocXVldWUubGVuZ3RoID49IGJhdGNoU2l6ZSkgZmx1c2goKTtcbiAgICAgICAgZWxzZSBzY2hlZHVsZSgpO1xuICAgIH07XG59XG4iLCIvKipcclxuICog5pat6L+e6K+t5LmJ44CCXHJcbiAqXHJcbiAqIOW9kuWPo+WIsOi/memHjOeahOWOn+WboO+8muWbm+S4qiBIVFRQIOWFpeWPo+WQhOWGmeS4gOS7veaWrei/nuWIpOWumu+8jOOAjOmAgumFjeWZqOS7juayoeaKiiByZXF1ZXN0LnNpZ25hbFxyXG4gKiDmjqXliLDkvJror53jgI3ov5nnsbvpl67popjlj43lpI3lh7rnjrDjgILov5nph4zlrprkuYnkuIDlpZflpZHnuqbvvIzkuKTkuKrmlrnlkJHvvJpcclxuICpcclxuICogLSDor7fmsYLkvqfvvJrmlq3ov54g4oaSIGByZXF1ZXN0LnNpZ25hbGAgYWJvcnTvvIzlubbmkLrluKYgcmVhc29u77yI5Yy65YiG6L+e5o6l6ZSZ6K+v5LiO6L+e5o6l5o+Q5YmN5YWz6Zet77yJ77ybXHJcbiAqIC0g5ZON5bqU5L6n77ya5pat6L+eIOKGkiBjYW5jZWwg5ZON5bqU5L2TIHJlYWRlcu+8jOiuqeahhuaetueahCBgUmVhZGFibGVTdHJlYW1gIOaUtuWIsCBjYW5jZWwg5Zue6LCD44CCXHJcbiAqXHJcbiAqIOS4muWKoeaNruatpOWIpOaWreivpemHjeivle+8iOe9kee7nOaVhemanO+8iei/mOaYr+ivpeaUtuW3pe+8iOWvueerr+S4u+WKqOemu+W8gO+8ieOAglxyXG4gKi9cclxuXHJcbi8qKiDmlq3ov57nmoTkuKTnsbvljp/lm6DvvJrov57mjqXmlYXpmpzkuI7lr7nnq6/mj5DliY3lhbPpl63jgIIgKi9cclxuZXhwb3J0IHR5cGUgRGlzY29ubmVjdEtpbmQgPSBcImNvbm5lY3Rpb24tZXJyb3JcIiB8IFwiY29ubmVjdGlvbi1jbG9zZWRcIjtcclxuXHJcbi8qKlxyXG4gKiBhYm9ydCByZWFzb24g55qE6L295L2T44CCXHJcbiAqXHJcbiAqIOW/hemhu+aYryBFcnJvciDogIzkuI3mmK/oo7jlrZfnrKbkuLLvvJrkuJrliqHopoHog73ku44gcmVhc29uIOmHjOivu+WHuuOAjOaYr+e9kee7nOaVhemanOi/mOaYr+eUqOaIt+S4u+WKqOemu+W8gOOAje+8jFxyXG4gKiDlrZfnrKbkuLLmsqHmnInlnLDmlrnmlL7ov5nkuKrliKTmja7jgIJcclxuICovXHJcbmV4cG9ydCBjbGFzcyBEaXNjb25uZWN0RXJyb3IgZXh0ZW5kcyBFcnJvciB7XHJcbiAgICAvKiog5pat6L+e57G75Yir77yaY29ubmVjdGlvbi1lcnJvciDmmK/ov57mjqXmlYXpmpzvvIxjb25uZWN0aW9uLWNsb3NlZCDmmK/lr7nnq6/mj5DliY3nprvlvIDjgIIgKi9cclxuICAgIHJlYWRvbmx5IGtpbmQ6IERpc2Nvbm5lY3RLaW5kO1xyXG5cclxuICAgIGNvbnN0cnVjdG9yKGtpbmQ6IERpc2Nvbm5lY3RLaW5kLCBtZXNzYWdlOiBzdHJpbmcsIGNhdXNlPzogdW5rbm93bikge1xyXG4gICAgICAgIHN1cGVyKG1lc3NhZ2UsIGNhdXNlID09PSB1bmRlZmluZWQgPyB1bmRlZmluZWQgOiB7IGNhdXNlIH0pO1xyXG4gICAgICAgIHRoaXMubmFtZSA9IFwiRGlzY29ubmVjdEVycm9yXCI7XHJcbiAgICAgICAgdGhpcy5raW5kID0ga2luZDtcclxuICAgIH1cclxufVxyXG5cclxuZXhwb3J0IHR5cGUgRGlzY29ubmVjdENvbnRyb2xsZXIgPSB7XHJcbiAgICAvKiog5piv5ZCm5bey57uP5pat6L+e44CCICovXHJcbiAgICByZWFkb25seSBhYm9ydGVkOiBib29sZWFuO1xyXG4gICAgLyoqIOaWrei/nuWOn+WboO+8m+acquaWrei/nuaXtuS4uiB1bmRlZmluZWTjgIIgKi9cclxuICAgIHJlYWRvbmx5IHJlYXNvbjogdW5rbm93bjtcclxuICAgIC8qKlxyXG4gICAgICog5Y+WIHNpZ25hbOOAglxyXG4gICAgICpcclxuICAgICAqIOaDsOaAp+WIm+W7uu+8muaWrei/nuWPr+iDveaXqeS6juS4muWKoeWPliBzaWduYWzvvIhzaWduYWwg5Y+q5Zyo6KKr6K+75pe25omN54mp5YyW77yJ77yMXHJcbiAgICAgKiDmraTml7blv4Xpobvnq4vliLvku6XorrDlvZXnmoQgcmVhc29uIOihpSBhYm9ydO+8jOWQpuWImeS4muWKoeS8muS4gOebtOetieS4gOS4quS4jeS8muWIsOadpeeahCBhYm9ydOOAglxyXG4gICAgICovXHJcbiAgICBzaWduYWwoKTogQWJvcnRTaWduYWw7XHJcbiAgICAvKiog6K6w5b2V5pat6L+e77yb5bmC562J77yM56ys5LiA5qyh55qEIHJlYXNvbiDnlJ/mlYjjgIIgKi9cclxuICAgIGFib3J0KGtpbmQ6IERpc2Nvbm5lY3RLaW5kLCBtZXNzYWdlOiBzdHJpbmcsIGNhdXNlPzogdW5rbm93bik6IHZvaWQ7XHJcbn07XHJcblxyXG5jb25zdCBrQ29udHJvbGxlciA9IFN5bWJvbChcIm1pbGtpby5kaXNjb25uZWN0LmNvbnRyb2xsZXJcIik7XHJcbmNvbnN0IGtSZWFzb24gPSBTeW1ib2woXCJtaWxraW8uZGlzY29ubmVjdC5yZWFzb25cIik7XHJcbmNvbnN0IGtBYm9ydGVkID0gU3ltYm9sKFwibWlsa2lvLmRpc2Nvbm5lY3QuYWJvcnRlZFwiKTtcclxuXHJcbi8qKlxyXG4gKiDmjqfliLblmajljp/lnovvvJrmlrnms5XlhbHkuqvlnKjljp/lnovkuIrvvIzlrp7kvovlj6rpnIAgT2JqZWN0LmNyZWF0Ze+8jOS4jeW/heavj+ivt+axguWIm+W7ulxyXG4gKiDlr7nosaHlrZfpnaLph4/jgIHkuKTkuKogZ2V0dGVyIOS4juWHoOS4qumXreWMheOAglxyXG4gKi9cclxuY29uc3QgZGlzY29ubmVjdFByb3RvdHlwZSA9IHtcclxuICAgIGdldCBhYm9ydGVkKCk6IGJvb2xlYW4ge1xyXG4gICAgICAgIHJldHVybiAodGhpcyBhcyBhbnkpW2tBYm9ydGVkXSA9PT0gdHJ1ZTtcclxuICAgIH0sXHJcbiAgICBnZXQgcmVhc29uKCk6IHVua25vd24ge1xyXG4gICAgICAgIHJldHVybiAodGhpcyBhcyBhbnkpW2tSZWFzb25dO1xyXG4gICAgfSxcclxuICAgIHNpZ25hbCh0aGlzOiBhbnkpOiBBYm9ydFNpZ25hbCB7XHJcbiAgICAgICAgbGV0IGNvbnRyb2xsZXIgPSB0aGlzW2tDb250cm9sbGVyXSBhcyBBYm9ydENvbnRyb2xsZXIgfCB1bmRlZmluZWQ7XHJcbiAgICAgICAgaWYgKGNvbnRyb2xsZXIgPT09IHVuZGVmaW5lZCkge1xyXG4gICAgICAgICAgICBjb250cm9sbGVyID0gbmV3IEFib3J0Q29udHJvbGxlcigpO1xyXG4gICAgICAgICAgICB0aGlzW2tDb250cm9sbGVyXSA9IGNvbnRyb2xsZXI7XHJcbiAgICAgICAgICAgIC8vIOihpSBhYm9ydO+8muaWrei/nuW3suWPkeeUn+S9hiBzaWduYWwg6L+Y5rKh6KKr5Y+W55SoXHJcbiAgICAgICAgICAgIGlmICh0aGlzW2tBYm9ydGVkXSA9PT0gdHJ1ZSkgY29udHJvbGxlci5hYm9ydCh0aGlzW2tSZWFzb25dKTtcclxuICAgICAgICB9XHJcbiAgICAgICAgcmV0dXJuIGNvbnRyb2xsZXIuc2lnbmFsO1xyXG4gICAgfSxcclxuICAgIGFib3J0KHRoaXM6IGFueSwga2luZDogRGlzY29ubmVjdEtpbmQsIG1lc3NhZ2U6IHN0cmluZywgY2F1c2U/OiB1bmtub3duKTogdm9pZCB7XHJcbiAgICAgICAgaWYgKHRoaXNba0Fib3J0ZWRdID09PSB0cnVlKSByZXR1cm47XHJcbiAgICAgICAgdGhpc1trQWJvcnRlZF0gPSB0cnVlO1xyXG4gICAgICAgIGNvbnN0IHJlYXNvbiA9IG5ldyBEaXNjb25uZWN0RXJyb3Ioa2luZCwgbWVzc2FnZSwgY2F1c2UpO1xyXG4gICAgICAgIHRoaXNba1JlYXNvbl0gPSByZWFzb247XHJcbiAgICAgICAgKHRoaXNba0NvbnRyb2xsZXJdIGFzIEFib3J0Q29udHJvbGxlciB8IHVuZGVmaW5lZCk/LmFib3J0KHJlYXNvbik7XHJcbiAgICB9LFxyXG59O1xyXG5cclxuZXhwb3J0IGZ1bmN0aW9uIGNyZWF0ZURpc2Nvbm5lY3RDb250cm9sbGVyKCk6IERpc2Nvbm5lY3RDb250cm9sbGVyIHtcclxuICAgIHJldHVybiBPYmplY3QuY3JlYXRlKGRpc2Nvbm5lY3RQcm90b3R5cGUpIGFzIERpc2Nvbm5lY3RDb250cm9sbGVyO1xyXG59XHJcbiIsIi8qKlxyXG4gKiDovbvph48gUmVxdWVzdCDmm7/ouqvjgIJcclxuICpcclxuICog5Li65LuA5LmI6KaB5pyJ5a6D77ya5Y6f55SfIGBSZXF1ZXN0YCDmnoTpgKDnuqYgNS4xNDIgzrxz77yI5YW25LitIGBuZXcgSGVhZGVycygpYCDnuqYgMC45MzYgzrxz77yJ77yMXHJcbiAqIOiAjOi3r+eUseafpeaJvuWRveS4rei3r+W+hOe6piAwLjA0NyDOvHPigJTigJTmnoTpgKAgUmVxdWVzdCDmmK/ov5nmnaHpk77ot6/kuIrnnJ/mraPnmoTlpKflpLTvvIxcclxuICog57qm5Li66Lev55Sx5p+l5om+55qE5LiA55m+5YCN44CC5pu/6Lqr5oqK6L+Z56yU5byA6ZSA5o6o6L+f5Yiw5bGe5oCn55yf5q2j6KKr6K6/6Zeu5pe244CCXHJcbiAqXHJcbiAqIOivreS5ieadpea6kOaYr+WOn+Wei+mTvu+8mmByZXF1ZXN0UHJvdG90eXBlYCDnmoTljp/lnovmmK8gYFJlcXVlc3QucHJvdG90eXBlYO+8jFxyXG4gKiDlrp7kvovnlLEgYE9iamVjdC5jcmVhdGUocmVxdWVzdFByb3RvdHlwZSlgIOmAoOWHuu+8jOaJgOS7pSBgaW5zdGFuY2VvZiBSZXF1ZXN0YCDmiJDnq4vvvIxcclxuICog5rKh6KKr5pys5qih5Z2X5o6l566h55qE5oiQ5ZGY5LuN6LWw5Y6f55Sf5a6e546w77yb6KKr5o6l566h55qE5oiQ5ZGY5Zyo5pu/6Lqr5LiK5oOw5oCn54mp5YyW44CCXHJcbiAqXHJcbiAqIOi/meS4gOWxguWIu+aEj+S4jeS+nei1liBub2RlOirvvJrovrnnvJjov5DooYzml7bvvIhFZGdlT25l77yJ5Lmf55So5a6D5oqK5bmz5Y+w6K+35rGC5a+56b2Q5Yiw5ZCM5LiA5Lu95aWR57qm44CCXHJcbiAqL1xyXG5cclxuLyoqIOahhuaetuWxgua2iOi0ueeahOmihOe9ruWtl+aute+8mumAgumFjeWZqOWGmeOAgeahhuaetuivu++8jOahhuaetuWboOatpOS4jeW/heWGjeino+aekOS4gOmBjeOAgiAqL1xyXG5leHBvcnQgdHlwZSBNaWxraW9SZXF1ZXN0UHJlc2V0ID0ge1xyXG4gICAgLyoqIOW3suino+aekOeahOi3r+W+hO+8jOmBv+WFjeahhuaetuWGheWGjeWBmuS4gOasoSBVUkwg6Kej5p6QICovXHJcbiAgICBfX3BhdGhuYW1lPzogc3RyaW5nO1xyXG4gICAgLyoqIOW3suWIh+WIhueahOi3r+W+hOauteaVsOe7hCAqL1xyXG4gICAgX19wYXRoQXJyYXk/OiBBcnJheTxzdHJpbmc+O1xyXG4gICAgLyoqIOmihOivuyBib2R5IOaWh+acrO+8jOS+m+mZkOmineW/q+ajgOS4jiBoYW5kbGVyIOWkjeeUqCAqL1xyXG4gICAgX19ib2R5VGV4dD86IHN0cmluZztcclxuICAgIC8qKiDpooTop6PmnpDnmoQgT3JpZ2lu77yM5L6bIENPUlMg5L2/55SoICovXHJcbiAgICBfX29yaWdpbj86IHN0cmluZyB8IG51bGw7XHJcbiAgICAvKipcclxuICAgICAqIOaMieWQjeivu+WNleS4quivt+axguWktO+8iOS4jeeJqeWMluagh+WHhiBIZWFkZXJz77yJ44CCXHJcbiAgICAgKlxyXG4gICAgICog5qGG5p6254Ot6Lev5b6E5Y+q55So5b6X5YiwIGNvbnRlbnQtdHlwZSAvIGFjY2VwdCAvIGNvbnRlbnQtbGVuZ3RoIC8gb3JpZ2luIOi/meWHoOS4quWktO+8jFxyXG4gICAgICog5Li65LiA5Liq5aS05p6E5bu65pW05aWXIEhlYWRlcnMg5Lya5oqK6L276YeP5pu/6Lqr55qE5bu26L+f5pS255uK5YWo6YOo5ZCD5o6J44CCXHJcbiAgICAgKi9cclxuICAgIF9faGVhZGVyVmFsdWU/OiAobmFtZTogc3RyaW5nKSA9PiBzdHJpbmcgfCB1bmRlZmluZWQ7XHJcbn07XHJcblxyXG5leHBvcnQgdHlwZSBNaWxraW9SZXF1ZXN0ID0gUmVxdWVzdCAmIE1pbGtpb1JlcXVlc3RQcmVzZXQ7XHJcblxyXG4vKiogYm9keSDotoXpmZDml7bmipvlh7rvvJrpmZDpop3lnKjor7vlj5bml7bnlJ/mlYjvvIzkuI3miorliKTmlq3mjqjnu5nmoYbmnrblsYLjgIIgKi9cclxuZXhwb3J0IGNsYXNzIFJlcXVlc3RUb29MYXJnZUVycm9yIGV4dGVuZHMgRXJyb3Ige1xyXG4gICAgLyoqIOS4juahhuaetuWksei0peeggeWQjOWQje+8jOS+v+S6juS4muWKoee7n+S4gOWkhOeQhuOAgiAqL1xyXG4gICAgcmVhZG9ubHkgY29kZSA9IFwiUkVRVUVTVF9UT09fTEFSR0VcIjtcclxuICAgIC8qKiDnlJ/mlYjnmoTpmZDpop3vvIjlrZfoioLvvInjgIIgKi9cclxuICAgIHJlYWRvbmx5IG1heEJvZHlTaXplOiBudW1iZXI7XHJcblxyXG4gICAgY29uc3RydWN0b3IobWF4Qm9keVNpemU6IG51bWJlcikge1xyXG4gICAgICAgIHN1cGVyKFwiUmVxdWVzdCBib2R5IGV4Y2VlZHMgdGhlIGxpbWl0IG9mIFwiICsgbWF4Qm9keVNpemUgKyBcIiBieXRlcy5cIik7XHJcbiAgICAgICAgdGhpcy5uYW1lID0gXCJSZXF1ZXN0VG9vTGFyZ2VFcnJvclwiO1xyXG4gICAgICAgIHRoaXMubWF4Qm9keVNpemUgPSBtYXhCb2R5U2l6ZTtcclxuICAgIH1cclxufVxyXG5cclxuY29uc3Qga1N0YXRlID0gU3ltYm9sKFwibWlsa2lvLnJlcXVlc3Quc3RhdGVcIik7XHJcblxyXG4vKiog5oOw5oCnIHNpZ25hbCDmnaXmupDvvJrlh73mlbDvvIzmiJboh6rluKYgc2lnbmFsKCkg55qE5a+56LGh77yI6YCC6YWN5Zmo55u05o6l5Lyg5pat6L+e5o6n5Yi25Zmo77yM6YG/5YWN5q+P6K+35rGC5YyF5LiA5bGC6Zet5YyF77yJ44CCICovXHJcbmV4cG9ydCB0eXBlIFNpZ25hbFNvdXJjZSA9ICgoKSA9PiBBYm9ydFNpZ25hbCkgfCB7IHNpZ25hbCgpOiBBYm9ydFNpZ25hbCB9O1xyXG5cclxuY29uc3QgZGVmYXVsdFNpZ25hbFNvdXJjZTogU2lnbmFsU291cmNlID0gKCkgPT4gbmV3IEFib3J0Q29udHJvbGxlcigpLnNpZ25hbDtcclxuXHJcbnR5cGUgTGlnaHR3ZWlnaHRSZXF1ZXN0U3RhdGUgPSB7XHJcbiAgICBtZXRob2Q6IHN0cmluZztcclxuICAgIHVybDogc3RyaW5nO1xyXG4gICAgcmF3SGVhZGVyczogUmVjb3JkPHN0cmluZywgc3RyaW5nIHwgQXJyYXk8c3RyaW5nPiB8IHVuZGVmaW5lZD47XHJcbiAgICBib2R5Qnl0ZXM6IFVpbnQ4QXJyYXkgfCBudWxsO1xyXG4gICAgLyoqIOmAgumFjeWZqOmihOivu+WIsOeahOaWh+acrO+8m+W3suefpeWNs+e7me+8jOecgeS4gOasoeino+eggSAqL1xyXG4gICAgYm9keVRleHQ6IHN0cmluZyB8IHVuZGVmaW5lZDtcclxuICAgIC8qKiBib2R5IOmZkOmine+8iOWtl+iKgu+8iSAqL1xyXG4gICAgYm9keUxpbWl0OiBudW1iZXI7XHJcbiAgICAvKiog5oOw5oCnIHNpZ25hbO+8muaWrei/nuW3suWPkeeUn+aXtueri+WNs+S7peiusOW9leeahCByZWFzb24g6KGlIGFib3J0ICovXHJcbiAgICBzaWduYWxTb3VyY2U6IFNpZ25hbFNvdXJjZTtcclxuICAgIC8qKiDljp/lp4vlpLTnmoTplK7mmK/lkKblt7Lkv53or4HlsI/lhpnvvIhOb2RlIOeahCByZXEuaGVhZGVyc++8ie+8muacquWRveS4reaXtuS4jemAkOmUruWBmuWkp+Wwj+WGmeWMuemFjSAqL1xyXG4gICAgbG93ZXJjYXNlSGVhZGVyczogYm9vbGVhbjtcclxuICAgIGhlYWRlcnNDYWNoZTogSGVhZGVycyB8IHVuZGVmaW5lZDtcclxuICAgIGJvZHlTdHJlYW1DYWNoZTogUmVhZGFibGVTdHJlYW08VWludDhBcnJheT4gfCB1bmRlZmluZWQ7XHJcbiAgICBib2R5VXNlZDogYm9vbGVhbjtcclxufTtcclxuXHJcbmNvbnN0IHN0YXRlT2YgPSAoc2VsZjogdW5rbm93bik6IExpZ2h0d2VpZ2h0UmVxdWVzdFN0YXRlID0+IChzZWxmIGFzIHsgW2tTdGF0ZV06IExpZ2h0d2VpZ2h0UmVxdWVzdFN0YXRlIH0pW2tTdGF0ZV07XHJcblxyXG4vKiogbm9kZSDnmoTljp/lp4vor7fmsYLlpLQg4oaSIOagh+WHhiBIZWFkZXJz44CC5aSa5YC85aS077yIc2V0LWNvb2tpZSDnrYnvvInpgJDmnaEgYXBwZW5k44CCICovXHJcbmNvbnN0IGJ1aWxkSGVhZGVycyA9IChyYXdIZWFkZXJzOiBSZWNvcmQ8c3RyaW5nLCBzdHJpbmcgfCBBcnJheTxzdHJpbmc+IHwgdW5kZWZpbmVkPik6IEhlYWRlcnMgPT4ge1xyXG4gICAgY29uc3QgaGVhZGVycyA9IG5ldyBIZWFkZXJzKCk7XHJcbiAgICBmb3IgKGNvbnN0IGtleSBvZiBPYmplY3Qua2V5cyhyYXdIZWFkZXJzKSkge1xyXG4gICAgICAgIGNvbnN0IHZhbHVlID0gcmF3SGVhZGVyc1trZXldO1xyXG4gICAgICAgIGlmICh2YWx1ZSA9PT0gdW5kZWZpbmVkKSBjb250aW51ZTtcclxuICAgICAgICBpZiAoQXJyYXkuaXNBcnJheSh2YWx1ZSkpIHtcclxuICAgICAgICAgICAgZm9yIChjb25zdCBpdGVtIG9mIHZhbHVlKSBoZWFkZXJzLmFwcGVuZChrZXksIGl0ZW0pO1xyXG4gICAgICAgIH0gZWxzZSB7XHJcbiAgICAgICAgICAgIGhlYWRlcnMuc2V0KGtleSwgdmFsdWUpO1xyXG4gICAgICAgIH1cclxuICAgIH1cclxuICAgIHJldHVybiBoZWFkZXJzO1xyXG59O1xyXG5cclxuLyoqIOi3r+W+hCDihpIg6Lev5b6E5q6144CC5qC56Lev5b6E5piv56m65pWw57uE77yM5LiN5pivIFtcIlwiXeOAgiAqL1xyXG5leHBvcnQgY29uc3Qgc3BsaXRQYXRoID0gKHBhdGhuYW1lOiBzdHJpbmcpOiBBcnJheTxzdHJpbmc+ID0+IChwYXRobmFtZS5sZW5ndGggPiAxID8gcGF0aG5hbWUuc3Vic3RyaW5nKDEpLnNwbGl0KFwiL1wiKSA6IFtdKTtcclxuXHJcbi8qKlxyXG4gKiBib2R5IOi2hemZkOaXtue7meWHuumUmeivr+OAglxyXG4gKlxyXG4gKiDov5Tlm57plJnor6/ogIzkuI3mmK/nm7TmjqXmipvvvJror7sgYm9keSDnmoTlpLHotKXmmK/lvILmraXlpLHotKXvvIjkuI7ljp/nlJ/or63kuYnkuIDoh7TvvInvvIxcclxuICog6LCD55So5pa5IGF3YWl0IOS4gOasoeWwseiDveaLv+WIsO+8jOS4jeW/heWMuuWIhuWQjOatpeaKm+WHuuS4jiBQcm9taXNlIOaLkue7neS4pOenjeW9ouaAgeOAglxyXG4gKi9cclxuY29uc3QgYm9keVNpemVFcnJvciA9IChzdGF0ZTogTGlnaHR3ZWlnaHRSZXF1ZXN0U3RhdGUpOiBFcnJvciB8IHVuZGVmaW5lZCA9PiB7XHJcbiAgICBpZiAoc3RhdGUuYm9keUJ5dGVzICE9PSBudWxsICYmIHN0YXRlLmJvZHlCeXRlcy5ieXRlTGVuZ3RoID4gc3RhdGUuYm9keUxpbWl0KSB7XHJcbiAgICAgICAgcmV0dXJuIG5ldyBSZXF1ZXN0VG9vTGFyZ2VFcnJvcihzdGF0ZS5ib2R5TGltaXQpO1xyXG4gICAgfVxyXG4gICAgcmV0dXJuIHVuZGVmaW5lZDtcclxufTtcclxuXHJcbmNvbnN0IG1hcmtCb2R5VXNlZCA9IChzdGF0ZTogTGlnaHR3ZWlnaHRSZXF1ZXN0U3RhdGUpOiB2b2lkID0+IHtcclxuICAgIHN0YXRlLmJvZHlVc2VkID0gdHJ1ZTtcclxufTtcclxuXHJcbi8qKlxyXG4gKiBib2R5IOi1sCBkaXJlY3QtcmVhZCDlv6vot6/lvoTvvJrnm7TmjqXnu5nlh7rpooTor7vliLDnmoTlrZfoioLvvIxcclxuICog5LiN57uP6L+HIFJlc3BvbnNlIC8gQmxvYiDnmoTmi7fotJ3vvIzkuZ/kuI3kuLrlroPmlrDlu7rkuIDkuKrmtYHlvI/or7fmsYLjgIJcclxuICovXHJcbmNvbnN0IGNyZWF0ZUJvZHlTdHJlYW0gPSAoc3RhdGU6IExpZ2h0d2VpZ2h0UmVxdWVzdFN0YXRlKTogUmVhZGFibGVTdHJlYW08VWludDhBcnJheT4gPT4ge1xyXG4gICAgY29uc3QgYnl0ZXMgPSBzdGF0ZS5ib2R5Qnl0ZXMgPz8gbmV3IFVpbnQ4QXJyYXkoMCk7XHJcbiAgICByZXR1cm4gbmV3IFJlYWRhYmxlU3RyZWFtPFVpbnQ4QXJyYXk+KHtcclxuICAgICAgICBzdGFydChjb250cm9sbGVyKSB7XHJcbiAgICAgICAgICAgIGlmIChieXRlcy5ieXRlTGVuZ3RoID4gc3RhdGUuYm9keUxpbWl0KSB7XHJcbiAgICAgICAgICAgICAgICBjb250cm9sbGVyLmVycm9yKG5ldyBSZXF1ZXN0VG9vTGFyZ2VFcnJvcihzdGF0ZS5ib2R5TGltaXQpKTtcclxuICAgICAgICAgICAgICAgIHJldHVybjtcclxuICAgICAgICAgICAgfVxyXG4gICAgICAgICAgICBpZiAoYnl0ZXMuYnl0ZUxlbmd0aCA+IDApIGNvbnRyb2xsZXIuZW5xdWV1ZShieXRlcyk7XHJcbiAgICAgICAgICAgIGNvbnRyb2xsZXIuY2xvc2UoKTtcclxuICAgICAgICB9LFxyXG4gICAgfSk7XHJcbn07XHJcblxyXG5jb25zdCBkZWNvZGVUZXh0ID0gYXN5bmMgKGJ5dGVzOiBVaW50OEFycmF5KTogUHJvbWlzZTxzdHJpbmc+ID0+IG5ldyBUZXh0RGVjb2RlcigpLmRlY29kZShieXRlcyk7XHJcblxyXG4vKipcclxuICog5pu/6Lqr55qE5Y6f5Z6L44CCXHJcbiAqXHJcbiAqIOWOn+eUnyBSZXF1ZXN0IOeahOWPquivu+aIkOWRmOS+nei1luWGhemDqOanveS9je+8jOiEseemu+WOn+eUn+WunuS+i+iwg+eUqOS8muaKmyBUeXBlRXJyb3LvvJtcclxuICog6L+Z6YeM6YCQ5Liq5o6l566h77ya6KKr5o6l566h55qE6LWw5oOw5oCn54mp5YyW77yM5rKh5o6l566h55qE57uZ5Ye65LiO5Y6f55Sf6buY6K6k5YC85LiA6Ie055qE6K+75pWw44CCXHJcbiAqL1xyXG5leHBvcnQgY29uc3QgcmVxdWVzdFByb3RvdHlwZSA9IE9iamVjdC5jcmVhdGUoUmVxdWVzdC5wcm90b3R5cGUpIGFzIFJlcXVlc3Q7XHJcblxyXG5PYmplY3QuZGVmaW5lUHJvcGVydGllcyhyZXF1ZXN0UHJvdG90eXBlLCB7XHJcbiAgICBtZXRob2Q6IHtcclxuICAgICAgICBnZXQodGhpczogYW55KSB7XHJcbiAgICAgICAgICAgIHJldHVybiBzdGF0ZU9mKHRoaXMpLm1ldGhvZDtcclxuICAgICAgICB9LFxyXG4gICAgfSxcclxuICAgIHVybDoge1xyXG4gICAgICAgIGdldCh0aGlzOiBhbnkpIHtcclxuICAgICAgICAgICAgcmV0dXJuIHN0YXRlT2YodGhpcykudXJsO1xyXG4gICAgICAgIH0sXHJcbiAgICB9LFxyXG4gICAgaGVhZGVyczoge1xyXG4gICAgICAgIGdldCh0aGlzOiBhbnkpIHtcclxuICAgICAgICAgICAgY29uc3Qgc3RhdGUgPSBzdGF0ZU9mKHRoaXMpO1xyXG4gICAgICAgICAgICBpZiAoc3RhdGUuaGVhZGVyc0NhY2hlID09PSB1bmRlZmluZWQpIHN0YXRlLmhlYWRlcnNDYWNoZSA9IGJ1aWxkSGVhZGVycyhzdGF0ZS5yYXdIZWFkZXJzKTtcclxuICAgICAgICAgICAgcmV0dXJuIHN0YXRlLmhlYWRlcnNDYWNoZTtcclxuICAgICAgICB9LFxyXG4gICAgfSxcclxuICAgIGJvZHk6IHtcclxuICAgICAgICBnZXQodGhpczogYW55KSB7XHJcbiAgICAgICAgICAgIGNvbnN0IHN0YXRlID0gc3RhdGVPZih0aGlzKTtcclxuICAgICAgICAgICAgaWYgKHN0YXRlLmJvZHlCeXRlcyA9PT0gbnVsbCkgcmV0dXJuIG51bGw7XHJcbiAgICAgICAgICAgIGlmIChzdGF0ZS5ib2R5U3RyZWFtQ2FjaGUgPT09IHVuZGVmaW5lZCkge1xyXG4gICAgICAgICAgICAgICAgc3RhdGUuYm9keVN0cmVhbUNhY2hlID0gY3JlYXRlQm9keVN0cmVhbShzdGF0ZSk7XHJcbiAgICAgICAgICAgICAgICAvLyDmm7/ouqvmmK/jgIzkuIDmrKHmgKfjgI3nmoTvvJrlrZfoioLlnKjmtYHliJvlu7rml7blsLHlt7Lnu4/kuqTnu5nlroPkuobvvIxcclxuICAgICAgICAgICAgICAgIC8vIOaJgOS7pea1geS4gOiiq+WPlui1sOWwseeulyBib2R5IOiiq+eUqOi/h++8iOWOn+eUn+imgeetieecn+ato+ivu+a1geaJjee9ruS9je+8ieOAglxyXG4gICAgICAgICAgICAgICAgLy8g5Luj5Lu35piv5Y+W6L+HIGJvZHkg5LmL5ZCO5LiN6IO95YaNIGNsb25l4oCU4oCU5a6B5Y+v5oql6ZSZ77yM5Lmf5LiN6KaB6Z2Z6buY5YWx5Lqr5bey5raI6LS555qEIGJvZHnjgIJcclxuICAgICAgICAgICAgICAgIG1hcmtCb2R5VXNlZChzdGF0ZSk7XHJcbiAgICAgICAgICAgIH1cclxuICAgICAgICAgICAgcmV0dXJuIHN0YXRlLmJvZHlTdHJlYW1DYWNoZTtcclxuICAgICAgICB9LFxyXG4gICAgfSxcclxuICAgIGJvZHlVc2VkOiB7XHJcbiAgICAgICAgZ2V0KHRoaXM6IGFueSkge1xyXG4gICAgICAgICAgICByZXR1cm4gc3RhdGVPZih0aGlzKS5ib2R5VXNlZDtcclxuICAgICAgICB9LFxyXG4gICAgfSxcclxuICAgIHNpZ25hbDoge1xyXG4gICAgICAgIGdldCh0aGlzOiBhbnkpIHtcclxuICAgICAgICAgICAgY29uc3Qgc291cmNlID0gc3RhdGVPZih0aGlzKS5zaWduYWxTb3VyY2U7XHJcbiAgICAgICAgICAgIHJldHVybiB0eXBlb2Ygc291cmNlID09PSBcImZ1bmN0aW9uXCIgPyBzb3VyY2UoKSA6IHNvdXJjZS5zaWduYWwoKTtcclxuICAgICAgICB9LFxyXG4gICAgfSxcclxuICAgIC8vIOWNleWktOebtOivu++8muW3sueJqeWMlui/h+agh+WHhiBIZWFkZXJzIOWwseebtOaOpeafpeWug++8m+WQpuWImeivuyBub2RlIOeahOWOn+Wni+WktO+8iOmUruW3suWwj+WGme+8ie+8jFxyXG4gICAgLy8g5Y+q5Zyo6YGH5Yiw6Z2e5bCP5YaZ6ZSu5pe26YCA5Zue5aSn5bCP5YaZ5peg5YWz5Yy56YWN44CC5pWw57uE5YC85oyJIEhlYWRlcnMg6K+t5LmJ55SoIFwiLCBcIiDmi7zmjqXjgIJcclxuICAgIF9faGVhZGVyVmFsdWU6IHtcclxuICAgICAgICB2YWx1ZSh0aGlzOiBhbnksIG5hbWU6IHN0cmluZyk6IHN0cmluZyB8IHVuZGVmaW5lZCB7XHJcbiAgICAgICAgICAgIGNvbnN0IHN0YXRlID0gc3RhdGVPZih0aGlzKTtcclxuICAgICAgICAgICAgaWYgKHN0YXRlLmhlYWRlcnNDYWNoZSAhPT0gdW5kZWZpbmVkKSByZXR1cm4gc3RhdGUuaGVhZGVyc0NhY2hlLmdldChuYW1lKSA/PyB1bmRlZmluZWQ7XHJcbiAgICAgICAgICAgIGNvbnN0IHJhdyA9IHN0YXRlLnJhd0hlYWRlcnM7XHJcbiAgICAgICAgICAgIGNvbnN0IGRpcmVjdCA9IHJhd1tuYW1lXTtcclxuICAgICAgICAgICAgaWYgKGRpcmVjdCAhPT0gdW5kZWZpbmVkKSByZXR1cm4gQXJyYXkuaXNBcnJheShkaXJlY3QpID8gZGlyZWN0LmpvaW4oXCIsIFwiKSA6IGRpcmVjdDtcclxuICAgICAgICAgICAgLy8gTm9kZSDnmoQgcmVxLmhlYWRlcnMg6ZSu5L+d6K+B5bCP5YaZ77yM5pyq5ZG95Lit5Y2z5Y+v6L+U5Zue77yM55yB5Y676YCQ6ZSuIHRvTG93ZXJDYXNlIOavlOi+g1xyXG4gICAgICAgICAgICBpZiAoc3RhdGUubG93ZXJjYXNlSGVhZGVycykgcmV0dXJuIHVuZGVmaW5lZDtcclxuICAgICAgICAgICAgZm9yIChjb25zdCBrZXkgb2YgT2JqZWN0LmtleXMocmF3KSkge1xyXG4gICAgICAgICAgICAgICAgaWYgKGtleS50b0xvd2VyQ2FzZSgpICE9PSBuYW1lKSBjb250aW51ZTtcclxuICAgICAgICAgICAgICAgIGNvbnN0IHZhbHVlID0gcmF3W2tleV07XHJcbiAgICAgICAgICAgICAgICBpZiAodmFsdWUgPT09IHVuZGVmaW5lZCkgcmV0dXJuIHVuZGVmaW5lZDtcclxuICAgICAgICAgICAgICAgIHJldHVybiBBcnJheS5pc0FycmF5KHZhbHVlKSA/IHZhbHVlLmpvaW4oXCIsIFwiKSA6IHZhbHVlO1xyXG4gICAgICAgICAgICB9XHJcbiAgICAgICAgICAgIHJldHVybiB1bmRlZmluZWQ7XHJcbiAgICAgICAgfSxcclxuICAgIH0sXHJcbiAgICBjbG9uZToge1xyXG4gICAgICAgIHZhbHVlKHRoaXM6IGFueSkge1xyXG4gICAgICAgICAgICBjb25zdCBzdGF0ZSA9IHN0YXRlT2YodGhpcyk7XHJcbiAgICAgICAgICAgIGlmIChzdGF0ZS5ib2R5VXNlZCkgdGhyb3cgbmV3IFR5cGVFcnJvcihcIkNhbm5vdCBjbG9uZSBhIFJlcXVlc3QgdGhhdCBoYXMgYWxyZWFkeSBiZWVuIHVzZWQuXCIpO1xyXG4gICAgICAgICAgICByZXR1cm4gaW5zdGFudGlhdGUoe1xyXG4gICAgICAgICAgICAgICAgLi4uc3RhdGUsXHJcbiAgICAgICAgICAgICAgICBoZWFkZXJzQ2FjaGU6IHVuZGVmaW5lZCxcclxuICAgICAgICAgICAgICAgIGJvZHlTdHJlYW1DYWNoZTogdW5kZWZpbmVkLFxyXG4gICAgICAgICAgICAgICAgYm9keVVzZWQ6IGZhbHNlLFxyXG4gICAgICAgICAgICB9KTtcclxuICAgICAgICB9LFxyXG4gICAgfSxcclxuICAgIHRleHQ6IHtcclxuICAgICAgICB2YWx1ZSh0aGlzOiBhbnkpIHtcclxuICAgICAgICAgICAgY29uc3Qgc3RhdGUgPSBzdGF0ZU9mKHRoaXMpO1xyXG4gICAgICAgICAgICBjb25zdCBlcnJvciA9IGJvZHlTaXplRXJyb3Ioc3RhdGUpO1xyXG4gICAgICAgICAgICBpZiAoZXJyb3IgIT09IHVuZGVmaW5lZCkgcmV0dXJuIFByb21pc2UucmVqZWN0KGVycm9yKTtcclxuICAgICAgICAgICAgbWFya0JvZHlVc2VkKHN0YXRlKTtcclxuICAgICAgICAgICAgaWYgKHN0YXRlLmJvZHlUZXh0ICE9PSB1bmRlZmluZWQpIHJldHVybiBQcm9taXNlLnJlc29sdmUoc3RhdGUuYm9keVRleHQpO1xyXG4gICAgICAgICAgICByZXR1cm4gZGVjb2RlVGV4dChzdGF0ZS5ib2R5Qnl0ZXMgPz8gbmV3IFVpbnQ4QXJyYXkoMCkpO1xyXG4gICAgICAgIH0sXHJcbiAgICB9LFxyXG4gICAganNvbjoge1xyXG4gICAgICAgIHZhbHVlKHRoaXM6IGFueSkge1xyXG4gICAgICAgICAgICByZXR1cm4gdGhpcy50ZXh0KCkudGhlbigodGV4dDogc3RyaW5nKSA9PiBKU09OLnBhcnNlKHRleHQpKTtcclxuICAgICAgICB9LFxyXG4gICAgfSxcclxuICAgIGFycmF5QnVmZmVyOiB7XHJcbiAgICAgICAgdmFsdWUodGhpczogYW55KSB7XHJcbiAgICAgICAgICAgIGNvbnN0IHN0YXRlID0gc3RhdGVPZih0aGlzKTtcclxuICAgICAgICAgICAgY29uc3QgZXJyb3IgPSBib2R5U2l6ZUVycm9yKHN0YXRlKTtcclxuICAgICAgICAgICAgaWYgKGVycm9yICE9PSB1bmRlZmluZWQpIHJldHVybiBQcm9taXNlLnJlamVjdChlcnJvcik7XHJcbiAgICAgICAgICAgIG1hcmtCb2R5VXNlZChzdGF0ZSk7XHJcbiAgICAgICAgICAgIGNvbnN0IGJ5dGVzID0gc3RhdGUuYm9keUJ5dGVzID8/IG5ldyBVaW50OEFycmF5KDApO1xyXG4gICAgICAgICAgICByZXR1cm4gUHJvbWlzZS5yZXNvbHZlKGJ5dGVzLmJ1ZmZlci5zbGljZShieXRlcy5ieXRlT2Zmc2V0LCBieXRlcy5ieXRlT2Zmc2V0ICsgYnl0ZXMuYnl0ZUxlbmd0aCkgYXMgQXJyYXlCdWZmZXIpO1xyXG4gICAgICAgIH0sXHJcbiAgICB9LFxyXG4gICAgYnl0ZXM6IHtcclxuICAgICAgICB2YWx1ZSh0aGlzOiBhbnkpIHtcclxuICAgICAgICAgICAgY29uc3Qgc3RhdGUgPSBzdGF0ZU9mKHRoaXMpO1xyXG4gICAgICAgICAgICBjb25zdCBlcnJvciA9IGJvZHlTaXplRXJyb3Ioc3RhdGUpO1xyXG4gICAgICAgICAgICBpZiAoZXJyb3IgIT09IHVuZGVmaW5lZCkgcmV0dXJuIFByb21pc2UucmVqZWN0KGVycm9yKTtcclxuICAgICAgICAgICAgbWFya0JvZHlVc2VkKHN0YXRlKTtcclxuICAgICAgICAgICAgcmV0dXJuIFByb21pc2UucmVzb2x2ZShzdGF0ZS5ib2R5Qnl0ZXMgPz8gbmV3IFVpbnQ4QXJyYXkoMCkpO1xyXG4gICAgICAgIH0sXHJcbiAgICB9LFxyXG4gICAgYmxvYjoge1xyXG4gICAgICAgIHZhbHVlKHRoaXM6IGFueSkge1xyXG4gICAgICAgICAgICBjb25zdCBzdGF0ZSA9IHN0YXRlT2YodGhpcyk7XHJcbiAgICAgICAgICAgIGNvbnN0IGVycm9yID0gYm9keVNpemVFcnJvcihzdGF0ZSk7XHJcbiAgICAgICAgICAgIGlmIChlcnJvciAhPT0gdW5kZWZpbmVkKSByZXR1cm4gUHJvbWlzZS5yZWplY3QoZXJyb3IpO1xyXG4gICAgICAgICAgICBtYXJrQm9keVVzZWQoc3RhdGUpO1xyXG4gICAgICAgICAgICBjb25zdCB0eXBlID0gdGhpcy5oZWFkZXJzLmdldChcImNvbnRlbnQtdHlwZVwiKSA/PyBcIlwiO1xyXG4gICAgICAgICAgICByZXR1cm4gUHJvbWlzZS5yZXNvbHZlKG5ldyBCbG9iKFsoc3RhdGUuYm9keUJ5dGVzID8/IG5ldyBVaW50OEFycmF5KDApKS5zbGljZSgpXSwgeyB0eXBlIH0pKTtcclxuICAgICAgICB9LFxyXG4gICAgfSxcclxuICAgIGZvcm1EYXRhOiB7XHJcbiAgICAgICAgdmFsdWUodGhpczogYW55KSB7XHJcbiAgICAgICAgICAgIGNvbnN0IHN0YXRlID0gc3RhdGVPZih0aGlzKTtcclxuICAgICAgICAgICAgY29uc3QgZXJyb3IgPSBib2R5U2l6ZUVycm9yKHN0YXRlKTtcclxuICAgICAgICAgICAgaWYgKGVycm9yICE9PSB1bmRlZmluZWQpIHJldHVybiBQcm9taXNlLnJlamVjdChlcnJvcik7XHJcbiAgICAgICAgICAgIG1hcmtCb2R5VXNlZChzdGF0ZSk7XHJcbiAgICAgICAgICAgIC8vIG11bHRpcGFydCDnmoTovrnnlYzlpITnkIbkuI3lgLzlvpflho3lhpnkuIDpgY3vvIzkuqTnu5nljp/nlJ/lrp7njrBcclxuICAgICAgICAgICAgY29uc3Qgc2lnbmFsU291cmNlID0gc3RhdGUuc2lnbmFsU291cmNlO1xyXG4gICAgICAgICAgICBjb25zdCBuYXRpdmUgPSBuZXcgUmVxdWVzdChzdGF0ZS51cmwsIHtcclxuICAgICAgICAgICAgICAgIG1ldGhvZDogc3RhdGUubWV0aG9kLFxyXG4gICAgICAgICAgICAgICAgaGVhZGVyczogdGhpcy5oZWFkZXJzLFxyXG4gICAgICAgICAgICAgICAgYm9keTogc3RhdGUuYm9keUJ5dGVzID8/IHVuZGVmaW5lZCxcclxuICAgICAgICAgICAgICAgIHNpZ25hbDogdHlwZW9mIHNpZ25hbFNvdXJjZSA9PT0gXCJmdW5jdGlvblwiID8gc2lnbmFsU291cmNlKCkgOiBzaWduYWxTb3VyY2Uuc2lnbmFsKCksXHJcbiAgICAgICAgICAgIH0gYXMgUmVxdWVzdEluaXQpO1xyXG4gICAgICAgICAgICByZXR1cm4gbmF0aXZlLmZvcm1EYXRhKCk7XHJcbiAgICAgICAgfSxcclxuICAgIH0sXHJcbiAgICAvLyDku6XkuIvmiJDlkZjljp/nlJ/lrp7njrDkvp3otZblhoXpg6jmp73kvY3vvIzov5nph4znu5nlh7rkuI7ljp/nlJ/pu5jorqTlgLzkuIDoh7TnmoTor7vmlbBcclxuICAgIGNhY2hlOiB7IGdldCgpIHsgcmV0dXJuIFwiZGVmYXVsdFwiOyB9IH0sXHJcbiAgICBjcmVkZW50aWFsczogeyBnZXQoKSB7IHJldHVybiBcInNhbWUtb3JpZ2luXCI7IH0gfSxcclxuICAgIGRlc3RpbmF0aW9uOiB7IGdldCgpIHsgcmV0dXJuIFwiXCI7IH0gfSxcclxuICAgIGR1cGxleDogeyBnZXQoKSB7IHJldHVybiBcImhhbGZcIjsgfSB9LFxyXG4gICAgaW50ZWdyaXR5OiB7IGdldCgpIHsgcmV0dXJuIFwiXCI7IH0gfSxcclxuICAgIGtlZXBhbGl2ZTogeyBnZXQoKSB7IHJldHVybiBmYWxzZTsgfSB9LFxyXG4gICAgbW9kZTogeyBnZXQoKSB7IHJldHVybiBcImNvcnNcIjsgfSB9LFxyXG4gICAgcmVkaXJlY3Q6IHsgZ2V0KCkgeyByZXR1cm4gXCJmb2xsb3dcIjsgfSB9LFxyXG4gICAgcmVmZXJyZXI6IHsgZ2V0KCkgeyByZXR1cm4gXCJhYm91dDpjbGllbnRcIjsgfSB9LFxyXG4gICAgcmVmZXJyZXJQb2xpY3k6IHsgZ2V0KCkgeyByZXR1cm4gXCJcIjsgfSB9LFxyXG59KTtcclxuXHJcbmNvbnN0IGluc3RhbnRpYXRlID0gKHN0YXRlOiBMaWdodHdlaWdodFJlcXVlc3RTdGF0ZSk6IE1pbGtpb1JlcXVlc3QgPT4ge1xyXG4gICAgY29uc3QgcmVxdWVzdCA9IE9iamVjdC5jcmVhdGUocmVxdWVzdFByb3RvdHlwZSkgYXMgTWlsa2lvUmVxdWVzdDtcclxuICAgIChyZXF1ZXN0IGFzIHVua25vd24gYXMgeyBba1N0YXRlXTogTGlnaHR3ZWlnaHRSZXF1ZXN0U3RhdGUgfSlba1N0YXRlXSA9IHN0YXRlO1xyXG4gICAgcmV0dXJuIHJlcXVlc3Q7XHJcbn07XHJcblxyXG5leHBvcnQgdHlwZSBMaWdodHdlaWdodFJlcXVlc3RPcHRpb25zID0ge1xyXG4gICAgbWV0aG9kOiBzdHJpbmc7XHJcbiAgICB1cmw6IHN0cmluZztcclxuICAgIC8qKiBub2RlIOeahOWOn+Wni+ivt+axguWktO+8m+aDsOaAp+eJqeWMluaIkOagh+WHhiBIZWFkZXJzICovXHJcbiAgICByYXdIZWFkZXJzPzogUmVjb3JkPHN0cmluZywgc3RyaW5nIHwgQXJyYXk8c3RyaW5nPiB8IHVuZGVmaW5lZD47XHJcbiAgICAvKiog5bey6K+75Yiw55qE6K+35rGC5L2T5a2X6IqCICovXHJcbiAgICBib2R5Qnl0ZXM/OiBVaW50OEFycmF5IHwgbnVsbDtcclxuICAgIC8qKiDlt7Lor7vliLDnmoTor7fmsYLkvZPmlofmnKzvvJvnu5nlh7rljbPop4bkuLrjgIzpgILphY3lmajlt7LpooTor7vjgI0gKi9cclxuICAgIGJvZHlUZXh0Pzogc3RyaW5nO1xyXG4gICAgLyoqIGJvZHkg6ZmQ6aKd77yI5a2X6IqC77yJ77yM6K+75Y+W5pe25by65Yi255Sf5pWIICovXHJcbiAgICBib2R5TGltaXQ/OiBudW1iZXI7XHJcbiAgICAvKiog5oOw5oCnIHNpZ25hbCDmnaXmupDvvJrlh73mlbDmiJbluKYgc2lnbmFsKCkg55qE5a+56LGhICovXHJcbiAgICBzaWduYWxTb3VyY2U/OiBTaWduYWxTb3VyY2U7XHJcbiAgICAvKiog5Y6f5aeL5aS06ZSu5piv5ZCm5bey5L+d6K+B5bCP5YaZ77yITm9kZSDnmoQgcmVxLmhlYWRlcnMg5LygIHRydWXvvIkgKi9cclxuICAgIGhlYWRlcnNBcmVMb3dlcmNhc2U/OiBib29sZWFuO1xyXG4gICAgLyoqIOmihOe9ruWtl+aute+8mui3r+W+hCAqL1xyXG4gICAgcGF0aG5hbWU/OiBzdHJpbmc7XHJcbiAgICAvKiog6aKE572u5a2X5q6177ya6Lev5b6E5q61ICovXHJcbiAgICBwYXRoQXJyYXk/OiBBcnJheTxzdHJpbmc+O1xyXG4gICAgLyoqIOmihOe9ruWtl+aute+8mk9yaWdpbiAqL1xyXG4gICAgb3JpZ2luPzogc3RyaW5nIHwgbnVsbDtcclxufTtcclxuXHJcbmV4cG9ydCBmdW5jdGlvbiBjcmVhdGVMaWdodHdlaWdodFJlcXVlc3Qob3B0aW9uczogTGlnaHR3ZWlnaHRSZXF1ZXN0T3B0aW9ucyk6IE1pbGtpb1JlcXVlc3Qge1xyXG4gICAgY29uc3Qgc3RhdGU6IExpZ2h0d2VpZ2h0UmVxdWVzdFN0YXRlID0ge1xyXG4gICAgICAgIG1ldGhvZDogb3B0aW9ucy5tZXRob2QsXHJcbiAgICAgICAgdXJsOiBvcHRpb25zLnVybCxcclxuICAgICAgICByYXdIZWFkZXJzOiBvcHRpb25zLnJhd0hlYWRlcnMgPz8ge30sXHJcbiAgICAgICAgYm9keUJ5dGVzOiBvcHRpb25zLmJvZHlCeXRlcyA/PyBudWxsLFxyXG4gICAgICAgIGJvZHlUZXh0OiBvcHRpb25zLmJvZHlUZXh0LFxyXG4gICAgICAgIGJvZHlMaW1pdDogb3B0aW9ucy5ib2R5TGltaXQgPz8gTnVtYmVyLlBPU0lUSVZFX0lORklOSVRZLFxyXG4gICAgICAgIHNpZ25hbFNvdXJjZTogb3B0aW9ucy5zaWduYWxTb3VyY2UgPz8gZGVmYXVsdFNpZ25hbFNvdXJjZSxcclxuICAgICAgICBsb3dlcmNhc2VIZWFkZXJzOiBvcHRpb25zLmhlYWRlcnNBcmVMb3dlcmNhc2UgPT09IHRydWUsXHJcbiAgICAgICAgaGVhZGVyc0NhY2hlOiB1bmRlZmluZWQsXHJcbiAgICAgICAgYm9keVN0cmVhbUNhY2hlOiB1bmRlZmluZWQsXHJcbiAgICAgICAgYm9keVVzZWQ6IGZhbHNlLFxyXG4gICAgfTtcclxuICAgIGNvbnN0IHJlcXVlc3QgPSBpbnN0YW50aWF0ZShzdGF0ZSk7XHJcbiAgICBjb25zdCBwYXRobmFtZSA9IG9wdGlvbnMucGF0aG5hbWUgPz8gbmV3IFVSTChvcHRpb25zLnVybCkucGF0aG5hbWU7XHJcbiAgICByZXF1ZXN0Ll9fcGF0aG5hbWUgPSBwYXRobmFtZTtcclxuICAgIHJlcXVlc3QuX19wYXRoQXJyYXkgPSBvcHRpb25zLnBhdGhBcnJheSA/PyBzcGxpdFBhdGgocGF0aG5hbWUpO1xyXG4gICAgcmVxdWVzdC5fX2JvZHlUZXh0ID0gb3B0aW9ucy5ib2R5VGV4dDtcclxuICAgIHJlcXVlc3QuX19vcmlnaW4gPSBvcHRpb25zLm9yaWdpbiA/PyBudWxsO1xyXG4gICAgcmV0dXJuIHJlcXVlc3Q7XHJcbn1cclxuXHJcbmV4cG9ydCB0eXBlIERlY29yYXRlUmVxdWVzdE9wdGlvbnMgPSB7XHJcbiAgICBwYXRobmFtZT86IHN0cmluZztcclxuICAgIHBhdGhBcnJheT86IEFycmF5PHN0cmluZz47XHJcbiAgICBvcmlnaW4/OiBzdHJpbmcgfCBudWxsO1xyXG4gICAgYm9keVRleHQ/OiBzdHJpbmc7XHJcbn07XHJcblxyXG4vKipcclxuICog57uZ5bmz5Y+w6Ieq5bim55qE5Y6f55SfIFJlcXVlc3Qg6KGl5LiK6aKE572u5a2X5q6144CCXHJcbiAqXHJcbiAqIOi+uee8mOi/kOihjOaXtu+8iEVkZ2VPbmXvvInmi7/liLDnmoTlsLHmmK/ljp/nlJ8gUmVxdWVzdO+8jOW5s+WPsOi0n+i0o+WNj+iurumDqOWIhu+8jFxyXG4gKiDkvYblrZfmrrXlvaLnirblv4XpobvkuI4gTm9kZSDpgILphY3lmajkuIDoh7TigJTigJTmoYbmnrblj6rorqTov5nkuIDku73lpZHnuqbjgIJcclxuICovXHJcbmV4cG9ydCBmdW5jdGlvbiBkZWNvcmF0ZVJlcXVlc3Q8VCBleHRlbmRzIFJlcXVlc3Q+KHJlcXVlc3Q6IFQsIG9wdGlvbnM/OiBEZWNvcmF0ZVJlcXVlc3RPcHRpb25zKTogVCAmIE1pbGtpb1JlcXVlc3RQcmVzZXQge1xyXG4gICAgY29uc3QgcGF0aG5hbWUgPSBvcHRpb25zPy5wYXRobmFtZSA/PyBuZXcgVVJMKHJlcXVlc3QudXJsKS5wYXRobmFtZTtcclxuICAgIChyZXF1ZXN0IGFzIE1pbGtpb1JlcXVlc3QpLl9fcGF0aG5hbWUgPSBwYXRobmFtZTtcclxuICAgIChyZXF1ZXN0IGFzIE1pbGtpb1JlcXVlc3QpLl9fcGF0aEFycmF5ID0gb3B0aW9ucz8ucGF0aEFycmF5ID8/IHNwbGl0UGF0aChwYXRobmFtZSk7XHJcbiAgICAocmVxdWVzdCBhcyBNaWxraW9SZXF1ZXN0KS5fX29yaWdpbiA9IG9wdGlvbnM/Lm9yaWdpbiA/PyByZXF1ZXN0LmhlYWRlcnMuZ2V0KFwib3JpZ2luXCIpO1xyXG4gICAgaWYgKG9wdGlvbnM/LmJvZHlUZXh0ICE9PSB1bmRlZmluZWQpIChyZXF1ZXN0IGFzIE1pbGtpb1JlcXVlc3QpLl9fYm9keVRleHQgPSBvcHRpb25zLmJvZHlUZXh0O1xyXG4gICAgcmV0dXJuIHJlcXVlc3QgYXMgVCAmIE1pbGtpb1JlcXVlc3RQcmVzZXQ7XHJcbn1cclxuIiwiaW1wb3J0IHR5cGUgeyBJbmNvbWluZ01lc3NhZ2UsIFNlcnZlclJlc3BvbnNlIH0gZnJvbSBcIm5vZGU6aHR0cFwiO1xyXG5pbXBvcnQgeyBjcmVhdGVEaXNjb25uZWN0Q29udHJvbGxlciwgdHlwZSBEaXNjb25uZWN0Q29udHJvbGxlciB9IGZyb20gXCIuL2Rpc2Nvbm5lY3QudHNcIjtcclxuaW1wb3J0IHsgY3JlYXRlTGlnaHR3ZWlnaHRSZXF1ZXN0LCBzcGxpdFBhdGggfSBmcm9tIFwiLi9yZXF1ZXN0LnRzXCI7XHJcbmltcG9ydCB0eXBlIHsgTWlsa2lvUmVxdWVzdCB9IGZyb20gXCIuL3JlcXVlc3QudHNcIjtcclxuXHJcbi8qKlxyXG4gKiDlvZLlj6PnmoQgTm9kZSDpgILphY3lmajjgIJcclxuICpcclxuICog5Zub5LiqIEhUVFAg5YWl5Y+j77yIZGV2IHNlcnZlcuOAgeeUn+S6pyBydW4udHPjgIFjb29rYm9vay1zZXJ2ZXLjgIHovrnnvJjov5DooYzml7bvvInmraTliY3lkITlhpnkuIDku71cclxuICog5Y2P6K6u57+76K+R5LiO5pat6L+e5Yik5a6a77yM6KGM5Li65bm25LiN5LiA6Ie04oCU4oCU44CM6YCC6YWN5Zmo5LuO5rKh5oqKIHJlcXVlc3Quc2lnbmFsIOaOpeWIsOS8muivneOAjeWwseaYr+i/meS5iOadpeeahOOAglxyXG4gKiDov5nph4zmiornv7vor5HmlLblnKjkuIDlpITvvJrlhaXlj6Plj6rotJ/otKPmioogbm9kZSDnmoTor7fmsYLkuqTov5vmnaXjgIHmiornu5Pmnpzlhpnlm57ljrvjgIJcclxuICpcclxuICog5qGG5p625bGC5raI6LS555qE6aKE572u5a2X5q6177yIYF9fcGF0aG5hbWVgIC8gYF9fcGF0aEFycmF5YCAvIGBfX2JvZHlUZXh0YCAvIGBfX29yaWdpbmDvvIlcclxuICog55Sx5pys6YCC6YWN5Zmo5YaZ5aW977yb5qGG5p625ZyoIHJhd1Jlc3BvbnNlIOaooeW8j+S4i+i/lOWbniBgeyBfX3Jhd1Jlc3BvbnNlLCBib2R5LCBzdGF0dXMsIGhlYWRlcnMgfWDvvIxcclxuICog55Sx5pys6YCC6YWN5Zmo5YaZ5Zue44CC6L+Z5p2h5Y+N5ZCR5Y2P6K6u5L+d55WZ77ya5a6D5pivIE1pbGtpbyDoh6rlt7HnmoTkvJjljJbvvIzkuI7mlq3ov57or63kuYnml6DlhbPjgIJcclxuICovXHJcblxyXG4vKiog5Y+N5ZCR5Y2P6K6u77ya5qGG5p625ZyoIHJhd1Jlc3BvbnNlIOaooeW8j+S4i+i/lOWbnuWug++8jOiAjOS4jeaYryBSZXNwb25zZeOAgiAqL1xyXG5leHBvcnQgdHlwZSBSYXdSZXNwb25zZVBheWxvYWQgPSB7XHJcbiAgICBfX3Jhd1Jlc3BvbnNlOiB0cnVlO1xyXG4gICAgYm9keTogc3RyaW5nIHwgVWludDhBcnJheSB8IEFycmF5QnVmZmVyIHwgQmxvYiB8IG51bGw7XHJcbiAgICBzdGF0dXM6IG51bWJlcjtcclxuICAgIGhlYWRlcnM6IFJlY29yZDxzdHJpbmcsIHN0cmluZz47XHJcbn07XHJcblxyXG5leHBvcnQgdHlwZSBNaWxraW9GZXRjaE9wdGlvbnMgPSB7XHJcbiAgICAvKiog6YCC6YWN5Zmo6YCg5aW955qE6K+35rGC77ya6aKE572u5a2X5q615bey5bCx5L2N77yM5qGG5p6255u05o6l6K+7ICovXHJcbiAgICByZXF1ZXN0OiBNaWxraW9SZXF1ZXN0O1xyXG4gICAgZW52PzogUmVjb3JkPHN0cmluZywgdW5rbm93bj47XHJcbiAgICBlbnZNb2RlPzogc3RyaW5nO1xyXG4gICAgcmF3UmVzcG9uc2U/OiBib29sZWFuO1xyXG59O1xyXG5cclxuLyoqXHJcbiAqIOahhuaetueahOWPluWFpeWPo++8muS4jiBsaXN0ZW5lci5mZXRjaCDlkIzlvaLjgIJcclxuICpcclxuICog5YWB6K645ZCM5q2l6L+U5Zue5YC877yabGlzdGVuZXIg5a+55Y+v5ZCM5q2l5a6M5oiQ55qEIGFjdGlvbiDnm7TmjqXov5Tlm57lk43lupTvvIzkuI3kuqfnlJ8gUHJvbWlzZe+8jFxyXG4gKiDpgILphY3lmajmjIkgdGhlbmFibGUg5Yik5a6a77yM5Y+q5pyJ55yf5q2j5byC5q2l55qE6Lev5b6E5omN562J5b6F44CCXHJcbiAqL1xyXG5leHBvcnQgdHlwZSBNaWxraW9GZXRjaCA9IChvcHRpb25zOiBNaWxraW9GZXRjaE9wdGlvbnMpID0+IFJlc3BvbnNlIHwgUmF3UmVzcG9uc2VQYXlsb2FkIHwgUHJvbWlzZTxSZXNwb25zZSB8IFJhd1Jlc3BvbnNlUGF5bG9hZD47XHJcblxyXG5leHBvcnQgdHlwZSBOb2RlQWRhcHRlck9wdGlvbnMgPSB7XHJcbiAgICAvKiog6YCP5Lyg57uZ5qGG5p6255qE546v5aKD5Y+Y6YePICovXHJcbiAgICBlbnY/OiBSZWNvcmQ8c3RyaW5nLCB1bmtub3duPjtcclxuICAgIC8qKiDpgI/kvKDnu5nmoYbmnrbnmoTov5DooYzmqKHlvI8gKi9cclxuICAgIGVudk1vZGU/OiBzdHJpbmc7XHJcbiAgICAvKiog6LWwIHJhd1Jlc3BvbnNlIOWPjeWQkeWNj+iuru+8iOahhuaetuS4jeaehOmAoCBSZXNwb25zZe+8jOeUsemAgumFjeWZqOWGmeWbnu+8iSAqL1xyXG4gICAgcmF3UmVzcG9uc2U/OiBib29sZWFuO1xyXG4gICAgLyoqIGJvZHkg6ZmQ6aKd77yI5a2X6IqC77yJ77ya6K+75Y+W5pe25by65Yi255Sf5pWIICovXHJcbiAgICBib2R5TGltaXQ/OiBudW1iZXI7XHJcbn07XHJcblxyXG5leHBvcnQgdHlwZSBOb2RlQWRhcHRlciA9IHtcclxuICAgIC8qKlxyXG4gICAgICog5aSE55CG5LiA5LiqIG5vZGU6aHR0cCDor7fmsYLvvJrnv7vor5HlhaXnq5njgIHosIPnlKjmoYbmnrbjgIHlhpnlm57lk43lupTjgIJcclxuICAgICAqXHJcbiAgICAgKiDlkIzmraXlrozmiJDot6/lvoTvvIjpooTor7vor7fmsYLkvZPkuJTmoYbmnrblkIzmraXov5Tlm57lk43lupTvvInnm7TmjqXlnKjlkIzkuIDova7kuovku7blm57osIPph4zlhpnlm57vvIzov5Tlm54gdm9pZO+8m1xyXG4gICAgICog5Y+q5pyJ6K+75rWB5byP5ZON5bqU5L2T5oiW5byC5q2l6Lev5b6E5omN6L+U5ZueIFByb21pc2XjgIJcclxuICAgICAqL1xyXG4gICAgaGFuZGxlKHJlcTogSW5jb21pbmdNZXNzYWdlLCByZXM6IFNlcnZlclJlc3BvbnNlKTogUHJvbWlzZTx2b2lkPiB8IHZvaWQ7XHJcbn07XHJcblxyXG5jb25zdCBpc1Jhd1BheWxvYWQgPSAodmFsdWU6IFJlc3BvbnNlIHwgUmF3UmVzcG9uc2VQYXlsb2FkKTogdmFsdWUgaXMgUmF3UmVzcG9uc2VQYXlsb2FkID0+XHJcbiAgICB0eXBlb2YgdmFsdWUgPT09IFwib2JqZWN0XCIgJiYgdmFsdWUgIT09IG51bGwgJiYgKHZhbHVlIGFzIFJhd1Jlc3BvbnNlUGF5bG9hZCkuX19yYXdSZXNwb25zZSA9PT0gdHJ1ZTtcclxuXHJcbi8qKiDmoIflh4YgSGVhZGVycyDihpIgbm9kZSDnmoTlk43lupTlpLTvvJvph43lpI3nmoTlpLTogZrmiJDmlbDnu4TjgIIgKi9cclxuY29uc3QgdG9Ob2RlSGVhZGVycyA9IChoZWFkZXJzOiBIZWFkZXJzKTogUmVjb3JkPHN0cmluZywgc3RyaW5nIHwgQXJyYXk8c3RyaW5nPj4gPT4ge1xyXG4gICAgY29uc3QgcmVzdWx0OiBSZWNvcmQ8c3RyaW5nLCBzdHJpbmcgfCBBcnJheTxzdHJpbmc+PiA9IHt9O1xyXG4gICAgZm9yIChjb25zdCBba2V5LCB2YWx1ZV0gb2YgaGVhZGVycykge1xyXG4gICAgICAgIGNvbnN0IGV4aXN0aW5nID0gcmVzdWx0W2tleV07XHJcbiAgICAgICAgaWYgKGV4aXN0aW5nID09PSB1bmRlZmluZWQpIHJlc3VsdFtrZXldID0gdmFsdWU7XHJcbiAgICAgICAgZWxzZSBpZiAoQXJyYXkuaXNBcnJheShleGlzdGluZykpIGV4aXN0aW5nLnB1c2godmFsdWUpO1xyXG4gICAgICAgIGVsc2UgcmVzdWx0W2tleV0gPSBbZXhpc3RpbmcsIHZhbHVlXTtcclxuICAgIH1cclxuICAgIHJldHVybiByZXN1bHQ7XHJcbn07XHJcblxyXG4vKipcclxuICog5Li65Y+v5a6a6ZW/55qE6K+35rGC5L2T6KGl5LiKIENvbnRlbnQtTGVuZ3Ro44CCXHJcbiAqXHJcbiAqIOayoeacieWug+aXtiBOb2RlIOS8mumAgOWMluS4uiBjaHVua2VkIOe8luegge+8muWTjeW6lOWPmOaIkOOAjOWktCArIOWIhuWdlyArIOe7k+adn+Wdl+OAjeeahOWkmuauteWGmeWFpeOAglxyXG4gKiDlrZfnrKbkuLIv5a2X6IqCL0Jsb2Ig55qE6ZW/5bqm5piv5bey55+l55qE77yM6KGl5LiK5aS06K6p5ZON5bqU6LWw5a6a6ZW/5Y2V5qyh5Y+R6YCB44CCXHJcbiAqIOiwg+eUqOaWueW3suaYvuW8j+e7meWHuiBDb250ZW50LUxlbmd0aCDmiJYgVHJhbnNmZXItRW5jb2Rpbmcg5pe25L+d5oyB5Y6f5qC344CCXHJcbiAqL1xyXG5jb25zdCBhZGRDb250ZW50TGVuZ3RoID0gKHN0YXR1czogbnVtYmVyLCBoZWFkZXJzOiBSZWNvcmQ8c3RyaW5nLCBzdHJpbmc+LCBib2R5OiBSYXdSZXNwb25zZVBheWxvYWRbXCJib2R5XCJdKTogdm9pZCA9PiB7XHJcbiAgICBpZiAoc3RhdHVzID09PSAyMDQgfHwgc3RhdHVzID09PSAzMDQpIHJldHVybjtcclxuICAgIGlmIChib2R5ID09PSBudWxsIHx8IGJvZHkgPT09IHVuZGVmaW5lZCkgcmV0dXJuO1xyXG4gICAgLy8g5bi46KeB5aS05ZCN55u05o6l5Yik5pat77ya55yB5o6J5q+P5ZON5bqU6YGN5Y6G6ZSu5LiOIHRvTG93ZXJDYXNlIOeahOWtl+espuS4suWIhumFjVxyXG4gICAgaWYgKFwiQ29udGVudC1MZW5ndGhcIiBpbiBoZWFkZXJzIHx8IFwiY29udGVudC1sZW5ndGhcIiBpbiBoZWFkZXJzIHx8IFwiVHJhbnNmZXItRW5jb2RpbmdcIiBpbiBoZWFkZXJzIHx8IFwidHJhbnNmZXItZW5jb2RpbmdcIiBpbiBoZWFkZXJzKSByZXR1cm47XHJcbiAgICBsZXQgbGVuZ3RoOiBudW1iZXIgfCB1bmRlZmluZWQ7XHJcbiAgICBpZiAodHlwZW9mIGJvZHkgPT09IFwic3RyaW5nXCIpIGxlbmd0aCA9IEJ1ZmZlci5ieXRlTGVuZ3RoKGJvZHksIFwidXRmLThcIik7XHJcbiAgICBlbHNlIGlmIChib2R5IGluc3RhbmNlb2YgVWludDhBcnJheSkgbGVuZ3RoID0gYm9keS5ieXRlTGVuZ3RoO1xyXG4gICAgZWxzZSBpZiAoYm9keSBpbnN0YW5jZW9mIEFycmF5QnVmZmVyKSBsZW5ndGggPSBib2R5LmJ5dGVMZW5ndGg7XHJcbiAgICBlbHNlIGlmICh0eXBlb2YgQmxvYiAhPT0gXCJ1bmRlZmluZWRcIiAmJiBib2R5IGluc3RhbmNlb2YgQmxvYikgbGVuZ3RoID0gYm9keS5zaXplO1xyXG4gICAgaWYgKGxlbmd0aCAhPT0gdW5kZWZpbmVkKSBoZWFkZXJzW1wiQ29udGVudC1MZW5ndGhcIl0gPSBTdHJpbmcobGVuZ3RoKTtcclxufTtcclxuXHJcbi8qKiDlhpnlm57ljp/lp4vlk43lupTkvZPvvJvlj6rmnIkgQmxvYiDpnIDopoHlvILmraXlj5blrZfoioLjgILov5Tlm54gUHJvbWlzZSDku4UgQmxvYiDlnLrmma/kuqfnlJ/jgIIgKi9cclxuY29uc3Qgd3JpdGVSYXdCb2R5ID0gKHJlczogU2VydmVyUmVzcG9uc2UsIGJvZHk6IFJhd1Jlc3BvbnNlUGF5bG9hZFtcImJvZHlcIl0pOiBQcm9taXNlPHZvaWQ+IHwgdW5kZWZpbmVkID0+IHtcclxuICAgIGlmIChib2R5ID09PSBudWxsIHx8IGJvZHkgPT09IHVuZGVmaW5lZCkge1xyXG4gICAgICAgIHJlcy5lbmQoKTtcclxuICAgICAgICByZXR1cm4gdW5kZWZpbmVkO1xyXG4gICAgfVxyXG4gICAgaWYgKHR5cGVvZiBib2R5ID09PSBcInN0cmluZ1wiKSB7XHJcbiAgICAgICAgLy8gZW5kKHN0cmluZykg5YaF6YOo5oyJIHV0Zi04IOe8luegge+8jOecgeaOiSBCdWZmZXIuZnJvbSDnmoTkuIDmrKHliIbphY3kuI7mi7fotJ3vvJtcclxuICAgICAgICAvLyDkuI3kvKAgZW5jb2Rpbmcg6L+Y6K6pIE5vZGUg55qEIF9zZW5kIOi1sOOAjOWTjeW6lOWktCArIOato+aWh+aLvOaIkOS4gOS4quWtl+espuS4suOAjeeahOWNleasoeWGmeWFpe+8jFxyXG4gICAgICAgIC8vIOS8oOWFpSAndXRmLTgnIOS8muiuqeWug+mAgOWbnuaIkOWTjeW6lOWktOS4juato+aWh+WIhuW8gOWGmeWFpe+8iHdyaXRldiDlpJrmrrXlhpnvvInjgIJcclxuICAgICAgICByZXMuZW5kKGJvZHkpO1xyXG4gICAgICAgIHJldHVybiB1bmRlZmluZWQ7XHJcbiAgICB9XHJcbiAgICBpZiAoYm9keSBpbnN0YW5jZW9mIFVpbnQ4QXJyYXkpIHtcclxuICAgICAgICByZXMuZW5kKGJvZHkpO1xyXG4gICAgICAgIHJldHVybiB1bmRlZmluZWQ7XHJcbiAgICB9XHJcbiAgICBpZiAoYm9keSBpbnN0YW5jZW9mIEFycmF5QnVmZmVyKSB7XHJcbiAgICAgICAgcmVzLmVuZChCdWZmZXIuZnJvbShib2R5KSk7XHJcbiAgICAgICAgcmV0dXJuIHVuZGVmaW5lZDtcclxuICAgIH1cclxuICAgIGlmICh0eXBlb2YgQmxvYiAhPT0gXCJ1bmRlZmluZWRcIiAmJiBib2R5IGluc3RhbmNlb2YgQmxvYikge1xyXG4gICAgICAgIHJldHVybiBib2R5LmFycmF5QnVmZmVyKCkudGhlbigoYnVmZmVyKSA9PiB7XHJcbiAgICAgICAgICAgIHJlcy5lbmQoQnVmZmVyLmZyb20oYnVmZmVyKSk7XHJcbiAgICAgICAgfSk7XHJcbiAgICB9XHJcbiAgICByZXMuZW5kKGJvZHkgYXMgYW55KTtcclxuICAgIHJldHVybiB1bmRlZmluZWQ7XHJcbn07XHJcblxyXG4vKiog6IOM5Y6L77yad3JpdGUg6L+U5ZueIGZhbHNlIOaXtuetiSBkcmFpbu+8m+i/nuaOpeWQjOaXtuaWreS6huWwseS4jeimgeWGjeetieOAgiAqL1xyXG5jb25zdCB3YWl0RHJhaW4gPSAocmVzOiBTZXJ2ZXJSZXNwb25zZSk6IFByb21pc2U8dm9pZD4gPT5cclxuICAgIG5ldyBQcm9taXNlPHZvaWQ+KChyZXNvbHZlKSA9PiB7XHJcbiAgICAgICAgY29uc3Qgb25EcmFpbiA9ICgpID0+IHtcclxuICAgICAgICAgICAgcmVzLm9mZihcImNsb3NlXCIsIG9uQ2xvc2UpO1xyXG4gICAgICAgICAgICByZXNvbHZlKCk7XHJcbiAgICAgICAgfTtcclxuICAgICAgICBjb25zdCBvbkNsb3NlID0gKCkgPT4ge1xyXG4gICAgICAgICAgICByZXMub2ZmKFwiZHJhaW5cIiwgb25EcmFpbik7XHJcbiAgICAgICAgICAgIHJlc29sdmUoKTtcclxuICAgICAgICB9O1xyXG4gICAgICAgIHJlcy5vbmNlKFwiZHJhaW5cIiwgb25EcmFpbik7XHJcbiAgICAgICAgcmVzLm9uY2UoXCJjbG9zZVwiLCBvbkNsb3NlKTtcclxuICAgIH0pO1xyXG5cclxudHlwZSBCb2R5UmVzdWx0ID0ge1xyXG4gICAgYnl0ZXM6IFVpbnQ4QXJyYXkgfCBudWxsO1xyXG4gICAgdGV4dDogc3RyaW5nO1xyXG4gICAgdG9vTGFyZ2U6IGJvb2xlYW47XHJcbn07XHJcblxyXG4vKipcclxuICog6K+35rGC57qn6YCC6YWN5Zmo54q25oCB44CCXHJcbiAqXHJcbiAqIOaMguWcqCByZXEg5LiOIHJlcyDnmoTnrKblj7fplK7kuIrvvIzmqKHlnZfnuqfnmoTlhbHkuqvkuovku7blm57osIPpgJrov4cgdGhpcyDlj5blm57vvJpcclxuICog5q+P6K+35rGC5LiN5YaN5Li6IGNsb3NlIC8gZXJyb3IgLyBkYXRhIC8gZW5kIOWQhOW7uuS4gOS4qumXreWMhe+8iGVzYnVpbGQga2VlcE5hbWVzIOeahOaehOW7uui/mOS8mlxyXG4gKiDlr7nmr4/kuKrmlrDlh73mlbDlgZogZGVmaW5lUHJvcGVydHnvvIzov5nkupvpl63ljIXmnKzouqvlsLHmmK/lj6/op4LnmoTlvIDplIDvvInjgIJcclxuICovXHJcbnR5cGUgQWRhcHRlclN0YXRlID0ge1xyXG4gICAgZGlzY29ubmVjdDogRGlzY29ubmVjdENvbnRyb2xsZXI7XHJcbiAgICByZXNwb25zZVJlYWRlcjogUmVhZGFibGVTdHJlYW1EZWZhdWx0UmVhZGVyPFVpbnQ4QXJyYXk+IHwgdW5kZWZpbmVkO1xyXG4gICAgcmVzcG9uc2VGaW5pc2hlZDogYm9vbGVhbjtcclxuICAgIHJlcTogSW5jb21pbmdNZXNzYWdlO1xyXG4gICAgcmVzOiBTZXJ2ZXJSZXNwb25zZTtcclxuICAgIGJvZHlMaW1pdDogbnVtYmVyO1xyXG4gICAgYm9keUNodW5rczogQXJyYXk8QnVmZmVyPiB8IHVuZGVmaW5lZDtcclxuICAgIGJvZHlTaXplOiBudW1iZXI7XHJcbiAgICBib2R5VG9vTGFyZ2U6IGJvb2xlYW47XHJcbiAgICBib2R5RmluaXNoZWQ6IGJvb2xlYW47XHJcbiAgICBib2R5RGVjbGFyZWRMZW5ndGg6IG51bWJlcjtcclxuICAgIC8qKiDor7fmsYLkvZPlsLHnu6rlkI7nu6fnu63lpITnkIbnmoTlhbHkuqvlh73mlbDvvJrnlLHpgILphY3lmajlrp7kvovmj5DkvpvvvIzpgb/lhY3mr4/or7fmsYLliJvlu7rnu63lu7bpl63ljIUgKi9cclxuICAgIGNvbnRpbnVlUmVxdWVzdDogKHN0YXRlOiBBZGFwdGVyU3RhdGUsIGJvZHk6IEJvZHlSZXN1bHQpID0+IFByb21pc2U8dm9pZD4gfCB2b2lkO1xyXG59O1xyXG5cclxuY29uc3Qga0FkYXB0ZXJTdGF0ZSA9IFN5bWJvbChcIm1pbGtpby5hZGFwdGVyLnN0YXRlXCIpO1xyXG5cclxuLyoqIOWTjeW6lOS+pyBjYW5jZWzvvJrmlq3ov57ml7blj5bmtojlk43lupTkvZMgcmVhZGVy77yM5qGG5p6255qEIFJlYWRhYmxlU3RyZWFtIOaJjeS8muaUtuWIsCBjYW5jZWwg5Zue6LCDICovXHJcbmNvbnN0IGNhbmNlbEFkYXB0ZXJSZWFkZXIgPSAoc3RhdGU6IEFkYXB0ZXJTdGF0ZSk6IHZvaWQgPT4ge1xyXG4gICAgY29uc3QgcmVhZGVyID0gc3RhdGUucmVzcG9uc2VSZWFkZXI7XHJcbiAgICBpZiAocmVhZGVyID09PSB1bmRlZmluZWQpIHJldHVybjtcclxuICAgIHN0YXRlLnJlc3BvbnNlUmVhZGVyID0gdW5kZWZpbmVkO1xyXG4gICAgdm9pZCByZWFkZXIuY2FuY2VsKHN0YXRlLmRpc2Nvbm5lY3QucmVhc29uKS5jYXRjaCgoKSA9PiB7IH0pO1xyXG59O1xyXG5cclxuY29uc3QgcmVzcG9uZFJlcXVlc3RUb29MYXJnZSA9IChzdGF0ZTogQWRhcHRlclN0YXRlKTogdm9pZCA9PiB7XHJcbiAgICBjb25zdCByZXMgPSBzdGF0ZS5yZXM7XHJcbiAgICBpZiAocmVzLmhlYWRlcnNTZW50IHx8IHJlcy53cml0YWJsZUVuZGVkKSByZXR1cm47XHJcbiAgICByZXMuc3RhdHVzQ29kZSA9IDQxMztcclxuICAgIHJlcy5zZXRIZWFkZXIoXCJDb250ZW50LVR5cGVcIiwgXCJhcHBsaWNhdGlvbi9qc29uXCIpO1xyXG4gICAgcmVzLmVuZChKU09OLnN0cmluZ2lmeSh7XHJcbiAgICAgICAgc3VjY2VzczogZmFsc2UsXHJcbiAgICAgICAgZXhlY3V0ZUlkOiBcIlwiLFxyXG4gICAgICAgIGVycm9yOiB7IGtpbmQ6IFwiZmFpbFwiLCBjb2RlOiBcIlJFUVVFU1RfVE9PX0xBUkdFXCIsIGRhdGE6IHsgbWF4Qm9keVNpemU6IHN0YXRlLmJvZHlMaW1pdCB9IH0sXHJcbiAgICB9KSk7XHJcbn07XHJcblxyXG4vKipcclxuICog6K+35rGC5L2T6LaF6ZmQ5pe255qE5pS25bC+44CCXHJcbiAqXHJcbiAqIOagh+iusOe7k+adn+W5tuS4ouW8g+W3suaUtumbhueahOWdl++8muWQjue7rSBkYXRhIC8gZW5kIOS6i+S7tueci+WIsCBib2R5RmluaXNoZWQg5ZCO5LiN5YaN57un57ut5aSE55CG6K+35rGC77yMXHJcbiAqIDQxMyDnlLHosIPnlKjmlrnntKfmjqXnnYDlhpnlm57vvIzliankvZnor7fmsYLmlbDmja7nu6fnu63mjpLnqbrvvIjkuI3mjpLnqbrnmoTor50gVENQIFJTVCDkvJrmiqLlnKjlk43lupTkuYvliY3liLDovr7vvInjgIJcclxuICovXHJcbmNvbnN0IGFib3J0QWRhcHRlclJlcXVlc3RUb29MYXJnZSA9IChzdGF0ZTogQWRhcHRlclN0YXRlKTogdm9pZCA9PiB7XHJcbiAgICBpZiAoc3RhdGUuYm9keUZpbmlzaGVkKSByZXR1cm47XHJcbiAgICBzdGF0ZS5ib2R5RmluaXNoZWQgPSB0cnVlO1xyXG4gICAgc3RhdGUuYm9keVRvb0xhcmdlID0gdHJ1ZTtcclxuICAgIGlmIChzdGF0ZS5ib2R5Q2h1bmtzICE9PSB1bmRlZmluZWQpIHN0YXRlLmJvZHlDaHVua3MubGVuZ3RoID0gMDtcclxufTtcclxuXHJcbmNvbnN0IG9uQWRhcHRlclJlc3BvbnNlQ2xvc2UgPSBmdW5jdGlvbiAodGhpczogYW55KTogdm9pZCB7XHJcbiAgICBjb25zdCBzdGF0ZSA9IHRoaXNba0FkYXB0ZXJTdGF0ZV0gYXMgQWRhcHRlclN0YXRlIHwgdW5kZWZpbmVkO1xyXG4gICAgaWYgKHN0YXRlID09PSB1bmRlZmluZWQgfHwgc3RhdGUucmVzcG9uc2VGaW5pc2hlZCkgcmV0dXJuO1xyXG4gICAgLy8gSFRUUC8yIOeahCBSU1RfU1RSRUFNIOWNleeLrOWIpOWumu+8mua1geiiq+mHjee9ruaXtiB3cml0YWJsZUZpbmlzaGVkIOS4jeWPr+mdoFxyXG4gICAgY29uc3QgaHR0cDJTdHJlYW0gPSB0aGlzLnN0cmVhbSBhcyB7IHJzdENvZGU/OiBudW1iZXIgfSB8IHVuZGVmaW5lZDtcclxuICAgIGlmIChodHRwMlN0cmVhbSAhPT0gdW5kZWZpbmVkICYmIHR5cGVvZiBodHRwMlN0cmVhbS5yc3RDb2RlID09PSBcIm51bWJlclwiICYmIGh0dHAyU3RyZWFtLnJzdENvZGUgIT09IDApIHtcclxuICAgICAgICBzdGF0ZS5kaXNjb25uZWN0LmFib3J0KFwiY29ubmVjdGlvbi1jbG9zZWRcIiwgXCJIVFRQLzIgUlNUX1NUUkVBTShcIiArIGh0dHAyU3RyZWFtLnJzdENvZGUgKyBcIilcIik7XHJcbiAgICAgICAgY2FuY2VsQWRhcHRlclJlYWRlcihzdGF0ZSk7XHJcbiAgICAgICAgcmV0dXJuO1xyXG4gICAgfVxyXG4gICAgLy8gTm9kZSDnmoQgU2VydmVyUmVzcG9uc2Ug5Zyo5q2j5bi4IGVuZCgpIOS5i+WQjuS4juWuouaIt+err+aWreW8gOWQjumDveS8muinpuWPkSBjbG9zZe+8jFxyXG4gICAgLy8g6Z2gIHdyaXRhYmxlRmluaXNoZWQg5Yy65YiG77ya5a6i5oi356uv5o+Q5YmN5pat5byA5pe25Li6IGZhbHNl77yM5q2j5bi457uT5p2f5pe25Li6IHRydWVcclxuICAgIGlmICh0aGlzLndyaXRhYmxlRmluaXNoZWQgPT09IHRydWUpIHJldHVybjtcclxuICAgIHN0YXRlLmRpc2Nvbm5lY3QuYWJvcnQoXCJjb25uZWN0aW9uLWNsb3NlZFwiLCBcIuWuouaIt+err+aPkOWJjeWFs+mXrei/nuaOpVwiKTtcclxuICAgIGNhbmNlbEFkYXB0ZXJSZWFkZXIoc3RhdGUpO1xyXG59O1xyXG5cclxuY29uc3Qgb25BZGFwdGVyUmVzcG9uc2VFcnJvciA9IGZ1bmN0aW9uICh0aGlzOiBhbnksIGVycm9yOiBFcnJvcik6IHZvaWQge1xyXG4gICAgY29uc3Qgc3RhdGUgPSB0aGlzW2tBZGFwdGVyU3RhdGVdIGFzIEFkYXB0ZXJTdGF0ZSB8IHVuZGVmaW5lZDtcclxuICAgIGlmIChzdGF0ZSA9PT0gdW5kZWZpbmVkKSByZXR1cm47XHJcbiAgICBzdGF0ZS5kaXNjb25uZWN0LmFib3J0KFwiY29ubmVjdGlvbi1lcnJvclwiLCBcIuWTjeW6lOWGmeWFpeWksei0pe+8mlwiICsgZXJyb3IubWVzc2FnZSwgZXJyb3IpO1xyXG4gICAgY2FuY2VsQWRhcHRlclJlYWRlcihzdGF0ZSk7XHJcbn07XHJcblxyXG5jb25zdCBvbkFkYXB0ZXJSZXF1ZXN0RXJyb3IgPSBmdW5jdGlvbiAodGhpczogYW55LCBlcnJvcjogRXJyb3IpOiB2b2lkIHtcclxuICAgIGNvbnN0IHN0YXRlID0gdGhpc1trQWRhcHRlclN0YXRlXSBhcyBBZGFwdGVyU3RhdGUgfCB1bmRlZmluZWQ7XHJcbiAgICBpZiAoc3RhdGUgPT09IHVuZGVmaW5lZCkgcmV0dXJuO1xyXG4gICAgc3RhdGUuZGlzY29ubmVjdC5hYm9ydChcImNvbm5lY3Rpb24tZXJyb3JcIiwgXCLor7fmsYLor7vlj5blpLHotKXvvJpcIiArIGVycm9yLm1lc3NhZ2UsIGVycm9yKTtcclxuICAgIC8vIOivu+S9k+Wksei0pe+8muagh+iusOe7k+adn+W5tuS4ouW8g+WNiuaIquaVsOaNru+8jOWQjue7rSBlbmQg5LqL5Lu25LiN5YaN57un57ut5aSE55CG6K+35rGCXHJcbiAgICBzdGF0ZS5ib2R5RmluaXNoZWQgPSB0cnVlO1xyXG4gICAgc3RhdGUuYm9keUNodW5rcyA9IHVuZGVmaW5lZDtcclxufTtcclxuXHJcbmNvbnN0IGZpbmlzaEFkYXB0ZXJCb2R5ID0gKHN0YXRlOiBBZGFwdGVyU3RhdGUpOiB2b2lkID0+IHtcclxuICAgIGlmIChzdGF0ZS5ib2R5RmluaXNoZWQpIHJldHVybjtcclxuICAgIHN0YXRlLmJvZHlGaW5pc2hlZCA9IHRydWU7XHJcbiAgICBjb25zdCBjaHVua3MgPSBzdGF0ZS5ib2R5Q2h1bmtzO1xyXG4gICAgc3RhdGUuYm9keUNodW5rcyA9IHVuZGVmaW5lZDtcclxuICAgIGxldCBib2R5OiBCb2R5UmVzdWx0O1xyXG4gICAgaWYgKHN0YXRlLmJvZHlUb29MYXJnZSB8fCBjaHVua3MgPT09IHVuZGVmaW5lZCkge1xyXG4gICAgICAgIGJvZHkgPSB7IGJ5dGVzOiBudWxsLCB0ZXh0OiBcIlwiLCB0b29MYXJnZTogdHJ1ZSB9O1xyXG4gICAgfSBlbHNlIHtcclxuICAgICAgICAvLyDljZXlnZfmmK/luLjop4Hmg4XlvaLvvIjlsI8gSlNPTiDor7fmsYLkvZPlj6rop6blj5HkuIDmrKEgZGF0Ye+8ie+8muecgeaOiSBCdWZmZXIuY29uY2F0IOeahOaLt+i0nVxyXG4gICAgICAgIGNvbnN0IGJ5dGVzID0gY2h1bmtzLmxlbmd0aCA9PT0gMCA/IG51bGwgOiBjaHVua3MubGVuZ3RoID09PSAxID8gY2h1bmtzWzBdISA6IEJ1ZmZlci5jb25jYXQoY2h1bmtzKTtcclxuICAgICAgICBib2R5ID0geyBieXRlcywgdGV4dDogYnl0ZXMgPT09IG51bGwgPyBcIlwiIDogYnl0ZXMudG9TdHJpbmcoXCJ1dGYtOFwiKSwgdG9vTGFyZ2U6IGZhbHNlIH07XHJcbiAgICB9XHJcbiAgICAvLyDor7fmsYLkvZPlsLHnu6rlkI7nm7TmjqXlnKjlvZPliY3kuovku7blm57osIPph4znu6fnu63lpITnkIbvvIzkuI3kuqfnlJ8gUHJvbWlzZSDkuI7lvq7ku7vliqFcclxuICAgIHZvaWQgc3RhdGUuY29udGludWVSZXF1ZXN0KHN0YXRlLCBib2R5KTtcclxufTtcclxuXHJcbmNvbnN0IG9uQWRhcHRlckJvZHlEYXRhID0gZnVuY3Rpb24gKHRoaXM6IGFueSwgY2h1bms6IEJ1ZmZlcik6IHZvaWQge1xyXG4gICAgY29uc3Qgc3RhdGUgPSB0aGlzW2tBZGFwdGVyU3RhdGVdIGFzIEFkYXB0ZXJTdGF0ZSB8IHVuZGVmaW5lZDtcclxuICAgIGlmIChzdGF0ZSA9PT0gdW5kZWZpbmVkIHx8IHN0YXRlLmJvZHlGaW5pc2hlZCB8fCBzdGF0ZS5ib2R5VG9vTGFyZ2UpIHJldHVybjtcclxuICAgIHN0YXRlLmJvZHlTaXplICs9IGNodW5rLmxlbmd0aDtcclxuICAgIGlmIChzdGF0ZS5ib2R5U2l6ZSA+IHN0YXRlLmJvZHlMaW1pdCkge1xyXG4gICAgICAgIC8vIOWFiCBzZXR0bGUg6K+75L2TIFByb21pc2XvvIjlkKbliJkgaGFuZGxlIOawuOS5heaCrOepuu+8ie+8jOWGjeaKiiA0MTMg5YaZ5Zue5a6i5oi356uv44CCXHJcbiAgICAgICAgLy8g6aG65bqP5LiN6IO95Y+N77ya5YWI5YaZ5ZON5bqU5Lya6K6pIHJlcyDnq4vliLvov5vlhaUgZW5kZWQg54q25oCB77yMXHJcbiAgICAgICAgLy8g6ICMIGhhbmRsZSDmi7/liLAgYm9keS50b29MYXJnZSDlkI7ov5jopoHpnaDlroPliKTmlq3or6XkuI3or6Xnu6fnu63lpITnkIbor7fmsYLkvZPjgIJcclxuICAgICAgICBhYm9ydEFkYXB0ZXJSZXF1ZXN0VG9vTGFyZ2Uoc3RhdGUpO1xyXG4gICAgICAgIHJlc3BvbmRSZXF1ZXN0VG9vTGFyZ2Uoc3RhdGUpO1xyXG4gICAgICAgIHJldHVybjtcclxuICAgIH1cclxuICAgIGlmIChzdGF0ZS5ib2R5Q2h1bmtzICE9PSB1bmRlZmluZWQpIHN0YXRlLmJvZHlDaHVua3MucHVzaChjaHVuayk7XHJcbiAgICAvLyBjb250ZW50LWxlbmd0aCDlt7Llo7DmmI7kuJTliJrlpb3mlLbmu6HvvJror7fmsYLkvZPlt7Lnu4/lrozmlbTvvIzkuI3lv4XnrYnmtYHoh6rlt7Hlho3mtL7lj5EgZW5kXHJcbiAgICBpZiAoc3RhdGUuYm9keURlY2xhcmVkTGVuZ3RoID49IDAgJiYgc3RhdGUuYm9keVNpemUgPT09IHN0YXRlLmJvZHlEZWNsYXJlZExlbmd0aCkgZmluaXNoQWRhcHRlckJvZHkoc3RhdGUpO1xyXG59O1xyXG5cclxuY29uc3Qgb25BZGFwdGVyQm9keUVuZCA9IGZ1bmN0aW9uICh0aGlzOiBhbnkpOiB2b2lkIHtcclxuICAgIGNvbnN0IHN0YXRlID0gdGhpc1trQWRhcHRlclN0YXRlXSBhcyBBZGFwdGVyU3RhdGUgfCB1bmRlZmluZWQ7XHJcbiAgICBpZiAoc3RhdGUgPT09IHVuZGVmaW5lZCkgcmV0dXJuO1xyXG4gICAgZmluaXNoQWRhcHRlckJvZHkoc3RhdGUpO1xyXG59O1xyXG5cclxuLyoqXHJcbiAqIOW8gOWni+ivu+ivt+axguS9k+OAglxyXG4gKlxyXG4gKiDpgJDlnZfml6DmnaHku7bntK/np6/vvJpOb2RlIOavj+asoSBkYXRhIOS6i+S7tue7mee6piA2NEtC77yM5Lu75L2V5pu06IGq5piO55qE57yT5Yay5pa55qGI6YO95pu+5Lii6L+H5aSn6K+35rGC5L2TXHJcbiAqIOeahOesrOS4ieWdl++8iD4xMjhLQu+8ie+8jOaKiiBKU09OIOWPguaVsOivu+Wdj+OAglxyXG4gKlxyXG4gKiDotoXpmZDml7bnq4vliLvlm54gNDEz77yM5ZCM5pe257un57ut5oqK5Ymp5L2Z5pWw5o2u5o6S56m64oCU4oCU5LiN5o6S56m655qE6K+dIFRDUCBSU1Qg5Lya5oqi5Zyo5ZON5bqU5LmL5YmN5Yiw6L6+5a6i5oi356uv44CCXHJcbiAqIOivu+WujOeUsSBmaW5pc2hBZGFwdGVyQm9keSDnm7TmjqXnu63mjqXor7fmsYLlpITnkIbvvIzkuI3liJvlu7ogUHJvbWlzZeOAglxyXG4gKi9cclxuY29uc3QgYmVnaW5BZGFwdGVyQm9keVJlYWQgPSAocmVxOiBJbmNvbWluZ01lc3NhZ2UsIHN0YXRlOiBBZGFwdGVyU3RhdGUpOiB2b2lkID0+IHtcclxuICAgIHN0YXRlLmJvZHlDaHVua3MgPSBbXTtcclxuICAgIHN0YXRlLmJvZHlTaXplID0gMDtcclxuICAgIHN0YXRlLmJvZHlUb29MYXJnZSA9IGZhbHNlO1xyXG4gICAgc3RhdGUuYm9keUZpbmlzaGVkID0gZmFsc2U7XHJcbiAgICBjb25zdCBjb250ZW50TGVuZ3RoSGVhZGVyID0gcmVxLmhlYWRlcnNbXCJjb250ZW50LWxlbmd0aFwiXTtcclxuICAgIHN0YXRlLmJvZHlEZWNsYXJlZExlbmd0aCA9IGNvbnRlbnRMZW5ndGhIZWFkZXIgPT09IHVuZGVmaW5lZCA/IC0xIDogTnVtYmVyKGNvbnRlbnRMZW5ndGhIZWFkZXIpO1xyXG4gICAgcmVxLm9uKFwiZGF0YVwiLCBvbkFkYXB0ZXJCb2R5RGF0YSk7XHJcbiAgICByZXEub24oXCJlbmRcIiwgb25BZGFwdGVyQm9keUVuZCk7XHJcbn07XHJcblxyXG4vKiog5ZON5bqU5L2T5piv5rWB5pe255qE5byC5q2l5YaZ5Zue77ya6YCQ5Z2X6K+75Y+W44CB5aSE55CG6IOM5Y6L5LiO5pat6L+e5Y+W5raI44CCICovXHJcbmNvbnN0IHdyaXRlQWRhcHRlclJlc3BvbnNlU3RyZWFtID0gYXN5bmMgKFxyXG4gICAgc3RhdGU6IEFkYXB0ZXJTdGF0ZSxcclxuICAgIHJlczogU2VydmVyUmVzcG9uc2UsXHJcbiAgICBib2R5OiBSZWFkYWJsZVN0cmVhbTxVaW50OEFycmF5PixcclxuKTogUHJvbWlzZTx2b2lkPiA9PiB7XHJcbiAgICB0cnkge1xyXG4gICAgICAgIGNvbnN0IHJlYWRlciA9IGJvZHkuZ2V0UmVhZGVyKCk7XHJcbiAgICAgICAgc3RhdGUucmVzcG9uc2VSZWFkZXIgPSByZWFkZXI7XHJcbiAgICAgICAgd2hpbGUgKHRydWUpIHtcclxuICAgICAgICAgICAgY29uc3QgY2h1bmsgPSBhd2FpdCByZWFkZXIucmVhZCgpO1xyXG4gICAgICAgICAgICBpZiAoY2h1bmsuZG9uZSkgYnJlYWs7XHJcbiAgICAgICAgICAgIGlmIChzdGF0ZS5kaXNjb25uZWN0LmFib3J0ZWQpIHtcclxuICAgICAgICAgICAgICAgIGF3YWl0IHJlYWRlci5jYW5jZWwoc3RhdGUuZGlzY29ubmVjdC5yZWFzb24pLmNhdGNoKCgpID0+IHsgfSk7XHJcbiAgICAgICAgICAgICAgICByZXR1cm47XHJcbiAgICAgICAgICAgIH1cclxuICAgICAgICAgICAgaWYgKCFyZXMud3JpdGUoY2h1bmsudmFsdWUpKSB7XHJcbiAgICAgICAgICAgICAgICBhd2FpdCB3YWl0RHJhaW4ocmVzKTtcclxuICAgICAgICAgICAgICAgIGlmIChzdGF0ZS5kaXNjb25uZWN0LmFib3J0ZWQpIHtcclxuICAgICAgICAgICAgICAgICAgICBhd2FpdCByZWFkZXIuY2FuY2VsKHN0YXRlLmRpc2Nvbm5lY3QucmVhc29uKS5jYXRjaCgoKSA9PiB7IH0pO1xyXG4gICAgICAgICAgICAgICAgICAgIHJldHVybjtcclxuICAgICAgICAgICAgICAgIH1cclxuICAgICAgICAgICAgfVxyXG4gICAgICAgIH1cclxuICAgICAgICByZXMuZW5kKCk7XHJcbiAgICAgICAgc3RhdGUucmVzcG9uc2VGaW5pc2hlZCA9IHRydWU7XHJcbiAgICB9IGNhdGNoIChlcnJvcikge1xyXG4gICAgICAgIC8vIOWGmeWbnuWHuumUme+8muaYvuW8j+aatOmcsu+8jOS9huS4jeaKiuaVtOS4quacjeWKoeWZqOW4puW0qVxyXG4gICAgICAgIGNvbnNvbGUuZXJyb3IoZXJyb3IpO1xyXG4gICAgICAgIGlmICghcmVzLmhlYWRlcnNTZW50ICYmICFyZXMud3JpdGFibGVFbmRlZCkge1xyXG4gICAgICAgICAgICByZXMud3JpdGVIZWFkKDUwMCk7XHJcbiAgICAgICAgICAgIHJlcy5lbmQoXCJJbnRlcm5hbCBTZXJ2ZXIgRXJyb3JcIik7XHJcbiAgICAgICAgfVxyXG4gICAgfVxyXG59O1xyXG5cclxuLyoqXHJcbiAqIOaKiuahhuaetue7k+aenOWGmeWbnuWTjeW6lOOAglxyXG4gKlxyXG4gKiDlkIzmraXlj6/lhpnlroznmoTvvIhyYXdSZXNwb25zZSDlj43lkJHljY/orq7jgIHnqbrlk43lupTkvZPjgIFIRUFE77yJ55u05o6l5Zyo5ZCM5LiA6L2u6YeM5YaZ5a6M77yM5LiN6L+U5ZueIFByb21pc2XvvJtcclxuICog5Y+q5pyJ5ZON5bqU5L2T5pivIFJlYWRhYmxlU3RyZWFtIOaIliBCbG9iIOaXtuaJjei/lOWbniBQcm9taXNl44CCXHJcbiAqL1xyXG5jb25zdCBkZWxpdmVyQWRhcHRlclJlc3BvbnNlID0gKHN0YXRlOiBBZGFwdGVyU3RhdGUsIHJlc3VsdDogUmVzcG9uc2UgfCBSYXdSZXNwb25zZVBheWxvYWQpOiBQcm9taXNlPHZvaWQ+IHwgdm9pZCA9PiB7XHJcbiAgICBjb25zdCByZXEgPSBzdGF0ZS5yZXE7XHJcbiAgICBjb25zdCByZXMgPSBzdGF0ZS5yZXM7XHJcbiAgICB0cnkge1xyXG4gICAgICAgIGlmIChpc1Jhd1BheWxvYWQocmVzdWx0KSkge1xyXG4gICAgICAgICAgICAvLyBoZWFkZXJzIOWPr+iDveaYr+iwg+eUqOaWueWFseS6q+e8k+WtmOmHjOeahOWQjOS4gOS4quWvueixoe+8iGxpc3RlbmVyIOaMiSBvcmlnaW4g57yT5a2Y5pW05aWX5Yid5aeL5aS077yJ77yMXHJcbiAgICAgICAgICAgIC8vIOWwseWcsOihpSBDb250ZW50LUxlbmd0aCDkvJrmsaHmn5PpgqPku73nvJPlrZjvvJrkuYvlkI7nmoTlk43lupTpg73luKbnnYDov4fmnJ/nmoQgQ29udGVudC1MZW5ndGjvvIxcclxuICAgICAgICAgICAgLy8g5q2j5paH6KKr5oiq5pat77yM5a6i5oi356uv5ou/5Yiw5Y2K5oiqIEpTT07jgILlhYjlpI3liLblho3ooaXlpLTjgIJcclxuICAgICAgICAgICAgY29uc3QgaGVhZGVycyA9IHsgLi4ucmVzdWx0LmhlYWRlcnMgfTtcclxuICAgICAgICAgICAgYWRkQ29udGVudExlbmd0aChyZXN1bHQuc3RhdHVzLCBoZWFkZXJzLCByZXN1bHQuYm9keSk7XHJcbiAgICAgICAgICAgIHJlcy53cml0ZUhlYWQocmVzdWx0LnN0YXR1cywgaGVhZGVycyk7XHJcbiAgICAgICAgICAgIGNvbnN0IHBlbmRpbmdSYXdXcml0ZSA9IHdyaXRlUmF3Qm9keShyZXMsIHJlc3VsdC5ib2R5KTtcclxuICAgICAgICAgICAgaWYgKHBlbmRpbmdSYXdXcml0ZSAhPT0gdW5kZWZpbmVkKSB7XHJcbiAgICAgICAgICAgICAgICAvLyDlj6rmnIkgQmxvYiDlk43lupTkvZPmiY3otbDliLDov5nph4zvvJrnrYnlrZfoioLlj5blrozlho3moIforrDnu5PmnZ9cclxuICAgICAgICAgICAgICAgIHJldHVybiBwZW5kaW5nUmF3V3JpdGUudGhlbihcclxuICAgICAgICAgICAgICAgICAgICAoKSA9PiB7XHJcbiAgICAgICAgICAgICAgICAgICAgICAgIHN0YXRlLnJlc3BvbnNlRmluaXNoZWQgPSB0cnVlO1xyXG4gICAgICAgICAgICAgICAgICAgIH0sXHJcbiAgICAgICAgICAgICAgICAgICAgKGVycm9yKSA9PiB7XHJcbiAgICAgICAgICAgICAgICAgICAgICAgIGNvbnNvbGUuZXJyb3IoZXJyb3IpO1xyXG4gICAgICAgICAgICAgICAgICAgICAgICBpZiAoIXJlcy5oZWFkZXJzU2VudCAmJiAhcmVzLndyaXRhYmxlRW5kZWQpIHtcclxuICAgICAgICAgICAgICAgICAgICAgICAgICAgIHJlcy53cml0ZUhlYWQoNTAwKTtcclxuICAgICAgICAgICAgICAgICAgICAgICAgICAgIHJlcy5lbmQoXCJJbnRlcm5hbCBTZXJ2ZXIgRXJyb3JcIik7XHJcbiAgICAgICAgICAgICAgICAgICAgICAgIH1cclxuICAgICAgICAgICAgICAgICAgICB9LFxyXG4gICAgICAgICAgICAgICAgKTtcclxuICAgICAgICAgICAgfVxyXG4gICAgICAgICAgICBzdGF0ZS5yZXNwb25zZUZpbmlzaGVkID0gdHJ1ZTtcclxuICAgICAgICAgICAgcmV0dXJuO1xyXG4gICAgICAgIH1cclxuXHJcbiAgICAgICAgcmVzLndyaXRlSGVhZChyZXN1bHQuc3RhdHVzLCB0b05vZGVIZWFkZXJzKHJlc3VsdC5oZWFkZXJzKSk7XHJcblxyXG4gICAgICAgIGlmIChyZXN1bHQuYm9keSA9PT0gbnVsbCB8fCByZXEubWV0aG9kID09PSBcIkhFQURcIikge1xyXG4gICAgICAgICAgICByZXMuZW5kKCk7XHJcbiAgICAgICAgICAgIHN0YXRlLnJlc3BvbnNlRmluaXNoZWQgPSB0cnVlO1xyXG4gICAgICAgICAgICByZXR1cm47XHJcbiAgICAgICAgfVxyXG5cclxuICAgICAgICByZXR1cm4gd3JpdGVBZGFwdGVyUmVzcG9uc2VTdHJlYW0oc3RhdGUsIHJlcywgcmVzdWx0LmJvZHkpO1xyXG4gICAgfSBjYXRjaCAoZXJyb3IpIHtcclxuICAgICAgICAvLyDlhpnlm57lh7rplJnvvJrmmL7lvI/mmrTpnLLvvIzkvYbkuI3miormlbTkuKrmnI3liqHlmajluKbltKlcclxuICAgICAgICBjb25zb2xlLmVycm9yKGVycm9yKTtcclxuICAgICAgICBpZiAoIXJlcy5oZWFkZXJzU2VudCAmJiAhcmVzLndyaXRhYmxlRW5kZWQpIHtcclxuICAgICAgICAgICAgcmVzLndyaXRlSGVhZCg1MDApO1xyXG4gICAgICAgICAgICByZXMuZW5kKFwiSW50ZXJuYWwgU2VydmVyIEVycm9yXCIpO1xyXG4gICAgICAgIH1cclxuICAgICAgICByZXR1cm47XHJcbiAgICB9XHJcbn07XHJcblxyXG5leHBvcnQgZnVuY3Rpb24gY3JlYXRlTm9kZUFkYXB0ZXIoZmV0Y2hJbXBsOiBNaWxraW9GZXRjaCwgb3B0aW9uczogTm9kZUFkYXB0ZXJPcHRpb25zID0ge30pOiBOb2RlQWRhcHRlciB7XHJcbiAgICAvLyBsYXN0UGF0aG5hbWUg57yT5a2Y77ya6L+e57ut6K+35rGC5ZG95Lit5ZCM5LiA6Lev5b6E5pe25aSN55SoIHBhdGhBcnJhee+8jOmBv+WFjemHjeWkjSBzcGxpdFxyXG4gICAgbGV0IGxhc3RQYXRobmFtZSA9IFwiXCI7XHJcbiAgICBsZXQgbGFzdFBhdGhBcnJheTogQXJyYXk8c3RyaW5nPiA9IFtdO1xyXG5cclxuICAgIC8qKlxyXG4gICAgICog6K+35rGC5L2T5bey5bCx57uq77ya57+76K+R5YWl56uZ44CB6LCD55So5qGG5p6244CB5YaZ5Zue5ZON5bqU44CCXHJcbiAgICAgKlxyXG4gICAgICog5L2c5Li65YWx5Lqr57ut5bu25oyC5Zyo54q25oCB5LiK77ya6K+35rGC5L2T6K+75a6M77yI5Zyo5ZCM5LiA6L2u5LqL5Lu25Zue6LCD6YeM77yJ5oiW5peg6ZyA6K+75L2T5pe255u05o6l6L+b5YWl6L+Z6YeM77yMXHJcbiAgICAgKiDmlbTmnaHlkIzmraXot6/lvoTkuI3kuqfnlJ8gUHJvbWlzZSAvIOW+ruS7u+WKoe+8m+WPquacieW8guatpSBmZXRjaEltcGwg5oiW5rWB5byP5ZON5bqU5L2T5omN6L+U5ZueIFByb21pc2XjgIJcclxuICAgICAqL1xyXG4gICAgY29uc3QgY29udGludWVSZXF1ZXN0ID0gKHN0YXRlOiBBZGFwdGVyU3RhdGUsIGJvZHk6IEJvZHlSZXN1bHQpOiBQcm9taXNlPHZvaWQ+IHwgdm9pZCA9PiB7XHJcbiAgICAgICAgaWYgKGJvZHkudG9vTGFyZ2UpIHJldHVybjtcclxuICAgICAgICBjb25zdCByZXEgPSBzdGF0ZS5yZXE7XHJcbiAgICAgICAgY29uc3QgcmVzID0gc3RhdGUucmVzO1xyXG5cclxuICAgICAgICBjb25zdCByZXFVcmwgPSByZXEudXJsID8/IFwiL1wiO1xyXG4gICAgICAgIGNvbnN0IHFJbmRleCA9IHJlcVVybC5pbmRleE9mKFwiP1wiKTtcclxuICAgICAgICBjb25zdCBwYXRobmFtZSA9IHFJbmRleCA+PSAwID8gcmVxVXJsLnN1YnN0cmluZygwLCBxSW5kZXgpIDogcmVxVXJsO1xyXG4gICAgICAgIGxldCBwYXRoQXJyYXk6IEFycmF5PHN0cmluZz47XHJcbiAgICAgICAgaWYgKHBhdGhuYW1lID09PSBsYXN0UGF0aG5hbWUpIHtcclxuICAgICAgICAgICAgcGF0aEFycmF5ID0gbGFzdFBhdGhBcnJheTtcclxuICAgICAgICB9IGVsc2Uge1xyXG4gICAgICAgICAgICBwYXRoQXJyYXkgPSBzcGxpdFBhdGgocGF0aG5hbWUpO1xyXG4gICAgICAgICAgICBsYXN0UGF0aG5hbWUgPSBwYXRobmFtZTtcclxuICAgICAgICAgICAgbGFzdFBhdGhBcnJheSA9IHBhdGhBcnJheTtcclxuICAgICAgICB9XHJcblxyXG4gICAgICAgIGNvbnN0IHByb3RvY29sID0gKHJlcSBhcyB1bmtub3duIGFzIHsgZW5jcnlwdGVkPzogYm9vbGVhbiB9KS5lbmNyeXB0ZWQgPyBcImh0dHBzXCIgOiBcImh0dHBcIjtcclxuICAgICAgICBjb25zdCBob3N0ID0gcmVxLmhlYWRlcnMuaG9zdCA/PyBcImxvY2FsaG9zdFwiO1xyXG4gICAgICAgIGNvbnN0IHVybCA9IHByb3RvY29sICsgXCI6Ly9cIiArIGhvc3QgKyByZXFVcmw7XHJcblxyXG4gICAgICAgIGNvbnN0IHJlcXVlc3QgPSBjcmVhdGVMaWdodHdlaWdodFJlcXVlc3Qoe1xyXG4gICAgICAgICAgICBtZXRob2Q6IHJlcS5tZXRob2QgPz8gXCJHRVRcIixcclxuICAgICAgICAgICAgdXJsLFxyXG4gICAgICAgICAgICByYXdIZWFkZXJzOiByZXEuaGVhZGVycyxcclxuICAgICAgICAgICAgYm9keUJ5dGVzOiBib2R5LmJ5dGVzLFxyXG4gICAgICAgICAgICBib2R5VGV4dDogYm9keS50ZXh0LFxyXG4gICAgICAgICAgICBib2R5TGltaXQ6IHN0YXRlLmJvZHlMaW1pdCxcclxuICAgICAgICAgICAgc2lnbmFsU291cmNlOiBzdGF0ZS5kaXNjb25uZWN0LFxyXG4gICAgICAgICAgICBoZWFkZXJzQXJlTG93ZXJjYXNlOiB0cnVlLFxyXG4gICAgICAgICAgICBwYXRobmFtZSxcclxuICAgICAgICAgICAgcGF0aEFycmF5LFxyXG4gICAgICAgICAgICBvcmlnaW46IHJlcS5oZWFkZXJzLm9yaWdpbiA/PyBudWxsLFxyXG4gICAgICAgIH0pO1xyXG5cclxuICAgICAgICBsZXQgcmVzdWx0OiBSZXNwb25zZSB8IFJhd1Jlc3BvbnNlUGF5bG9hZDtcclxuICAgICAgICB0cnkge1xyXG4gICAgICAgICAgICBjb25zdCBwZW5kaW5nUmVzdWx0ID0gZmV0Y2hJbXBsKHtcclxuICAgICAgICAgICAgICAgIHJlcXVlc3QsXHJcbiAgICAgICAgICAgICAgICBlbnY6IG9wdGlvbnMuZW52LFxyXG4gICAgICAgICAgICAgICAgZW52TW9kZTogb3B0aW9ucy5lbnZNb2RlLFxyXG4gICAgICAgICAgICAgICAgcmF3UmVzcG9uc2U6IG9wdGlvbnMucmF3UmVzcG9uc2UsXHJcbiAgICAgICAgICAgIH0pO1xyXG4gICAgICAgICAgICBpZiAocGVuZGluZ1Jlc3VsdCAhPT0gbnVsbCAmJiB0eXBlb2YgKHBlbmRpbmdSZXN1bHQgYXMgUHJvbWlzZTxSZXNwb25zZSB8IFJhd1Jlc3BvbnNlUGF5bG9hZD4pLnRoZW4gPT09IFwiZnVuY3Rpb25cIikge1xyXG4gICAgICAgICAgICAgICAgcmV0dXJuIChwZW5kaW5nUmVzdWx0IGFzIFByb21pc2U8UmVzcG9uc2UgfCBSYXdSZXNwb25zZVBheWxvYWQ+KS50aGVuKFxyXG4gICAgICAgICAgICAgICAgICAgIChyZXNvbHZlZCkgPT4gZGVsaXZlckFkYXB0ZXJSZXNwb25zZShzdGF0ZSwgcmVzb2x2ZWQpLFxyXG4gICAgICAgICAgICAgICAgICAgIChlcnJvcikgPT4ge1xyXG4gICAgICAgICAgICAgICAgICAgICAgICAvLyDplJnor6/mmL7lvI/mmrTpnLLvvJrkuI3orqnosIPnlKjmlrnlnKjplJnor6/nmoTnirbmgIHkuIvnu6fnu61cclxuICAgICAgICAgICAgICAgICAgICAgICAgY29uc29sZS5lcnJvcihlcnJvcik7XHJcbiAgICAgICAgICAgICAgICAgICAgICAgIGlmICghcmVzLmhlYWRlcnNTZW50ICYmICFyZXMud3JpdGFibGVFbmRlZCkge1xyXG4gICAgICAgICAgICAgICAgICAgICAgICAgICAgcmVzLndyaXRlSGVhZCg1MDApO1xyXG4gICAgICAgICAgICAgICAgICAgICAgICAgICAgcmVzLmVuZChcIkludGVybmFsIFNlcnZlciBFcnJvclwiKTtcclxuICAgICAgICAgICAgICAgICAgICAgICAgfVxyXG4gICAgICAgICAgICAgICAgICAgIH0sXHJcbiAgICAgICAgICAgICAgICApO1xyXG4gICAgICAgICAgICB9XHJcbiAgICAgICAgICAgIC8vIOWQjOatpei/lOWbnuaXtuWQjOS4gOi9ruS6i+S7tuW+queOr+mHjOebtOaOpeaKiuWTjeW6lOWGmeWbnu+8jOS4jeaOkui/m+W+ruS7u+WKoemYn+WIl1xyXG4gICAgICAgICAgICByZXN1bHQgPSBwZW5kaW5nUmVzdWx0IGFzIFJlc3BvbnNlIHwgUmF3UmVzcG9uc2VQYXlsb2FkO1xyXG4gICAgICAgIH0gY2F0Y2ggKGVycm9yKSB7XHJcbiAgICAgICAgICAgIC8vIOmUmeivr+aYvuW8j+aatOmcsu+8muS4jeiuqeiwg+eUqOaWueWcqOmUmeivr+eahOeKtuaAgeS4i+e7p+e7rVxyXG4gICAgICAgICAgICBjb25zb2xlLmVycm9yKGVycm9yKTtcclxuICAgICAgICAgICAgaWYgKCFyZXMuaGVhZGVyc1NlbnQgJiYgIXJlcy53cml0YWJsZUVuZGVkKSB7XHJcbiAgICAgICAgICAgICAgICByZXMud3JpdGVIZWFkKDUwMCk7XHJcbiAgICAgICAgICAgICAgICByZXMuZW5kKFwiSW50ZXJuYWwgU2VydmVyIEVycm9yXCIpO1xyXG4gICAgICAgICAgICB9XHJcbiAgICAgICAgICAgIHJldHVybjtcclxuICAgICAgICB9XHJcbiAgICAgICAgcmV0dXJuIGRlbGl2ZXJBZGFwdGVyUmVzcG9uc2Uoc3RhdGUsIHJlc3VsdCk7XHJcbiAgICB9O1xyXG5cclxuICAgIGNvbnN0IGhhbmRsZSA9IChyZXE6IEluY29taW5nTWVzc2FnZSwgcmVzOiBTZXJ2ZXJSZXNwb25zZSk6IFByb21pc2U8dm9pZD4gfCB2b2lkID0+IHtcclxuICAgICAgICBjb25zdCBib2R5TGltaXQgPSBvcHRpb25zLmJvZHlMaW1pdCA/PyBOdW1iZXIuUE9TSVRJVkVfSU5GSU5JVFk7XHJcbiAgICAgICAgY29uc3Qgc3RhdGU6IEFkYXB0ZXJTdGF0ZSA9IHtcclxuICAgICAgICAgICAgZGlzY29ubmVjdDogY3JlYXRlRGlzY29ubmVjdENvbnRyb2xsZXIoKSxcclxuICAgICAgICAgICAgcmVzcG9uc2VSZWFkZXI6IHVuZGVmaW5lZCxcclxuICAgICAgICAgICAgcmVzcG9uc2VGaW5pc2hlZDogZmFsc2UsXHJcbiAgICAgICAgICAgIHJlcSxcclxuICAgICAgICAgICAgcmVzLFxyXG4gICAgICAgICAgICBib2R5TGltaXQsXHJcbiAgICAgICAgICAgIGJvZHlDaHVua3M6IHVuZGVmaW5lZCxcclxuICAgICAgICAgICAgYm9keVNpemU6IDAsXHJcbiAgICAgICAgICAgIGJvZHlUb29MYXJnZTogZmFsc2UsXHJcbiAgICAgICAgICAgIGJvZHlGaW5pc2hlZDogZmFsc2UsXHJcbiAgICAgICAgICAgIGJvZHlEZWNsYXJlZExlbmd0aDogLTEsXHJcbiAgICAgICAgICAgIGNvbnRpbnVlUmVxdWVzdCxcclxuICAgICAgICB9O1xyXG4gICAgICAgIChyZXEgYXMgYW55KVtrQWRhcHRlclN0YXRlXSA9IHN0YXRlO1xyXG4gICAgICAgIChyZXMgYXMgYW55KVtrQWRhcHRlclN0YXRlXSA9IHN0YXRlO1xyXG5cclxuICAgICAgICAvLyDlhbHkuqvlm57osIPvvJrlh73mlbDlvJXnlKjlhajlupPkuIDku73vvIzmr4/or7fmsYLkuI3lho3liJvlu7rpl63ljIVcclxuICAgICAgICByZXMub24oXCJjbG9zZVwiLCBvbkFkYXB0ZXJSZXNwb25zZUNsb3NlKTtcclxuICAgICAgICByZXMub24oXCJlcnJvclwiLCBvbkFkYXB0ZXJSZXNwb25zZUVycm9yKTtcclxuICAgICAgICByZXEub24oXCJlcnJvclwiLCBvbkFkYXB0ZXJSZXF1ZXN0RXJyb3IpO1xyXG5cclxuICAgICAgICBjb25zdCBjb250ZW50TGVuZ3RoSGVhZGVyID0gcmVxLmhlYWRlcnNbXCJjb250ZW50LWxlbmd0aFwiXTtcclxuICAgICAgICBjb25zdCB0cmFuc2ZlckVuY29kaW5nID0gcmVxLmhlYWRlcnNbXCJ0cmFuc2Zlci1lbmNvZGluZ1wiXTtcclxuICAgICAgICAvLyDmsqHmnInplb/luqbkuI7liIblnZfkvKDovpPlpLTnmoQgR0VUL0hFQUTjgIHku6Xlj4rlo7DmmI7plb/luqbkuLogMCDnmoTor7fmsYLkuIDlrprmsqHmnInor7fmsYLkvZPvvJrot7Pov4for7vkvZPnm5HlkKzlmahcclxuICAgICAgICBpZiAoXHJcbiAgICAgICAgICAgIHRyYW5zZmVyRW5jb2RpbmcgPT09IHVuZGVmaW5lZCAmJlxyXG4gICAgICAgICAgICAoKGNvbnRlbnRMZW5ndGhIZWFkZXIgPT09IHVuZGVmaW5lZCAmJiAocmVxLm1ldGhvZCA9PT0gXCJHRVRcIiB8fCByZXEubWV0aG9kID09PSBcIkhFQURcIikpXHJcbiAgICAgICAgICAgICAgICB8fCAoY29udGVudExlbmd0aEhlYWRlciAhPT0gdW5kZWZpbmVkICYmIE51bWJlcihjb250ZW50TGVuZ3RoSGVhZGVyKSA9PT0gMCkpXHJcbiAgICAgICAgKSB7XHJcbiAgICAgICAgICAgIHJldHVybiBjb250aW51ZVJlcXVlc3Qoc3RhdGUsIHsgYnl0ZXM6IG51bGwsIHRleHQ6IFwiXCIsIHRvb0xhcmdlOiBmYWxzZSB9KTtcclxuICAgICAgICB9XHJcbiAgICAgICAgYmVnaW5BZGFwdGVyQm9keVJlYWQocmVxLCBzdGF0ZSk7XHJcbiAgICAgICAgcmV0dXJuIHVuZGVmaW5lZDtcclxuICAgIH07XHJcblxyXG4gICAgcmV0dXJuIHsgaGFuZGxlIH07XHJcbn1cclxuIiwiLy8gY29uZmlnLXNjaGVtYVxuXG5jb25zdCBtb2RlID0gXCJ0ZXN0XCI7XG5cbmV4cG9ydCBjb25zdCBjb25maWdTY2hlbWEgPSB7IGdldDogYXN5bmMgKCkgPT4ge1xuICByZXR1cm4geyBtb2RlLFxuICB9XG59fSIsIi8vIHJvdXRlLXNjaGVtYVxuaW1wb3J0IHR5cGUgeyBBY3Rpb25Sb3V0ZVR5cGVzLCBBc3NlcnRSZXN1bHRzIH0gZnJvbSBcIm1pbGtpb1wiO1xuaW1wb3J0IHR5cGUgKiBhcyBtb2R1bGVzX19pbmRleFRhY3Rpb24gZnJvbSBcIi4uLy4uLy4uLy4uLy4uL2FwcC9tb2R1bGVzL2luZGV4LmFjdGlvbi50c1wiO1xuXG4vLyBwYXJhbXMgLyByZXN1bHRzIHNjaGVtYSDnlLHnq6/ngrnmqKHlnZflr7zlh7rvvIhQYXJhbXMgPSBkZWZpbmVQYXJhbXMoLi4uKSAvIFJlc3VsdHMgPSBkZWZpbmVSZXN1bHRzKC4uLinvvIlcbmV4cG9ydCBkZWZhdWx0IHsgXG50eXBlOiBcImFjdGlvblwiLCBcbnR5cGVzOiB1bmRlZmluZWQgYXMgYW55IGFzIEFjdGlvblJvdXRlVHlwZXM8dHlwZW9mIG1vZHVsZXNfX2luZGV4VGFjdGlvbj4sIFxubW9kdWxlOiAoKSA9PiBpbXBvcnQoXCIuLi8uLi8uLi8uLi8uLi9hcHAvbW9kdWxlcy9pbmRleC5hY3Rpb24udHNcIiksIFxufTtcblxuLy8g6L+U5Zue5YC857G75Z6L5pat6KiA77yIY28gZ2VuZXJhdGUg55Sf5oiQ77yJXG5jb25zdCBfJHJlc3VsdHNDaGVjazogQXNzZXJ0UmVzdWx0czx0eXBlb2YgbW9kdWxlc19faW5kZXhUYWN0aW9uPiA9IHRydWU7XG4iLCIvLyByb3V0ZS1zY2hlbWFcbmltcG9ydCB0eXBlIHsgQWN0aW9uUm91dGVUeXBlcywgQXNzZXJ0UmVzdWx0cyB9IGZyb20gXCJtaWxraW9cIjtcbmltcG9ydCB0eXBlICogYXMgbW9kdWxlc19fd2luZG93X19jbG9zZVRhY3Rpb24gZnJvbSBcIi4uLy4uLy4uLy4uLy4uL2FwcC9tb2R1bGVzL3dpbmRvdy9jbG9zZS5hY3Rpb24udHNcIjtcblxuLy8gcGFyYW1zIC8gcmVzdWx0cyBzY2hlbWEg55Sx56uv54K55qih5Z2X5a+85Ye677yIUGFyYW1zID0gZGVmaW5lUGFyYW1zKC4uLikgLyBSZXN1bHRzID0gZGVmaW5lUmVzdWx0cyguLi4p77yJXG5leHBvcnQgZGVmYXVsdCB7IFxudHlwZTogXCJhY3Rpb25cIiwgXG50eXBlczogdW5kZWZpbmVkIGFzIGFueSBhcyBBY3Rpb25Sb3V0ZVR5cGVzPHR5cGVvZiBtb2R1bGVzX193aW5kb3dfX2Nsb3NlVGFjdGlvbj4sIFxubW9kdWxlOiAoKSA9PiBpbXBvcnQoXCIuLi8uLi8uLi8uLi8uLi9hcHAvbW9kdWxlcy93aW5kb3cvY2xvc2UuYWN0aW9uLnRzXCIpLCBcbn07XG5cbi8vIOi/lOWbnuWAvOexu+Wei+aWreiogO+8iGNvIGdlbmVyYXRlIOeUn+aIkO+8iVxuY29uc3QgXyRyZXN1bHRzQ2hlY2s6IEFzc2VydFJlc3VsdHM8dHlwZW9mIG1vZHVsZXNfX3dpbmRvd19fY2xvc2VUYWN0aW9uPiA9IHRydWU7XG4iLCIvLyByb3V0ZS1zY2hlbWFcbmltcG9ydCB0eXBlIHsgQWN0aW9uUm91dGVUeXBlcywgQXNzZXJ0UmVzdWx0cyB9IGZyb20gXCJtaWxraW9cIjtcbmltcG9ydCB0eXBlICogYXMgbW9kdWxlc19fd2luZG93X19nZXRfc3RhdGVUYWN0aW9uIGZyb20gXCIuLi8uLi8uLi8uLi8uLi9hcHAvbW9kdWxlcy93aW5kb3cvZ2V0LXN0YXRlLmFjdGlvbi50c1wiO1xuXG4vLyBwYXJhbXMgLyByZXN1bHRzIHNjaGVtYSDnlLHnq6/ngrnmqKHlnZflr7zlh7rvvIhQYXJhbXMgPSBkZWZpbmVQYXJhbXMoLi4uKSAvIFJlc3VsdHMgPSBkZWZpbmVSZXN1bHRzKC4uLinvvIlcbmV4cG9ydCBkZWZhdWx0IHsgXG50eXBlOiBcImFjdGlvblwiLCBcbnR5cGVzOiB1bmRlZmluZWQgYXMgYW55IGFzIEFjdGlvblJvdXRlVHlwZXM8dHlwZW9mIG1vZHVsZXNfX3dpbmRvd19fZ2V0X3N0YXRlVGFjdGlvbj4sIFxubW9kdWxlOiAoKSA9PiBpbXBvcnQoXCIuLi8uLi8uLi8uLi8uLi9hcHAvbW9kdWxlcy93aW5kb3cvZ2V0LXN0YXRlLmFjdGlvbi50c1wiKSwgXG59O1xuXG4vLyDov5Tlm57lgLznsbvlnovmlq3oqIDvvIhjbyBnZW5lcmF0ZSDnlJ/miJDvvIlcbmNvbnN0IF8kcmVzdWx0c0NoZWNrOiBBc3NlcnRSZXN1bHRzPHR5cGVvZiBtb2R1bGVzX193aW5kb3dfX2dldF9zdGF0ZVRhY3Rpb24+ID0gdHJ1ZTtcbiIsIi8vIHJvdXRlLXNjaGVtYVxuaW1wb3J0IHR5cGUgeyBBY3Rpb25Sb3V0ZVR5cGVzLCBBc3NlcnRSZXN1bHRzIH0gZnJvbSBcIm1pbGtpb1wiO1xuaW1wb3J0IHR5cGUgKiBhcyBtb2R1bGVzX193aW5kb3dfX21heGltaXplVGFjdGlvbiBmcm9tIFwiLi4vLi4vLi4vLi4vLi4vYXBwL21vZHVsZXMvd2luZG93L21heGltaXplLmFjdGlvbi50c1wiO1xuXG4vLyBwYXJhbXMgLyByZXN1bHRzIHNjaGVtYSDnlLHnq6/ngrnmqKHlnZflr7zlh7rvvIhQYXJhbXMgPSBkZWZpbmVQYXJhbXMoLi4uKSAvIFJlc3VsdHMgPSBkZWZpbmVSZXN1bHRzKC4uLinvvIlcbmV4cG9ydCBkZWZhdWx0IHsgXG50eXBlOiBcImFjdGlvblwiLCBcbnR5cGVzOiB1bmRlZmluZWQgYXMgYW55IGFzIEFjdGlvblJvdXRlVHlwZXM8dHlwZW9mIG1vZHVsZXNfX3dpbmRvd19fbWF4aW1pemVUYWN0aW9uPiwgXG5tb2R1bGU6ICgpID0+IGltcG9ydChcIi4uLy4uLy4uLy4uLy4uL2FwcC9tb2R1bGVzL3dpbmRvdy9tYXhpbWl6ZS5hY3Rpb24udHNcIiksIFxufTtcblxuLy8g6L+U5Zue5YC857G75Z6L5pat6KiA77yIY28gZ2VuZXJhdGUg55Sf5oiQ77yJXG5jb25zdCBfJHJlc3VsdHNDaGVjazogQXNzZXJ0UmVzdWx0czx0eXBlb2YgbW9kdWxlc19fd2luZG93X19tYXhpbWl6ZVRhY3Rpb24+ID0gdHJ1ZTtcbiIsIi8vIHJvdXRlLXNjaGVtYVxuaW1wb3J0IHR5cGUgeyBBY3Rpb25Sb3V0ZVR5cGVzLCBBc3NlcnRSZXN1bHRzIH0gZnJvbSBcIm1pbGtpb1wiO1xuaW1wb3J0IHR5cGUgKiBhcyBtb2R1bGVzX193aW5kb3dfX21pbmltaXplVGFjdGlvbiBmcm9tIFwiLi4vLi4vLi4vLi4vLi4vYXBwL21vZHVsZXMvd2luZG93L21pbmltaXplLmFjdGlvbi50c1wiO1xuXG4vLyBwYXJhbXMgLyByZXN1bHRzIHNjaGVtYSDnlLHnq6/ngrnmqKHlnZflr7zlh7rvvIhQYXJhbXMgPSBkZWZpbmVQYXJhbXMoLi4uKSAvIFJlc3VsdHMgPSBkZWZpbmVSZXN1bHRzKC4uLinvvIlcbmV4cG9ydCBkZWZhdWx0IHsgXG50eXBlOiBcImFjdGlvblwiLCBcbnR5cGVzOiB1bmRlZmluZWQgYXMgYW55IGFzIEFjdGlvblJvdXRlVHlwZXM8dHlwZW9mIG1vZHVsZXNfX3dpbmRvd19fbWluaW1pemVUYWN0aW9uPiwgXG5tb2R1bGU6ICgpID0+IGltcG9ydChcIi4uLy4uLy4uLy4uLy4uL2FwcC9tb2R1bGVzL3dpbmRvdy9taW5pbWl6ZS5hY3Rpb24udHNcIiksIFxufTtcblxuLy8g6L+U5Zue5YC857G75Z6L5pat6KiA77yIY28gZ2VuZXJhdGUg55Sf5oiQ77yJXG5jb25zdCBfJHJlc3VsdHNDaGVjazogQXNzZXJ0UmVzdWx0czx0eXBlb2YgbW9kdWxlc19fd2luZG93X19taW5pbWl6ZVRhY3Rpb24+ID0gdHJ1ZTtcbiIsIi8vIHJvdXRlLXNjaGVtYVxuaW1wb3J0IHR5cGUgeyBBY3Rpb25Sb3V0ZVR5cGVzLCBBc3NlcnRSZXN1bHRzIH0gZnJvbSBcIm1pbGtpb1wiO1xuaW1wb3J0IHR5cGUgKiBhcyBtb2R1bGVzX193aW5kb3dfX3Nob3dUYWN0aW9uIGZyb20gXCIuLi8uLi8uLi8uLi8uLi9hcHAvbW9kdWxlcy93aW5kb3cvc2hvdy5hY3Rpb24udHNcIjtcblxuLy8gcGFyYW1zIC8gcmVzdWx0cyBzY2hlbWEg55Sx56uv54K55qih5Z2X5a+85Ye677yIUGFyYW1zID0gZGVmaW5lUGFyYW1zKC4uLikgLyBSZXN1bHRzID0gZGVmaW5lUmVzdWx0cyguLi4p77yJXG5leHBvcnQgZGVmYXVsdCB7IFxudHlwZTogXCJhY3Rpb25cIiwgXG50eXBlczogdW5kZWZpbmVkIGFzIGFueSBhcyBBY3Rpb25Sb3V0ZVR5cGVzPHR5cGVvZiBtb2R1bGVzX193aW5kb3dfX3Nob3dUYWN0aW9uPiwgXG5tb2R1bGU6ICgpID0+IGltcG9ydChcIi4uLy4uLy4uLy4uLy4uL2FwcC9tb2R1bGVzL3dpbmRvdy9zaG93LmFjdGlvbi50c1wiKSwgXG59O1xuXG4vLyDov5Tlm57lgLznsbvlnovmlq3oqIDvvIhjbyBnZW5lcmF0ZSDnlJ/miJDvvIlcbmNvbnN0IF8kcmVzdWx0c0NoZWNrOiBBc3NlcnRSZXN1bHRzPHR5cGVvZiBtb2R1bGVzX193aW5kb3dfX3Nob3dUYWN0aW9uPiA9IHRydWU7XG4iLCIvLyByb3V0ZS1zY2hlbWFcbmltcG9ydCB0eXBlIHsgQWN0aW9uUm91dGVUeXBlcywgQXNzZXJ0UmVzdWx0cyB9IGZyb20gXCJtaWxraW9cIjtcbmltcG9ydCB0eXBlICogYXMgbW9kdWxlc19fd2FsbHBhcGVyX19jYW5jZWxUYWN0aW9uIGZyb20gXCIuLi8uLi8uLi8uLi8uLi9hcHAvbW9kdWxlcy93YWxscGFwZXIvY2FuY2VsLmFjdGlvbi50c1wiO1xuXG4vLyBwYXJhbXMgLyByZXN1bHRzIHNjaGVtYSDnlLHnq6/ngrnmqKHlnZflr7zlh7rvvIhQYXJhbXMgPSBkZWZpbmVQYXJhbXMoLi4uKSAvIFJlc3VsdHMgPSBkZWZpbmVSZXN1bHRzKC4uLinvvIlcbmV4cG9ydCBkZWZhdWx0IHsgXG50eXBlOiBcImFjdGlvblwiLCBcbnR5cGVzOiB1bmRlZmluZWQgYXMgYW55IGFzIEFjdGlvblJvdXRlVHlwZXM8dHlwZW9mIG1vZHVsZXNfX3dhbGxwYXBlcl9fY2FuY2VsVGFjdGlvbj4sIFxubW9kdWxlOiAoKSA9PiBpbXBvcnQoXCIuLi8uLi8uLi8uLi8uLi9hcHAvbW9kdWxlcy93YWxscGFwZXIvY2FuY2VsLmFjdGlvbi50c1wiKSwgXG59O1xuXG4vLyDov5Tlm57lgLznsbvlnovmlq3oqIDvvIhjbyBnZW5lcmF0ZSDnlJ/miJDvvIlcbmNvbnN0IF8kcmVzdWx0c0NoZWNrOiBBc3NlcnRSZXN1bHRzPHR5cGVvZiBtb2R1bGVzX193YWxscGFwZXJfX2NhbmNlbFRhY3Rpb24+ID0gdHJ1ZTtcbiIsIi8vIHJvdXRlLXNjaGVtYVxuaW1wb3J0IHR5cGUgeyBBY3Rpb25Sb3V0ZVR5cGVzLCBBc3NlcnRSZXN1bHRzIH0gZnJvbSBcIm1pbGtpb1wiO1xuaW1wb3J0IHR5cGUgKiBhcyBtb2R1bGVzX193YWxscGFwZXJfX3NldFRhY3Rpb24gZnJvbSBcIi4uLy4uLy4uLy4uLy4uL2FwcC9tb2R1bGVzL3dhbGxwYXBlci9zZXQuYWN0aW9uLnRzXCI7XG5cbi8vIHBhcmFtcyAvIHJlc3VsdHMgc2NoZW1hIOeUseerr+eCueaooeWdl+WvvOWHuu+8iFBhcmFtcyA9IGRlZmluZVBhcmFtcyguLi4pIC8gUmVzdWx0cyA9IGRlZmluZVJlc3VsdHMoLi4uKe+8iVxuZXhwb3J0IGRlZmF1bHQgeyBcbnR5cGU6IFwiYWN0aW9uXCIsIFxudHlwZXM6IHVuZGVmaW5lZCBhcyBhbnkgYXMgQWN0aW9uUm91dGVUeXBlczx0eXBlb2YgbW9kdWxlc19fd2FsbHBhcGVyX19zZXRUYWN0aW9uPiwgXG5tb2R1bGU6ICgpID0+IGltcG9ydChcIi4uLy4uLy4uLy4uLy4uL2FwcC9tb2R1bGVzL3dhbGxwYXBlci9zZXQuYWN0aW9uLnRzXCIpLCBcbn07XG5cbi8vIOi/lOWbnuWAvOexu+Wei+aWreiogO+8iGNvIGdlbmVyYXRlIOeUn+aIkO+8iVxuY29uc3QgXyRyZXN1bHRzQ2hlY2s6IEFzc2VydFJlc3VsdHM8dHlwZW9mIG1vZHVsZXNfX3dhbGxwYXBlcl9fc2V0VGFjdGlvbj4gPSB0cnVlO1xuIiwiLy8gcm91dGUtc2NoZW1hXG5pbXBvcnQgdHlwZSB7IEFjdGlvblJvdXRlVHlwZXMsIEFzc2VydFJlc3VsdHMgfSBmcm9tIFwibWlsa2lvXCI7XG5pbXBvcnQgdHlwZSAqIGFzIG1vZHVsZXNfX2xvY2FsX2ZpbGVfX2RlbGV0ZV9maWxlVGFjdGlvbiBmcm9tIFwiLi4vLi4vLi4vLi4vLi4vYXBwL21vZHVsZXMvbG9jYWwtZmlsZS9kZWxldGUtZmlsZS5hY3Rpb24udHNcIjtcblxuLy8gcGFyYW1zIC8gcmVzdWx0cyBzY2hlbWEg55Sx56uv54K55qih5Z2X5a+85Ye677yIUGFyYW1zID0gZGVmaW5lUGFyYW1zKC4uLikgLyBSZXN1bHRzID0gZGVmaW5lUmVzdWx0cyguLi4p77yJXG5leHBvcnQgZGVmYXVsdCB7IFxudHlwZTogXCJhY3Rpb25cIiwgXG50eXBlczogdW5kZWZpbmVkIGFzIGFueSBhcyBBY3Rpb25Sb3V0ZVR5cGVzPHR5cGVvZiBtb2R1bGVzX19sb2NhbF9maWxlX19kZWxldGVfZmlsZVRhY3Rpb24+LCBcbm1vZHVsZTogKCkgPT4gaW1wb3J0KFwiLi4vLi4vLi4vLi4vLi4vYXBwL21vZHVsZXMvbG9jYWwtZmlsZS9kZWxldGUtZmlsZS5hY3Rpb24udHNcIiksIFxufTtcblxuLy8g6L+U5Zue5YC857G75Z6L5pat6KiA77yIY28gZ2VuZXJhdGUg55Sf5oiQ77yJXG5jb25zdCBfJHJlc3VsdHNDaGVjazogQXNzZXJ0UmVzdWx0czx0eXBlb2YgbW9kdWxlc19fbG9jYWxfZmlsZV9fZGVsZXRlX2ZpbGVUYWN0aW9uPiA9IHRydWU7XG4iLCIvLyByb3V0ZS1zY2hlbWFcbmltcG9ydCB0eXBlIHsgQWN0aW9uUm91dGVUeXBlcywgQXNzZXJ0UmVzdWx0cyB9IGZyb20gXCJtaWxraW9cIjtcbmltcG9ydCB0eXBlICogYXMgbW9kdWxlc19fbG9jYWxfZmlsZV9fZXhpc3RzVGFjdGlvbiBmcm9tIFwiLi4vLi4vLi4vLi4vLi4vYXBwL21vZHVsZXMvbG9jYWwtZmlsZS9leGlzdHMuYWN0aW9uLnRzXCI7XG5cbi8vIHBhcmFtcyAvIHJlc3VsdHMgc2NoZW1hIOeUseerr+eCueaooeWdl+WvvOWHuu+8iFBhcmFtcyA9IGRlZmluZVBhcmFtcyguLi4pIC8gUmVzdWx0cyA9IGRlZmluZVJlc3VsdHMoLi4uKe+8iVxuZXhwb3J0IGRlZmF1bHQgeyBcbnR5cGU6IFwiYWN0aW9uXCIsIFxudHlwZXM6IHVuZGVmaW5lZCBhcyBhbnkgYXMgQWN0aW9uUm91dGVUeXBlczx0eXBlb2YgbW9kdWxlc19fbG9jYWxfZmlsZV9fZXhpc3RzVGFjdGlvbj4sIFxubW9kdWxlOiAoKSA9PiBpbXBvcnQoXCIuLi8uLi8uLi8uLi8uLi9hcHAvbW9kdWxlcy9sb2NhbC1maWxlL2V4aXN0cy5hY3Rpb24udHNcIiksIFxufTtcblxuLy8g6L+U5Zue5YC857G75Z6L5pat6KiA77yIY28gZ2VuZXJhdGUg55Sf5oiQ77yJXG5jb25zdCBfJHJlc3VsdHNDaGVjazogQXNzZXJ0UmVzdWx0czx0eXBlb2YgbW9kdWxlc19fbG9jYWxfZmlsZV9fZXhpc3RzVGFjdGlvbj4gPSB0cnVlO1xuIiwiLy8gcm91dGUtc2NoZW1hXG5pbXBvcnQgdHlwZSB7IEFjdGlvblJvdXRlVHlwZXMsIEFzc2VydFJlc3VsdHMgfSBmcm9tIFwibWlsa2lvXCI7XG5pbXBvcnQgdHlwZSAqIGFzIG1vZHVsZXNfX2xvY2FsX2ZpbGVfX2xpc3RfZGlyZWN0b3J5VGFjdGlvbiBmcm9tIFwiLi4vLi4vLi4vLi4vLi4vYXBwL21vZHVsZXMvbG9jYWwtZmlsZS9saXN0LWRpcmVjdG9yeS5hY3Rpb24udHNcIjtcblxuLy8gcGFyYW1zIC8gcmVzdWx0cyBzY2hlbWEg55Sx56uv54K55qih5Z2X5a+85Ye677yIUGFyYW1zID0gZGVmaW5lUGFyYW1zKC4uLikgLyBSZXN1bHRzID0gZGVmaW5lUmVzdWx0cyguLi4p77yJXG5leHBvcnQgZGVmYXVsdCB7IFxudHlwZTogXCJhY3Rpb25cIiwgXG50eXBlczogdW5kZWZpbmVkIGFzIGFueSBhcyBBY3Rpb25Sb3V0ZVR5cGVzPHR5cGVvZiBtb2R1bGVzX19sb2NhbF9maWxlX19saXN0X2RpcmVjdG9yeVRhY3Rpb24+LCBcbm1vZHVsZTogKCkgPT4gaW1wb3J0KFwiLi4vLi4vLi4vLi4vLi4vYXBwL21vZHVsZXMvbG9jYWwtZmlsZS9saXN0LWRpcmVjdG9yeS5hY3Rpb24udHNcIiksIFxufTtcblxuLy8g6L+U5Zue5YC857G75Z6L5pat6KiA77yIY28gZ2VuZXJhdGUg55Sf5oiQ77yJXG5jb25zdCBfJHJlc3VsdHNDaGVjazogQXNzZXJ0UmVzdWx0czx0eXBlb2YgbW9kdWxlc19fbG9jYWxfZmlsZV9fbGlzdF9kaXJlY3RvcnlUYWN0aW9uPiA9IHRydWU7XG4iLCIvLyByb3V0ZS1zY2hlbWFcbmltcG9ydCB0eXBlIHsgQWN0aW9uUm91dGVUeXBlcywgQXNzZXJ0UmVzdWx0cyB9IGZyb20gXCJtaWxraW9cIjtcbmltcG9ydCB0eXBlICogYXMgbW9kdWxlc19fbG9jYWxfZmlsZV9fcGlja19kaXJlY3RvcnlUYWN0aW9uIGZyb20gXCIuLi8uLi8uLi8uLi8uLi9hcHAvbW9kdWxlcy9sb2NhbC1maWxlL3BpY2stZGlyZWN0b3J5LmFjdGlvbi50c1wiO1xuXG4vLyBwYXJhbXMgLyByZXN1bHRzIHNjaGVtYSDnlLHnq6/ngrnmqKHlnZflr7zlh7rvvIhQYXJhbXMgPSBkZWZpbmVQYXJhbXMoLi4uKSAvIFJlc3VsdHMgPSBkZWZpbmVSZXN1bHRzKC4uLinvvIlcbmV4cG9ydCBkZWZhdWx0IHsgXG50eXBlOiBcImFjdGlvblwiLCBcbnR5cGVzOiB1bmRlZmluZWQgYXMgYW55IGFzIEFjdGlvblJvdXRlVHlwZXM8dHlwZW9mIG1vZHVsZXNfX2xvY2FsX2ZpbGVfX3BpY2tfZGlyZWN0b3J5VGFjdGlvbj4sIFxubW9kdWxlOiAoKSA9PiBpbXBvcnQoXCIuLi8uLi8uLi8uLi8uLi9hcHAvbW9kdWxlcy9sb2NhbC1maWxlL3BpY2stZGlyZWN0b3J5LmFjdGlvbi50c1wiKSwgXG59O1xuXG4vLyDov5Tlm57lgLznsbvlnovmlq3oqIDvvIhjbyBnZW5lcmF0ZSDnlJ/miJDvvIlcbmNvbnN0IF8kcmVzdWx0c0NoZWNrOiBBc3NlcnRSZXN1bHRzPHR5cGVvZiBtb2R1bGVzX19sb2NhbF9maWxlX19waWNrX2RpcmVjdG9yeVRhY3Rpb24+ID0gdHJ1ZTtcbiIsIi8vIHJvdXRlLXNjaGVtYVxuaW1wb3J0IHR5cGUgeyBBY3Rpb25Sb3V0ZVR5cGVzLCBBc3NlcnRSZXN1bHRzIH0gZnJvbSBcIm1pbGtpb1wiO1xuaW1wb3J0IHR5cGUgKiBhcyBtb2R1bGVzX19sb2NhbF9maWxlX19yZWFkX2JpbmFyeVRhY3Rpb24gZnJvbSBcIi4uLy4uLy4uLy4uLy4uL2FwcC9tb2R1bGVzL2xvY2FsLWZpbGUvcmVhZC1iaW5hcnkuYWN0aW9uLnRzXCI7XG5cbi8vIHBhcmFtcyAvIHJlc3VsdHMgc2NoZW1hIOeUseerr+eCueaooeWdl+WvvOWHuu+8iFBhcmFtcyA9IGRlZmluZVBhcmFtcyguLi4pIC8gUmVzdWx0cyA9IGRlZmluZVJlc3VsdHMoLi4uKe+8iVxuZXhwb3J0IGRlZmF1bHQgeyBcbnR5cGU6IFwiYWN0aW9uXCIsIFxudHlwZXM6IHVuZGVmaW5lZCBhcyBhbnkgYXMgQWN0aW9uUm91dGVUeXBlczx0eXBlb2YgbW9kdWxlc19fbG9jYWxfZmlsZV9fcmVhZF9iaW5hcnlUYWN0aW9uPiwgXG5tb2R1bGU6ICgpID0+IGltcG9ydChcIi4uLy4uLy4uLy4uLy4uL2FwcC9tb2R1bGVzL2xvY2FsLWZpbGUvcmVhZC1iaW5hcnkuYWN0aW9uLnRzXCIpLCBcbn07XG5cbi8vIOi/lOWbnuWAvOexu+Wei+aWreiogO+8iGNvIGdlbmVyYXRlIOeUn+aIkO+8iVxuY29uc3QgXyRyZXN1bHRzQ2hlY2s6IEFzc2VydFJlc3VsdHM8dHlwZW9mIG1vZHVsZXNfX2xvY2FsX2ZpbGVfX3JlYWRfYmluYXJ5VGFjdGlvbj4gPSB0cnVlO1xuIiwiLy8gcm91dGUtc2NoZW1hXG5pbXBvcnQgdHlwZSB7IEFjdGlvblJvdXRlVHlwZXMsIEFzc2VydFJlc3VsdHMgfSBmcm9tIFwibWlsa2lvXCI7XG5pbXBvcnQgdHlwZSAqIGFzIG1vZHVsZXNfX2xvY2FsX2ZpbGVfX3JlYWRfZmlsZVRhY3Rpb24gZnJvbSBcIi4uLy4uLy4uLy4uLy4uL2FwcC9tb2R1bGVzL2xvY2FsLWZpbGUvcmVhZC1maWxlLmFjdGlvbi50c1wiO1xuXG4vLyBwYXJhbXMgLyByZXN1bHRzIHNjaGVtYSDnlLHnq6/ngrnmqKHlnZflr7zlh7rvvIhQYXJhbXMgPSBkZWZpbmVQYXJhbXMoLi4uKSAvIFJlc3VsdHMgPSBkZWZpbmVSZXN1bHRzKC4uLinvvIlcbmV4cG9ydCBkZWZhdWx0IHsgXG50eXBlOiBcImFjdGlvblwiLCBcbnR5cGVzOiB1bmRlZmluZWQgYXMgYW55IGFzIEFjdGlvblJvdXRlVHlwZXM8dHlwZW9mIG1vZHVsZXNfX2xvY2FsX2ZpbGVfX3JlYWRfZmlsZVRhY3Rpb24+LCBcbm1vZHVsZTogKCkgPT4gaW1wb3J0KFwiLi4vLi4vLi4vLi4vLi4vYXBwL21vZHVsZXMvbG9jYWwtZmlsZS9yZWFkLWZpbGUuYWN0aW9uLnRzXCIpLCBcbn07XG5cbi8vIOi/lOWbnuWAvOexu+Wei+aWreiogO+8iGNvIGdlbmVyYXRlIOeUn+aIkO+8iVxuY29uc3QgXyRyZXN1bHRzQ2hlY2s6IEFzc2VydFJlc3VsdHM8dHlwZW9mIG1vZHVsZXNfX2xvY2FsX2ZpbGVfX3JlYWRfZmlsZVRhY3Rpb24+ID0gdHJ1ZTtcbiIsIi8vIHJvdXRlLXNjaGVtYVxuaW1wb3J0IHR5cGUgeyBBY3Rpb25Sb3V0ZVR5cGVzLCBBc3NlcnRSZXN1bHRzIH0gZnJvbSBcIm1pbGtpb1wiO1xuaW1wb3J0IHR5cGUgKiBhcyBtb2R1bGVzX19sb2NhbF9maWxlX193cml0ZV9maWxlVGFjdGlvbiBmcm9tIFwiLi4vLi4vLi4vLi4vLi4vYXBwL21vZHVsZXMvbG9jYWwtZmlsZS93cml0ZS1maWxlLmFjdGlvbi50c1wiO1xuXG4vLyBwYXJhbXMgLyByZXN1bHRzIHNjaGVtYSDnlLHnq6/ngrnmqKHlnZflr7zlh7rvvIhQYXJhbXMgPSBkZWZpbmVQYXJhbXMoLi4uKSAvIFJlc3VsdHMgPSBkZWZpbmVSZXN1bHRzKC4uLinvvIlcbmV4cG9ydCBkZWZhdWx0IHsgXG50eXBlOiBcImFjdGlvblwiLCBcbnR5cGVzOiB1bmRlZmluZWQgYXMgYW55IGFzIEFjdGlvblJvdXRlVHlwZXM8dHlwZW9mIG1vZHVsZXNfX2xvY2FsX2ZpbGVfX3dyaXRlX2ZpbGVUYWN0aW9uPiwgXG5tb2R1bGU6ICgpID0+IGltcG9ydChcIi4uLy4uLy4uLy4uLy4uL2FwcC9tb2R1bGVzL2xvY2FsLWZpbGUvd3JpdGUtZmlsZS5hY3Rpb24udHNcIiksIFxufTtcblxuLy8g6L+U5Zue5YC857G75Z6L5pat6KiA77yIY28gZ2VuZXJhdGUg55Sf5oiQ77yJXG5jb25zdCBfJHJlc3VsdHNDaGVjazogQXNzZXJ0UmVzdWx0czx0eXBlb2YgbW9kdWxlc19fbG9jYWxfZmlsZV9fd3JpdGVfZmlsZVRhY3Rpb24+ID0gdHJ1ZTtcbiIsIi8vIHJvdXRlLXNjaGVtYVxuaW1wb3J0IHR5cGUgeyBBY3Rpb25Sb3V0ZVR5cGVzLCBBc3NlcnRSZXN1bHRzIH0gZnJvbSBcIm1pbGtpb1wiO1xuaW1wb3J0IHR5cGUgKiBhcyBtb2R1bGVzX19sYXVuY2hlcl9fcmVzdGFydFRhY3Rpb24gZnJvbSBcIi4uLy4uLy4uLy4uLy4uL2FwcC9tb2R1bGVzL2xhdW5jaGVyL3Jlc3RhcnQuYWN0aW9uLnRzXCI7XG5cbi8vIHBhcmFtcyAvIHJlc3VsdHMgc2NoZW1hIOeUseerr+eCueaooeWdl+WvvOWHuu+8iFBhcmFtcyA9IGRlZmluZVBhcmFtcyguLi4pIC8gUmVzdWx0cyA9IGRlZmluZVJlc3VsdHMoLi4uKe+8iVxuZXhwb3J0IGRlZmF1bHQgeyBcbnR5cGU6IFwiYWN0aW9uXCIsIFxudHlwZXM6IHVuZGVmaW5lZCBhcyBhbnkgYXMgQWN0aW9uUm91dGVUeXBlczx0eXBlb2YgbW9kdWxlc19fbGF1bmNoZXJfX3Jlc3RhcnRUYWN0aW9uPiwgXG5tb2R1bGU6ICgpID0+IGltcG9ydChcIi4uLy4uLy4uLy4uLy4uL2FwcC9tb2R1bGVzL2xhdW5jaGVyL3Jlc3RhcnQuYWN0aW9uLnRzXCIpLCBcbn07XG5cbi8vIOi/lOWbnuWAvOexu+Wei+aWreiogO+8iGNvIGdlbmVyYXRlIOeUn+aIkO+8iVxuY29uc3QgXyRyZXN1bHRzQ2hlY2s6IEFzc2VydFJlc3VsdHM8dHlwZW9mIG1vZHVsZXNfX2xhdW5jaGVyX19yZXN0YXJ0VGFjdGlvbj4gPSB0cnVlO1xuIiwiLy8gcm91dGUtc2NoZW1hXG5pbXBvcnQgdHlwZSB7IEFjdGlvblJvdXRlVHlwZXMsIEFzc2VydFJlc3VsdHMgfSBmcm9tIFwibWlsa2lvXCI7XG5pbXBvcnQgdHlwZSAqIGFzIG1vZHVsZXNfX2V4dGVuc2lvbl9iYWNrZ3JvdW5kX19ydW5UYWN0aW9uIGZyb20gXCIuLi8uLi8uLi8uLi8uLi9hcHAvbW9kdWxlcy9leHRlbnNpb24tYmFja2dyb3VuZC9ydW4uYWN0aW9uLnRzXCI7XG5cbi8vIHBhcmFtcyAvIHJlc3VsdHMgc2NoZW1hIOeUseerr+eCueaooeWdl+WvvOWHuu+8iFBhcmFtcyA9IGRlZmluZVBhcmFtcyguLi4pIC8gUmVzdWx0cyA9IGRlZmluZVJlc3VsdHMoLi4uKe+8iVxuZXhwb3J0IGRlZmF1bHQgeyBcbnR5cGU6IFwiYWN0aW9uXCIsIFxudHlwZXM6IHVuZGVmaW5lZCBhcyBhbnkgYXMgQWN0aW9uUm91dGVUeXBlczx0eXBlb2YgbW9kdWxlc19fZXh0ZW5zaW9uX2JhY2tncm91bmRfX3J1blRhY3Rpb24+LCBcbm1vZHVsZTogKCkgPT4gaW1wb3J0KFwiLi4vLi4vLi4vLi4vLi4vYXBwL21vZHVsZXMvZXh0ZW5zaW9uLWJhY2tncm91bmQvcnVuLmFjdGlvbi50c1wiKSwgXG59O1xuXG4vLyDov5Tlm57lgLznsbvlnovmlq3oqIDvvIhjbyBnZW5lcmF0ZSDnlJ/miJDvvIlcbmNvbnN0IF8kcmVzdWx0c0NoZWNrOiBBc3NlcnRSZXN1bHRzPHR5cGVvZiBtb2R1bGVzX19leHRlbnNpb25fYmFja2dyb3VuZF9fcnVuVGFjdGlvbj4gPSB0cnVlO1xuIiwiLy8gcm91dGUtc2NoZW1hXG5pbXBvcnQgdHlwZSB7IEFjdGlvblJvdXRlVHlwZXMsIEFzc2VydFJlc3VsdHMgfSBmcm9tIFwibWlsa2lvXCI7XG5pbXBvcnQgdHlwZSAqIGFzIG1vZHVsZXNfX2V4dGVuc2lvbl9fYnJvd3NlVGFjdGlvbiBmcm9tIFwiLi4vLi4vLi4vLi4vLi4vYXBwL21vZHVsZXMvZXh0ZW5zaW9uL2Jyb3dzZS5hY3Rpb24udHNcIjtcblxuLy8gcGFyYW1zIC8gcmVzdWx0cyBzY2hlbWEg55Sx56uv54K55qih5Z2X5a+85Ye677yIUGFyYW1zID0gZGVmaW5lUGFyYW1zKC4uLikgLyBSZXN1bHRzID0gZGVmaW5lUmVzdWx0cyguLi4p77yJXG5leHBvcnQgZGVmYXVsdCB7IFxudHlwZTogXCJhY3Rpb25cIiwgXG50eXBlczogdW5kZWZpbmVkIGFzIGFueSBhcyBBY3Rpb25Sb3V0ZVR5cGVzPHR5cGVvZiBtb2R1bGVzX19leHRlbnNpb25fX2Jyb3dzZVRhY3Rpb24+LCBcbm1vZHVsZTogKCkgPT4gaW1wb3J0KFwiLi4vLi4vLi4vLi4vLi4vYXBwL21vZHVsZXMvZXh0ZW5zaW9uL2Jyb3dzZS5hY3Rpb24udHNcIiksIFxufTtcblxuLy8g6L+U5Zue5YC857G75Z6L5pat6KiA77yIY28gZ2VuZXJhdGUg55Sf5oiQ77yJXG5jb25zdCBfJHJlc3VsdHNDaGVjazogQXNzZXJ0UmVzdWx0czx0eXBlb2YgbW9kdWxlc19fZXh0ZW5zaW9uX19icm93c2VUYWN0aW9uPiA9IHRydWU7XG4iLCIvLyByb3V0ZS1zY2hlbWFcbmltcG9ydCB0eXBlIHsgQWN0aW9uUm91dGVUeXBlcywgQXNzZXJ0UmVzdWx0cyB9IGZyb20gXCJtaWxraW9cIjtcbmltcG9ydCB0eXBlICogYXMgbW9kdWxlc19fZXh0ZW5zaW9uX19jcmVhdGVUYWN0aW9uIGZyb20gXCIuLi8uLi8uLi8uLi8uLi9hcHAvbW9kdWxlcy9leHRlbnNpb24vY3JlYXRlLmFjdGlvbi50c1wiO1xuXG4vLyBwYXJhbXMgLyByZXN1bHRzIHNjaGVtYSDnlLHnq6/ngrnmqKHlnZflr7zlh7rvvIhQYXJhbXMgPSBkZWZpbmVQYXJhbXMoLi4uKSAvIFJlc3VsdHMgPSBkZWZpbmVSZXN1bHRzKC4uLinvvIlcbmV4cG9ydCBkZWZhdWx0IHsgXG50eXBlOiBcImFjdGlvblwiLCBcbnR5cGVzOiB1bmRlZmluZWQgYXMgYW55IGFzIEFjdGlvblJvdXRlVHlwZXM8dHlwZW9mIG1vZHVsZXNfX2V4dGVuc2lvbl9fY3JlYXRlVGFjdGlvbj4sIFxubW9kdWxlOiAoKSA9PiBpbXBvcnQoXCIuLi8uLi8uLi8uLi8uLi9hcHAvbW9kdWxlcy9leHRlbnNpb24vY3JlYXRlLmFjdGlvbi50c1wiKSwgXG59O1xuXG4vLyDov5Tlm57lgLznsbvlnovmlq3oqIDvvIhjbyBnZW5lcmF0ZSDnlJ/miJDvvIlcbmNvbnN0IF8kcmVzdWx0c0NoZWNrOiBBc3NlcnRSZXN1bHRzPHR5cGVvZiBtb2R1bGVzX19leHRlbnNpb25fX2NyZWF0ZVRhY3Rpb24+ID0gdHJ1ZTtcbiIsIi8vIHJvdXRlLXNjaGVtYVxuaW1wb3J0IHR5cGUgeyBBY3Rpb25Sb3V0ZVR5cGVzLCBBc3NlcnRSZXN1bHRzIH0gZnJvbSBcIm1pbGtpb1wiO1xuaW1wb3J0IHR5cGUgKiBhcyBtb2R1bGVzX19leHRlbnNpb25fX29wZW5fZGlyZWN0b3J5VGFjdGlvbiBmcm9tIFwiLi4vLi4vLi4vLi4vLi4vYXBwL21vZHVsZXMvZXh0ZW5zaW9uL29wZW4tZGlyZWN0b3J5LmFjdGlvbi50c1wiO1xuXG4vLyBwYXJhbXMgLyByZXN1bHRzIHNjaGVtYSDnlLHnq6/ngrnmqKHlnZflr7zlh7rvvIhQYXJhbXMgPSBkZWZpbmVQYXJhbXMoLi4uKSAvIFJlc3VsdHMgPSBkZWZpbmVSZXN1bHRzKC4uLinvvIlcbmV4cG9ydCBkZWZhdWx0IHsgXG50eXBlOiBcImFjdGlvblwiLCBcbnR5cGVzOiB1bmRlZmluZWQgYXMgYW55IGFzIEFjdGlvblJvdXRlVHlwZXM8dHlwZW9mIG1vZHVsZXNfX2V4dGVuc2lvbl9fb3Blbl9kaXJlY3RvcnlUYWN0aW9uPiwgXG5tb2R1bGU6ICgpID0+IGltcG9ydChcIi4uLy4uLy4uLy4uLy4uL2FwcC9tb2R1bGVzL2V4dGVuc2lvbi9vcGVuLWRpcmVjdG9yeS5hY3Rpb24udHNcIiksIFxufTtcblxuLy8g6L+U5Zue5YC857G75Z6L5pat6KiA77yIY28gZ2VuZXJhdGUg55Sf5oiQ77yJXG5jb25zdCBfJHJlc3VsdHNDaGVjazogQXNzZXJ0UmVzdWx0czx0eXBlb2YgbW9kdWxlc19fZXh0ZW5zaW9uX19vcGVuX2RpcmVjdG9yeVRhY3Rpb24+ID0gdHJ1ZTtcbiIsIi8vIHJvdXRlLXNjaGVtYVxuaW1wb3J0IHR5cGUgeyBBY3Rpb25Sb3V0ZVR5cGVzLCBBc3NlcnRSZXN1bHRzIH0gZnJvbSBcIm1pbGtpb1wiO1xuaW1wb3J0IHR5cGUgKiBhcyBtb2R1bGVzX19leHRlbnNpb25fX3JlZnJlc2hUYWN0aW9uIGZyb20gXCIuLi8uLi8uLi8uLi8uLi9hcHAvbW9kdWxlcy9leHRlbnNpb24vcmVmcmVzaC5hY3Rpb24udHNcIjtcblxuLy8gcGFyYW1zIC8gcmVzdWx0cyBzY2hlbWEg55Sx56uv54K55qih5Z2X5a+85Ye677yIUGFyYW1zID0gZGVmaW5lUGFyYW1zKC4uLikgLyBSZXN1bHRzID0gZGVmaW5lUmVzdWx0cyguLi4p77yJXG5leHBvcnQgZGVmYXVsdCB7IFxudHlwZTogXCJhY3Rpb25cIiwgXG50eXBlczogdW5kZWZpbmVkIGFzIGFueSBhcyBBY3Rpb25Sb3V0ZVR5cGVzPHR5cGVvZiBtb2R1bGVzX19leHRlbnNpb25fX3JlZnJlc2hUYWN0aW9uPiwgXG5tb2R1bGU6ICgpID0+IGltcG9ydChcIi4uLy4uLy4uLy4uLy4uL2FwcC9tb2R1bGVzL2V4dGVuc2lvbi9yZWZyZXNoLmFjdGlvbi50c1wiKSwgXG59O1xuXG4vLyDov5Tlm57lgLznsbvlnovmlq3oqIDvvIhjbyBnZW5lcmF0ZSDnlJ/miJDvvIlcbmNvbnN0IF8kcmVzdWx0c0NoZWNrOiBBc3NlcnRSZXN1bHRzPHR5cGVvZiBtb2R1bGVzX19leHRlbnNpb25fX3JlZnJlc2hUYWN0aW9uPiA9IHRydWU7XG4iLCIvLyByb3V0ZS1zY2hlbWFcbmltcG9ydCB0eXBlIHsgQWN0aW9uUm91dGVUeXBlcywgQXNzZXJ0UmVzdWx0cyB9IGZyb20gXCJtaWxraW9cIjtcbmltcG9ydCB0eXBlICogYXMgbW9kdWxlc19fZXh0ZW5zaW9uX19zZXRfYmFja2dyb3VuZF9lbmFibGVkVGFjdGlvbiBmcm9tIFwiLi4vLi4vLi4vLi4vLi4vYXBwL21vZHVsZXMvZXh0ZW5zaW9uL3NldC1iYWNrZ3JvdW5kLWVuYWJsZWQuYWN0aW9uLnRzXCI7XG5cbi8vIHBhcmFtcyAvIHJlc3VsdHMgc2NoZW1hIOeUseerr+eCueaooeWdl+WvvOWHuu+8iFBhcmFtcyA9IGRlZmluZVBhcmFtcyguLi4pIC8gUmVzdWx0cyA9IGRlZmluZVJlc3VsdHMoLi4uKe+8iVxuZXhwb3J0IGRlZmF1bHQgeyBcbnR5cGU6IFwiYWN0aW9uXCIsIFxudHlwZXM6IHVuZGVmaW5lZCBhcyBhbnkgYXMgQWN0aW9uUm91dGVUeXBlczx0eXBlb2YgbW9kdWxlc19fZXh0ZW5zaW9uX19zZXRfYmFja2dyb3VuZF9lbmFibGVkVGFjdGlvbj4sIFxubW9kdWxlOiAoKSA9PiBpbXBvcnQoXCIuLi8uLi8uLi8uLi8uLi9hcHAvbW9kdWxlcy9leHRlbnNpb24vc2V0LWJhY2tncm91bmQtZW5hYmxlZC5hY3Rpb24udHNcIiksIFxufTtcblxuLy8g6L+U5Zue5YC857G75Z6L5pat6KiA77yIY28gZ2VuZXJhdGUg55Sf5oiQ77yJXG5jb25zdCBfJHJlc3VsdHNDaGVjazogQXNzZXJ0UmVzdWx0czx0eXBlb2YgbW9kdWxlc19fZXh0ZW5zaW9uX19zZXRfYmFja2dyb3VuZF9lbmFibGVkVGFjdGlvbj4gPSB0cnVlO1xuIiwiLy8gcm91dGUtc2NoZW1hXG5pbXBvcnQgdHlwZSB7IEFjdGlvblJvdXRlVHlwZXMsIEFzc2VydFJlc3VsdHMgfSBmcm9tIFwibWlsa2lvXCI7XG5pbXBvcnQgdHlwZSAqIGFzIG1vZHVsZXNfX2V4dGVuc2lvbl9fc2V0X2Rpc2FibGVkVGFjdGlvbiBmcm9tIFwiLi4vLi4vLi4vLi4vLi4vYXBwL21vZHVsZXMvZXh0ZW5zaW9uL3NldC1kaXNhYmxlZC5hY3Rpb24udHNcIjtcblxuLy8gcGFyYW1zIC8gcmVzdWx0cyBzY2hlbWEg55Sx56uv54K55qih5Z2X5a+85Ye677yIUGFyYW1zID0gZGVmaW5lUGFyYW1zKC4uLikgLyBSZXN1bHRzID0gZGVmaW5lUmVzdWx0cyguLi4p77yJXG5leHBvcnQgZGVmYXVsdCB7IFxudHlwZTogXCJhY3Rpb25cIiwgXG50eXBlczogdW5kZWZpbmVkIGFzIGFueSBhcyBBY3Rpb25Sb3V0ZVR5cGVzPHR5cGVvZiBtb2R1bGVzX19leHRlbnNpb25fX3NldF9kaXNhYmxlZFRhY3Rpb24+LCBcbm1vZHVsZTogKCkgPT4gaW1wb3J0KFwiLi4vLi4vLi4vLi4vLi4vYXBwL21vZHVsZXMvZXh0ZW5zaW9uL3NldC1kaXNhYmxlZC5hY3Rpb24udHNcIiksIFxufTtcblxuLy8g6L+U5Zue5YC857G75Z6L5pat6KiA77yIY28gZ2VuZXJhdGUg55Sf5oiQ77yJXG5jb25zdCBfJHJlc3VsdHNDaGVjazogQXNzZXJ0UmVzdWx0czx0eXBlb2YgbW9kdWxlc19fZXh0ZW5zaW9uX19zZXRfZGlzYWJsZWRUYWN0aW9uPiA9IHRydWU7XG4iLCIvLyByb3V0ZS1zY2hlbWFcbmltcG9ydCB0eXBlIHsgQWN0aW9uUm91dGVUeXBlcywgQXNzZXJ0UmVzdWx0cyB9IGZyb20gXCJtaWxraW9cIjtcbmltcG9ydCB0eXBlICogYXMgbW9kdWxlc19fZGVza3RvcF9zZXR0aW5nX19nZXRUYWN0aW9uIGZyb20gXCIuLi8uLi8uLi8uLi8uLi9hcHAvbW9kdWxlcy9kZXNrdG9wLXNldHRpbmcvZ2V0LmFjdGlvbi50c1wiO1xuXG4vLyBwYXJhbXMgLyByZXN1bHRzIHNjaGVtYSDnlLHnq6/ngrnmqKHlnZflr7zlh7rvvIhQYXJhbXMgPSBkZWZpbmVQYXJhbXMoLi4uKSAvIFJlc3VsdHMgPSBkZWZpbmVSZXN1bHRzKC4uLinvvIlcbmV4cG9ydCBkZWZhdWx0IHsgXG50eXBlOiBcImFjdGlvblwiLCBcbnR5cGVzOiB1bmRlZmluZWQgYXMgYW55IGFzIEFjdGlvblJvdXRlVHlwZXM8dHlwZW9mIG1vZHVsZXNfX2Rlc2t0b3Bfc2V0dGluZ19fZ2V0VGFjdGlvbj4sIFxubW9kdWxlOiAoKSA9PiBpbXBvcnQoXCIuLi8uLi8uLi8uLi8uLi9hcHAvbW9kdWxlcy9kZXNrdG9wLXNldHRpbmcvZ2V0LmFjdGlvbi50c1wiKSwgXG59O1xuXG4vLyDov5Tlm57lgLznsbvlnovmlq3oqIDvvIhjbyBnZW5lcmF0ZSDnlJ/miJDvvIlcbmNvbnN0IF8kcmVzdWx0c0NoZWNrOiBBc3NlcnRSZXN1bHRzPHR5cGVvZiBtb2R1bGVzX19kZXNrdG9wX3NldHRpbmdfX2dldFRhY3Rpb24+ID0gdHJ1ZTtcbiIsIi8vIHJvdXRlLXNjaGVtYVxuaW1wb3J0IHR5cGUgeyBBY3Rpb25Sb3V0ZVR5cGVzLCBBc3NlcnRSZXN1bHRzIH0gZnJvbSBcIm1pbGtpb1wiO1xuaW1wb3J0IHR5cGUgKiBhcyBtb2R1bGVzX19kZXNrdG9wX3NldHRpbmdfX3NldF9sYXVuY2hfYXRfc3RhcnR1cFRhY3Rpb24gZnJvbSBcIi4uLy4uLy4uLy4uLy4uL2FwcC9tb2R1bGVzL2Rlc2t0b3Atc2V0dGluZy9zZXQtbGF1bmNoLWF0LXN0YXJ0dXAuYWN0aW9uLnRzXCI7XG5cbi8vIHBhcmFtcyAvIHJlc3VsdHMgc2NoZW1hIOeUseerr+eCueaooeWdl+WvvOWHuu+8iFBhcmFtcyA9IGRlZmluZVBhcmFtcyguLi4pIC8gUmVzdWx0cyA9IGRlZmluZVJlc3VsdHMoLi4uKe+8iVxuZXhwb3J0IGRlZmF1bHQgeyBcbnR5cGU6IFwiYWN0aW9uXCIsIFxudHlwZXM6IHVuZGVmaW5lZCBhcyBhbnkgYXMgQWN0aW9uUm91dGVUeXBlczx0eXBlb2YgbW9kdWxlc19fZGVza3RvcF9zZXR0aW5nX19zZXRfbGF1bmNoX2F0X3N0YXJ0dXBUYWN0aW9uPiwgXG5tb2R1bGU6ICgpID0+IGltcG9ydChcIi4uLy4uLy4uLy4uLy4uL2FwcC9tb2R1bGVzL2Rlc2t0b3Atc2V0dGluZy9zZXQtbGF1bmNoLWF0LXN0YXJ0dXAuYWN0aW9uLnRzXCIpLCBcbn07XG5cbi8vIOi/lOWbnuWAvOexu+Wei+aWreiogO+8iGNvIGdlbmVyYXRlIOeUn+aIkO+8iVxuY29uc3QgXyRyZXN1bHRzQ2hlY2s6IEFzc2VydFJlc3VsdHM8dHlwZW9mIG1vZHVsZXNfX2Rlc2t0b3Bfc2V0dGluZ19fc2V0X2xhdW5jaF9hdF9zdGFydHVwVGFjdGlvbj4gPSB0cnVlO1xuIiwiLy8gcm91dGUtc2NoZW1hXG5pbXBvcnQgdHlwZSB7IEFjdGlvblJvdXRlVHlwZXMsIEFzc2VydFJlc3VsdHMgfSBmcm9tIFwibWlsa2lvXCI7XG5pbXBvcnQgdHlwZSAqIGFzIG1vZHVsZXNfX2Rlc2t0b3Bfc2V0dGluZ19fc2V0X3J1bl9pbl9iYWNrZ3JvdW5kVGFjdGlvbiBmcm9tIFwiLi4vLi4vLi4vLi4vLi4vYXBwL21vZHVsZXMvZGVza3RvcC1zZXR0aW5nL3NldC1ydW4taW4tYmFja2dyb3VuZC5hY3Rpb24udHNcIjtcblxuLy8gcGFyYW1zIC8gcmVzdWx0cyBzY2hlbWEg55Sx56uv54K55qih5Z2X5a+85Ye677yIUGFyYW1zID0gZGVmaW5lUGFyYW1zKC4uLikgLyBSZXN1bHRzID0gZGVmaW5lUmVzdWx0cyguLi4p77yJXG5leHBvcnQgZGVmYXVsdCB7IFxudHlwZTogXCJhY3Rpb25cIiwgXG50eXBlczogdW5kZWZpbmVkIGFzIGFueSBhcyBBY3Rpb25Sb3V0ZVR5cGVzPHR5cGVvZiBtb2R1bGVzX19kZXNrdG9wX3NldHRpbmdfX3NldF9ydW5faW5fYmFja2dyb3VuZFRhY3Rpb24+LCBcbm1vZHVsZTogKCkgPT4gaW1wb3J0KFwiLi4vLi4vLi4vLi4vLi4vYXBwL21vZHVsZXMvZGVza3RvcC1zZXR0aW5nL3NldC1ydW4taW4tYmFja2dyb3VuZC5hY3Rpb24udHNcIiksIFxufTtcblxuLy8g6L+U5Zue5YC857G75Z6L5pat6KiA77yIY28gZ2VuZXJhdGUg55Sf5oiQ77yJXG5jb25zdCBfJHJlc3VsdHNDaGVjazogQXNzZXJ0UmVzdWx0czx0eXBlb2YgbW9kdWxlc19fZGVza3RvcF9zZXR0aW5nX19zZXRfcnVuX2luX2JhY2tncm91bmRUYWN0aW9uPiA9IHRydWU7XG4iLCIvLyByb3V0ZS1zY2hlbWFcbmltcG9ydCB0eXBlIHsgQWN0aW9uUm91dGVUeXBlcywgQXNzZXJ0UmVzdWx0cyB9IGZyb20gXCJtaWxraW9cIjtcbmltcG9ydCB0eXBlICogYXMgbW9kdWxlc19fYm94X19ob3N0X19jcmVhdGVUYWN0aW9uIGZyb20gXCIuLi8uLi8uLi8uLi8uLi9hcHAvbW9kdWxlcy9ib3gvaG9zdC9jcmVhdGUuYWN0aW9uLnRzXCI7XG5cbi8vIHBhcmFtcyAvIHJlc3VsdHMgc2NoZW1hIOeUseerr+eCueaooeWdl+WvvOWHuu+8iFBhcmFtcyA9IGRlZmluZVBhcmFtcyguLi4pIC8gUmVzdWx0cyA9IGRlZmluZVJlc3VsdHMoLi4uKe+8iVxuZXhwb3J0IGRlZmF1bHQgeyBcbnR5cGU6IFwiYWN0aW9uXCIsIFxudHlwZXM6IHVuZGVmaW5lZCBhcyBhbnkgYXMgQWN0aW9uUm91dGVUeXBlczx0eXBlb2YgbW9kdWxlc19fYm94X19ob3N0X19jcmVhdGVUYWN0aW9uPiwgXG5tb2R1bGU6ICgpID0+IGltcG9ydChcIi4uLy4uLy4uLy4uLy4uL2FwcC9tb2R1bGVzL2JveC9ob3N0L2NyZWF0ZS5hY3Rpb24udHNcIiksIFxufTtcblxuLy8g6L+U5Zue5YC857G75Z6L5pat6KiA77yIY28gZ2VuZXJhdGUg55Sf5oiQ77yJXG5jb25zdCBfJHJlc3VsdHNDaGVjazogQXNzZXJ0UmVzdWx0czx0eXBlb2YgbW9kdWxlc19fYm94X19ob3N0X19jcmVhdGVUYWN0aW9uPiA9IHRydWU7XG4iLCIvLyByb3V0ZS1zY2hlbWFcbmltcG9ydCB0eXBlIHsgQWN0aW9uUm91dGVUeXBlcywgQXNzZXJ0UmVzdWx0cyB9IGZyb20gXCJtaWxraW9cIjtcbmltcG9ydCB0eXBlICogYXMgbW9kdWxlc19fYm94X19ob3N0X19kZWxldGVUYWN0aW9uIGZyb20gXCIuLi8uLi8uLi8uLi8uLi9hcHAvbW9kdWxlcy9ib3gvaG9zdC9kZWxldGUuYWN0aW9uLnRzXCI7XG5cbi8vIHBhcmFtcyAvIHJlc3VsdHMgc2NoZW1hIOeUseerr+eCueaooeWdl+WvvOWHuu+8iFBhcmFtcyA9IGRlZmluZVBhcmFtcyguLi4pIC8gUmVzdWx0cyA9IGRlZmluZVJlc3VsdHMoLi4uKe+8iVxuZXhwb3J0IGRlZmF1bHQgeyBcbnR5cGU6IFwiYWN0aW9uXCIsIFxudHlwZXM6IHVuZGVmaW5lZCBhcyBhbnkgYXMgQWN0aW9uUm91dGVUeXBlczx0eXBlb2YgbW9kdWxlc19fYm94X19ob3N0X19kZWxldGVUYWN0aW9uPiwgXG5tb2R1bGU6ICgpID0+IGltcG9ydChcIi4uLy4uLy4uLy4uLy4uL2FwcC9tb2R1bGVzL2JveC9ob3N0L2RlbGV0ZS5hY3Rpb24udHNcIiksIFxufTtcblxuLy8g6L+U5Zue5YC857G75Z6L5pat6KiA77yIY28gZ2VuZXJhdGUg55Sf5oiQ77yJXG5jb25zdCBfJHJlc3VsdHNDaGVjazogQXNzZXJ0UmVzdWx0czx0eXBlb2YgbW9kdWxlc19fYm94X19ob3N0X19kZWxldGVUYWN0aW9uPiA9IHRydWU7XG4iLCIvLyByb3V0ZS1zY2hlbWFcbmltcG9ydCB0eXBlIHsgQWN0aW9uUm91dGVUeXBlcywgQXNzZXJ0UmVzdWx0cyB9IGZyb20gXCJtaWxraW9cIjtcbmltcG9ydCB0eXBlICogYXMgbW9kdWxlc19fYm94X19ob3N0X19kZXZpY2VUYWN0aW9uIGZyb20gXCIuLi8uLi8uLi8uLi8uLi9hcHAvbW9kdWxlcy9ib3gvaG9zdC9kZXZpY2UuYWN0aW9uLnRzXCI7XG5cbi8vIHBhcmFtcyAvIHJlc3VsdHMgc2NoZW1hIOeUseerr+eCueaooeWdl+WvvOWHuu+8iFBhcmFtcyA9IGRlZmluZVBhcmFtcyguLi4pIC8gUmVzdWx0cyA9IGRlZmluZVJlc3VsdHMoLi4uKe+8iVxuZXhwb3J0IGRlZmF1bHQgeyBcbnR5cGU6IFwiYWN0aW9uXCIsIFxudHlwZXM6IHVuZGVmaW5lZCBhcyBhbnkgYXMgQWN0aW9uUm91dGVUeXBlczx0eXBlb2YgbW9kdWxlc19fYm94X19ob3N0X19kZXZpY2VUYWN0aW9uPiwgXG5tb2R1bGU6ICgpID0+IGltcG9ydChcIi4uLy4uLy4uLy4uLy4uL2FwcC9tb2R1bGVzL2JveC9ob3N0L2RldmljZS5hY3Rpb24udHNcIiksIFxufTtcblxuLy8g6L+U5Zue5YC857G75Z6L5pat6KiA77yIY28gZ2VuZXJhdGUg55Sf5oiQ77yJXG5jb25zdCBfJHJlc3VsdHNDaGVjazogQXNzZXJ0UmVzdWx0czx0eXBlb2YgbW9kdWxlc19fYm94X19ob3N0X19kZXZpY2VUYWN0aW9uPiA9IHRydWU7XG4iLCIvLyByb3V0ZS1zY2hlbWFcbmltcG9ydCB0eXBlIHsgQWN0aW9uUm91dGVUeXBlcywgQXNzZXJ0UmVzdWx0cyB9IGZyb20gXCJtaWxraW9cIjtcbmltcG9ydCB0eXBlICogYXMgbW9kdWxlc19fYm94X19ob3N0X19yZWFkX2xvY2FsVGFjdGlvbiBmcm9tIFwiLi4vLi4vLi4vLi4vLi4vYXBwL21vZHVsZXMvYm94L2hvc3QvcmVhZC1sb2NhbC5hY3Rpb24udHNcIjtcblxuLy8gcGFyYW1zIC8gcmVzdWx0cyBzY2hlbWEg55Sx56uv54K55qih5Z2X5a+85Ye677yIUGFyYW1zID0gZGVmaW5lUGFyYW1zKC4uLikgLyBSZXN1bHRzID0gZGVmaW5lUmVzdWx0cyguLi4p77yJXG5leHBvcnQgZGVmYXVsdCB7IFxudHlwZTogXCJhY3Rpb25cIiwgXG50eXBlczogdW5kZWZpbmVkIGFzIGFueSBhcyBBY3Rpb25Sb3V0ZVR5cGVzPHR5cGVvZiBtb2R1bGVzX19ib3hfX2hvc3RfX3JlYWRfbG9jYWxUYWN0aW9uPiwgXG5tb2R1bGU6ICgpID0+IGltcG9ydChcIi4uLy4uLy4uLy4uLy4uL2FwcC9tb2R1bGVzL2JveC9ob3N0L3JlYWQtbG9jYWwuYWN0aW9uLnRzXCIpLCBcbn07XG5cbi8vIOi/lOWbnuWAvOexu+Wei+aWreiogO+8iGNvIGdlbmVyYXRlIOeUn+aIkO+8iVxuY29uc3QgXyRyZXN1bHRzQ2hlY2s6IEFzc2VydFJlc3VsdHM8dHlwZW9mIG1vZHVsZXNfX2JveF9faG9zdF9fcmVhZF9sb2NhbFRhY3Rpb24+ID0gdHJ1ZTtcbiIsIi8vIHJvdXRlLXNjaGVtYVxuaW1wb3J0IHR5cGUgeyBBY3Rpb25Sb3V0ZVR5cGVzLCBBc3NlcnRSZXN1bHRzIH0gZnJvbSBcIm1pbGtpb1wiO1xuaW1wb3J0IHR5cGUgKiBhcyBtb2R1bGVzX19ib3hfX2hvc3RfX3N0YXR1c1RhY3Rpb24gZnJvbSBcIi4uLy4uLy4uLy4uLy4uL2FwcC9tb2R1bGVzL2JveC9ob3N0L3N0YXR1cy5hY3Rpb24udHNcIjtcblxuLy8gcGFyYW1zIC8gcmVzdWx0cyBzY2hlbWEg55Sx56uv54K55qih5Z2X5a+85Ye677yIUGFyYW1zID0gZGVmaW5lUGFyYW1zKC4uLikgLyBSZXN1bHRzID0gZGVmaW5lUmVzdWx0cyguLi4p77yJXG5leHBvcnQgZGVmYXVsdCB7IFxudHlwZTogXCJhY3Rpb25cIiwgXG50eXBlczogdW5kZWZpbmVkIGFzIGFueSBhcyBBY3Rpb25Sb3V0ZVR5cGVzPHR5cGVvZiBtb2R1bGVzX19ib3hfX2hvc3RfX3N0YXR1c1RhY3Rpb24+LCBcbm1vZHVsZTogKCkgPT4gaW1wb3J0KFwiLi4vLi4vLi4vLi4vLi4vYXBwL21vZHVsZXMvYm94L2hvc3Qvc3RhdHVzLmFjdGlvbi50c1wiKSwgXG59O1xuXG4vLyDov5Tlm57lgLznsbvlnovmlq3oqIDvvIhjbyBnZW5lcmF0ZSDnlJ/miJDvvIlcbmNvbnN0IF8kcmVzdWx0c0NoZWNrOiBBc3NlcnRSZXN1bHRzPHR5cGVvZiBtb2R1bGVzX19ib3hfX2hvc3RfX3N0YXR1c1RhY3Rpb24+ID0gdHJ1ZTtcbiIsIi8vIHJvdXRlLXNjaGVtYVxuaW1wb3J0IHR5cGUgeyBBY3Rpb25Sb3V0ZVR5cGVzLCBBc3NlcnRSZXN1bHRzIH0gZnJvbSBcIm1pbGtpb1wiO1xuaW1wb3J0IHR5cGUgKiBhcyBtb2R1bGVzX19ib3hfX2hvc3RfX3dvcmtzcGFjZV9fZXJyb3JzVGFjdGlvbiBmcm9tIFwiLi4vLi4vLi4vLi4vLi4vYXBwL21vZHVsZXMvYm94L2hvc3Qvd29ya3NwYWNlL2Vycm9ycy5hY3Rpb24udHNcIjtcblxuLy8gcGFyYW1zIC8gcmVzdWx0cyBzY2hlbWEg55Sx56uv54K55qih5Z2X5a+85Ye677yIUGFyYW1zID0gZGVmaW5lUGFyYW1zKC4uLikgLyBSZXN1bHRzID0gZGVmaW5lUmVzdWx0cyguLi4p77yJXG5leHBvcnQgZGVmYXVsdCB7IFxudHlwZTogXCJhY3Rpb25cIiwgXG50eXBlczogdW5kZWZpbmVkIGFzIGFueSBhcyBBY3Rpb25Sb3V0ZVR5cGVzPHR5cGVvZiBtb2R1bGVzX19ib3hfX2hvc3RfX3dvcmtzcGFjZV9fZXJyb3JzVGFjdGlvbj4sIFxubW9kdWxlOiAoKSA9PiBpbXBvcnQoXCIuLi8uLi8uLi8uLi8uLi9hcHAvbW9kdWxlcy9ib3gvaG9zdC93b3Jrc3BhY2UvZXJyb3JzLmFjdGlvbi50c1wiKSwgXG59O1xuXG4vLyDov5Tlm57lgLznsbvlnovmlq3oqIDvvIhjbyBnZW5lcmF0ZSDnlJ/miJDvvIlcbmNvbnN0IF8kcmVzdWx0c0NoZWNrOiBBc3NlcnRSZXN1bHRzPHR5cGVvZiBtb2R1bGVzX19ib3hfX2hvc3RfX3dvcmtzcGFjZV9fZXJyb3JzVGFjdGlvbj4gPSB0cnVlO1xuIiwiLy8gcm91dGUtc2NoZW1hXG5pbXBvcnQgdHlwZSB7IEFjdGlvblJvdXRlVHlwZXMsIEFzc2VydFJlc3VsdHMgfSBmcm9tIFwibWlsa2lvXCI7XG5pbXBvcnQgdHlwZSAqIGFzIG1vZHVsZXNfX2JveF9faG9zdF9fd29ya3NwYWNlX19saXN0VGFjdGlvbiBmcm9tIFwiLi4vLi4vLi4vLi4vLi4vYXBwL21vZHVsZXMvYm94L2hvc3Qvd29ya3NwYWNlL2xpc3QuYWN0aW9uLnRzXCI7XG5cbi8vIHBhcmFtcyAvIHJlc3VsdHMgc2NoZW1hIOeUseerr+eCueaooeWdl+WvvOWHuu+8iFBhcmFtcyA9IGRlZmluZVBhcmFtcyguLi4pIC8gUmVzdWx0cyA9IGRlZmluZVJlc3VsdHMoLi4uKe+8iVxuZXhwb3J0IGRlZmF1bHQgeyBcbnR5cGU6IFwiYWN0aW9uXCIsIFxudHlwZXM6IHVuZGVmaW5lZCBhcyBhbnkgYXMgQWN0aW9uUm91dGVUeXBlczx0eXBlb2YgbW9kdWxlc19fYm94X19ob3N0X193b3Jrc3BhY2VfX2xpc3RUYWN0aW9uPiwgXG5tb2R1bGU6ICgpID0+IGltcG9ydChcIi4uLy4uLy4uLy4uLy4uL2FwcC9tb2R1bGVzL2JveC9ob3N0L3dvcmtzcGFjZS9saXN0LmFjdGlvbi50c1wiKSwgXG59O1xuXG4vLyDov5Tlm57lgLznsbvlnovmlq3oqIDvvIhjbyBnZW5lcmF0ZSDnlJ/miJDvvIlcbmNvbnN0IF8kcmVzdWx0c0NoZWNrOiBBc3NlcnRSZXN1bHRzPHR5cGVvZiBtb2R1bGVzX19ib3hfX2hvc3RfX3dvcmtzcGFjZV9fbGlzdFRhY3Rpb24+ID0gdHJ1ZTtcbiIsIi8vIHJvdXRlLXNjaGVtYVxuaW1wb3J0IHR5cGUgeyBBY3Rpb25Sb3V0ZVR5cGVzLCBBc3NlcnRSZXN1bHRzIH0gZnJvbSBcIm1pbGtpb1wiO1xuaW1wb3J0IHR5cGUgKiBhcyBtb2R1bGVzX19ib3hfX2hvc3RfX3RyaWdnZXJzX19yZWFkVGFjdGlvbiBmcm9tIFwiLi4vLi4vLi4vLi4vLi4vYXBwL21vZHVsZXMvYm94L2hvc3QvdHJpZ2dlcnMvcmVhZC5hY3Rpb24udHNcIjtcblxuLy8gcGFyYW1zIC8gcmVzdWx0cyBzY2hlbWEg55Sx56uv54K55qih5Z2X5a+85Ye677yIUGFyYW1zID0gZGVmaW5lUGFyYW1zKC4uLikgLyBSZXN1bHRzID0gZGVmaW5lUmVzdWx0cyguLi4p77yJXG5leHBvcnQgZGVmYXVsdCB7IFxudHlwZTogXCJhY3Rpb25cIiwgXG50eXBlczogdW5kZWZpbmVkIGFzIGFueSBhcyBBY3Rpb25Sb3V0ZVR5cGVzPHR5cGVvZiBtb2R1bGVzX19ib3hfX2hvc3RfX3RyaWdnZXJzX19yZWFkVGFjdGlvbj4sIFxubW9kdWxlOiAoKSA9PiBpbXBvcnQoXCIuLi8uLi8uLi8uLi8uLi9hcHAvbW9kdWxlcy9ib3gvaG9zdC90cmlnZ2Vycy9yZWFkLmFjdGlvbi50c1wiKSwgXG59O1xuXG4vLyDov5Tlm57lgLznsbvlnovmlq3oqIDvvIhjbyBnZW5lcmF0ZSDnlJ/miJDvvIlcbmNvbnN0IF8kcmVzdWx0c0NoZWNrOiBBc3NlcnRSZXN1bHRzPHR5cGVvZiBtb2R1bGVzX19ib3hfX2hvc3RfX3RyaWdnZXJzX19yZWFkVGFjdGlvbj4gPSB0cnVlO1xuIiwiLy8gcm91dGUtc2NoZW1hXG5pbXBvcnQgdHlwZSB7IEFjdGlvblJvdXRlVHlwZXMsIEFzc2VydFJlc3VsdHMgfSBmcm9tIFwibWlsa2lvXCI7XG5pbXBvcnQgdHlwZSAqIGFzIG1vZHVsZXNfX2JveF9faG9zdF9fdHJpZ2dlcnNfX3N0YXR1c1RhY3Rpb24gZnJvbSBcIi4uLy4uLy4uLy4uLy4uL2FwcC9tb2R1bGVzL2JveC9ob3N0L3RyaWdnZXJzL3N0YXR1cy5hY3Rpb24udHNcIjtcblxuLy8gcGFyYW1zIC8gcmVzdWx0cyBzY2hlbWEg55Sx56uv54K55qih5Z2X5a+85Ye677yIUGFyYW1zID0gZGVmaW5lUGFyYW1zKC4uLikgLyBSZXN1bHRzID0gZGVmaW5lUmVzdWx0cyguLi4p77yJXG5leHBvcnQgZGVmYXVsdCB7IFxudHlwZTogXCJhY3Rpb25cIiwgXG50eXBlczogdW5kZWZpbmVkIGFzIGFueSBhcyBBY3Rpb25Sb3V0ZVR5cGVzPHR5cGVvZiBtb2R1bGVzX19ib3hfX2hvc3RfX3RyaWdnZXJzX19zdGF0dXNUYWN0aW9uPiwgXG5tb2R1bGU6ICgpID0+IGltcG9ydChcIi4uLy4uLy4uLy4uLy4uL2FwcC9tb2R1bGVzL2JveC9ob3N0L3RyaWdnZXJzL3N0YXR1cy5hY3Rpb24udHNcIiksIFxufTtcblxuLy8g6L+U5Zue5YC857G75Z6L5pat6KiA77yIY28gZ2VuZXJhdGUg55Sf5oiQ77yJXG5jb25zdCBfJHJlc3VsdHNDaGVjazogQXNzZXJ0UmVzdWx0czx0eXBlb2YgbW9kdWxlc19fYm94X19ob3N0X190cmlnZ2Vyc19fc3RhdHVzVGFjdGlvbj4gPSB0cnVlO1xuIiwiLy8gcm91dGUtc2NoZW1hXG5pbXBvcnQgdHlwZSB7IEFjdGlvblJvdXRlVHlwZXMsIEFzc2VydFJlc3VsdHMgfSBmcm9tIFwibWlsa2lvXCI7XG5pbXBvcnQgdHlwZSAqIGFzIG1vZHVsZXNfX2JveF9faG9zdF9fdHJpZ2dlcnNfX3dyaXRlVGFjdGlvbiBmcm9tIFwiLi4vLi4vLi4vLi4vLi4vYXBwL21vZHVsZXMvYm94L2hvc3QvdHJpZ2dlcnMvd3JpdGUuYWN0aW9uLnRzXCI7XG5cbi8vIHBhcmFtcyAvIHJlc3VsdHMgc2NoZW1hIOeUseerr+eCueaooeWdl+WvvOWHuu+8iFBhcmFtcyA9IGRlZmluZVBhcmFtcyguLi4pIC8gUmVzdWx0cyA9IGRlZmluZVJlc3VsdHMoLi4uKe+8iVxuZXhwb3J0IGRlZmF1bHQgeyBcbnR5cGU6IFwiYWN0aW9uXCIsIFxudHlwZXM6IHVuZGVmaW5lZCBhcyBhbnkgYXMgQWN0aW9uUm91dGVUeXBlczx0eXBlb2YgbW9kdWxlc19fYm94X19ob3N0X190cmlnZ2Vyc19fd3JpdGVUYWN0aW9uPiwgXG5tb2R1bGU6ICgpID0+IGltcG9ydChcIi4uLy4uLy4uLy4uLy4uL2FwcC9tb2R1bGVzL2JveC9ob3N0L3RyaWdnZXJzL3dyaXRlLmFjdGlvbi50c1wiKSwgXG59O1xuXG4vLyDov5Tlm57lgLznsbvlnovmlq3oqIDvvIhjbyBnZW5lcmF0ZSDnlJ/miJDvvIlcbmNvbnN0IF8kcmVzdWx0c0NoZWNrOiBBc3NlcnRSZXN1bHRzPHR5cGVvZiBtb2R1bGVzX19ib3hfX2hvc3RfX3RyaWdnZXJzX193cml0ZVRhY3Rpb24+ID0gdHJ1ZTtcbiIsIi8vIHJvdXRlLXNjaGVtYVxuaW1wb3J0IHR5cGUgeyBBY3Rpb25Sb3V0ZVR5cGVzLCBBc3NlcnRSZXN1bHRzIH0gZnJvbSBcIm1pbGtpb1wiO1xuaW1wb3J0IHR5cGUgKiBhcyBtb2R1bGVzX19ib3hfX2hvc3RfX3NraWxsc19fbGlzdFRhY3Rpb24gZnJvbSBcIi4uLy4uLy4uLy4uLy4uL2FwcC9tb2R1bGVzL2JveC9ob3N0L3NraWxscy9saXN0LmFjdGlvbi50c1wiO1xuXG4vLyBwYXJhbXMgLyByZXN1bHRzIHNjaGVtYSDnlLHnq6/ngrnmqKHlnZflr7zlh7rvvIhQYXJhbXMgPSBkZWZpbmVQYXJhbXMoLi4uKSAvIFJlc3VsdHMgPSBkZWZpbmVSZXN1bHRzKC4uLinvvIlcbmV4cG9ydCBkZWZhdWx0IHsgXG50eXBlOiBcImFjdGlvblwiLCBcbnR5cGVzOiB1bmRlZmluZWQgYXMgYW55IGFzIEFjdGlvblJvdXRlVHlwZXM8dHlwZW9mIG1vZHVsZXNfX2JveF9faG9zdF9fc2tpbGxzX19saXN0VGFjdGlvbj4sIFxubW9kdWxlOiAoKSA9PiBpbXBvcnQoXCIuLi8uLi8uLi8uLi8uLi9hcHAvbW9kdWxlcy9ib3gvaG9zdC9za2lsbHMvbGlzdC5hY3Rpb24udHNcIiksIFxufTtcblxuLy8g6L+U5Zue5YC857G75Z6L5pat6KiA77yIY28gZ2VuZXJhdGUg55Sf5oiQ77yJXG5jb25zdCBfJHJlc3VsdHNDaGVjazogQXNzZXJ0UmVzdWx0czx0eXBlb2YgbW9kdWxlc19fYm94X19ob3N0X19za2lsbHNfX2xpc3RUYWN0aW9uPiA9IHRydWU7XG4iLCIvLyByb3V0ZS1zY2hlbWFcbmltcG9ydCB0eXBlIHsgQWN0aW9uUm91dGVUeXBlcywgQXNzZXJ0UmVzdWx0cyB9IGZyb20gXCJtaWxraW9cIjtcbmltcG9ydCB0eXBlICogYXMgbW9kdWxlc19fYm94X19ob3N0X19zaWduYWxfX2RlbGl2ZXJUYWN0aW9uIGZyb20gXCIuLi8uLi8uLi8uLi8uLi9hcHAvbW9kdWxlcy9ib3gvaG9zdC9zaWduYWwvZGVsaXZlci5hY3Rpb24udHNcIjtcblxuLy8gcGFyYW1zIC8gcmVzdWx0cyBzY2hlbWEg55Sx56uv54K55qih5Z2X5a+85Ye677yIUGFyYW1zID0gZGVmaW5lUGFyYW1zKC4uLikgLyBSZXN1bHRzID0gZGVmaW5lUmVzdWx0cyguLi4p77yJXG5leHBvcnQgZGVmYXVsdCB7IFxudHlwZTogXCJhY3Rpb25cIiwgXG50eXBlczogdW5kZWZpbmVkIGFzIGFueSBhcyBBY3Rpb25Sb3V0ZVR5cGVzPHR5cGVvZiBtb2R1bGVzX19ib3hfX2hvc3RfX3NpZ25hbF9fZGVsaXZlclRhY3Rpb24+LCBcbm1vZHVsZTogKCkgPT4gaW1wb3J0KFwiLi4vLi4vLi4vLi4vLi4vYXBwL21vZHVsZXMvYm94L2hvc3Qvc2lnbmFsL2RlbGl2ZXIuYWN0aW9uLnRzXCIpLCBcbn07XG5cbi8vIOi/lOWbnuWAvOexu+Wei+aWreiogO+8iGNvIGdlbmVyYXRlIOeUn+aIkO+8iVxuY29uc3QgXyRyZXN1bHRzQ2hlY2s6IEFzc2VydFJlc3VsdHM8dHlwZW9mIG1vZHVsZXNfX2JveF9faG9zdF9fc2lnbmFsX19kZWxpdmVyVGFjdGlvbj4gPSB0cnVlO1xuIiwiLy8gcm91dGUtc2NoZW1hXG5pbXBvcnQgdHlwZSB7IEFjdGlvblJvdXRlVHlwZXMsIEFzc2VydFJlc3VsdHMgfSBmcm9tIFwibWlsa2lvXCI7XG5pbXBvcnQgdHlwZSAqIGFzIG1vZHVsZXNfX2JveF9faG9zdF9fc2lnbmFsX19wdWxsVGFjdGlvbiBmcm9tIFwiLi4vLi4vLi4vLi4vLi4vYXBwL21vZHVsZXMvYm94L2hvc3Qvc2lnbmFsL3B1bGwuYWN0aW9uLnRzXCI7XG5cbi8vIHBhcmFtcyAvIHJlc3VsdHMgc2NoZW1hIOeUseerr+eCueaooeWdl+WvvOWHuu+8iFBhcmFtcyA9IGRlZmluZVBhcmFtcyguLi4pIC8gUmVzdWx0cyA9IGRlZmluZVJlc3VsdHMoLi4uKe+8iVxuZXhwb3J0IGRlZmF1bHQgeyBcbnR5cGU6IFwiYWN0aW9uXCIsIFxudHlwZXM6IHVuZGVmaW5lZCBhcyBhbnkgYXMgQWN0aW9uUm91dGVUeXBlczx0eXBlb2YgbW9kdWxlc19fYm94X19ob3N0X19zaWduYWxfX3B1bGxUYWN0aW9uPiwgXG5tb2R1bGU6ICgpID0+IGltcG9ydChcIi4uLy4uLy4uLy4uLy4uL2FwcC9tb2R1bGVzL2JveC9ob3N0L3NpZ25hbC9wdWxsLmFjdGlvbi50c1wiKSwgXG59O1xuXG4vLyDov5Tlm57lgLznsbvlnovmlq3oqIDvvIhjbyBnZW5lcmF0ZSDnlJ/miJDvvIlcbmNvbnN0IF8kcmVzdWx0c0NoZWNrOiBBc3NlcnRSZXN1bHRzPHR5cGVvZiBtb2R1bGVzX19ib3hfX2hvc3RfX3NpZ25hbF9fcHVsbFRhY3Rpb24+ID0gdHJ1ZTtcbiIsIi8vIHJvdXRlLXNjaGVtYVxuaW1wb3J0IHR5cGUgeyBBY3Rpb25Sb3V0ZVR5cGVzLCBBc3NlcnRSZXN1bHRzIH0gZnJvbSBcIm1pbGtpb1wiO1xuaW1wb3J0IHR5cGUgKiBhcyBtb2R1bGVzX19ib3hfX2hvc3RfX3NpZ25hbF9fcHVzaFRhY3Rpb24gZnJvbSBcIi4uLy4uLy4uLy4uLy4uL2FwcC9tb2R1bGVzL2JveC9ob3N0L3NpZ25hbC9wdXNoLmFjdGlvbi50c1wiO1xuXG4vLyBwYXJhbXMgLyByZXN1bHRzIHNjaGVtYSDnlLHnq6/ngrnmqKHlnZflr7zlh7rvvIhQYXJhbXMgPSBkZWZpbmVQYXJhbXMoLi4uKSAvIFJlc3VsdHMgPSBkZWZpbmVSZXN1bHRzKC4uLinvvIlcbmV4cG9ydCBkZWZhdWx0IHsgXG50eXBlOiBcImFjdGlvblwiLCBcbnR5cGVzOiB1bmRlZmluZWQgYXMgYW55IGFzIEFjdGlvblJvdXRlVHlwZXM8dHlwZW9mIG1vZHVsZXNfX2JveF9faG9zdF9fc2lnbmFsX19wdXNoVGFjdGlvbj4sIFxubW9kdWxlOiAoKSA9PiBpbXBvcnQoXCIuLi8uLi8uLi8uLi8uLi9hcHAvbW9kdWxlcy9ib3gvaG9zdC9zaWduYWwvcHVzaC5hY3Rpb24udHNcIiksIFxufTtcblxuLy8g6L+U5Zue5YC857G75Z6L5pat6KiA77yIY28gZ2VuZXJhdGUg55Sf5oiQ77yJXG5jb25zdCBfJHJlc3VsdHNDaGVjazogQXNzZXJ0UmVzdWx0czx0eXBlb2YgbW9kdWxlc19fYm94X19ob3N0X19zaWduYWxfX3B1c2hUYWN0aW9uPiA9IHRydWU7XG4iLCIvLyByb3V0ZS1zY2hlbWFcbmltcG9ydCB0eXBlIHsgQWN0aW9uUm91dGVUeXBlcywgQXNzZXJ0UmVzdWx0cyB9IGZyb20gXCJtaWxraW9cIjtcbmltcG9ydCB0eXBlICogYXMgbW9kdWxlc19fYm94X19ob3N0X19zaWduYWxfX3Rha2VUYWN0aW9uIGZyb20gXCIuLi8uLi8uLi8uLi8uLi9hcHAvbW9kdWxlcy9ib3gvaG9zdC9zaWduYWwvdGFrZS5hY3Rpb24udHNcIjtcblxuLy8gcGFyYW1zIC8gcmVzdWx0cyBzY2hlbWEg55Sx56uv54K55qih5Z2X5a+85Ye677yIUGFyYW1zID0gZGVmaW5lUGFyYW1zKC4uLikgLyBSZXN1bHRzID0gZGVmaW5lUmVzdWx0cyguLi4p77yJXG5leHBvcnQgZGVmYXVsdCB7IFxudHlwZTogXCJhY3Rpb25cIiwgXG50eXBlczogdW5kZWZpbmVkIGFzIGFueSBhcyBBY3Rpb25Sb3V0ZVR5cGVzPHR5cGVvZiBtb2R1bGVzX19ib3hfX2hvc3RfX3NpZ25hbF9fdGFrZVRhY3Rpb24+LCBcbm1vZHVsZTogKCkgPT4gaW1wb3J0KFwiLi4vLi4vLi4vLi4vLi4vYXBwL21vZHVsZXMvYm94L2hvc3Qvc2lnbmFsL3Rha2UuYWN0aW9uLnRzXCIpLCBcbn07XG5cbi8vIOi/lOWbnuWAvOexu+Wei+aWreiogO+8iGNvIGdlbmVyYXRlIOeUn+aIkO+8iVxuY29uc3QgXyRyZXN1bHRzQ2hlY2s6IEFzc2VydFJlc3VsdHM8dHlwZW9mIG1vZHVsZXNfX2JveF9faG9zdF9fc2lnbmFsX190YWtlVGFjdGlvbj4gPSB0cnVlO1xuIiwiLy8gcm91dGUtc2NoZW1hXG5pbXBvcnQgdHlwZSB7IEFjdGlvblJvdXRlVHlwZXMsIEFzc2VydFJlc3VsdHMgfSBmcm9tIFwibWlsa2lvXCI7XG5pbXBvcnQgdHlwZSAqIGFzIG1vZHVsZXNfX2JveF9faG9zdF9fc2V0dGluZ3NfX3JlYWRUYWN0aW9uIGZyb20gXCIuLi8uLi8uLi8uLi8uLi9hcHAvbW9kdWxlcy9ib3gvaG9zdC9zZXR0aW5ncy9yZWFkLmFjdGlvbi50c1wiO1xuXG4vLyBwYXJhbXMgLyByZXN1bHRzIHNjaGVtYSDnlLHnq6/ngrnmqKHlnZflr7zlh7rvvIhQYXJhbXMgPSBkZWZpbmVQYXJhbXMoLi4uKSAvIFJlc3VsdHMgPSBkZWZpbmVSZXN1bHRzKC4uLinvvIlcbmV4cG9ydCBkZWZhdWx0IHsgXG50eXBlOiBcImFjdGlvblwiLCBcbnR5cGVzOiB1bmRlZmluZWQgYXMgYW55IGFzIEFjdGlvblJvdXRlVHlwZXM8dHlwZW9mIG1vZHVsZXNfX2JveF9faG9zdF9fc2V0dGluZ3NfX3JlYWRUYWN0aW9uPiwgXG5tb2R1bGU6ICgpID0+IGltcG9ydChcIi4uLy4uLy4uLy4uLy4uL2FwcC9tb2R1bGVzL2JveC9ob3N0L3NldHRpbmdzL3JlYWQuYWN0aW9uLnRzXCIpLCBcbn07XG5cbi8vIOi/lOWbnuWAvOexu+Wei+aWreiogO+8iGNvIGdlbmVyYXRlIOeUn+aIkO+8iVxuY29uc3QgXyRyZXN1bHRzQ2hlY2s6IEFzc2VydFJlc3VsdHM8dHlwZW9mIG1vZHVsZXNfX2JveF9faG9zdF9fc2V0dGluZ3NfX3JlYWRUYWN0aW9uPiA9IHRydWU7XG4iLCIvLyByb3V0ZS1zY2hlbWFcbmltcG9ydCB0eXBlIHsgQWN0aW9uUm91dGVUeXBlcywgQXNzZXJ0UmVzdWx0cyB9IGZyb20gXCJtaWxraW9cIjtcbmltcG9ydCB0eXBlICogYXMgbW9kdWxlc19fYm94X19ob3N0X19zZXR0aW5nc19fd3JpdGVUYWN0aW9uIGZyb20gXCIuLi8uLi8uLi8uLi8uLi9hcHAvbW9kdWxlcy9ib3gvaG9zdC9zZXR0aW5ncy93cml0ZS5hY3Rpb24udHNcIjtcblxuLy8gcGFyYW1zIC8gcmVzdWx0cyBzY2hlbWEg55Sx56uv54K55qih5Z2X5a+85Ye677yIUGFyYW1zID0gZGVmaW5lUGFyYW1zKC4uLikgLyBSZXN1bHRzID0gZGVmaW5lUmVzdWx0cyguLi4p77yJXG5leHBvcnQgZGVmYXVsdCB7IFxudHlwZTogXCJhY3Rpb25cIiwgXG50eXBlczogdW5kZWZpbmVkIGFzIGFueSBhcyBBY3Rpb25Sb3V0ZVR5cGVzPHR5cGVvZiBtb2R1bGVzX19ib3hfX2hvc3RfX3NldHRpbmdzX193cml0ZVRhY3Rpb24+LCBcbm1vZHVsZTogKCkgPT4gaW1wb3J0KFwiLi4vLi4vLi4vLi4vLi4vYXBwL21vZHVsZXMvYm94L2hvc3Qvc2V0dGluZ3Mvd3JpdGUuYWN0aW9uLnRzXCIpLCBcbn07XG5cbi8vIOi/lOWbnuWAvOexu+Wei+aWreiogO+8iGNvIGdlbmVyYXRlIOeUn+aIkO+8iVxuY29uc3QgXyRyZXN1bHRzQ2hlY2s6IEFzc2VydFJlc3VsdHM8dHlwZW9mIG1vZHVsZXNfX2JveF9faG9zdF9fc2V0dGluZ3NfX3dyaXRlVGFjdGlvbj4gPSB0cnVlO1xuIiwiLy8gcm91dGUtc2NoZW1hXG5pbXBvcnQgdHlwZSB7IEFjdGlvblJvdXRlVHlwZXMsIEFzc2VydFJlc3VsdHMgfSBmcm9tIFwibWlsa2lvXCI7XG5pbXBvcnQgdHlwZSAqIGFzIG1vZHVsZXNfX2JveF9faG9zdF9fc2Vzc2lvbnNfX2Fja1RhY3Rpb24gZnJvbSBcIi4uLy4uLy4uLy4uLy4uL2FwcC9tb2R1bGVzL2JveC9ob3N0L3Nlc3Npb25zL2Fjay5hY3Rpb24udHNcIjtcblxuLy8gcGFyYW1zIC8gcmVzdWx0cyBzY2hlbWEg55Sx56uv54K55qih5Z2X5a+85Ye677yIUGFyYW1zID0gZGVmaW5lUGFyYW1zKC4uLikgLyBSZXN1bHRzID0gZGVmaW5lUmVzdWx0cyguLi4p77yJXG5leHBvcnQgZGVmYXVsdCB7IFxudHlwZTogXCJhY3Rpb25cIiwgXG50eXBlczogdW5kZWZpbmVkIGFzIGFueSBhcyBBY3Rpb25Sb3V0ZVR5cGVzPHR5cGVvZiBtb2R1bGVzX19ib3hfX2hvc3RfX3Nlc3Npb25zX19hY2tUYWN0aW9uPiwgXG5tb2R1bGU6ICgpID0+IGltcG9ydChcIi4uLy4uLy4uLy4uLy4uL2FwcC9tb2R1bGVzL2JveC9ob3N0L3Nlc3Npb25zL2Fjay5hY3Rpb24udHNcIiksIFxufTtcblxuLy8g6L+U5Zue5YC857G75Z6L5pat6KiA77yIY28gZ2VuZXJhdGUg55Sf5oiQ77yJXG5jb25zdCBfJHJlc3VsdHNDaGVjazogQXNzZXJ0UmVzdWx0czx0eXBlb2YgbW9kdWxlc19fYm94X19ob3N0X19zZXNzaW9uc19fYWNrVGFjdGlvbj4gPSB0cnVlO1xuIiwiLy8gcm91dGUtc2NoZW1hXG5pbXBvcnQgdHlwZSB7IEFjdGlvblJvdXRlVHlwZXMsIEFzc2VydFJlc3VsdHMgfSBmcm9tIFwibWlsa2lvXCI7XG5pbXBvcnQgdHlwZSAqIGFzIG1vZHVsZXNfX2JveF9faG9zdF9fc2Vzc2lvbnNfX2xpc3RUYWN0aW9uIGZyb20gXCIuLi8uLi8uLi8uLi8uLi9hcHAvbW9kdWxlcy9ib3gvaG9zdC9zZXNzaW9ucy9saXN0LmFjdGlvbi50c1wiO1xuXG4vLyBwYXJhbXMgLyByZXN1bHRzIHNjaGVtYSDnlLHnq6/ngrnmqKHlnZflr7zlh7rvvIhQYXJhbXMgPSBkZWZpbmVQYXJhbXMoLi4uKSAvIFJlc3VsdHMgPSBkZWZpbmVSZXN1bHRzKC4uLinvvIlcbmV4cG9ydCBkZWZhdWx0IHsgXG50eXBlOiBcImFjdGlvblwiLCBcbnR5cGVzOiB1bmRlZmluZWQgYXMgYW55IGFzIEFjdGlvblJvdXRlVHlwZXM8dHlwZW9mIG1vZHVsZXNfX2JveF9faG9zdF9fc2Vzc2lvbnNfX2xpc3RUYWN0aW9uPiwgXG5tb2R1bGU6ICgpID0+IGltcG9ydChcIi4uLy4uLy4uLy4uLy4uL2FwcC9tb2R1bGVzL2JveC9ob3N0L3Nlc3Npb25zL2xpc3QuYWN0aW9uLnRzXCIpLCBcbn07XG5cbi8vIOi/lOWbnuWAvOexu+Wei+aWreiogO+8iGNvIGdlbmVyYXRlIOeUn+aIkO+8iVxuY29uc3QgXyRyZXN1bHRzQ2hlY2s6IEFzc2VydFJlc3VsdHM8dHlwZW9mIG1vZHVsZXNfX2JveF9faG9zdF9fc2Vzc2lvbnNfX2xpc3RUYWN0aW9uPiA9IHRydWU7XG4iLCIvLyByb3V0ZS1zY2hlbWFcbmltcG9ydCB0eXBlIHsgQWN0aW9uUm91dGVUeXBlcywgQXNzZXJ0UmVzdWx0cyB9IGZyb20gXCJtaWxraW9cIjtcbmltcG9ydCB0eXBlICogYXMgbW9kdWxlc19fYm94X19ob3N0X19zZXNzaW9uc19fbWVzc2FnZXNUYWN0aW9uIGZyb20gXCIuLi8uLi8uLi8uLi8uLi9hcHAvbW9kdWxlcy9ib3gvaG9zdC9zZXNzaW9ucy9tZXNzYWdlcy5hY3Rpb24udHNcIjtcblxuLy8gcGFyYW1zIC8gcmVzdWx0cyBzY2hlbWEg55Sx56uv54K55qih5Z2X5a+85Ye677yIUGFyYW1zID0gZGVmaW5lUGFyYW1zKC4uLikgLyBSZXN1bHRzID0gZGVmaW5lUmVzdWx0cyguLi4p77yJXG5leHBvcnQgZGVmYXVsdCB7IFxudHlwZTogXCJhY3Rpb25cIiwgXG50eXBlczogdW5kZWZpbmVkIGFzIGFueSBhcyBBY3Rpb25Sb3V0ZVR5cGVzPHR5cGVvZiBtb2R1bGVzX19ib3hfX2hvc3RfX3Nlc3Npb25zX19tZXNzYWdlc1RhY3Rpb24+LCBcbm1vZHVsZTogKCkgPT4gaW1wb3J0KFwiLi4vLi4vLi4vLi4vLi4vYXBwL21vZHVsZXMvYm94L2hvc3Qvc2Vzc2lvbnMvbWVzc2FnZXMuYWN0aW9uLnRzXCIpLCBcbn07XG5cbi8vIOi/lOWbnuWAvOexu+Wei+aWreiogO+8iGNvIGdlbmVyYXRlIOeUn+aIkO+8iVxuY29uc3QgXyRyZXN1bHRzQ2hlY2s6IEFzc2VydFJlc3VsdHM8dHlwZW9mIG1vZHVsZXNfX2JveF9faG9zdF9fc2Vzc2lvbnNfX21lc3NhZ2VzVGFjdGlvbj4gPSB0cnVlO1xuIiwiLy8gcm91dGUtc2NoZW1hXG5pbXBvcnQgdHlwZSB7IEFjdGlvblJvdXRlVHlwZXMsIEFzc2VydFJlc3VsdHMgfSBmcm9tIFwibWlsa2lvXCI7XG5pbXBvcnQgdHlwZSAqIGFzIG1vZHVsZXNfX2JveF9faG9zdF9fc2Vzc2lvbnNfX3JlY29yZHNUYWN0aW9uIGZyb20gXCIuLi8uLi8uLi8uLi8uLi9hcHAvbW9kdWxlcy9ib3gvaG9zdC9zZXNzaW9ucy9yZWNvcmRzLmFjdGlvbi50c1wiO1xuXG4vLyBwYXJhbXMgLyByZXN1bHRzIHNjaGVtYSDnlLHnq6/ngrnmqKHlnZflr7zlh7rvvIhQYXJhbXMgPSBkZWZpbmVQYXJhbXMoLi4uKSAvIFJlc3VsdHMgPSBkZWZpbmVSZXN1bHRzKC4uLinvvIlcbmV4cG9ydCBkZWZhdWx0IHsgXG50eXBlOiBcImFjdGlvblwiLCBcbnR5cGVzOiB1bmRlZmluZWQgYXMgYW55IGFzIEFjdGlvblJvdXRlVHlwZXM8dHlwZW9mIG1vZHVsZXNfX2JveF9faG9zdF9fc2Vzc2lvbnNfX3JlY29yZHNUYWN0aW9uPiwgXG5tb2R1bGU6ICgpID0+IGltcG9ydChcIi4uLy4uLy4uLy4uLy4uL2FwcC9tb2R1bGVzL2JveC9ob3N0L3Nlc3Npb25zL3JlY29yZHMuYWN0aW9uLnRzXCIpLCBcbn07XG5cbi8vIOi/lOWbnuWAvOexu+Wei+aWreiogO+8iGNvIGdlbmVyYXRlIOeUn+aIkO+8iVxuY29uc3QgXyRyZXN1bHRzQ2hlY2s6IEFzc2VydFJlc3VsdHM8dHlwZW9mIG1vZHVsZXNfX2JveF9faG9zdF9fc2Vzc2lvbnNfX3JlY29yZHNUYWN0aW9uPiA9IHRydWU7XG4iLCIvLyByb3V0ZS1zY2hlbWFcbmltcG9ydCB0eXBlIHsgQWN0aW9uUm91dGVUeXBlcywgQXNzZXJ0UmVzdWx0cyB9IGZyb20gXCJtaWxraW9cIjtcbmltcG9ydCB0eXBlICogYXMgbW9kdWxlc19fYm94X19ob3N0X19ydW50aW1lX2NvbmZpZ19fcmVhZFRhY3Rpb24gZnJvbSBcIi4uLy4uLy4uLy4uLy4uL2FwcC9tb2R1bGVzL2JveC9ob3N0L3J1bnRpbWUtY29uZmlnL3JlYWQuYWN0aW9uLnRzXCI7XG5cbi8vIHBhcmFtcyAvIHJlc3VsdHMgc2NoZW1hIOeUseerr+eCueaooeWdl+WvvOWHuu+8iFBhcmFtcyA9IGRlZmluZVBhcmFtcyguLi4pIC8gUmVzdWx0cyA9IGRlZmluZVJlc3VsdHMoLi4uKe+8iVxuZXhwb3J0IGRlZmF1bHQgeyBcbnR5cGU6IFwiYWN0aW9uXCIsIFxudHlwZXM6IHVuZGVmaW5lZCBhcyBhbnkgYXMgQWN0aW9uUm91dGVUeXBlczx0eXBlb2YgbW9kdWxlc19fYm94X19ob3N0X19ydW50aW1lX2NvbmZpZ19fcmVhZFRhY3Rpb24+LCBcbm1vZHVsZTogKCkgPT4gaW1wb3J0KFwiLi4vLi4vLi4vLi4vLi4vYXBwL21vZHVsZXMvYm94L2hvc3QvcnVudGltZS1jb25maWcvcmVhZC5hY3Rpb24udHNcIiksIFxufTtcblxuLy8g6L+U5Zue5YC857G75Z6L5pat6KiA77yIY28gZ2VuZXJhdGUg55Sf5oiQ77yJXG5jb25zdCBfJHJlc3VsdHNDaGVjazogQXNzZXJ0UmVzdWx0czx0eXBlb2YgbW9kdWxlc19fYm94X19ob3N0X19ydW50aW1lX2NvbmZpZ19fcmVhZFRhY3Rpb24+ID0gdHJ1ZTtcbiIsIi8vIHJvdXRlLXNjaGVtYVxuaW1wb3J0IHR5cGUgeyBBY3Rpb25Sb3V0ZVR5cGVzLCBBc3NlcnRSZXN1bHRzIH0gZnJvbSBcIm1pbGtpb1wiO1xuaW1wb3J0IHR5cGUgKiBhcyBtb2R1bGVzX19ib3hfX2hvc3RfX3J1bnRpbWVfY29uZmlnX193cml0ZVRhY3Rpb24gZnJvbSBcIi4uLy4uLy4uLy4uLy4uL2FwcC9tb2R1bGVzL2JveC9ob3N0L3J1bnRpbWUtY29uZmlnL3dyaXRlLmFjdGlvbi50c1wiO1xuXG4vLyBwYXJhbXMgLyByZXN1bHRzIHNjaGVtYSDnlLHnq6/ngrnmqKHlnZflr7zlh7rvvIhQYXJhbXMgPSBkZWZpbmVQYXJhbXMoLi4uKSAvIFJlc3VsdHMgPSBkZWZpbmVSZXN1bHRzKC4uLinvvIlcbmV4cG9ydCBkZWZhdWx0IHsgXG50eXBlOiBcImFjdGlvblwiLCBcbnR5cGVzOiB1bmRlZmluZWQgYXMgYW55IGFzIEFjdGlvblJvdXRlVHlwZXM8dHlwZW9mIG1vZHVsZXNfX2JveF9faG9zdF9fcnVudGltZV9jb25maWdfX3dyaXRlVGFjdGlvbj4sIFxubW9kdWxlOiAoKSA9PiBpbXBvcnQoXCIuLi8uLi8uLi8uLi8uLi9hcHAvbW9kdWxlcy9ib3gvaG9zdC9ydW50aW1lLWNvbmZpZy93cml0ZS5hY3Rpb24udHNcIiksIFxufTtcblxuLy8g6L+U5Zue5YC857G75Z6L5pat6KiA77yIY28gZ2VuZXJhdGUg55Sf5oiQ77yJXG5jb25zdCBfJHJlc3VsdHNDaGVjazogQXNzZXJ0UmVzdWx0czx0eXBlb2YgbW9kdWxlc19fYm94X19ob3N0X19ydW50aW1lX2NvbmZpZ19fd3JpdGVUYWN0aW9uPiA9IHRydWU7XG4iLCIvLyByb3V0ZS1zY2hlbWFcbmltcG9ydCB0eXBlIHsgQWN0aW9uUm91dGVUeXBlcywgQXNzZXJ0UmVzdWx0cyB9IGZyb20gXCJtaWxraW9cIjtcbmltcG9ydCB0eXBlICogYXMgbW9kdWxlc19fYm94X19ob3N0X19wbHVnaW5zX19yZWFkVGFjdGlvbiBmcm9tIFwiLi4vLi4vLi4vLi4vLi4vYXBwL21vZHVsZXMvYm94L2hvc3QvcGx1Z2lucy9yZWFkLmFjdGlvbi50c1wiO1xuXG4vLyBwYXJhbXMgLyByZXN1bHRzIHNjaGVtYSDnlLHnq6/ngrnmqKHlnZflr7zlh7rvvIhQYXJhbXMgPSBkZWZpbmVQYXJhbXMoLi4uKSAvIFJlc3VsdHMgPSBkZWZpbmVSZXN1bHRzKC4uLinvvIlcbmV4cG9ydCBkZWZhdWx0IHsgXG50eXBlOiBcImFjdGlvblwiLCBcbnR5cGVzOiB1bmRlZmluZWQgYXMgYW55IGFzIEFjdGlvblJvdXRlVHlwZXM8dHlwZW9mIG1vZHVsZXNfX2JveF9faG9zdF9fcGx1Z2luc19fcmVhZFRhY3Rpb24+LCBcbm1vZHVsZTogKCkgPT4gaW1wb3J0KFwiLi4vLi4vLi4vLi4vLi4vYXBwL21vZHVsZXMvYm94L2hvc3QvcGx1Z2lucy9yZWFkLmFjdGlvbi50c1wiKSwgXG59O1xuXG4vLyDov5Tlm57lgLznsbvlnovmlq3oqIDvvIhjbyBnZW5lcmF0ZSDnlJ/miJDvvIlcbmNvbnN0IF8kcmVzdWx0c0NoZWNrOiBBc3NlcnRSZXN1bHRzPHR5cGVvZiBtb2R1bGVzX19ib3hfX2hvc3RfX3BsdWdpbnNfX3JlYWRUYWN0aW9uPiA9IHRydWU7XG4iLCIvLyByb3V0ZS1zY2hlbWFcbmltcG9ydCB0eXBlIHsgQWN0aW9uUm91dGVUeXBlcywgQXNzZXJ0UmVzdWx0cyB9IGZyb20gXCJtaWxraW9cIjtcbmltcG9ydCB0eXBlICogYXMgbW9kdWxlc19fYm94X19ob3N0X19wbHVnaW5zX193cml0ZVRhY3Rpb24gZnJvbSBcIi4uLy4uLy4uLy4uLy4uL2FwcC9tb2R1bGVzL2JveC9ob3N0L3BsdWdpbnMvd3JpdGUuYWN0aW9uLnRzXCI7XG5cbi8vIHBhcmFtcyAvIHJlc3VsdHMgc2NoZW1hIOeUseerr+eCueaooeWdl+WvvOWHuu+8iFBhcmFtcyA9IGRlZmluZVBhcmFtcyguLi4pIC8gUmVzdWx0cyA9IGRlZmluZVJlc3VsdHMoLi4uKe+8iVxuZXhwb3J0IGRlZmF1bHQgeyBcbnR5cGU6IFwiYWN0aW9uXCIsIFxudHlwZXM6IHVuZGVmaW5lZCBhcyBhbnkgYXMgQWN0aW9uUm91dGVUeXBlczx0eXBlb2YgbW9kdWxlc19fYm94X19ob3N0X19wbHVnaW5zX193cml0ZVRhY3Rpb24+LCBcbm1vZHVsZTogKCkgPT4gaW1wb3J0KFwiLi4vLi4vLi4vLi4vLi4vYXBwL21vZHVsZXMvYm94L2hvc3QvcGx1Z2lucy93cml0ZS5hY3Rpb24udHNcIiksIFxufTtcblxuLy8g6L+U5Zue5YC857G75Z6L5pat6KiA77yIY28gZ2VuZXJhdGUg55Sf5oiQ77yJXG5jb25zdCBfJHJlc3VsdHNDaGVjazogQXNzZXJ0UmVzdWx0czx0eXBlb2YgbW9kdWxlc19fYm94X19ob3N0X19wbHVnaW5zX193cml0ZVRhY3Rpb24+ID0gdHJ1ZTtcbiIsIi8vIHJvdXRlLXNjaGVtYVxuaW1wb3J0IHR5cGUgeyBBY3Rpb25Sb3V0ZVR5cGVzLCBBc3NlcnRSZXN1bHRzIH0gZnJvbSBcIm1pbGtpb1wiO1xuaW1wb3J0IHR5cGUgKiBhcyBtb2R1bGVzX19ib3hfX2hvc3RfX21vZGVsX2NvbmZpZ19fZGlzY292ZXJUYWN0aW9uIGZyb20gXCIuLi8uLi8uLi8uLi8uLi9hcHAvbW9kdWxlcy9ib3gvaG9zdC9tb2RlbC1jb25maWcvZGlzY292ZXIuYWN0aW9uLnRzXCI7XG5cbi8vIHBhcmFtcyAvIHJlc3VsdHMgc2NoZW1hIOeUseerr+eCueaooeWdl+WvvOWHuu+8iFBhcmFtcyA9IGRlZmluZVBhcmFtcyguLi4pIC8gUmVzdWx0cyA9IGRlZmluZVJlc3VsdHMoLi4uKe+8iVxuZXhwb3J0IGRlZmF1bHQgeyBcbnR5cGU6IFwiYWN0aW9uXCIsIFxudHlwZXM6IHVuZGVmaW5lZCBhcyBhbnkgYXMgQWN0aW9uUm91dGVUeXBlczx0eXBlb2YgbW9kdWxlc19fYm94X19ob3N0X19tb2RlbF9jb25maWdfX2Rpc2NvdmVyVGFjdGlvbj4sIFxubW9kdWxlOiAoKSA9PiBpbXBvcnQoXCIuLi8uLi8uLi8uLi8uLi9hcHAvbW9kdWxlcy9ib3gvaG9zdC9tb2RlbC1jb25maWcvZGlzY292ZXIuYWN0aW9uLnRzXCIpLCBcbn07XG5cbi8vIOi/lOWbnuWAvOexu+Wei+aWreiogO+8iGNvIGdlbmVyYXRlIOeUn+aIkO+8iVxuY29uc3QgXyRyZXN1bHRzQ2hlY2s6IEFzc2VydFJlc3VsdHM8dHlwZW9mIG1vZHVsZXNfX2JveF9faG9zdF9fbW9kZWxfY29uZmlnX19kaXNjb3ZlclRhY3Rpb24+ID0gdHJ1ZTtcbiIsIi8vIHJvdXRlLXNjaGVtYVxuaW1wb3J0IHR5cGUgeyBBY3Rpb25Sb3V0ZVR5cGVzLCBBc3NlcnRSZXN1bHRzIH0gZnJvbSBcIm1pbGtpb1wiO1xuaW1wb3J0IHR5cGUgKiBhcyBtb2R1bGVzX19ib3hfX2hvc3RfX21vZGVsX2NvbmZpZ19fcmVhZFRhY3Rpb24gZnJvbSBcIi4uLy4uLy4uLy4uLy4uL2FwcC9tb2R1bGVzL2JveC9ob3N0L21vZGVsLWNvbmZpZy9yZWFkLmFjdGlvbi50c1wiO1xuXG4vLyBwYXJhbXMgLyByZXN1bHRzIHNjaGVtYSDnlLHnq6/ngrnmqKHlnZflr7zlh7rvvIhQYXJhbXMgPSBkZWZpbmVQYXJhbXMoLi4uKSAvIFJlc3VsdHMgPSBkZWZpbmVSZXN1bHRzKC4uLinvvIlcbmV4cG9ydCBkZWZhdWx0IHsgXG50eXBlOiBcImFjdGlvblwiLCBcbnR5cGVzOiB1bmRlZmluZWQgYXMgYW55IGFzIEFjdGlvblJvdXRlVHlwZXM8dHlwZW9mIG1vZHVsZXNfX2JveF9faG9zdF9fbW9kZWxfY29uZmlnX19yZWFkVGFjdGlvbj4sIFxubW9kdWxlOiAoKSA9PiBpbXBvcnQoXCIuLi8uLi8uLi8uLi8uLi9hcHAvbW9kdWxlcy9ib3gvaG9zdC9tb2RlbC1jb25maWcvcmVhZC5hY3Rpb24udHNcIiksIFxufTtcblxuLy8g6L+U5Zue5YC857G75Z6L5pat6KiA77yIY28gZ2VuZXJhdGUg55Sf5oiQ77yJXG5jb25zdCBfJHJlc3VsdHNDaGVjazogQXNzZXJ0UmVzdWx0czx0eXBlb2YgbW9kdWxlc19fYm94X19ob3N0X19tb2RlbF9jb25maWdfX3JlYWRUYWN0aW9uPiA9IHRydWU7XG4iLCIvLyByb3V0ZS1zY2hlbWFcbmltcG9ydCB0eXBlIHsgQWN0aW9uUm91dGVUeXBlcywgQXNzZXJ0UmVzdWx0cyB9IGZyb20gXCJtaWxraW9cIjtcbmltcG9ydCB0eXBlICogYXMgbW9kdWxlc19fYm94X19ob3N0X19tb2RlbF9jb25maWdfX3dyaXRlVGFjdGlvbiBmcm9tIFwiLi4vLi4vLi4vLi4vLi4vYXBwL21vZHVsZXMvYm94L2hvc3QvbW9kZWwtY29uZmlnL3dyaXRlLmFjdGlvbi50c1wiO1xuXG4vLyBwYXJhbXMgLyByZXN1bHRzIHNjaGVtYSDnlLHnq6/ngrnmqKHlnZflr7zlh7rvvIhQYXJhbXMgPSBkZWZpbmVQYXJhbXMoLi4uKSAvIFJlc3VsdHMgPSBkZWZpbmVSZXN1bHRzKC4uLinvvIlcbmV4cG9ydCBkZWZhdWx0IHsgXG50eXBlOiBcImFjdGlvblwiLCBcbnR5cGVzOiB1bmRlZmluZWQgYXMgYW55IGFzIEFjdGlvblJvdXRlVHlwZXM8dHlwZW9mIG1vZHVsZXNfX2JveF9faG9zdF9fbW9kZWxfY29uZmlnX193cml0ZVRhY3Rpb24+LCBcbm1vZHVsZTogKCkgPT4gaW1wb3J0KFwiLi4vLi4vLi4vLi4vLi4vYXBwL21vZHVsZXMvYm94L2hvc3QvbW9kZWwtY29uZmlnL3dyaXRlLmFjdGlvbi50c1wiKSwgXG59O1xuXG4vLyDov5Tlm57lgLznsbvlnovmlq3oqIDvvIhjbyBnZW5lcmF0ZSDnlJ/miJDvvIlcbmNvbnN0IF8kcmVzdWx0c0NoZWNrOiBBc3NlcnRSZXN1bHRzPHR5cGVvZiBtb2R1bGVzX19ib3hfX2hvc3RfX21vZGVsX2NvbmZpZ19fd3JpdGVUYWN0aW9uPiA9IHRydWU7XG4iLCIvLyByb3V0ZS1zY2hlbWFcbmltcG9ydCB0eXBlIHsgQWN0aW9uUm91dGVUeXBlcywgQXNzZXJ0UmVzdWx0cyB9IGZyb20gXCJtaWxraW9cIjtcbmltcG9ydCB0eXBlICogYXMgbW9kdWxlc19fYm94X19ob3N0X19tZW1lc19fcmVhZF9pbWFnZVRhY3Rpb24gZnJvbSBcIi4uLy4uLy4uLy4uLy4uL2FwcC9tb2R1bGVzL2JveC9ob3N0L21lbWVzL3JlYWQtaW1hZ2UuYWN0aW9uLnRzXCI7XG5cbi8vIHBhcmFtcyAvIHJlc3VsdHMgc2NoZW1hIOeUseerr+eCueaooeWdl+WvvOWHuu+8iFBhcmFtcyA9IGRlZmluZVBhcmFtcyguLi4pIC8gUmVzdWx0cyA9IGRlZmluZVJlc3VsdHMoLi4uKe+8iVxuZXhwb3J0IGRlZmF1bHQgeyBcbnR5cGU6IFwiYWN0aW9uXCIsIFxudHlwZXM6IHVuZGVmaW5lZCBhcyBhbnkgYXMgQWN0aW9uUm91dGVUeXBlczx0eXBlb2YgbW9kdWxlc19fYm94X19ob3N0X19tZW1lc19fcmVhZF9pbWFnZVRhY3Rpb24+LCBcbm1vZHVsZTogKCkgPT4gaW1wb3J0KFwiLi4vLi4vLi4vLi4vLi4vYXBwL21vZHVsZXMvYm94L2hvc3QvbWVtZXMvcmVhZC1pbWFnZS5hY3Rpb24udHNcIiksIFxufTtcblxuLy8g6L+U5Zue5YC857G75Z6L5pat6KiA77yIY28gZ2VuZXJhdGUg55Sf5oiQ77yJXG5jb25zdCBfJHJlc3VsdHNDaGVjazogQXNzZXJ0UmVzdWx0czx0eXBlb2YgbW9kdWxlc19fYm94X19ob3N0X19tZW1lc19fcmVhZF9pbWFnZVRhY3Rpb24+ID0gdHJ1ZTtcbiIsIi8vIHJvdXRlLXNjaGVtYVxuaW1wb3J0IHR5cGUgeyBBY3Rpb25Sb3V0ZVR5cGVzLCBBc3NlcnRSZXN1bHRzIH0gZnJvbSBcIm1pbGtpb1wiO1xuaW1wb3J0IHR5cGUgKiBhcyBtb2R1bGVzX19ib3hfX2hvc3RfX21lbWVzX19yZWFkVGFjdGlvbiBmcm9tIFwiLi4vLi4vLi4vLi4vLi4vYXBwL21vZHVsZXMvYm94L2hvc3QvbWVtZXMvcmVhZC5hY3Rpb24udHNcIjtcblxuLy8gcGFyYW1zIC8gcmVzdWx0cyBzY2hlbWEg55Sx56uv54K55qih5Z2X5a+85Ye677yIUGFyYW1zID0gZGVmaW5lUGFyYW1zKC4uLikgLyBSZXN1bHRzID0gZGVmaW5lUmVzdWx0cyguLi4p77yJXG5leHBvcnQgZGVmYXVsdCB7IFxudHlwZTogXCJhY3Rpb25cIiwgXG50eXBlczogdW5kZWZpbmVkIGFzIGFueSBhcyBBY3Rpb25Sb3V0ZVR5cGVzPHR5cGVvZiBtb2R1bGVzX19ib3hfX2hvc3RfX21lbWVzX19yZWFkVGFjdGlvbj4sIFxubW9kdWxlOiAoKSA9PiBpbXBvcnQoXCIuLi8uLi8uLi8uLi8uLi9hcHAvbW9kdWxlcy9ib3gvaG9zdC9tZW1lcy9yZWFkLmFjdGlvbi50c1wiKSwgXG59O1xuXG4vLyDov5Tlm57lgLznsbvlnovmlq3oqIDvvIhjbyBnZW5lcmF0ZSDnlJ/miJDvvIlcbmNvbnN0IF8kcmVzdWx0c0NoZWNrOiBBc3NlcnRSZXN1bHRzPHR5cGVvZiBtb2R1bGVzX19ib3hfX2hvc3RfX21lbWVzX19yZWFkVGFjdGlvbj4gPSB0cnVlO1xuIiwiLy8gcm91dGUtc2NoZW1hXG5pbXBvcnQgdHlwZSB7IEFjdGlvblJvdXRlVHlwZXMsIEFzc2VydFJlc3VsdHMgfSBmcm9tIFwibWlsa2lvXCI7XG5pbXBvcnQgdHlwZSAqIGFzIG1vZHVsZXNfX2JveF9faG9zdF9fbWVtZXNfX3VwbG9hZFRhY3Rpb24gZnJvbSBcIi4uLy4uLy4uLy4uLy4uL2FwcC9tb2R1bGVzL2JveC9ob3N0L21lbWVzL3VwbG9hZC5hY3Rpb24udHNcIjtcblxuLy8gcGFyYW1zIC8gcmVzdWx0cyBzY2hlbWEg55Sx56uv54K55qih5Z2X5a+85Ye677yIUGFyYW1zID0gZGVmaW5lUGFyYW1zKC4uLikgLyBSZXN1bHRzID0gZGVmaW5lUmVzdWx0cyguLi4p77yJXG5leHBvcnQgZGVmYXVsdCB7IFxudHlwZTogXCJhY3Rpb25cIiwgXG50eXBlczogdW5kZWZpbmVkIGFzIGFueSBhcyBBY3Rpb25Sb3V0ZVR5cGVzPHR5cGVvZiBtb2R1bGVzX19ib3hfX2hvc3RfX21lbWVzX191cGxvYWRUYWN0aW9uPiwgXG5tb2R1bGU6ICgpID0+IGltcG9ydChcIi4uLy4uLy4uLy4uLy4uL2FwcC9tb2R1bGVzL2JveC9ob3N0L21lbWVzL3VwbG9hZC5hY3Rpb24udHNcIiksIFxufTtcblxuLy8g6L+U5Zue5YC857G75Z6L5pat6KiA77yIY28gZ2VuZXJhdGUg55Sf5oiQ77yJXG5jb25zdCBfJHJlc3VsdHNDaGVjazogQXNzZXJ0UmVzdWx0czx0eXBlb2YgbW9kdWxlc19fYm94X19ob3N0X19tZW1lc19fdXBsb2FkVGFjdGlvbj4gPSB0cnVlO1xuIiwiLy8gcm91dGUtc2NoZW1hXG5pbXBvcnQgdHlwZSB7IEFjdGlvblJvdXRlVHlwZXMsIEFzc2VydFJlc3VsdHMgfSBmcm9tIFwibWlsa2lvXCI7XG5pbXBvcnQgdHlwZSAqIGFzIG1vZHVsZXNfX2JveF9faG9zdF9fbWVtZXNfX3dyaXRlVGFjdGlvbiBmcm9tIFwiLi4vLi4vLi4vLi4vLi4vYXBwL21vZHVsZXMvYm94L2hvc3QvbWVtZXMvd3JpdGUuYWN0aW9uLnRzXCI7XG5cbi8vIHBhcmFtcyAvIHJlc3VsdHMgc2NoZW1hIOeUseerr+eCueaooeWdl+WvvOWHuu+8iFBhcmFtcyA9IGRlZmluZVBhcmFtcyguLi4pIC8gUmVzdWx0cyA9IGRlZmluZVJlc3VsdHMoLi4uKe+8iVxuZXhwb3J0IGRlZmF1bHQgeyBcbnR5cGU6IFwiYWN0aW9uXCIsIFxudHlwZXM6IHVuZGVmaW5lZCBhcyBhbnkgYXMgQWN0aW9uUm91dGVUeXBlczx0eXBlb2YgbW9kdWxlc19fYm94X19ob3N0X19tZW1lc19fd3JpdGVUYWN0aW9uPiwgXG5tb2R1bGU6ICgpID0+IGltcG9ydChcIi4uLy4uLy4uLy4uLy4uL2FwcC9tb2R1bGVzL2JveC9ob3N0L21lbWVzL3dyaXRlLmFjdGlvbi50c1wiKSwgXG59O1xuXG4vLyDov5Tlm57lgLznsbvlnovmlq3oqIDvvIhjbyBnZW5lcmF0ZSDnlJ/miJDvvIlcbmNvbnN0IF8kcmVzdWx0c0NoZWNrOiBBc3NlcnRSZXN1bHRzPHR5cGVvZiBtb2R1bGVzX19ib3hfX2hvc3RfX21lbWVzX193cml0ZVRhY3Rpb24+ID0gdHJ1ZTtcbiIsIi8vIHJvdXRlLXNjaGVtYVxuaW1wb3J0IHR5cGUgeyBBY3Rpb25Sb3V0ZVR5cGVzLCBBc3NlcnRSZXN1bHRzIH0gZnJvbSBcIm1pbGtpb1wiO1xuaW1wb3J0IHR5cGUgKiBhcyBtb2R1bGVzX19ib3hfX2hvc3RfX2V2ZW50c19fcHVsbFRhY3Rpb24gZnJvbSBcIi4uLy4uLy4uLy4uLy4uL2FwcC9tb2R1bGVzL2JveC9ob3N0L2V2ZW50cy9wdWxsLmFjdGlvbi50c1wiO1xuXG4vLyBwYXJhbXMgLyByZXN1bHRzIHNjaGVtYSDnlLHnq6/ngrnmqKHlnZflr7zlh7rvvIhQYXJhbXMgPSBkZWZpbmVQYXJhbXMoLi4uKSAvIFJlc3VsdHMgPSBkZWZpbmVSZXN1bHRzKC4uLinvvIlcbmV4cG9ydCBkZWZhdWx0IHsgXG50eXBlOiBcImFjdGlvblwiLCBcbnR5cGVzOiB1bmRlZmluZWQgYXMgYW55IGFzIEFjdGlvblJvdXRlVHlwZXM8dHlwZW9mIG1vZHVsZXNfX2JveF9faG9zdF9fZXZlbnRzX19wdWxsVGFjdGlvbj4sIFxubW9kdWxlOiAoKSA9PiBpbXBvcnQoXCIuLi8uLi8uLi8uLi8uLi9hcHAvbW9kdWxlcy9ib3gvaG9zdC9ldmVudHMvcHVsbC5hY3Rpb24udHNcIiksIFxufTtcblxuLy8g6L+U5Zue5YC857G75Z6L5pat6KiA77yIY28gZ2VuZXJhdGUg55Sf5oiQ77yJXG5jb25zdCBfJHJlc3VsdHNDaGVjazogQXNzZXJ0UmVzdWx0czx0eXBlb2YgbW9kdWxlc19fYm94X19ob3N0X19ldmVudHNfX3B1bGxUYWN0aW9uPiA9IHRydWU7XG4iLCIvLyByb3V0ZS1zY2hlbWFcbmltcG9ydCB0eXBlIHsgQWN0aW9uUm91dGVUeXBlcywgQXNzZXJ0UmVzdWx0cyB9IGZyb20gXCJtaWxraW9cIjtcbmltcG9ydCB0eXBlICogYXMgbW9kdWxlc19fYm94X19ob3N0X19jb25uZWN0b3JzX19yZWFkVGFjdGlvbiBmcm9tIFwiLi4vLi4vLi4vLi4vLi4vYXBwL21vZHVsZXMvYm94L2hvc3QvY29ubmVjdG9ycy9yZWFkLmFjdGlvbi50c1wiO1xuXG4vLyBwYXJhbXMgLyByZXN1bHRzIHNjaGVtYSDnlLHnq6/ngrnmqKHlnZflr7zlh7rvvIhQYXJhbXMgPSBkZWZpbmVQYXJhbXMoLi4uKSAvIFJlc3VsdHMgPSBkZWZpbmVSZXN1bHRzKC4uLinvvIlcbmV4cG9ydCBkZWZhdWx0IHsgXG50eXBlOiBcImFjdGlvblwiLCBcbnR5cGVzOiB1bmRlZmluZWQgYXMgYW55IGFzIEFjdGlvblJvdXRlVHlwZXM8dHlwZW9mIG1vZHVsZXNfX2JveF9faG9zdF9fY29ubmVjdG9yc19fcmVhZFRhY3Rpb24+LCBcbm1vZHVsZTogKCkgPT4gaW1wb3J0KFwiLi4vLi4vLi4vLi4vLi4vYXBwL21vZHVsZXMvYm94L2hvc3QvY29ubmVjdG9ycy9yZWFkLmFjdGlvbi50c1wiKSwgXG59O1xuXG4vLyDov5Tlm57lgLznsbvlnovmlq3oqIDvvIhjbyBnZW5lcmF0ZSDnlJ/miJDvvIlcbmNvbnN0IF8kcmVzdWx0c0NoZWNrOiBBc3NlcnRSZXN1bHRzPHR5cGVvZiBtb2R1bGVzX19ib3hfX2hvc3RfX2Nvbm5lY3RvcnNfX3JlYWRUYWN0aW9uPiA9IHRydWU7XG4iLCIvLyByb3V0ZS1zY2hlbWFcbmltcG9ydCB0eXBlIHsgQWN0aW9uUm91dGVUeXBlcywgQXNzZXJ0UmVzdWx0cyB9IGZyb20gXCJtaWxraW9cIjtcbmltcG9ydCB0eXBlICogYXMgbW9kdWxlc19fYm94X19ob3N0X19jb25uZWN0b3JzX19zdGF0dXNUYWN0aW9uIGZyb20gXCIuLi8uLi8uLi8uLi8uLi9hcHAvbW9kdWxlcy9ib3gvaG9zdC9jb25uZWN0b3JzL3N0YXR1cy5hY3Rpb24udHNcIjtcblxuLy8gcGFyYW1zIC8gcmVzdWx0cyBzY2hlbWEg55Sx56uv54K55qih5Z2X5a+85Ye677yIUGFyYW1zID0gZGVmaW5lUGFyYW1zKC4uLikgLyBSZXN1bHRzID0gZGVmaW5lUmVzdWx0cyguLi4p77yJXG5leHBvcnQgZGVmYXVsdCB7IFxudHlwZTogXCJhY3Rpb25cIiwgXG50eXBlczogdW5kZWZpbmVkIGFzIGFueSBhcyBBY3Rpb25Sb3V0ZVR5cGVzPHR5cGVvZiBtb2R1bGVzX19ib3hfX2hvc3RfX2Nvbm5lY3RvcnNfX3N0YXR1c1RhY3Rpb24+LCBcbm1vZHVsZTogKCkgPT4gaW1wb3J0KFwiLi4vLi4vLi4vLi4vLi4vYXBwL21vZHVsZXMvYm94L2hvc3QvY29ubmVjdG9ycy9zdGF0dXMuYWN0aW9uLnRzXCIpLCBcbn07XG5cbi8vIOi/lOWbnuWAvOexu+Wei+aWreiogO+8iGNvIGdlbmVyYXRlIOeUn+aIkO+8iVxuY29uc3QgXyRyZXN1bHRzQ2hlY2s6IEFzc2VydFJlc3VsdHM8dHlwZW9mIG1vZHVsZXNfX2JveF9faG9zdF9fY29ubmVjdG9yc19fc3RhdHVzVGFjdGlvbj4gPSB0cnVlO1xuIiwiLy8gcm91dGUtc2NoZW1hXG5pbXBvcnQgdHlwZSB7IEFjdGlvblJvdXRlVHlwZXMsIEFzc2VydFJlc3VsdHMgfSBmcm9tIFwibWlsa2lvXCI7XG5pbXBvcnQgdHlwZSAqIGFzIG1vZHVsZXNfX2JveF9faG9zdF9fY29ubmVjdG9yc19fd3JpdGVUYWN0aW9uIGZyb20gXCIuLi8uLi8uLi8uLi8uLi9hcHAvbW9kdWxlcy9ib3gvaG9zdC9jb25uZWN0b3JzL3dyaXRlLmFjdGlvbi50c1wiO1xuXG4vLyBwYXJhbXMgLyByZXN1bHRzIHNjaGVtYSDnlLHnq6/ngrnmqKHlnZflr7zlh7rvvIhQYXJhbXMgPSBkZWZpbmVQYXJhbXMoLi4uKSAvIFJlc3VsdHMgPSBkZWZpbmVSZXN1bHRzKC4uLinvvIlcbmV4cG9ydCBkZWZhdWx0IHsgXG50eXBlOiBcImFjdGlvblwiLCBcbnR5cGVzOiB1bmRlZmluZWQgYXMgYW55IGFzIEFjdGlvblJvdXRlVHlwZXM8dHlwZW9mIG1vZHVsZXNfX2JveF9faG9zdF9fY29ubmVjdG9yc19fd3JpdGVUYWN0aW9uPiwgXG5tb2R1bGU6ICgpID0+IGltcG9ydChcIi4uLy4uLy4uLy4uLy4uL2FwcC9tb2R1bGVzL2JveC9ob3N0L2Nvbm5lY3RvcnMvd3JpdGUuYWN0aW9uLnRzXCIpLCBcbn07XG5cbi8vIOi/lOWbnuWAvOexu+Wei+aWreiogO+8iGNvIGdlbmVyYXRlIOeUn+aIkO+8iVxuY29uc3QgXyRyZXN1bHRzQ2hlY2s6IEFzc2VydFJlc3VsdHM8dHlwZW9mIG1vZHVsZXNfX2JveF9faG9zdF9fY29ubmVjdG9yc19fd3JpdGVUYWN0aW9uPiA9IHRydWU7XG4iLCIvLyByb3V0ZS1zY2hlbWFcbmltcG9ydCB0eXBlIHsgQWN0aW9uUm91dGVUeXBlcywgQXNzZXJ0UmVzdWx0cyB9IGZyb20gXCJtaWxraW9cIjtcbmltcG9ydCB0eXBlICogYXMgbW9kdWxlc19fYm94X19ob3N0X19jb25uZWN0b3JzX193ZWNoYXRfX3FyY29kZVRhY3Rpb24gZnJvbSBcIi4uLy4uLy4uLy4uLy4uL2FwcC9tb2R1bGVzL2JveC9ob3N0L2Nvbm5lY3RvcnMvd2VjaGF0L3FyY29kZS5hY3Rpb24udHNcIjtcblxuLy8gcGFyYW1zIC8gcmVzdWx0cyBzY2hlbWEg55Sx56uv54K55qih5Z2X5a+85Ye677yIUGFyYW1zID0gZGVmaW5lUGFyYW1zKC4uLikgLyBSZXN1bHRzID0gZGVmaW5lUmVzdWx0cyguLi4p77yJXG5leHBvcnQgZGVmYXVsdCB7IFxudHlwZTogXCJhY3Rpb25cIiwgXG50eXBlczogdW5kZWZpbmVkIGFzIGFueSBhcyBBY3Rpb25Sb3V0ZVR5cGVzPHR5cGVvZiBtb2R1bGVzX19ib3hfX2hvc3RfX2Nvbm5lY3RvcnNfX3dlY2hhdF9fcXJjb2RlVGFjdGlvbj4sIFxubW9kdWxlOiAoKSA9PiBpbXBvcnQoXCIuLi8uLi8uLi8uLi8uLi9hcHAvbW9kdWxlcy9ib3gvaG9zdC9jb25uZWN0b3JzL3dlY2hhdC9xcmNvZGUuYWN0aW9uLnRzXCIpLCBcbn07XG5cbi8vIOi/lOWbnuWAvOexu+Wei+aWreiogO+8iGNvIGdlbmVyYXRlIOeUn+aIkO+8iVxuY29uc3QgXyRyZXN1bHRzQ2hlY2s6IEFzc2VydFJlc3VsdHM8dHlwZW9mIG1vZHVsZXNfX2JveF9faG9zdF9fY29ubmVjdG9yc19fd2VjaGF0X19xcmNvZGVUYWN0aW9uPiA9IHRydWU7XG4iLCIvLyByb3V0ZS1zY2hlbWFcbmltcG9ydCB0eXBlIHsgQWN0aW9uUm91dGVUeXBlcywgQXNzZXJ0UmVzdWx0cyB9IGZyb20gXCJtaWxraW9cIjtcbmltcG9ydCB0eXBlICogYXMgbW9kdWxlc19fYm94X19ob3N0X19jaGF0X19hYm9ydFRhY3Rpb24gZnJvbSBcIi4uLy4uLy4uLy4uLy4uL2FwcC9tb2R1bGVzL2JveC9ob3N0L2NoYXQvYWJvcnQuYWN0aW9uLnRzXCI7XG5cbi8vIHBhcmFtcyAvIHJlc3VsdHMgc2NoZW1hIOeUseerr+eCueaooeWdl+WvvOWHuu+8iFBhcmFtcyA9IGRlZmluZVBhcmFtcyguLi4pIC8gUmVzdWx0cyA9IGRlZmluZVJlc3VsdHMoLi4uKe+8iVxuZXhwb3J0IGRlZmF1bHQgeyBcbnR5cGU6IFwiYWN0aW9uXCIsIFxudHlwZXM6IHVuZGVmaW5lZCBhcyBhbnkgYXMgQWN0aW9uUm91dGVUeXBlczx0eXBlb2YgbW9kdWxlc19fYm94X19ob3N0X19jaGF0X19hYm9ydFRhY3Rpb24+LCBcbm1vZHVsZTogKCkgPT4gaW1wb3J0KFwiLi4vLi4vLi4vLi4vLi4vYXBwL21vZHVsZXMvYm94L2hvc3QvY2hhdC9hYm9ydC5hY3Rpb24udHNcIiksIFxufTtcblxuLy8g6L+U5Zue5YC857G75Z6L5pat6KiA77yIY28gZ2VuZXJhdGUg55Sf5oiQ77yJXG5jb25zdCBfJHJlc3VsdHNDaGVjazogQXNzZXJ0UmVzdWx0czx0eXBlb2YgbW9kdWxlc19fYm94X19ob3N0X19jaGF0X19hYm9ydFRhY3Rpb24+ID0gdHJ1ZTtcbiIsIi8vIHJvdXRlLXNjaGVtYVxuaW1wb3J0IHR5cGUgeyBBY3Rpb25Sb3V0ZVR5cGVzLCBBc3NlcnRSZXN1bHRzIH0gZnJvbSBcIm1pbGtpb1wiO1xuaW1wb3J0IHR5cGUgKiBhcyBtb2R1bGVzX19ib3hfX2hvc3RfX2NoYXRfX2Fuc3dlcl9xdWVzdGlvblRhY3Rpb24gZnJvbSBcIi4uLy4uLy4uLy4uLy4uL2FwcC9tb2R1bGVzL2JveC9ob3N0L2NoYXQvYW5zd2VyLXF1ZXN0aW9uLmFjdGlvbi50c1wiO1xuXG4vLyBwYXJhbXMgLyByZXN1bHRzIHNjaGVtYSDnlLHnq6/ngrnmqKHlnZflr7zlh7rvvIhQYXJhbXMgPSBkZWZpbmVQYXJhbXMoLi4uKSAvIFJlc3VsdHMgPSBkZWZpbmVSZXN1bHRzKC4uLinvvIlcbmV4cG9ydCBkZWZhdWx0IHsgXG50eXBlOiBcImFjdGlvblwiLCBcbnR5cGVzOiB1bmRlZmluZWQgYXMgYW55IGFzIEFjdGlvblJvdXRlVHlwZXM8dHlwZW9mIG1vZHVsZXNfX2JveF9faG9zdF9fY2hhdF9fYW5zd2VyX3F1ZXN0aW9uVGFjdGlvbj4sIFxubW9kdWxlOiAoKSA9PiBpbXBvcnQoXCIuLi8uLi8uLi8uLi8uLi9hcHAvbW9kdWxlcy9ib3gvaG9zdC9jaGF0L2Fuc3dlci1xdWVzdGlvbi5hY3Rpb24udHNcIiksIFxufTtcblxuLy8g6L+U5Zue5YC857G75Z6L5pat6KiA77yIY28gZ2VuZXJhdGUg55Sf5oiQ77yJXG5jb25zdCBfJHJlc3VsdHNDaGVjazogQXNzZXJ0UmVzdWx0czx0eXBlb2YgbW9kdWxlc19fYm94X19ob3N0X19jaGF0X19hbnN3ZXJfcXVlc3Rpb25UYWN0aW9uPiA9IHRydWU7XG4iLCIvLyByb3V0ZS1zY2hlbWFcbmltcG9ydCB0eXBlIHsgQWN0aW9uUm91dGVUeXBlcywgQXNzZXJ0UmVzdWx0cyB9IGZyb20gXCJtaWxraW9cIjtcbmltcG9ydCB0eXBlICogYXMgbW9kdWxlc19fYm94X19ob3N0X19jaGF0X19oaXN0b3J5VGFjdGlvbiBmcm9tIFwiLi4vLi4vLi4vLi4vLi4vYXBwL21vZHVsZXMvYm94L2hvc3QvY2hhdC9oaXN0b3J5LmFjdGlvbi50c1wiO1xuXG4vLyBwYXJhbXMgLyByZXN1bHRzIHNjaGVtYSDnlLHnq6/ngrnmqKHlnZflr7zlh7rvvIhQYXJhbXMgPSBkZWZpbmVQYXJhbXMoLi4uKSAvIFJlc3VsdHMgPSBkZWZpbmVSZXN1bHRzKC4uLinvvIlcbmV4cG9ydCBkZWZhdWx0IHsgXG50eXBlOiBcImFjdGlvblwiLCBcbnR5cGVzOiB1bmRlZmluZWQgYXMgYW55IGFzIEFjdGlvblJvdXRlVHlwZXM8dHlwZW9mIG1vZHVsZXNfX2JveF9faG9zdF9fY2hhdF9faGlzdG9yeVRhY3Rpb24+LCBcbm1vZHVsZTogKCkgPT4gaW1wb3J0KFwiLi4vLi4vLi4vLi4vLi4vYXBwL21vZHVsZXMvYm94L2hvc3QvY2hhdC9oaXN0b3J5LmFjdGlvbi50c1wiKSwgXG59O1xuXG4vLyDov5Tlm57lgLznsbvlnovmlq3oqIDvvIhjbyBnZW5lcmF0ZSDnlJ/miJDvvIlcbmNvbnN0IF8kcmVzdWx0c0NoZWNrOiBBc3NlcnRSZXN1bHRzPHR5cGVvZiBtb2R1bGVzX19ib3hfX2hvc3RfX2NoYXRfX2hpc3RvcnlUYWN0aW9uPiA9IHRydWU7XG4iLCIvLyByb3V0ZS1zY2hlbWFcbmltcG9ydCB0eXBlIHsgQWN0aW9uUm91dGVUeXBlcywgQXNzZXJ0UmVzdWx0cyB9IGZyb20gXCJtaWxraW9cIjtcbmltcG9ydCB0eXBlICogYXMgbW9kdWxlc19fYm94X19ob3N0X19jaGF0X19xdWV1ZVRhY3Rpb24gZnJvbSBcIi4uLy4uLy4uLy4uLy4uL2FwcC9tb2R1bGVzL2JveC9ob3N0L2NoYXQvcXVldWUuYWN0aW9uLnRzXCI7XG5cbi8vIHBhcmFtcyAvIHJlc3VsdHMgc2NoZW1hIOeUseerr+eCueaooeWdl+WvvOWHuu+8iFBhcmFtcyA9IGRlZmluZVBhcmFtcyguLi4pIC8gUmVzdWx0cyA9IGRlZmluZVJlc3VsdHMoLi4uKe+8iVxuZXhwb3J0IGRlZmF1bHQgeyBcbnR5cGU6IFwiYWN0aW9uXCIsIFxudHlwZXM6IHVuZGVmaW5lZCBhcyBhbnkgYXMgQWN0aW9uUm91dGVUeXBlczx0eXBlb2YgbW9kdWxlc19fYm94X19ob3N0X19jaGF0X19xdWV1ZVRhY3Rpb24+LCBcbm1vZHVsZTogKCkgPT4gaW1wb3J0KFwiLi4vLi4vLi4vLi4vLi4vYXBwL21vZHVsZXMvYm94L2hvc3QvY2hhdC9xdWV1ZS5hY3Rpb24udHNcIiksIFxufTtcblxuLy8g6L+U5Zue5YC857G75Z6L5pat6KiA77yIY28gZ2VuZXJhdGUg55Sf5oiQ77yJXG5jb25zdCBfJHJlc3VsdHNDaGVjazogQXNzZXJ0UmVzdWx0czx0eXBlb2YgbW9kdWxlc19fYm94X19ob3N0X19jaGF0X19xdWV1ZVRhY3Rpb24+ID0gdHJ1ZTtcbiIsIi8vIHJvdXRlLXNjaGVtYVxuaW1wb3J0IHR5cGUgeyBBY3Rpb25Sb3V0ZVR5cGVzLCBBc3NlcnRSZXN1bHRzIH0gZnJvbSBcIm1pbGtpb1wiO1xuaW1wb3J0IHR5cGUgKiBhcyBtb2R1bGVzX19ib3hfX2hvc3RfX2NoYXRfX3NlbmRUYWN0aW9uIGZyb20gXCIuLi8uLi8uLi8uLi8uLi9hcHAvbW9kdWxlcy9ib3gvaG9zdC9jaGF0L3NlbmQuYWN0aW9uLnRzXCI7XG5cbi8vIHBhcmFtcyAvIHJlc3VsdHMgc2NoZW1hIOeUseerr+eCueaooeWdl+WvvOWHuu+8iFBhcmFtcyA9IGRlZmluZVBhcmFtcyguLi4pIC8gUmVzdWx0cyA9IGRlZmluZVJlc3VsdHMoLi4uKe+8iVxuZXhwb3J0IGRlZmF1bHQgeyBcbnR5cGU6IFwiYWN0aW9uXCIsIFxudHlwZXM6IHVuZGVmaW5lZCBhcyBhbnkgYXMgQWN0aW9uUm91dGVUeXBlczx0eXBlb2YgbW9kdWxlc19fYm94X19ob3N0X19jaGF0X19zZW5kVGFjdGlvbj4sIFxubW9kdWxlOiAoKSA9PiBpbXBvcnQoXCIuLi8uLi8uLi8uLi8uLi9hcHAvbW9kdWxlcy9ib3gvaG9zdC9jaGF0L3NlbmQuYWN0aW9uLnRzXCIpLCBcbn07XG5cbi8vIOi/lOWbnuWAvOexu+Wei+aWreiogO+8iGNvIGdlbmVyYXRlIOeUn+aIkO+8iVxuY29uc3QgXyRyZXN1bHRzQ2hlY2s6IEFzc2VydFJlc3VsdHM8dHlwZW9mIG1vZHVsZXNfX2JveF9faG9zdF9fY2hhdF9fc2VuZFRhY3Rpb24+ID0gdHJ1ZTtcbiIsIi8vIHJvdXRlLXNjaGVtYVxuaW1wb3J0IHR5cGUgeyBBY3Rpb25Sb3V0ZVR5cGVzLCBBc3NlcnRSZXN1bHRzIH0gZnJvbSBcIm1pbGtpb1wiO1xuaW1wb3J0IHR5cGUgKiBhcyBtb2R1bGVzX19ib3hfX2hvc3RfX2NoYXRfX3NsYXNoX2xpc3RUYWN0aW9uIGZyb20gXCIuLi8uLi8uLi8uLi8uLi9hcHAvbW9kdWxlcy9ib3gvaG9zdC9jaGF0L3NsYXNoLWxpc3QuYWN0aW9uLnRzXCI7XG5cbi8vIHBhcmFtcyAvIHJlc3VsdHMgc2NoZW1hIOeUseerr+eCueaooeWdl+WvvOWHuu+8iFBhcmFtcyA9IGRlZmluZVBhcmFtcyguLi4pIC8gUmVzdWx0cyA9IGRlZmluZVJlc3VsdHMoLi4uKe+8iVxuZXhwb3J0IGRlZmF1bHQgeyBcbnR5cGU6IFwiYWN0aW9uXCIsIFxudHlwZXM6IHVuZGVmaW5lZCBhcyBhbnkgYXMgQWN0aW9uUm91dGVUeXBlczx0eXBlb2YgbW9kdWxlc19fYm94X19ob3N0X19jaGF0X19zbGFzaF9saXN0VGFjdGlvbj4sIFxubW9kdWxlOiAoKSA9PiBpbXBvcnQoXCIuLi8uLi8uLi8uLi8uLi9hcHAvbW9kdWxlcy9ib3gvaG9zdC9jaGF0L3NsYXNoLWxpc3QuYWN0aW9uLnRzXCIpLCBcbn07XG5cbi8vIOi/lOWbnuWAvOexu+Wei+aWreiogO+8iGNvIGdlbmVyYXRlIOeUn+aIkO+8iVxuY29uc3QgXyRyZXN1bHRzQ2hlY2s6IEFzc2VydFJlc3VsdHM8dHlwZW9mIG1vZHVsZXNfX2JveF9faG9zdF9fY2hhdF9fc2xhc2hfbGlzdFRhY3Rpb24+ID0gdHJ1ZTtcbiIsIi8vIHJvdXRlLXNjaGVtYVxuaW1wb3J0IHR5cGUgeyBBY3Rpb25Sb3V0ZVR5cGVzLCBBc3NlcnRSZXN1bHRzIH0gZnJvbSBcIm1pbGtpb1wiO1xuaW1wb3J0IHR5cGUgKiBhcyBtb2R1bGVzX19ib3hfX2hvc3RfX2F0dGFjaG1lbnRzX19mZXRjaF9yZW1vdGVUYWN0aW9uIGZyb20gXCIuLi8uLi8uLi8uLi8uLi9hcHAvbW9kdWxlcy9ib3gvaG9zdC9hdHRhY2htZW50cy9mZXRjaC1yZW1vdGUuYWN0aW9uLnRzXCI7XG5cbi8vIHBhcmFtcyAvIHJlc3VsdHMgc2NoZW1hIOeUseerr+eCueaooeWdl+WvvOWHuu+8iFBhcmFtcyA9IGRlZmluZVBhcmFtcyguLi4pIC8gUmVzdWx0cyA9IGRlZmluZVJlc3VsdHMoLi4uKe+8iVxuZXhwb3J0IGRlZmF1bHQgeyBcbnR5cGU6IFwiYWN0aW9uXCIsIFxudHlwZXM6IHVuZGVmaW5lZCBhcyBhbnkgYXMgQWN0aW9uUm91dGVUeXBlczx0eXBlb2YgbW9kdWxlc19fYm94X19ob3N0X19hdHRhY2htZW50c19fZmV0Y2hfcmVtb3RlVGFjdGlvbj4sIFxubW9kdWxlOiAoKSA9PiBpbXBvcnQoXCIuLi8uLi8uLi8uLi8uLi9hcHAvbW9kdWxlcy9ib3gvaG9zdC9hdHRhY2htZW50cy9mZXRjaC1yZW1vdGUuYWN0aW9uLnRzXCIpLCBcbn07XG5cbi8vIOi/lOWbnuWAvOexu+Wei+aWreiogO+8iGNvIGdlbmVyYXRlIOeUn+aIkO+8iVxuY29uc3QgXyRyZXN1bHRzQ2hlY2s6IEFzc2VydFJlc3VsdHM8dHlwZW9mIG1vZHVsZXNfX2JveF9faG9zdF9fYXR0YWNobWVudHNfX2ZldGNoX3JlbW90ZVRhY3Rpb24+ID0gdHJ1ZTtcbiIsIi8vIHJvdXRlLXNjaGVtYVxuaW1wb3J0IHR5cGUgeyBBY3Rpb25Sb3V0ZVR5cGVzLCBBc3NlcnRSZXN1bHRzIH0gZnJvbSBcIm1pbGtpb1wiO1xuaW1wb3J0IHR5cGUgKiBhcyBtb2R1bGVzX19ib3hfX2hvc3RfX2F0dGFjaG1lbnRzX19yZWFkX2ltYWdlVGFjdGlvbiBmcm9tIFwiLi4vLi4vLi4vLi4vLi4vYXBwL21vZHVsZXMvYm94L2hvc3QvYXR0YWNobWVudHMvcmVhZC1pbWFnZS5hY3Rpb24udHNcIjtcblxuLy8gcGFyYW1zIC8gcmVzdWx0cyBzY2hlbWEg55Sx56uv54K55qih5Z2X5a+85Ye677yIUGFyYW1zID0gZGVmaW5lUGFyYW1zKC4uLikgLyBSZXN1bHRzID0gZGVmaW5lUmVzdWx0cyguLi4p77yJXG5leHBvcnQgZGVmYXVsdCB7IFxudHlwZTogXCJhY3Rpb25cIiwgXG50eXBlczogdW5kZWZpbmVkIGFzIGFueSBhcyBBY3Rpb25Sb3V0ZVR5cGVzPHR5cGVvZiBtb2R1bGVzX19ib3hfX2hvc3RfX2F0dGFjaG1lbnRzX19yZWFkX2ltYWdlVGFjdGlvbj4sIFxubW9kdWxlOiAoKSA9PiBpbXBvcnQoXCIuLi8uLi8uLi8uLi8uLi9hcHAvbW9kdWxlcy9ib3gvaG9zdC9hdHRhY2htZW50cy9yZWFkLWltYWdlLmFjdGlvbi50c1wiKSwgXG59O1xuXG4vLyDov5Tlm57lgLznsbvlnovmlq3oqIDvvIhjbyBnZW5lcmF0ZSDnlJ/miJDvvIlcbmNvbnN0IF8kcmVzdWx0c0NoZWNrOiBBc3NlcnRSZXN1bHRzPHR5cGVvZiBtb2R1bGVzX19ib3hfX2hvc3RfX2F0dGFjaG1lbnRzX19yZWFkX2ltYWdlVGFjdGlvbj4gPSB0cnVlO1xuIiwiLy8gcm91dGUtc2NoZW1hXG5pbXBvcnQgdHlwZSB7IEFjdGlvblJvdXRlVHlwZXMsIEFzc2VydFJlc3VsdHMgfSBmcm9tIFwibWlsa2lvXCI7XG5pbXBvcnQgdHlwZSAqIGFzIG1vZHVsZXNfX2JhY2tncm91bmRfd29ya19fcmVwb3J0X2FjdGl2ZVRhY3Rpb24gZnJvbSBcIi4uLy4uLy4uLy4uLy4uL2FwcC9tb2R1bGVzL2JhY2tncm91bmQtd29yay9yZXBvcnQtYWN0aXZlLmFjdGlvbi50c1wiO1xuXG4vLyBwYXJhbXMgLyByZXN1bHRzIHNjaGVtYSDnlLHnq6/ngrnmqKHlnZflr7zlh7rvvIhQYXJhbXMgPSBkZWZpbmVQYXJhbXMoLi4uKSAvIFJlc3VsdHMgPSBkZWZpbmVSZXN1bHRzKC4uLinvvIlcbmV4cG9ydCBkZWZhdWx0IHsgXG50eXBlOiBcImFjdGlvblwiLCBcbnR5cGVzOiB1bmRlZmluZWQgYXMgYW55IGFzIEFjdGlvblJvdXRlVHlwZXM8dHlwZW9mIG1vZHVsZXNfX2JhY2tncm91bmRfd29ya19fcmVwb3J0X2FjdGl2ZVRhY3Rpb24+LCBcbm1vZHVsZTogKCkgPT4gaW1wb3J0KFwiLi4vLi4vLi4vLi4vLi4vYXBwL21vZHVsZXMvYmFja2dyb3VuZC13b3JrL3JlcG9ydC1hY3RpdmUuYWN0aW9uLnRzXCIpLCBcbn07XG5cbi8vIOi/lOWbnuWAvOexu+Wei+aWreiogO+8iGNvIGdlbmVyYXRlIOeUn+aIkO+8iVxuY29uc3QgXyRyZXN1bHRzQ2hlY2s6IEFzc2VydFJlc3VsdHM8dHlwZW9mIG1vZHVsZXNfX2JhY2tncm91bmRfd29ya19fcmVwb3J0X2FjdGl2ZVRhY3Rpb24+ID0gdHJ1ZTtcbiIsIi8vIHJvdXRlLXNjaGVtYVxuaW1wb3J0IHR5cGUgeyBBY3Rpb25Sb3V0ZVR5cGVzLCBBc3NlcnRSZXN1bHRzIH0gZnJvbSBcIm1pbGtpb1wiO1xuaW1wb3J0IHR5cGUgKiBhcyBtb2R1bGVzX19haV9oYXJuZXNzX19yZXNwb25kVGFjdGlvbiBmcm9tIFwiLi4vLi4vLi4vLi4vLi4vYXBwL21vZHVsZXMvYWktaGFybmVzcy9yZXNwb25kLmFjdGlvbi50c1wiO1xuXG4vLyBwYXJhbXMgLyByZXN1bHRzIHNjaGVtYSDnlLHnq6/ngrnmqKHlnZflr7zlh7rvvIhQYXJhbXMgPSBkZWZpbmVQYXJhbXMoLi4uKSAvIFJlc3VsdHMgPSBkZWZpbmVSZXN1bHRzKC4uLinvvIlcbmV4cG9ydCBkZWZhdWx0IHsgXG50eXBlOiBcImFjdGlvblwiLCBcbnR5cGVzOiB1bmRlZmluZWQgYXMgYW55IGFzIEFjdGlvblJvdXRlVHlwZXM8dHlwZW9mIG1vZHVsZXNfX2FpX2hhcm5lc3NfX3Jlc3BvbmRUYWN0aW9uPiwgXG5tb2R1bGU6ICgpID0+IGltcG9ydChcIi4uLy4uLy4uLy4uLy4uL2FwcC9tb2R1bGVzL2FpLWhhcm5lc3MvcmVzcG9uZC5hY3Rpb24udHNcIiksIFxufTtcblxuLy8g6L+U5Zue5YC857G75Z6L5pat6KiA77yIY28gZ2VuZXJhdGUg55Sf5oiQ77yJXG5jb25zdCBfJHJlc3VsdHNDaGVjazogQXNzZXJ0UmVzdWx0czx0eXBlb2YgbW9kdWxlc19fYWlfaGFybmVzc19fcmVzcG9uZFRhY3Rpb24+ID0gdHJ1ZTtcbiIsIi8vIHJvdXRlLXNjaGVtYVxuaW1wb3J0IHR5cGUgeyBTdHJlYW1Sb3V0ZVR5cGVzIH0gZnJvbSBcIm1pbGtpb1wiO1xuaW1wb3J0IHR5cGUgKiBhcyBtb2R1bGVzX19haV9oYXJuZXNzX193YXRjaFRzdHJlYW0gZnJvbSBcIi4uLy4uLy4uLy4uLy4uL2FwcC9tb2R1bGVzL2FpLWhhcm5lc3Mvd2F0Y2guc3RyZWFtLnRzXCI7XG5cbi8vIHBhcmFtcyAvIHJlc3VsdHMgc2NoZW1hIOeUseerr+eCueaooeWdl+WvvOWHuu+8iFBhcmFtcyA9IGRlZmluZVBhcmFtcyguLi4pIC8gUmVzdWx0cyA9IGRlZmluZVJlc3VsdHMoLi4uKe+8iVxuZXhwb3J0IGRlZmF1bHQgeyBcbnR5cGU6IFwic3RyZWFtXCIsIFxudHlwZXM6IHVuZGVmaW5lZCBhcyBhbnkgYXMgU3RyZWFtUm91dGVUeXBlczx0eXBlb2YgbW9kdWxlc19fYWlfaGFybmVzc19fd2F0Y2hUc3RyZWFtPiwgXG5tb2R1bGU6ICgpID0+IGltcG9ydChcIi4uLy4uLy4uLy4uLy4uL2FwcC9tb2R1bGVzL2FpLWhhcm5lc3Mvd2F0Y2guc3RyZWFtLnRzXCIpLCBcbn07XG4iLCIvLyByb3V0ZS1zY2hlbWFcbmltcG9ydCBtb2R1bGVzX19pbmRleFRhY3Rpb24gZnJvbSBcIi4vZ2VuZXJhdGVkL3JvdXRlcy9tb2R1bGVzX19pbmRleFRhY3Rpb24vMkpiYXliUnVKamJkc1VjNExoazhqUTQ2a1NuLWVkcllENVhFOGJLeHVOYy9zY2hlbWEudHNcIjtcbmltcG9ydCBtb2R1bGVzX193aW5kb3dfX2Nsb3NlVGFjdGlvbiBmcm9tIFwiLi9nZW5lcmF0ZWQvcm91dGVzL21vZHVsZXNfX3dpbmRvd19fY2xvc2VUYWN0aW9uL1ZjMm1faGxBZjA5MzFjdWxEWjBxYjJ0RWVGd2gyY2tsZU1hRS1EQl9Mbmsvc2NoZW1hLnRzXCI7XG5pbXBvcnQgbW9kdWxlc19fd2luZG93X19nZXRfc3RhdGVUYWN0aW9uIGZyb20gXCIuL2dlbmVyYXRlZC9yb3V0ZXMvbW9kdWxlc19fd2luZG93X19nZXRfc3RhdGVUYWN0aW9uL2xmbWFEd2IwY0ozVWluVHBWUTIzaFBqV3dCMHJ4bEJ0NGYxNkZzc1hkSm8vc2NoZW1hLnRzXCI7XG5pbXBvcnQgbW9kdWxlc19fd2luZG93X19tYXhpbWl6ZVRhY3Rpb24gZnJvbSBcIi4vZ2VuZXJhdGVkL3JvdXRlcy9tb2R1bGVzX193aW5kb3dfX21heGltaXplVGFjdGlvbi91bm5UMlY0b3QzOUNwSUhMQk1tNEhOY2VTX29rRm55dkluRmZFZURNSnRjL3NjaGVtYS50c1wiO1xuaW1wb3J0IG1vZHVsZXNfX3dpbmRvd19fbWluaW1pemVUYWN0aW9uIGZyb20gXCIuL2dlbmVyYXRlZC9yb3V0ZXMvbW9kdWxlc19fd2luZG93X19taW5pbWl6ZVRhY3Rpb24vZGRjSUFJRXVBeUhIcDVMTUpqdkk2cDA0OXFIREFmMEVJNUh6dEp6LTRsby9zY2hlbWEudHNcIjtcbmltcG9ydCBtb2R1bGVzX193aW5kb3dfX3Nob3dUYWN0aW9uIGZyb20gXCIuL2dlbmVyYXRlZC9yb3V0ZXMvbW9kdWxlc19fd2luZG93X19zaG93VGFjdGlvbi9abFV5V1F3VGRUbTBJcGl2Yy15ZURCTlFTY2s2WXZoR21rNlEwakozYXljL3NjaGVtYS50c1wiO1xuaW1wb3J0IG1vZHVsZXNfX3dhbGxwYXBlcl9fY2FuY2VsVGFjdGlvbiBmcm9tIFwiLi9nZW5lcmF0ZWQvcm91dGVzL21vZHVsZXNfX3dhbGxwYXBlcl9fY2FuY2VsVGFjdGlvbi9fOE43ZU1ja0VJOG10ejhwWnRGSXJaakNYOEpEVm05LUVZcjhrRGcyeFZnL3NjaGVtYS50c1wiO1xuaW1wb3J0IG1vZHVsZXNfX3dhbGxwYXBlcl9fc2V0VGFjdGlvbiBmcm9tIFwiLi9nZW5lcmF0ZWQvcm91dGVzL21vZHVsZXNfX3dhbGxwYXBlcl9fc2V0VGFjdGlvbi9jWVI2M0xKcWFlV2J1LTNEMTZvdGhWbngtZHYtVUVPTVdJOWRuRFBNRWhBL3NjaGVtYS50c1wiO1xuaW1wb3J0IG1vZHVsZXNfX2xvY2FsX2ZpbGVfX2RlbGV0ZV9maWxlVGFjdGlvbiBmcm9tIFwiLi9nZW5lcmF0ZWQvcm91dGVzL21vZHVsZXNfX2xvY2FsX2ZpbGVfX2RlbGV0ZV9maWxlVGFjdGlvbi9EeXAwY3BDc1dZdHF2VnI5Mmw4NVNTbm12eUdDVURwa3ZTYWh5N19FRGdZL3NjaGVtYS50c1wiO1xuaW1wb3J0IG1vZHVsZXNfX2xvY2FsX2ZpbGVfX2V4aXN0c1RhY3Rpb24gZnJvbSBcIi4vZ2VuZXJhdGVkL3JvdXRlcy9tb2R1bGVzX19sb2NhbF9maWxlX19leGlzdHNUYWN0aW9uLzhUd09VYnhUYXJTLS12M0JFaGFjZE9NRXkwLUdCRkZ1M2VESWg4aG5ka2svc2NoZW1hLnRzXCI7XG5pbXBvcnQgbW9kdWxlc19fbG9jYWxfZmlsZV9fbGlzdF9kaXJlY3RvcnlUYWN0aW9uIGZyb20gXCIuL2dlbmVyYXRlZC9yb3V0ZXMvbW9kdWxlc19fbG9jYWxfZmlsZV9fbGlzdF9kaXJlY3RvcnlUYWN0aW9uL2gxSUk3N3JVZU84ZzI1SlRLQ3BnVXo3QWwzWUEtWGlSeVYtd25HMmlnNjgvc2NoZW1hLnRzXCI7XG5pbXBvcnQgbW9kdWxlc19fbG9jYWxfZmlsZV9fcGlja19kaXJlY3RvcnlUYWN0aW9uIGZyb20gXCIuL2dlbmVyYXRlZC9yb3V0ZXMvbW9kdWxlc19fbG9jYWxfZmlsZV9fcGlja19kaXJlY3RvcnlUYWN0aW9uL3pjLU9xX2ROWkFNWGppV3hvWG5tLWVUWmJScTVIMmE1MDhMQmkzMVFTdTAvc2NoZW1hLnRzXCI7XG5pbXBvcnQgbW9kdWxlc19fbG9jYWxfZmlsZV9fcmVhZF9iaW5hcnlUYWN0aW9uIGZyb20gXCIuL2dlbmVyYXRlZC9yb3V0ZXMvbW9kdWxlc19fbG9jYWxfZmlsZV9fcmVhZF9iaW5hcnlUYWN0aW9uL1BfVUtiN3pyQW93WHVPU3RfTzBwajhDbDc2WFh4OHJ6ZkxfMmdzZGM0ek0vc2NoZW1hLnRzXCI7XG5pbXBvcnQgbW9kdWxlc19fbG9jYWxfZmlsZV9fcmVhZF9maWxlVGFjdGlvbiBmcm9tIFwiLi9nZW5lcmF0ZWQvcm91dGVzL21vZHVsZXNfX2xvY2FsX2ZpbGVfX3JlYWRfZmlsZVRhY3Rpb24vbnNFalFlZHhVbmpDaHNRY0ZyOFFpakUwYzg1Z3g1QWVVUDZOekxnNUpkdy9zY2hlbWEudHNcIjtcbmltcG9ydCBtb2R1bGVzX19sb2NhbF9maWxlX193cml0ZV9maWxlVGFjdGlvbiBmcm9tIFwiLi9nZW5lcmF0ZWQvcm91dGVzL21vZHVsZXNfX2xvY2FsX2ZpbGVfX3dyaXRlX2ZpbGVUYWN0aW9uLzFsV0ctUXItT3d1LWh1WkhUNG15dkY5QXVZOTJmQ0NGZ3JHVW9TajAyVzgvc2NoZW1hLnRzXCI7XG5pbXBvcnQgbW9kdWxlc19fbGF1bmNoZXJfX3Jlc3RhcnRUYWN0aW9uIGZyb20gXCIuL2dlbmVyYXRlZC9yb3V0ZXMvbW9kdWxlc19fbGF1bmNoZXJfX3Jlc3RhcnRUYWN0aW9uLzdqb1pSZVJ2WVFYYVZoTlg5Z0oweUpwQ0p2bHJwbURPX3JEQ1FEeTVyZjQvc2NoZW1hLnRzXCI7XG5pbXBvcnQgbW9kdWxlc19fZXh0ZW5zaW9uX2JhY2tncm91bmRfX3J1blRhY3Rpb24gZnJvbSBcIi4vZ2VuZXJhdGVkL3JvdXRlcy9tb2R1bGVzX19leHRlbnNpb25fYmFja2dyb3VuZF9fcnVuVGFjdGlvbi9hVHlqMHlrV2xkdkU1djlsOVRicmRDSG0wUFJqWGhOUVNVcjhRc1kxLVJNL3NjaGVtYS50c1wiO1xuaW1wb3J0IG1vZHVsZXNfX2V4dGVuc2lvbl9fYnJvd3NlVGFjdGlvbiBmcm9tIFwiLi9nZW5lcmF0ZWQvcm91dGVzL21vZHVsZXNfX2V4dGVuc2lvbl9fYnJvd3NlVGFjdGlvbi91aEpodzh5YzBjRkJBZGJGS3lzQjFhOU1OWnpTbmxCRW84Z3Q4X0JYem9RL3NjaGVtYS50c1wiO1xuaW1wb3J0IG1vZHVsZXNfX2V4dGVuc2lvbl9fY3JlYXRlVGFjdGlvbiBmcm9tIFwiLi9nZW5lcmF0ZWQvcm91dGVzL21vZHVsZXNfX2V4dGVuc2lvbl9fY3JlYXRlVGFjdGlvbi9WOXpDN2NBUDdTeUtoM2d4OVNINnN6TS1GQWpJcXVQd2xlcVRtRm1XbTA0L3NjaGVtYS50c1wiO1xuaW1wb3J0IG1vZHVsZXNfX2V4dGVuc2lvbl9fb3Blbl9kaXJlY3RvcnlUYWN0aW9uIGZyb20gXCIuL2dlbmVyYXRlZC9yb3V0ZXMvbW9kdWxlc19fZXh0ZW5zaW9uX19vcGVuX2RpcmVjdG9yeVRhY3Rpb24vQ3JvbloteUpPRGhKX3lHU21oME5KSjRCU1owZ2dRWDRZTVpwQVNUYUJIdy9zY2hlbWEudHNcIjtcbmltcG9ydCBtb2R1bGVzX19leHRlbnNpb25fX3JlZnJlc2hUYWN0aW9uIGZyb20gXCIuL2dlbmVyYXRlZC9yb3V0ZXMvbW9kdWxlc19fZXh0ZW5zaW9uX19yZWZyZXNoVGFjdGlvbi9zZG5SaWV5cm54WjNlU0dWOWRIUUdxbTdkNGRaRGNWdE5IdEI2MkpZSk5ZL3NjaGVtYS50c1wiO1xuaW1wb3J0IG1vZHVsZXNfX2V4dGVuc2lvbl9fc2V0X2JhY2tncm91bmRfZW5hYmxlZFRhY3Rpb24gZnJvbSBcIi4vZ2VuZXJhdGVkL3JvdXRlcy9tb2R1bGVzX19leHRlbnNpb25fX3NldF9iYWNrZ3JvdW5kX2VuYWJsZWRUYWN0aW9uL2ZWQWhjeGd6bGYzZFBSVVZ1ZGpaT1ptQ3dLeFlyb3Q3NG8tSUlQcVAyNlkvc2NoZW1hLnRzXCI7XG5pbXBvcnQgbW9kdWxlc19fZXh0ZW5zaW9uX19zZXRfZGlzYWJsZWRUYWN0aW9uIGZyb20gXCIuL2dlbmVyYXRlZC9yb3V0ZXMvbW9kdWxlc19fZXh0ZW5zaW9uX19zZXRfZGlzYWJsZWRUYWN0aW9uL1dJR29iSjBULS1JcmNqZjRFZXNyRkRvcWxiNVo2X2RHZHR5M2xDa3FySEEvc2NoZW1hLnRzXCI7XG5pbXBvcnQgbW9kdWxlc19fZGVza3RvcF9zZXR0aW5nX19nZXRUYWN0aW9uIGZyb20gXCIuL2dlbmVyYXRlZC9yb3V0ZXMvbW9kdWxlc19fZGVza3RvcF9zZXR0aW5nX19nZXRUYWN0aW9uL01xNEphTFZWNTNYNFNwLVJoczgzemNSZV9UcGVRZ2FpcGE4M2xYNlB3aTgvc2NoZW1hLnRzXCI7XG5pbXBvcnQgbW9kdWxlc19fZGVza3RvcF9zZXR0aW5nX19zZXRfbGF1bmNoX2F0X3N0YXJ0dXBUYWN0aW9uIGZyb20gXCIuL2dlbmVyYXRlZC9yb3V0ZXMvbW9kdWxlc19fZGVza3RvcF9zZXR0aW5nX19zZXRfbGF1bmNoX2F0X3N0YXJ0dXBUYWN0aW9uL2k2ZENoU2NJS2RrbU9zQmZpVWFsYnVqZUt5aGJORFV3TEhBUjZGNHpJQ2cvc2NoZW1hLnRzXCI7XG5pbXBvcnQgbW9kdWxlc19fZGVza3RvcF9zZXR0aW5nX19zZXRfcnVuX2luX2JhY2tncm91bmRUYWN0aW9uIGZyb20gXCIuL2dlbmVyYXRlZC9yb3V0ZXMvbW9kdWxlc19fZGVza3RvcF9zZXR0aW5nX19zZXRfcnVuX2luX2JhY2tncm91bmRUYWN0aW9uL0dIRVlMSzRscjVJTERia2VIRWcxd2xmbTQzS0QzbnZ4ZDZySmZjY2Y1WFUvc2NoZW1hLnRzXCI7XG5pbXBvcnQgbW9kdWxlc19fYm94X19ob3N0X19jcmVhdGVUYWN0aW9uIGZyb20gXCIuL2dlbmVyYXRlZC9yb3V0ZXMvbW9kdWxlc19fYm94X19ob3N0X19jcmVhdGVUYWN0aW9uLzVobHJxQUtZaS1mQmgxS3NkSXNvaDAwN19ZUFFaMEtwei1DN0djRDFxLWMvc2NoZW1hLnRzXCI7XG5pbXBvcnQgbW9kdWxlc19fYm94X19ob3N0X19kZWxldGVUYWN0aW9uIGZyb20gXCIuL2dlbmVyYXRlZC9yb3V0ZXMvbW9kdWxlc19fYm94X19ob3N0X19kZWxldGVUYWN0aW9uL2ZKdjcwbTVndVptRzhEZ3U2RVJ6eExzMjF5QTFWS1FHaTVzdnc5VEg1UlUvc2NoZW1hLnRzXCI7XG5pbXBvcnQgbW9kdWxlc19fYm94X19ob3N0X19kZXZpY2VUYWN0aW9uIGZyb20gXCIuL2dlbmVyYXRlZC9yb3V0ZXMvbW9kdWxlc19fYm94X19ob3N0X19kZXZpY2VUYWN0aW9uL005NnZ1RE5yUzBsMzU1aTJ3YzlDS2MxZUlYQVJ6ZWtjSnZRbUp5bFdBbE0vc2NoZW1hLnRzXCI7XG5pbXBvcnQgbW9kdWxlc19fYm94X19ob3N0X19yZWFkX2xvY2FsVGFjdGlvbiBmcm9tIFwiLi9nZW5lcmF0ZWQvcm91dGVzL21vZHVsZXNfX2JveF9faG9zdF9fcmVhZF9sb2NhbFRhY3Rpb24vdWowa2RRQnZEN2o1SVJVLVBjb3VPZUV3Q3dEbzcxRzhTbHl4Q0JZRnVwQS9zY2hlbWEudHNcIjtcbmltcG9ydCBtb2R1bGVzX19ib3hfX2hvc3RfX3N0YXR1c1RhY3Rpb24gZnJvbSBcIi4vZ2VuZXJhdGVkL3JvdXRlcy9tb2R1bGVzX19ib3hfX2hvc3RfX3N0YXR1c1RhY3Rpb24vcGpheHhEVDlkM0p0RVZ0Y1ZVYXZoSzZSWUNUaVZFdkFJRTNndUJEdnQ5NC9zY2hlbWEudHNcIjtcbmltcG9ydCBtb2R1bGVzX19ib3hfX2hvc3RfX3dvcmtzcGFjZV9fZXJyb3JzVGFjdGlvbiBmcm9tIFwiLi9nZW5lcmF0ZWQvcm91dGVzL21vZHVsZXNfX2JveF9faG9zdF9fd29ya3NwYWNlX19lcnJvcnNUYWN0aW9uL2xoN3dJVWxxOU1Fc2lzN1l3cjlHZTNKY3hSdjJBYzVJd1pHdnlUT21EaVUvc2NoZW1hLnRzXCI7XG5pbXBvcnQgbW9kdWxlc19fYm94X19ob3N0X193b3Jrc3BhY2VfX2xpc3RUYWN0aW9uIGZyb20gXCIuL2dlbmVyYXRlZC9yb3V0ZXMvbW9kdWxlc19fYm94X19ob3N0X193b3Jrc3BhY2VfX2xpc3RUYWN0aW9uL2hnak5xTXQ0TUhyYkx0RndmNU5GcVZaUEVMeWIyMUppLWVrOUdJR25Eb1Evc2NoZW1hLnRzXCI7XG5pbXBvcnQgbW9kdWxlc19fYm94X19ob3N0X190cmlnZ2Vyc19fcmVhZFRhY3Rpb24gZnJvbSBcIi4vZ2VuZXJhdGVkL3JvdXRlcy9tb2R1bGVzX19ib3hfX2hvc3RfX3RyaWdnZXJzX19yZWFkVGFjdGlvbi9KZFVBTFEtVjhBRTZkckJ4cG5uUmNadk1ZMHhhRXRQTjk3U2o5Y3dnQW44L3NjaGVtYS50c1wiO1xuaW1wb3J0IG1vZHVsZXNfX2JveF9faG9zdF9fdHJpZ2dlcnNfX3N0YXR1c1RhY3Rpb24gZnJvbSBcIi4vZ2VuZXJhdGVkL3JvdXRlcy9tb2R1bGVzX19ib3hfX2hvc3RfX3RyaWdnZXJzX19zdGF0dXNUYWN0aW9uL1FUZW1mdTB4ZTBnbFdKR3A3LXVjSl9pQ050RXNYWmg0OXJIeHdhandaUVEvc2NoZW1hLnRzXCI7XG5pbXBvcnQgbW9kdWxlc19fYm94X19ob3N0X190cmlnZ2Vyc19fd3JpdGVUYWN0aW9uIGZyb20gXCIuL2dlbmVyYXRlZC9yb3V0ZXMvbW9kdWxlc19fYm94X19ob3N0X190cmlnZ2Vyc19fd3JpdGVUYWN0aW9uL2RSOGhVb2Zzb0RoeDhnUGkxdHRFcE5QWkl3Q1hWZS0xcERRS3FiV0ZFc0Evc2NoZW1hLnRzXCI7XG5pbXBvcnQgbW9kdWxlc19fYm94X19ob3N0X19za2lsbHNfX2xpc3RUYWN0aW9uIGZyb20gXCIuL2dlbmVyYXRlZC9yb3V0ZXMvbW9kdWxlc19fYm94X19ob3N0X19za2lsbHNfX2xpc3RUYWN0aW9uL1hFcExzdVZjSUlHLTQzRlA4VngxQ3k3dXhFdzJJeXRtcE1FWkttUkxpLUkvc2NoZW1hLnRzXCI7XG5pbXBvcnQgbW9kdWxlc19fYm94X19ob3N0X19zaWduYWxfX2RlbGl2ZXJUYWN0aW9uIGZyb20gXCIuL2dlbmVyYXRlZC9yb3V0ZXMvbW9kdWxlc19fYm94X19ob3N0X19zaWduYWxfX2RlbGl2ZXJUYWN0aW9uL1RueTBRZG5fdVZLd1F1aDVnNFg4ZjZ0R3VTVDl3NXhRQlFubTNvbmlscjAvc2NoZW1hLnRzXCI7XG5pbXBvcnQgbW9kdWxlc19fYm94X19ob3N0X19zaWduYWxfX3B1bGxUYWN0aW9uIGZyb20gXCIuL2dlbmVyYXRlZC9yb3V0ZXMvbW9kdWxlc19fYm94X19ob3N0X19zaWduYWxfX3B1bGxUYWN0aW9uL0tReXdMVGJ3X2ZkZHBJMTAyYXUwVlBCU2xSM1dvRG90R0FsM1RiN3ppMm8vc2NoZW1hLnRzXCI7XG5pbXBvcnQgbW9kdWxlc19fYm94X19ob3N0X19zaWduYWxfX3B1c2hUYWN0aW9uIGZyb20gXCIuL2dlbmVyYXRlZC9yb3V0ZXMvbW9kdWxlc19fYm94X19ob3N0X19zaWduYWxfX3B1c2hUYWN0aW9uLzQ4d3hUbU01T2x2LWZ4MC1mY2xmM1Vnek00ZEdWcTFTS3JIVUJ5SzVva00vc2NoZW1hLnRzXCI7XG5pbXBvcnQgbW9kdWxlc19fYm94X19ob3N0X19zaWduYWxfX3Rha2VUYWN0aW9uIGZyb20gXCIuL2dlbmVyYXRlZC9yb3V0ZXMvbW9kdWxlc19fYm94X19ob3N0X19zaWduYWxfX3Rha2VUYWN0aW9uL3lpSHhwcVBBbTlDTkEwa0hZSkJTWDZsSTRkWlc2T3h1VnlUd1RVc2xTZk0vc2NoZW1hLnRzXCI7XG5pbXBvcnQgbW9kdWxlc19fYm94X19ob3N0X19zZXR0aW5nc19fcmVhZFRhY3Rpb24gZnJvbSBcIi4vZ2VuZXJhdGVkL3JvdXRlcy9tb2R1bGVzX19ib3hfX2hvc3RfX3NldHRpbmdzX19yZWFkVGFjdGlvbi9aUGdkVUlrR3g3bXlILUR1OERsRWkzeWt2U0hEZDllbmpvbDhLakwtYzc4L3NjaGVtYS50c1wiO1xuaW1wb3J0IG1vZHVsZXNfX2JveF9faG9zdF9fc2V0dGluZ3NfX3dyaXRlVGFjdGlvbiBmcm9tIFwiLi9nZW5lcmF0ZWQvcm91dGVzL21vZHVsZXNfX2JveF9faG9zdF9fc2V0dGluZ3NfX3dyaXRlVGFjdGlvbi96NFhYbHFhcHkyU1lNYjNLaGZMSnBlejJqTk8xV2dtQkVILVZmZ0t1WjFjL3NjaGVtYS50c1wiO1xuaW1wb3J0IG1vZHVsZXNfX2JveF9faG9zdF9fc2Vzc2lvbnNfX2Fja1RhY3Rpb24gZnJvbSBcIi4vZ2VuZXJhdGVkL3JvdXRlcy9tb2R1bGVzX19ib3hfX2hvc3RfX3Nlc3Npb25zX19hY2tUYWN0aW9uL2NEUjU1eXNSbVJvdDlzOFpGSVZ1R1JNTDZXWWltMTltMGQ0U0lWVEVpcmMvc2NoZW1hLnRzXCI7XG5pbXBvcnQgbW9kdWxlc19fYm94X19ob3N0X19zZXNzaW9uc19fbGlzdFRhY3Rpb24gZnJvbSBcIi4vZ2VuZXJhdGVkL3JvdXRlcy9tb2R1bGVzX19ib3hfX2hvc3RfX3Nlc3Npb25zX19saXN0VGFjdGlvbi9NVWotclhZMEJybF9Qb3dqX3ZPN2Z5Q2c2MGF5OHFzV2NhdENRdE1KcE9FL3NjaGVtYS50c1wiO1xuaW1wb3J0IG1vZHVsZXNfX2JveF9faG9zdF9fc2Vzc2lvbnNfX21lc3NhZ2VzVGFjdGlvbiBmcm9tIFwiLi9nZW5lcmF0ZWQvcm91dGVzL21vZHVsZXNfX2JveF9faG9zdF9fc2Vzc2lvbnNfX21lc3NhZ2VzVGFjdGlvbi9yN3lFMVZMNm44YUhqbDBIbkg1b3JSdDVDb1h1cURBcjNHLUVhUVJHX3IwL3NjaGVtYS50c1wiO1xuaW1wb3J0IG1vZHVsZXNfX2JveF9faG9zdF9fc2Vzc2lvbnNfX3JlY29yZHNUYWN0aW9uIGZyb20gXCIuL2dlbmVyYXRlZC9yb3V0ZXMvbW9kdWxlc19fYm94X19ob3N0X19zZXNzaW9uc19fcmVjb3Jkc1RhY3Rpb24vOVU2NGM3U2tCSmthTUktQms1TTBSa1hyNkFxTVl3aXZuS2ZTZWcxSXU1NC9zY2hlbWEudHNcIjtcbmltcG9ydCBtb2R1bGVzX19ib3hfX2hvc3RfX3J1bnRpbWVfY29uZmlnX19yZWFkVGFjdGlvbiBmcm9tIFwiLi9nZW5lcmF0ZWQvcm91dGVzL21vZHVsZXNfX2JveF9faG9zdF9fcnVudGltZV9jb25maWdfX3JlYWRUYWN0aW9uL1VUNUZNM1c1WDZjbHhDV205NVRxUVhaWTBadW5yMXBGMElpbVAtenVteHcvc2NoZW1hLnRzXCI7XG5pbXBvcnQgbW9kdWxlc19fYm94X19ob3N0X19ydW50aW1lX2NvbmZpZ19fd3JpdGVUYWN0aW9uIGZyb20gXCIuL2dlbmVyYXRlZC9yb3V0ZXMvbW9kdWxlc19fYm94X19ob3N0X19ydW50aW1lX2NvbmZpZ19fd3JpdGVUYWN0aW9uL1ZobE1NOWdtcmhDZURNWmYxaXN4WXRYTnhtRnloU0Uyb0M5amR2RnpnMmMvc2NoZW1hLnRzXCI7XG5pbXBvcnQgbW9kdWxlc19fYm94X19ob3N0X19wbHVnaW5zX19yZWFkVGFjdGlvbiBmcm9tIFwiLi9nZW5lcmF0ZWQvcm91dGVzL21vZHVsZXNfX2JveF9faG9zdF9fcGx1Z2luc19fcmVhZFRhY3Rpb24vMTV5NmJhQU9SQ2ttd3dCWFVQcDlidUZUZ1pobW5rdDVxUU9FRmc0dWZzVS9zY2hlbWEudHNcIjtcbmltcG9ydCBtb2R1bGVzX19ib3hfX2hvc3RfX3BsdWdpbnNfX3dyaXRlVGFjdGlvbiBmcm9tIFwiLi9nZW5lcmF0ZWQvcm91dGVzL21vZHVsZXNfX2JveF9faG9zdF9fcGx1Z2luc19fd3JpdGVUYWN0aW9uL3g0UC1lcWk1dmxqaHd4WVdleldqM0tJclIzaGJJMHJCczkwVkxTZVRpSW8vc2NoZW1hLnRzXCI7XG5pbXBvcnQgbW9kdWxlc19fYm94X19ob3N0X19tb2RlbF9jb25maWdfX2Rpc2NvdmVyVGFjdGlvbiBmcm9tIFwiLi9nZW5lcmF0ZWQvcm91dGVzL21vZHVsZXNfX2JveF9faG9zdF9fbW9kZWxfY29uZmlnX19kaXNjb3ZlclRhY3Rpb24vV1pNRTNhM012dElfTVA0Nzg3NnpoQWRuRXo5OHVpN2hEajNFblNiT0dvSS9zY2hlbWEudHNcIjtcbmltcG9ydCBtb2R1bGVzX19ib3hfX2hvc3RfX21vZGVsX2NvbmZpZ19fcmVhZFRhY3Rpb24gZnJvbSBcIi4vZ2VuZXJhdGVkL3JvdXRlcy9tb2R1bGVzX19ib3hfX2hvc3RfX21vZGVsX2NvbmZpZ19fcmVhZFRhY3Rpb24vN1lBX296Qm5zVUplaHBQN3VpeVdNOXdQSTVNTGVIelUwVEM5THhWNmJySS9zY2hlbWEudHNcIjtcbmltcG9ydCBtb2R1bGVzX19ib3hfX2hvc3RfX21vZGVsX2NvbmZpZ19fd3JpdGVUYWN0aW9uIGZyb20gXCIuL2dlbmVyYXRlZC9yb3V0ZXMvbW9kdWxlc19fYm94X19ob3N0X19tb2RlbF9jb25maWdfX3dyaXRlVGFjdGlvbi9kbFN4bVQ2YjJBZHZObVJNd1lXRGJXM21tME90cFJUYUIxSHBvbTlSdkZrL3NjaGVtYS50c1wiO1xuaW1wb3J0IG1vZHVsZXNfX2JveF9faG9zdF9fbWVtZXNfX3JlYWRfaW1hZ2VUYWN0aW9uIGZyb20gXCIuL2dlbmVyYXRlZC9yb3V0ZXMvbW9kdWxlc19fYm94X19ob3N0X19tZW1lc19fcmVhZF9pbWFnZVRhY3Rpb24vUUpwVE9ta3A2VWtGVDlkWl9vdEE4VnozOUFyLXdtMzNkRWFsVE5vSUMtby9zY2hlbWEudHNcIjtcbmltcG9ydCBtb2R1bGVzX19ib3hfX2hvc3RfX21lbWVzX19yZWFkVGFjdGlvbiBmcm9tIFwiLi9nZW5lcmF0ZWQvcm91dGVzL21vZHVsZXNfX2JveF9faG9zdF9fbWVtZXNfX3JlYWRUYWN0aW9uL0kxbEpnS0lEMklPRkk5TnExWC1zdkdrOHRXY0cyTnl2bnRyUWVtOHc4OVUvc2NoZW1hLnRzXCI7XG5pbXBvcnQgbW9kdWxlc19fYm94X19ob3N0X19tZW1lc19fdXBsb2FkVGFjdGlvbiBmcm9tIFwiLi9nZW5lcmF0ZWQvcm91dGVzL21vZHVsZXNfX2JveF9faG9zdF9fbWVtZXNfX3VwbG9hZFRhY3Rpb24vaHR0c3hONkFaYlZWdWxNaXE3SWlxcVg4MldSRGZTVVVock1NUmNsdzI3Yy9zY2hlbWEudHNcIjtcbmltcG9ydCBtb2R1bGVzX19ib3hfX2hvc3RfX21lbWVzX193cml0ZVRhY3Rpb24gZnJvbSBcIi4vZ2VuZXJhdGVkL3JvdXRlcy9tb2R1bGVzX19ib3hfX2hvc3RfX21lbWVzX193cml0ZVRhY3Rpb24vdllRdGUzSGFWNExnR0ZieDRTLUJkdkRfX3U1UWRkMy1VX3lBX1J0ZzMyWS9zY2hlbWEudHNcIjtcbmltcG9ydCBtb2R1bGVzX19ib3hfX2hvc3RfX2V2ZW50c19fcHVsbFRhY3Rpb24gZnJvbSBcIi4vZ2VuZXJhdGVkL3JvdXRlcy9tb2R1bGVzX19ib3hfX2hvc3RfX2V2ZW50c19fcHVsbFRhY3Rpb24vZzNjazVSUDBzS1FXcU0ybzRJVFF1LVhFMTlnTGZuRnVqWEY2TG9YaDZWYy9zY2hlbWEudHNcIjtcbmltcG9ydCBtb2R1bGVzX19ib3hfX2hvc3RfX2Nvbm5lY3RvcnNfX3JlYWRUYWN0aW9uIGZyb20gXCIuL2dlbmVyYXRlZC9yb3V0ZXMvbW9kdWxlc19fYm94X19ob3N0X19jb25uZWN0b3JzX19yZWFkVGFjdGlvbi9yMmY5R1FQc1h6VlN1aGVyang4SnBqcGRIMUl5TUtSRGt4YVp1cS0zb0U4L3NjaGVtYS50c1wiO1xuaW1wb3J0IG1vZHVsZXNfX2JveF9faG9zdF9fY29ubmVjdG9yc19fc3RhdHVzVGFjdGlvbiBmcm9tIFwiLi9nZW5lcmF0ZWQvcm91dGVzL21vZHVsZXNfX2JveF9faG9zdF9fY29ubmVjdG9yc19fc3RhdHVzVGFjdGlvbi8yTE5XTUxnWUQ5RC1XRTNIOURKZVlXYTRkZHF2LThmWTVpWV9UbnYwU19FL3NjaGVtYS50c1wiO1xuaW1wb3J0IG1vZHVsZXNfX2JveF9faG9zdF9fY29ubmVjdG9yc19fd3JpdGVUYWN0aW9uIGZyb20gXCIuL2dlbmVyYXRlZC9yb3V0ZXMvbW9kdWxlc19fYm94X19ob3N0X19jb25uZWN0b3JzX193cml0ZVRhY3Rpb24vUm5SSmlTRlV5c1dtbWRoc3poZ21lcjZDY0FnMWtCRWpRSjJFSGFSX3U3WS9zY2hlbWEudHNcIjtcbmltcG9ydCBtb2R1bGVzX19ib3hfX2hvc3RfX2Nvbm5lY3RvcnNfX3dlY2hhdF9fcXJjb2RlVGFjdGlvbiBmcm9tIFwiLi9nZW5lcmF0ZWQvcm91dGVzL21vZHVsZXNfX2JveF9faG9zdF9fY29ubmVjdG9yc19fd2VjaGF0X19xcmNvZGVUYWN0aW9uL09MMWNRcHN5emF5c2xWTk85MHpOT05POWJrNGprQ2liX0hsLWJjbk50LU0vc2NoZW1hLnRzXCI7XG5pbXBvcnQgbW9kdWxlc19fYm94X19ob3N0X19jaGF0X19hYm9ydFRhY3Rpb24gZnJvbSBcIi4vZ2VuZXJhdGVkL3JvdXRlcy9tb2R1bGVzX19ib3hfX2hvc3RfX2NoYXRfX2Fib3J0VGFjdGlvbi9vdGUzX0NMenBxcDZ6eWxJTGJNYXl5TFdBVzZQNl8tX1p5ODdHVGM1SmpZL3NjaGVtYS50c1wiO1xuaW1wb3J0IG1vZHVsZXNfX2JveF9faG9zdF9fY2hhdF9fYW5zd2VyX3F1ZXN0aW9uVGFjdGlvbiBmcm9tIFwiLi9nZW5lcmF0ZWQvcm91dGVzL21vZHVsZXNfX2JveF9faG9zdF9fY2hhdF9fYW5zd2VyX3F1ZXN0aW9uVGFjdGlvbi9ZOUl3RjVmS2o3U0IycmtyVkRFc3FxOW9INW44Z0ZpaEVGdDZud2VYQTM4L3NjaGVtYS50c1wiO1xuaW1wb3J0IG1vZHVsZXNfX2JveF9faG9zdF9fY2hhdF9faGlzdG9yeVRhY3Rpb24gZnJvbSBcIi4vZ2VuZXJhdGVkL3JvdXRlcy9tb2R1bGVzX19ib3hfX2hvc3RfX2NoYXRfX2hpc3RvcnlUYWN0aW9uL1lOQndlcUZZYzJkS0RENnRaNlpJMU5tRkc2OHBxM0pqWGxId0hXMVgxeVEvc2NoZW1hLnRzXCI7XG5pbXBvcnQgbW9kdWxlc19fYm94X19ob3N0X19jaGF0X19xdWV1ZVRhY3Rpb24gZnJvbSBcIi4vZ2VuZXJhdGVkL3JvdXRlcy9tb2R1bGVzX19ib3hfX2hvc3RfX2NoYXRfX3F1ZXVlVGFjdGlvbi9WUUVXdXk2d1ppNTRVYl8wQ1dXWnNQbFpoWVRwek5OYUJvOEpiQlNHeGpnL3NjaGVtYS50c1wiO1xuaW1wb3J0IG1vZHVsZXNfX2JveF9faG9zdF9fY2hhdF9fc2VuZFRhY3Rpb24gZnJvbSBcIi4vZ2VuZXJhdGVkL3JvdXRlcy9tb2R1bGVzX19ib3hfX2hvc3RfX2NoYXRfX3NlbmRUYWN0aW9uL2s2N2hXam5HTnYwNUJlNDc4aXp4M2FkVjU5cFVqRmozOGtJXzlGTlNHQlUvc2NoZW1hLnRzXCI7XG5pbXBvcnQgbW9kdWxlc19fYm94X19ob3N0X19jaGF0X19zbGFzaF9saXN0VGFjdGlvbiBmcm9tIFwiLi9nZW5lcmF0ZWQvcm91dGVzL21vZHVsZXNfX2JveF9faG9zdF9fY2hhdF9fc2xhc2hfbGlzdFRhY3Rpb24va1gzVzA3QUhjVThMWHctdktZLUZIeDI1eW95OVJSYXNEaXp5X0dubXVrYy9zY2hlbWEudHNcIjtcbmltcG9ydCBtb2R1bGVzX19ib3hfX2hvc3RfX2F0dGFjaG1lbnRzX19mZXRjaF9yZW1vdGVUYWN0aW9uIGZyb20gXCIuL2dlbmVyYXRlZC9yb3V0ZXMvbW9kdWxlc19fYm94X19ob3N0X19hdHRhY2htZW50c19fZmV0Y2hfcmVtb3RlVGFjdGlvbi9PemltSzhiX1dwcHFESEtoeU9MLTRQMUZPR080TnBYQmZESFNBdEtqSTVZL3NjaGVtYS50c1wiO1xuaW1wb3J0IG1vZHVsZXNfX2JveF9faG9zdF9fYXR0YWNobWVudHNfX3JlYWRfaW1hZ2VUYWN0aW9uIGZyb20gXCIuL2dlbmVyYXRlZC9yb3V0ZXMvbW9kdWxlc19fYm94X19ob3N0X19hdHRhY2htZW50c19fcmVhZF9pbWFnZVRhY3Rpb24vWmFMXzBNdTk1VlJVY1A3VzNVSG5objhNb09fdWlFeENGTUg2eGVjc2w0cy9zY2hlbWEudHNcIjtcbmltcG9ydCBtb2R1bGVzX19iYWNrZ3JvdW5kX3dvcmtfX3JlcG9ydF9hY3RpdmVUYWN0aW9uIGZyb20gXCIuL2dlbmVyYXRlZC9yb3V0ZXMvbW9kdWxlc19fYmFja2dyb3VuZF93b3JrX19yZXBvcnRfYWN0aXZlVGFjdGlvbi9FS3RqY2E0VUt2eDNLMG1qSDV4WHl5cUZtSHZGbWVaeDN6aURZbThHd2NBL3NjaGVtYS50c1wiO1xuaW1wb3J0IG1vZHVsZXNfX2FpX2hhcm5lc3NfX3Jlc3BvbmRUYWN0aW9uIGZyb20gXCIuL2dlbmVyYXRlZC9yb3V0ZXMvbW9kdWxlc19fYWlfaGFybmVzc19fcmVzcG9uZFRhY3Rpb24vMWdHNXpPUFVvQjFlaXJWMS10Z2lEa2Q4SDB4SnFBODhwcTM1NEd1ZkJWYy9zY2hlbWEudHNcIjtcbmltcG9ydCBtb2R1bGVzX19haV9oYXJuZXNzX193YXRjaFRzdHJlYW0gZnJvbSBcIi4vZ2VuZXJhdGVkL3JvdXRlcy9tb2R1bGVzX19haV9oYXJuZXNzX193YXRjaFRzdHJlYW0vNlJ3SW5fQVNpeEt4cnBvRnZWdWszUXVIOTZvNlNadHBFdjYxbzNWZmZvby9zY2hlbWEudHNcIjtcblxuZXhwb3J0IGRlZmF1bHQge1xuICBcIi8uYWN0aW9uLnRzXCI6IG1vZHVsZXNfX2luZGV4VGFjdGlvbixcbiAgXCIvd2luZG93L2Nsb3NlLmFjdGlvbi50c1wiOiBtb2R1bGVzX193aW5kb3dfX2Nsb3NlVGFjdGlvbixcbiAgXCIvd2luZG93L2dldC1zdGF0ZS5hY3Rpb24udHNcIjogbW9kdWxlc19fd2luZG93X19nZXRfc3RhdGVUYWN0aW9uLFxuICBcIi93aW5kb3cvbWF4aW1pemUuYWN0aW9uLnRzXCI6IG1vZHVsZXNfX3dpbmRvd19fbWF4aW1pemVUYWN0aW9uLFxuICBcIi93aW5kb3cvbWluaW1pemUuYWN0aW9uLnRzXCI6IG1vZHVsZXNfX3dpbmRvd19fbWluaW1pemVUYWN0aW9uLFxuICBcIi93aW5kb3cvc2hvdy5hY3Rpb24udHNcIjogbW9kdWxlc19fd2luZG93X19zaG93VGFjdGlvbixcbiAgXCIvd2FsbHBhcGVyL2NhbmNlbC5hY3Rpb24udHNcIjogbW9kdWxlc19fd2FsbHBhcGVyX19jYW5jZWxUYWN0aW9uLFxuICBcIi93YWxscGFwZXIvc2V0LmFjdGlvbi50c1wiOiBtb2R1bGVzX193YWxscGFwZXJfX3NldFRhY3Rpb24sXG4gIFwiL2xvY2FsLWZpbGUvZGVsZXRlLWZpbGUuYWN0aW9uLnRzXCI6IG1vZHVsZXNfX2xvY2FsX2ZpbGVfX2RlbGV0ZV9maWxlVGFjdGlvbixcbiAgXCIvbG9jYWwtZmlsZS9leGlzdHMuYWN0aW9uLnRzXCI6IG1vZHVsZXNfX2xvY2FsX2ZpbGVfX2V4aXN0c1RhY3Rpb24sXG4gIFwiL2xvY2FsLWZpbGUvbGlzdC1kaXJlY3RvcnkuYWN0aW9uLnRzXCI6IG1vZHVsZXNfX2xvY2FsX2ZpbGVfX2xpc3RfZGlyZWN0b3J5VGFjdGlvbixcbiAgXCIvbG9jYWwtZmlsZS9waWNrLWRpcmVjdG9yeS5hY3Rpb24udHNcIjogbW9kdWxlc19fbG9jYWxfZmlsZV9fcGlja19kaXJlY3RvcnlUYWN0aW9uLFxuICBcIi9sb2NhbC1maWxlL3JlYWQtYmluYXJ5LmFjdGlvbi50c1wiOiBtb2R1bGVzX19sb2NhbF9maWxlX19yZWFkX2JpbmFyeVRhY3Rpb24sXG4gIFwiL2xvY2FsLWZpbGUvcmVhZC1maWxlLmFjdGlvbi50c1wiOiBtb2R1bGVzX19sb2NhbF9maWxlX19yZWFkX2ZpbGVUYWN0aW9uLFxuICBcIi9sb2NhbC1maWxlL3dyaXRlLWZpbGUuYWN0aW9uLnRzXCI6IG1vZHVsZXNfX2xvY2FsX2ZpbGVfX3dyaXRlX2ZpbGVUYWN0aW9uLFxuICBcIi9sYXVuY2hlci9yZXN0YXJ0LmFjdGlvbi50c1wiOiBtb2R1bGVzX19sYXVuY2hlcl9fcmVzdGFydFRhY3Rpb24sXG4gIFwiL2V4dGVuc2lvbi1iYWNrZ3JvdW5kL3J1bi5hY3Rpb24udHNcIjogbW9kdWxlc19fZXh0ZW5zaW9uX2JhY2tncm91bmRfX3J1blRhY3Rpb24sXG4gIFwiL2V4dGVuc2lvbi9icm93c2UuYWN0aW9uLnRzXCI6IG1vZHVsZXNfX2V4dGVuc2lvbl9fYnJvd3NlVGFjdGlvbixcbiAgXCIvZXh0ZW5zaW9uL2NyZWF0ZS5hY3Rpb24udHNcIjogbW9kdWxlc19fZXh0ZW5zaW9uX19jcmVhdGVUYWN0aW9uLFxuICBcIi9leHRlbnNpb24vb3Blbi1kaXJlY3RvcnkuYWN0aW9uLnRzXCI6IG1vZHVsZXNfX2V4dGVuc2lvbl9fb3Blbl9kaXJlY3RvcnlUYWN0aW9uLFxuICBcIi9leHRlbnNpb24vcmVmcmVzaC5hY3Rpb24udHNcIjogbW9kdWxlc19fZXh0ZW5zaW9uX19yZWZyZXNoVGFjdGlvbixcbiAgXCIvZXh0ZW5zaW9uL3NldC1iYWNrZ3JvdW5kLWVuYWJsZWQuYWN0aW9uLnRzXCI6IG1vZHVsZXNfX2V4dGVuc2lvbl9fc2V0X2JhY2tncm91bmRfZW5hYmxlZFRhY3Rpb24sXG4gIFwiL2V4dGVuc2lvbi9zZXQtZGlzYWJsZWQuYWN0aW9uLnRzXCI6IG1vZHVsZXNfX2V4dGVuc2lvbl9fc2V0X2Rpc2FibGVkVGFjdGlvbixcbiAgXCIvZGVza3RvcC1zZXR0aW5nL2dldC5hY3Rpb24udHNcIjogbW9kdWxlc19fZGVza3RvcF9zZXR0aW5nX19nZXRUYWN0aW9uLFxuICBcIi9kZXNrdG9wLXNldHRpbmcvc2V0LWxhdW5jaC1hdC1zdGFydHVwLmFjdGlvbi50c1wiOiBtb2R1bGVzX19kZXNrdG9wX3NldHRpbmdfX3NldF9sYXVuY2hfYXRfc3RhcnR1cFRhY3Rpb24sXG4gIFwiL2Rlc2t0b3Atc2V0dGluZy9zZXQtcnVuLWluLWJhY2tncm91bmQuYWN0aW9uLnRzXCI6IG1vZHVsZXNfX2Rlc2t0b3Bfc2V0dGluZ19fc2V0X3J1bl9pbl9iYWNrZ3JvdW5kVGFjdGlvbixcbiAgXCIvYm94L2hvc3QvY3JlYXRlLmFjdGlvbi50c1wiOiBtb2R1bGVzX19ib3hfX2hvc3RfX2NyZWF0ZVRhY3Rpb24sXG4gIFwiL2JveC9ob3N0L2RlbGV0ZS5hY3Rpb24udHNcIjogbW9kdWxlc19fYm94X19ob3N0X19kZWxldGVUYWN0aW9uLFxuICBcIi9ib3gvaG9zdC9kZXZpY2UuYWN0aW9uLnRzXCI6IG1vZHVsZXNfX2JveF9faG9zdF9fZGV2aWNlVGFjdGlvbixcbiAgXCIvYm94L2hvc3QvcmVhZC1sb2NhbC5hY3Rpb24udHNcIjogbW9kdWxlc19fYm94X19ob3N0X19yZWFkX2xvY2FsVGFjdGlvbixcbiAgXCIvYm94L2hvc3Qvc3RhdHVzLmFjdGlvbi50c1wiOiBtb2R1bGVzX19ib3hfX2hvc3RfX3N0YXR1c1RhY3Rpb24sXG4gIFwiL2JveC9ob3N0L3dvcmtzcGFjZS9lcnJvcnMuYWN0aW9uLnRzXCI6IG1vZHVsZXNfX2JveF9faG9zdF9fd29ya3NwYWNlX19lcnJvcnNUYWN0aW9uLFxuICBcIi9ib3gvaG9zdC93b3Jrc3BhY2UvbGlzdC5hY3Rpb24udHNcIjogbW9kdWxlc19fYm94X19ob3N0X193b3Jrc3BhY2VfX2xpc3RUYWN0aW9uLFxuICBcIi9ib3gvaG9zdC90cmlnZ2Vycy9yZWFkLmFjdGlvbi50c1wiOiBtb2R1bGVzX19ib3hfX2hvc3RfX3RyaWdnZXJzX19yZWFkVGFjdGlvbixcbiAgXCIvYm94L2hvc3QvdHJpZ2dlcnMvc3RhdHVzLmFjdGlvbi50c1wiOiBtb2R1bGVzX19ib3hfX2hvc3RfX3RyaWdnZXJzX19zdGF0dXNUYWN0aW9uLFxuICBcIi9ib3gvaG9zdC90cmlnZ2Vycy93cml0ZS5hY3Rpb24udHNcIjogbW9kdWxlc19fYm94X19ob3N0X190cmlnZ2Vyc19fd3JpdGVUYWN0aW9uLFxuICBcIi9ib3gvaG9zdC9za2lsbHMvbGlzdC5hY3Rpb24udHNcIjogbW9kdWxlc19fYm94X19ob3N0X19za2lsbHNfX2xpc3RUYWN0aW9uLFxuICBcIi9ib3gvaG9zdC9zaWduYWwvZGVsaXZlci5hY3Rpb24udHNcIjogbW9kdWxlc19fYm94X19ob3N0X19zaWduYWxfX2RlbGl2ZXJUYWN0aW9uLFxuICBcIi9ib3gvaG9zdC9zaWduYWwvcHVsbC5hY3Rpb24udHNcIjogbW9kdWxlc19fYm94X19ob3N0X19zaWduYWxfX3B1bGxUYWN0aW9uLFxuICBcIi9ib3gvaG9zdC9zaWduYWwvcHVzaC5hY3Rpb24udHNcIjogbW9kdWxlc19fYm94X19ob3N0X19zaWduYWxfX3B1c2hUYWN0aW9uLFxuICBcIi9ib3gvaG9zdC9zaWduYWwvdGFrZS5hY3Rpb24udHNcIjogbW9kdWxlc19fYm94X19ob3N0X19zaWduYWxfX3Rha2VUYWN0aW9uLFxuICBcIi9ib3gvaG9zdC9zZXR0aW5ncy9yZWFkLmFjdGlvbi50c1wiOiBtb2R1bGVzX19ib3hfX2hvc3RfX3NldHRpbmdzX19yZWFkVGFjdGlvbixcbiAgXCIvYm94L2hvc3Qvc2V0dGluZ3Mvd3JpdGUuYWN0aW9uLnRzXCI6IG1vZHVsZXNfX2JveF9faG9zdF9fc2V0dGluZ3NfX3dyaXRlVGFjdGlvbixcbiAgXCIvYm94L2hvc3Qvc2Vzc2lvbnMvYWNrLmFjdGlvbi50c1wiOiBtb2R1bGVzX19ib3hfX2hvc3RfX3Nlc3Npb25zX19hY2tUYWN0aW9uLFxuICBcIi9ib3gvaG9zdC9zZXNzaW9ucy9saXN0LmFjdGlvbi50c1wiOiBtb2R1bGVzX19ib3hfX2hvc3RfX3Nlc3Npb25zX19saXN0VGFjdGlvbixcbiAgXCIvYm94L2hvc3Qvc2Vzc2lvbnMvbWVzc2FnZXMuYWN0aW9uLnRzXCI6IG1vZHVsZXNfX2JveF9faG9zdF9fc2Vzc2lvbnNfX21lc3NhZ2VzVGFjdGlvbixcbiAgXCIvYm94L2hvc3Qvc2Vzc2lvbnMvcmVjb3Jkcy5hY3Rpb24udHNcIjogbW9kdWxlc19fYm94X19ob3N0X19zZXNzaW9uc19fcmVjb3Jkc1RhY3Rpb24sXG4gIFwiL2JveC9ob3N0L3J1bnRpbWUtY29uZmlnL3JlYWQuYWN0aW9uLnRzXCI6IG1vZHVsZXNfX2JveF9faG9zdF9fcnVudGltZV9jb25maWdfX3JlYWRUYWN0aW9uLFxuICBcIi9ib3gvaG9zdC9ydW50aW1lLWNvbmZpZy93cml0ZS5hY3Rpb24udHNcIjogbW9kdWxlc19fYm94X19ob3N0X19ydW50aW1lX2NvbmZpZ19fd3JpdGVUYWN0aW9uLFxuICBcIi9ib3gvaG9zdC9wbHVnaW5zL3JlYWQuYWN0aW9uLnRzXCI6IG1vZHVsZXNfX2JveF9faG9zdF9fcGx1Z2luc19fcmVhZFRhY3Rpb24sXG4gIFwiL2JveC9ob3N0L3BsdWdpbnMvd3JpdGUuYWN0aW9uLnRzXCI6IG1vZHVsZXNfX2JveF9faG9zdF9fcGx1Z2luc19fd3JpdGVUYWN0aW9uLFxuICBcIi9ib3gvaG9zdC9tb2RlbC1jb25maWcvZGlzY292ZXIuYWN0aW9uLnRzXCI6IG1vZHVsZXNfX2JveF9faG9zdF9fbW9kZWxfY29uZmlnX19kaXNjb3ZlclRhY3Rpb24sXG4gIFwiL2JveC9ob3N0L21vZGVsLWNvbmZpZy9yZWFkLmFjdGlvbi50c1wiOiBtb2R1bGVzX19ib3hfX2hvc3RfX21vZGVsX2NvbmZpZ19fcmVhZFRhY3Rpb24sXG4gIFwiL2JveC9ob3N0L21vZGVsLWNvbmZpZy93cml0ZS5hY3Rpb24udHNcIjogbW9kdWxlc19fYm94X19ob3N0X19tb2RlbF9jb25maWdfX3dyaXRlVGFjdGlvbixcbiAgXCIvYm94L2hvc3QvbWVtZXMvcmVhZC1pbWFnZS5hY3Rpb24udHNcIjogbW9kdWxlc19fYm94X19ob3N0X19tZW1lc19fcmVhZF9pbWFnZVRhY3Rpb24sXG4gIFwiL2JveC9ob3N0L21lbWVzL3JlYWQuYWN0aW9uLnRzXCI6IG1vZHVsZXNfX2JveF9faG9zdF9fbWVtZXNfX3JlYWRUYWN0aW9uLFxuICBcIi9ib3gvaG9zdC9tZW1lcy91cGxvYWQuYWN0aW9uLnRzXCI6IG1vZHVsZXNfX2JveF9faG9zdF9fbWVtZXNfX3VwbG9hZFRhY3Rpb24sXG4gIFwiL2JveC9ob3N0L21lbWVzL3dyaXRlLmFjdGlvbi50c1wiOiBtb2R1bGVzX19ib3hfX2hvc3RfX21lbWVzX193cml0ZVRhY3Rpb24sXG4gIFwiL2JveC9ob3N0L2V2ZW50cy9wdWxsLmFjdGlvbi50c1wiOiBtb2R1bGVzX19ib3hfX2hvc3RfX2V2ZW50c19fcHVsbFRhY3Rpb24sXG4gIFwiL2JveC9ob3N0L2Nvbm5lY3RvcnMvcmVhZC5hY3Rpb24udHNcIjogbW9kdWxlc19fYm94X19ob3N0X19jb25uZWN0b3JzX19yZWFkVGFjdGlvbixcbiAgXCIvYm94L2hvc3QvY29ubmVjdG9ycy9zdGF0dXMuYWN0aW9uLnRzXCI6IG1vZHVsZXNfX2JveF9faG9zdF9fY29ubmVjdG9yc19fc3RhdHVzVGFjdGlvbixcbiAgXCIvYm94L2hvc3QvY29ubmVjdG9ycy93cml0ZS5hY3Rpb24udHNcIjogbW9kdWxlc19fYm94X19ob3N0X19jb25uZWN0b3JzX193cml0ZVRhY3Rpb24sXG4gIFwiL2JveC9ob3N0L2Nvbm5lY3RvcnMvd2VjaGF0L3FyY29kZS5hY3Rpb24udHNcIjogbW9kdWxlc19fYm94X19ob3N0X19jb25uZWN0b3JzX193ZWNoYXRfX3FyY29kZVRhY3Rpb24sXG4gIFwiL2JveC9ob3N0L2NoYXQvYWJvcnQuYWN0aW9uLnRzXCI6IG1vZHVsZXNfX2JveF9faG9zdF9fY2hhdF9fYWJvcnRUYWN0aW9uLFxuICBcIi9ib3gvaG9zdC9jaGF0L2Fuc3dlci1xdWVzdGlvbi5hY3Rpb24udHNcIjogbW9kdWxlc19fYm94X19ob3N0X19jaGF0X19hbnN3ZXJfcXVlc3Rpb25UYWN0aW9uLFxuICBcIi9ib3gvaG9zdC9jaGF0L2hpc3RvcnkuYWN0aW9uLnRzXCI6IG1vZHVsZXNfX2JveF9faG9zdF9fY2hhdF9faGlzdG9yeVRhY3Rpb24sXG4gIFwiL2JveC9ob3N0L2NoYXQvcXVldWUuYWN0aW9uLnRzXCI6IG1vZHVsZXNfX2JveF9faG9zdF9fY2hhdF9fcXVldWVUYWN0aW9uLFxuICBcIi9ib3gvaG9zdC9jaGF0L3NlbmQuYWN0aW9uLnRzXCI6IG1vZHVsZXNfX2JveF9faG9zdF9fY2hhdF9fc2VuZFRhY3Rpb24sXG4gIFwiL2JveC9ob3N0L2NoYXQvc2xhc2gtbGlzdC5hY3Rpb24udHNcIjogbW9kdWxlc19fYm94X19ob3N0X19jaGF0X19zbGFzaF9saXN0VGFjdGlvbixcbiAgXCIvYm94L2hvc3QvYXR0YWNobWVudHMvZmV0Y2gtcmVtb3RlLmFjdGlvbi50c1wiOiBtb2R1bGVzX19ib3hfX2hvc3RfX2F0dGFjaG1lbnRzX19mZXRjaF9yZW1vdGVUYWN0aW9uLFxuICBcIi9ib3gvaG9zdC9hdHRhY2htZW50cy9yZWFkLWltYWdlLmFjdGlvbi50c1wiOiBtb2R1bGVzX19ib3hfX2hvc3RfX2F0dGFjaG1lbnRzX19yZWFkX2ltYWdlVGFjdGlvbixcbiAgXCIvYmFja2dyb3VuZC13b3JrL3JlcG9ydC1hY3RpdmUuYWN0aW9uLnRzXCI6IG1vZHVsZXNfX2JhY2tncm91bmRfd29ya19fcmVwb3J0X2FjdGl2ZVRhY3Rpb24sXG4gIFwiL2FpLWhhcm5lc3MvcmVzcG9uZC5hY3Rpb24udHNcIjogbW9kdWxlc19fYWlfaGFybmVzc19fcmVzcG9uZFRhY3Rpb24sXG4gIFwiL2FpLWhhcm5lc3Mvd2F0Y2guc3RyZWFtLnRzXCI6IG1vZHVsZXNfX2FpX2hhcm5lc3NfX3dhdGNoVHN0cmVhbSxcbn07XG4iLCIvLyByYXctc2NoZW1hXG5cbmNvbnN0IHJhd1BhdGhzID0gbmV3IFNldDxzdHJpbmc+KFtcbiAgXCIvKlwiLFxuICBcIi9leHRlbnNpb25zLypcIixcbiAgXCIvYm94L2hvc3QvYXR0YWNobWVudHMvKlwiLFxuXSk7XG5cbmNvbnN0IHJvdXRlczogUmVjb3JkPHN0cmluZywgeyB0eXBlOiBcInJhd1wiOyBtb2R1bGU6ICgpID0+IFByb21pc2U8YW55PiB9PiA9IHtcbiAgXCIvKlwiOiB7IHR5cGU6IFwicmF3XCIsIG1vZHVsZTogKCkgPT4gaW1wb3J0KFwiLi4vYXBwL21vZHVsZXMvWy4uLl0ucmF3LnRzXCIpIH0sXG4gIFwiL2V4dGVuc2lvbnMvKlwiOiB7IHR5cGU6IFwicmF3XCIsIG1vZHVsZTogKCkgPT4gaW1wb3J0KFwiLi4vYXBwL21vZHVsZXMvZXh0ZW5zaW9ucy9bLi4uXS5yYXcudHNcIikgfSxcbiAgXCIvYm94L2hvc3QvYXR0YWNobWVudHMvKlwiOiB7IHR5cGU6IFwicmF3XCIsIG1vZHVsZTogKCkgPT4gaW1wb3J0KFwiLi4vYXBwL21vZHVsZXMvYm94L2hvc3QvYXR0YWNobWVudHMvWy4uLl0ucmF3LnRzXCIpIH0sXG59O1xuXG5leHBvcnQgZGVmYXVsdCB7IHJhd1BhdGhzLCByb3V0ZXMgfTtcbiIsIi8vIGhhbmRsZXItc2NoZW1hXG5cbmV4cG9ydCBkZWZhdWx0IHtcbiAgbG9hZEhhbmRsZXJzOih3b3JsZDogYW55KSA9PiAoW1xuICBdKSxcbn0iLCIvLyBpbmRleFxuLy8vIDxyZWZlcmVuY2UgcGF0aD1cIi4vZ2xvYmFsLmQudHNcIiAvPlxuaW1wb3J0IHR5cGUgeyBNaWxraW9NZXRhLCBNaWxraW9Db250ZXh0LCBNaWxraW9QdWJsaWNGYWlsdXJlLCBNaWxraW9FdmVudHMgfSBmcm9tIFwiLi9kZWNsYXJlcy50c1wiO1xuaW1wb3J0IHJvdXRlU2NoZW1hIGZyb20gXCIuL3JvdXRlLXNjaGVtYS50c1wiO1xuaW1wb3J0IHJhd1NjaGVtYSBmcm9tIFwiLi9yYXctc2NoZW1hLnRzXCI7XG5pbXBvcnQgaGFuZGxlclNjaGVtYSBmcm9tIFwiLi9oYW5kbGVyLXNjaGVtYS50c1wiO1xuXG5cbmV4cG9ydCBjb25zdCBnZW5lcmF0ZWQgPSB7XG4gIG1ldGE6IHVuZGVmaW5lZCBhcyB1bmtub3duIGFzIE1pbGtpb01ldGEsXG4gIGNvbnRleHQ6IHVuZGVmaW5lZCBhcyB1bmtub3duIGFzIE1pbGtpb0NvbnRleHQsXG4gIGZhaWx1cmU6IHVuZGVmaW5lZCBhcyB1bmtub3duIGFzIE1pbGtpb1B1YmxpY0ZhaWx1cmUsXG4gIGV2ZW50czogdW5kZWZpbmVkIGFzIHVua25vd24gYXMgTWlsa2lvRXZlbnRzLFxuICByb3V0ZVNjaGVtYSxcbiAgcmF3U2NoZW1hLFxuICBoYW5kbGVyU2NoZW1hLFxufTtcbiIsImltcG9ydCB7IHRpbWluZ1NhZmVFcXVhbCB9IGZyb20gJ25vZGU6Y3J5cHRvJztcclxuaW1wb3J0IHsgRWZmZWN0LCBmYWlsLCB0eXBlIE1pbGtpb1dvcmxkIH0gZnJvbSAnbWlsa2lvJztcclxuaW1wb3J0IHR5cGUgeyBnZW5lcmF0ZWQgfSBmcm9tICcuLi8uLi8uLi8ubWlsa2lvL2luZGV4LnRzJztcclxuXHJcbi8qKiDnq6/ngrnot6/lvoTvvIhhY3Rpb24gLyBzdHJlYW3vvInlp4vnu4jopoHmsYIgdG9rZW7vvJvlroPku6zlhajpg6jluKbov5nkupvlkI7nvIDvvIjlkKvlvanom4vliKvlkI3vvIkgKi9cclxuZnVuY3Rpb24gaXNNaWxraW9FbmRwb2ludFBhdGgocGF0aDogc3RyaW5nKTogYm9vbGVhbiB7XHJcbiAgcmV0dXJuIHBhdGguZW5kc1dpdGgoJy5hY3Rpb24udHMnKSB8fCBwYXRoLmVuZHNXaXRoKCcuc3RyZWFtLnRzJykgfHwgcGF0aC5lbmRzV2l0aCgnLnBocCcpIHx8IHBhdGguZW5kc1dpdGgoJy5hc3B4Jyk7XHJcbn1cclxuXHJcbi8qKlxyXG4gKiDlhY0gdG9rZW4g5YmN57yA5Y+q5a+55pys5py6IEhvc3Qg5byA5pS+77yabWlsa2lvIOeahCBIVFRQIHNlcnZlciDnm5HlkKzlhajpg6jnvZHljaHvvIxcclxuICog5bGA5Z+f572R6K+35rGC55qEIEhvc3Qg5piv5pys5py6IElQIOaIluacuuWZqOWQje+8jOS4jeiDveWSjOacrOacuumhtemdouS6q+WPl+WQjOagt+eahOaUvuihjOOAglxyXG4gKi9cclxuZnVuY3Rpb24gaXNMb2NhbEVsZWN0cm9uSG9zdChob3N0SGVhZGVyOiBzdHJpbmcgfCBudWxsKTogYm9vbGVhbiB7XHJcbiAgaWYgKGhvc3RIZWFkZXIgPT09IG51bGwpIHJldHVybiBmYWxzZTtcclxuICBjb25zdCBob3N0ID0gaG9zdEhlYWRlci50cmltKCkudG9Mb3dlckNhc2UoKTtcclxuICByZXR1cm4gaG9zdCA9PT0gYGxvY2FsaG9zdDoke2dsb2JhbFRoaXMuZWxlY3Ryb25Qb3J0fWAgfHwgaG9zdCA9PT0gYDEyNy4wLjAuMToke2dsb2JhbFRoaXMuZWxlY3Ryb25Qb3J0fWAgfHwgaG9zdCA9PT0gYFs6OjFdOiR7Z2xvYmFsVGhpcy5lbGVjdHJvblBvcnR9YDtcclxufVxyXG5cclxuLyoqXHJcbiAqIEVsZWN0cm9uIOmAmuS/oeS7pOeJjOagoemqjFxyXG4gKiBFbGVjdHJvbiDkuLvov5vnqIvlkK/liqjml7bnlJ/miJDpmo/mnLogdG9rZW7vvIzpgJrov4cgVVJMIOWPguaVsOS8oOmAkue7mea4suafk+i/m+eoi+OAglxyXG4gKiDmuLLmn5Pov5vnqIvvvIhlbWJlZCBXb3JrZXLvvInmr4/mrKHor7fmsYLlv4XpobvmkLrluKYgWC1FbGVjdHJvbi1Ub2tlbiDlpLTpg6jvvIxcclxuICog5aaC5p6c5LiN5Yy56YWN5YiZ5ouS57ud6K6/6Zeu77yM6Ziy5q2i5YW25LuW572R6aG15ZeF5o6i5Yiw5pys5Zyw56uv5Y+j5ZCO55u05o6l6LCD55SoIEVsZWN0cm9uIOerr+eCueOAglxyXG4gKi9cclxuZXhwb3J0IGNvbnN0IGxvYWRFbGVjdHJvblRva2VuID0gYXN5bmMgKHdvcmxkOiBNaWxraW9Xb3JsZDx0eXBlb2YgZ2VuZXJhdGVkPikgPT4ge1xyXG4gIHdvcmxkLm9uKCdtaWxraW86aHR0cFJlcXVlc3QnLCBmdW5jdGlvbiogKGV2ZW50KSB7XHJcbiAgICBjb25zdCB0b2tlbiA9IGV2ZW50Lmh0dHAucmVxdWVzdC5oZWFkZXJzLmdldCgnWC1FbGVjdHJvbi1Ub2tlbicpO1xyXG4gICAgLy8gdGltaW5nU2FmZUVxdWFsIOimgeaxguS4pOS+p+Wtl+iKgumVv+W6puS4gOiHtO+8jOWQpuWImeaKmyBFUlJfQ1JZUFRPX1RJTUlOR19TQUZFX0VRVUFMX0xFTkdUSO+8m1xyXG4gICAgLy8g5YWI55So5a2X6IqC6ZW/5bqm55+t6Lev77yM5pyq6YCa6L+H5Y2z5oyJ5pmu6YCa6Ym05p2D5aSx6LSl5aSE55CGXHJcbiAgICBpZiAodG9rZW4gIT09IG51bGwgJiYgQnVmZmVyLmJ5dGVMZW5ndGgodG9rZW4pID09PSBCdWZmZXIuYnl0ZUxlbmd0aChnbG9iYWxUaGlzLmVsZWN0cm9uVG9rZW4pICYmIHRpbWluZ1NhZmVFcXVhbChCdWZmZXIuZnJvbSh0b2tlbiksIEJ1ZmZlci5mcm9tKGdsb2JhbFRoaXMuZWxlY3Ryb25Ub2tlbikpKSByZXR1cm47XHJcblxyXG4gICAgLy8g5omp5bGVIGlmcmFtZSDnmoTmlofmoaPkuI7pnZnmgIHotYTmupDor7fmsYLnlLHmtY/op4jlmajnm7TmjqXlj5Hlh7rvvIzluKbkuI3kuIroh6rlrprkuYnor7fmsYLlpLTvvJtcclxuICAgIC8vIOi/memHjOWPquaUvuihjOivpeWJjee8gOeahOWPquivuyBHRVQvSEVBRO+8jOWFtuS9meerr+eCueS7jeW/hemhu+aQuuW4puacieaViCB0b2tlbuOAglxyXG4gICAgY29uc3QgbWV0aG9kID0gZXZlbnQuaHR0cC5yZXF1ZXN0Lm1ldGhvZC50b1VwcGVyQ2FzZSgpO1xyXG4gICAgY29uc3QgcGF0aFN0cmluZyA9IFN0cmluZyhldmVudC5odHRwLnBhdGguc3RyaW5nKTtcclxuICAgIGlmICgobWV0aG9kID09PSAnR0VUJyB8fCBtZXRob2QgPT09ICdIRUFEJykgJiYgaXNMb2NhbEVsZWN0cm9uSG9zdChldmVudC5odHRwLnJlcXVlc3QuaGVhZGVycy5nZXQoJ0hvc3QnKSkpIHtcclxuICAgICAgaWYgKHBhdGhTdHJpbmcuc3RhcnRzV2l0aCgnL2V4dGVuc2lvbnMvJykpIHJldHVybjtcclxuICAgICAgLy8g5YaF572u6aG16Z2i5LiO6Z2Z5oCB6LWE5rqQ55Sx5rWP6KeI5Zmo55u05o6l5Y+R6LW3IEdFVC9IRUFE77yM5bim5LiN5LiK6Ieq5a6a5LmJ5aS077ybXHJcbiAgICAgIC8vIOmZpOerr+eCuei3r+W+hOWkluWFqOmDqOaUvuihjO+8iOerr+eCueS7jeW/hemhu+W4piB0b2tlbu+8ieOAglxyXG4gICAgICBpZiAoIWlzTWlsa2lvRW5kcG9pbnRQYXRoKHBhdGhTdHJpbmcpKSByZXR1cm47XHJcbiAgICB9XHJcblxyXG4gICAgLy8g6Zeo56aB6ZKp5a2Q5aSx6LSl5b+F6aG75Lit5pat6K+35rGC77yb6L+Z5LiqIHBheWxvYWQg5rKh5pyJIGNvbnRleHTvvIzlj6rog73nlKggZmFpbCgpIOmAoOWksei0peWvueixoeWGjei/m+Wksei0pemAmumBk1xyXG4gICAgcmV0dXJuIHlpZWxkKiBFZmZlY3QuZmFpbChmYWlsKCdSRVFVRVNUX1RJTUVPVVQnLCB7IG1lc3NhZ2U6ICfplJ/mlqTmi7cnLCB0aW1lb3V0OiAtMSB9KSk7XHJcbiAgfSk7XHJcbn07XHJcbiIsIi8qKlxuICog54mI5pys5qCh6aqM5Y+q5Y+R55Sf5ZyoIGVtYmVkIOeahCBhaS1oYXJuZXNzIOaooeWdl++8muWug+aKiuivt+axguS/oeWwgemHjOeahCB2ZXJzaW9uIOS4juWGheW1jCBTS0lMTCDmlofmoaPnmoRcbiAqIOeJiOacrOavlOi+g++8jOS9juS6juaXtuWbniBTS0lMTF9PVVREQVRFRO+8iFBJTkcg5LiOIFNLSUxMX1JFQUQg6LGB5YWN77yJ44CCRWxlY3Ryb24g5Y+q6YCP5LygIHZlcnNpb27jgIJcbiAqL1xuXG4vKipcbiAqIOWNleadoeivt+axguS7juWFpemYn+WIsCBlbWJlZCDlm57kvKDnu5PmnpznmoTml7bpmZDjgILotoXov4fljbPlm54gVElNRU9VVCDlk43lupTlubblh7rpmJ/vvJtcbiAqIOiwg+eUqOaWueemu+W8gOWvvOiHtOeahOivt+axguWkseaViOeUsemAmumBk+WFs+mXrea4heeQhu+8jOS4jeS8muaLluWIsOi2heaXtuOAglxuICovXG5leHBvcnQgY29uc3QgQUlfSEFSTkVTU19SRVFVRVNUX1RJTUVPVVRfTVMgPSA2MF8wMDA7XG5cbi8qKlxuICog6ZmE5Lu25LiK5Lyg55qE5pe26ZmQ44CCXG4gKlxuICog5paH5Lu25oyJ54mH6K+75Y+W44CB6YCQ54mH5YaZIENPU++8jOWkp+aWh+S7tu+8iOWHoOeZviBNQiDotbfvvInlnKjmma7pgJrkuIrooYzluKblrr3kuIvov5zotoUgNjAg56eS77ybXG4gKiDlj6rlr7nov5nkuIDnsbvliqjkvZzmlL7lrr3vvIzlhbblroPor7fmsYLku43nlKjnn63otoXml7bvvIzpgb/lhY3kuIDkuKrmhaLmk43kvZzmiormiYDmnInosIPnlKjnmoTlpLHotKXmhJ/nn6Xmi5bmhaLjgIJcbiAqL1xuZXhwb3J0IGNvbnN0IEFJX0hBUk5FU1NfVVBMT0FEX1RJTUVPVVRfTVMgPSAzMCAqIDYwICogMTAwMDtcblxuZXhwb3J0IGNvbnN0IEFJX0hBUk5FU1NfUElQRV9OQU1FX1BSRUZJWCA9ICdyYWJiaXgtYWktaGFybmVzcyc7XG5cbi8qKlxuICog5Yqo5L2c5ZCN77yI6K+35rGC55qEIHR5cGXvvInkuIDlvovkvb/nlKjlpKflhpnlrZfmr40gKyDkuIvliJLnur/jgIJcbiAqIFBJTkcg55SxIEVsZWN0cm9uIOS4u+i/m+eoi+ebtOaOpeW6lOetlO+8jOeUqOS6juWcqCBlbWJlZCDmnKrlsLHnu6rml7bpqozor4HpgJrpgZPjgIJcbiAqIFNLSUxMX1JFQUQg6L+U5Zue5a6i5oi356uv5YaF5bWM55qEIFNLSUxMIOaWh+aho++8jOS+myBpbml0IC8gdXBkYXRlIOWRveS7pOWGmeWFpeacrOWcsOOAglxuICovXG5leHBvcnQgY29uc3QgQUlfSEFSTkVTU19UWVBFX1BJTkcgPSAnUElORyc7XG5cbmV4cG9ydCBjb25zdCBBSV9IQVJORVNTX1RZUEVfU0tJTExfUkVBRCA9ICdTS0lMTF9SRUFEJztcblxuLyoqIOWUr+S4gOaMiea0u+WKqOS9nOWMuuWIhui2heaXtueahOWKqOS9nO+8mumZhOS7tuS4iuS8oOmcgOimgeaVtOauteS8oOi+k+aXtumXtCAqL1xuZXhwb3J0IGNvbnN0IEFJX0hBUk5FU1NfVFlQRV9BVFRBQ0hNRU5UX1VQTE9BRCA9ICdBVFRBQ0hNRU5UX1VQTE9BRCc7XG5cclxuIiwiaW1wb3J0IG5ldCBmcm9tICdub2RlOm5ldCc7XG5pbXBvcnQgeyBjcmVhdGVIYXNoLCByYW5kb21VVUlEIH0gZnJvbSAnbm9kZTpjcnlwdG8nO1xuaW1wb3J0IHR5cGUgeyBNaWxraW9Xb3JsZCB9IGZyb20gJ21pbGtpbyc7XG5pbXBvcnQgdHlwZSB7IGdlbmVyYXRlZCB9IGZyb20gJy4uLy4uLy4uLy5taWxraW8vaW5kZXgudHMnO1xuaW1wb3J0IHsgQUlfSEFSTkVTU19QSVBFX05BTUVfUFJFRklYLCBBSV9IQVJORVNTX1JFUVVFU1RfVElNRU9VVF9NUywgQUlfSEFSTkVTU19UWVBFX0FUVEFDSE1FTlRfVVBMT0FELCBBSV9IQVJORVNTX1RZUEVfUElORywgQUlfSEFSTkVTU19VUExPQURfVElNRU9VVF9NUyB9IGZyb20gJy4uLy4uL21vZHVsZXMvYWktaGFybmVzcy8kZGF0YS9wcm90b2NvbC5kYXRhLnRzJztcbmltcG9ydCB7IHVzZUFpSGFybmVzc1N0YXRlLCB0eXBlIEFpSGFybmVzc0NoYW5uZWwgfSBmcm9tICcuLi8uLi9tb2R1bGVzL2FpLWhhcm5lc3MvJHN0YXRlcy9xdWV1ZS5zdGF0ZS50cyc7XG5pbXBvcnQgdHlwZSB7IEhhcm5lc3NFcnJvckNvZGUsIEhhcm5lc3NGYWlsdXJlUmVzcG9uc2UsIEhhcm5lc3NTdWNjZXNzUmVzcG9uc2UgfSBmcm9tICcuLi8uLi9tb2R1bGVzL2FpLWhhcm5lc3MvJHR5cGVzL2FpLWhhcm5lc3MudHlwZXMudHMnO1xuXG4vKipcbiAqIEFJIGhhcm5lc3Mg6YCa6YGT55qE5Li76L+b56iL5L6n5a6e546w77yaXG4gKiAtIOW4uOmpu+WRveWQjeeuoemBk++8jOS+m+WQjue7rSAtLWFpLWhhcm5lc3Mg6LCD55So5oqK6K+35rGC6L2s5Y+R6L+b5p2l77ybXG4gKiAtIOacrOasoei/m+eoi+iHqui6q+W4piAtLWFpLWhhcm5lc3Mg5pe277yM5YWl5Y+j5bey6K+75Yiw55qEIHN0ZGluIOihjOmAmui/hyBnbG9iYWxUaGlzIOahpeaOpei/m+adpe+8m1xuICogLSDor7fmsYLnu5/kuIDlhaXpmJ/vvIznlLEgZW1iZWQg6K6i6ZiFIC9haS1oYXJuZXNzL3dhdGNoLnN0cmVhbS50cyDlj5botbDvvIznu5Pmnpznu48gL2FpLWhhcm5lc3MvcmVzcG9uZCDlhpnlm57ljp/pgJrpgZPjgIJcbiAqXG4gKiDlk43lupTkv6HlsIHkuI4gbWlsa2lvIOS4gOiHtO+8muaIkOWKn+WPquW4piBkYXRh77yM5aSx6LSl5Y+q5bim5aSn5YaZIGNvZGUg5LiOIHJlamVjdO+8m1xuICogdHlwZSDkuI4gdmVyc2lvbiDljp/moLflm57mmL7or7fmsYLvvIxpZCDkuI4gdGltZXN0YW1wIOeUsSBFbGVjdHJvbiDnlJ/miJDjgIJcbiAqIFNLSUxMIOeJiOacrOagoemqjOeUsSBlbWJlZCDotJ/otKPvvIzkuLvov5vnqIvlj6rmioogdmVyc2lvbiDpgI/kvKDnu5kgZW1iZWTjgIJcbiAqL1xuZXhwb3J0IGNvbnN0IGxvYWRBaUhhcm5lc3MgPSBhc3luYyAoX3dvcmxkOiBNaWxraW9Xb3JsZDx0eXBlb2YgZ2VuZXJhdGVkPikgPT4ge1xuICBjb25zdCBzdGF0ZSA9IHVzZUFpSGFybmVzc1N0YXRlKCk7XG5cbiAgY29uc3QgcmVzcG9uZFN1Y2Nlc3MgPSAoY2hhbm5lbDogQWlIYXJuZXNzQ2hhbm5lbCwgdmVyc2lvbjogbnVtYmVyIHwgdW5kZWZpbmVkLCBpZDogc3RyaW5nLCB0eXBlOiBzdHJpbmcsIGRhdGE6IGFueSkgPT4ge1xuICAgIGNvbnN0IHJlc3BvbnNlOiBIYXJuZXNzU3VjY2Vzc1Jlc3BvbnNlID0ge1xuICAgICAgdmVyc2lvbixcbiAgICAgIGlkLFxuICAgICAgdHlwZSxcbiAgICAgIHN1Y2Nlc3M6IHRydWUsXG4gICAgICBkYXRhLFxuICAgICAgdGltZXN0YW1wOiBEYXRlLm5vdygpLFxuICAgIH07XG4gICAgY2hhbm5lbC53cml0ZShgJHtKU09OLnN0cmluZ2lmeShyZXNwb25zZSl9XFxuYCk7XG4gIH07XG5cbiAgY29uc3QgcmVzcG9uZEZhaWx1cmUgPSAoY2hhbm5lbDogQWlIYXJuZXNzQ2hhbm5lbCwgdmVyc2lvbjogbnVtYmVyIHwgdW5kZWZpbmVkLCBpZDogc3RyaW5nLCB0eXBlOiBzdHJpbmcsIGNvZGU6IEhhcm5lc3NFcnJvckNvZGUsIHJlamVjdD86IGFueSkgPT4ge1xuICAgIGNvbnN0IHJlc3BvbnNlOiBIYXJuZXNzRmFpbHVyZVJlc3BvbnNlID0ge1xuICAgICAgdmVyc2lvbixcbiAgICAgIGlkLFxuICAgICAgdHlwZSxcbiAgICAgIHN1Y2Nlc3M6IGZhbHNlLFxuICAgICAgY29kZSxcbiAgICAgIHJlamVjdCxcbiAgICAgIHRpbWVzdGFtcDogRGF0ZS5ub3coKSxcbiAgICB9O1xuICAgIGNoYW5uZWwud3JpdGUoYCR7SlNPTi5zdHJpbmdpZnkocmVzcG9uc2UpfVxcbmApO1xuICB9O1xuXG4gIGNvbnN0IGhhbmRsZUxpbmUgPSAobGluZTogc3RyaW5nLCBjaGFubmVsOiBBaUhhcm5lc3NDaGFubmVsKSA9PiB7XG4gICAgLy8gaWQg5LiO5pe26Ze05oiz5LiA5b6L55SxIEVsZWN0cm9uIOeUn+aIkO+8jOiwg+eUqOaWueS8oOWFpeeahOWQjOWQjeWtl+auteiiq+W/veeVpVxuICAgIGNvbnN0IGlkID0gcmFuZG9tVVVJRCgpO1xuXG4gICAgbGV0IHBhcnNlZDogYW55O1xuICAgIHRyeSB7XG4gICAgICBwYXJzZWQgPSBKU09OLnBhcnNlKGxpbmUpO1xuICAgIH0gY2F0Y2gge1xuICAgICAgLy8g6L+eIHR5cGUg5LiOIHZlcnNpb24g6YO95peg5rOV6Kej5p6Q5pe25rKh5pyJ5Y+v5Zue5pi+55qE5YaF5a65XG4gICAgICByZXNwb25kRmFpbHVyZShjaGFubmVsLCB1bmRlZmluZWQsIGlkLCAnJywgJ0JBRF9SRVFVRVNUJywgeyBtZXNzYWdlOiAnTGluZSBpcyBub3QgdmFsaWQgSlNPTicgfSk7XG4gICAgICByZXR1cm47XG4gICAgfVxuXG4gICAgY29uc3QgdmVyc2lvbiA9IHR5cGVvZiBwYXJzZWQ/LnZlcnNpb24gPT09ICdudW1iZXInID8gcGFyc2VkLnZlcnNpb24gOiB1bmRlZmluZWQ7XG5cbiAgICBpZiAodHlwZW9mIHBhcnNlZCAhPT0gJ29iamVjdCcgfHwgcGFyc2VkID09PSBudWxsIHx8IHR5cGVvZiBwYXJzZWQudHlwZSAhPT0gJ3N0cmluZycgfHwgcGFyc2VkLnR5cGUubGVuZ3RoID09PSAwKSB7XG4gICAgICByZXNwb25kRmFpbHVyZShjaGFubmVsLCB2ZXJzaW9uLCBpZCwgJycsICdCQURfUkVRVUVTVCcsIHsgbWVzc2FnZTogJ0VudmVsb3BlIHJlcXVpcmVzIGEgbm9uLWVtcHR5IHN0cmluZyB0eXBlJyB9KTtcbiAgICAgIHJldHVybjtcbiAgICB9XG5cbiAgICAvLyBQSU5HIOeUseS4u+i/m+eoi+ebtOaOpeW6lOetlO+8mmVtYmVkIOacquWwsee7quaXtuS5n+iDvemqjOivgemAmumBk+aYr+WQpuaJk+mAmlxuICAgIGlmIChwYXJzZWQudHlwZSA9PT0gQUlfSEFSTkVTU19UWVBFX1BJTkcpIHtcbiAgICAgIHJlc3BvbmRTdWNjZXNzKGNoYW5uZWwsIHZlcnNpb24sIGlkLCBwYXJzZWQudHlwZSwgeyBwb25nOiB0cnVlIH0pO1xuICAgICAgcmV0dXJuO1xuICAgIH1cblxuICAgIGNvbnN0IHJlcXVlc3QgPSB7XG4gICAgICBpZCxcbiAgICAgIHZlcnNpb24sXG4gICAgICB0eXBlOiBwYXJzZWQudHlwZSxcbiAgICAgIHBheWxvYWQ6IHBhcnNlZC5wYXlsb2FkLFxuICAgICAgdGltZXN0YW1wOiBEYXRlLm5vdygpLFxuICAgIH07XG5cbiAgICBjb25zdCB0aW1lb3V0TXMgPSByZXF1ZXN0LnR5cGUgPT09IEFJX0hBUk5FU1NfVFlQRV9BVFRBQ0hNRU5UX1VQTE9BRCA/IEFJX0hBUk5FU1NfVVBMT0FEX1RJTUVPVVRfTVMgOiBBSV9IQVJORVNTX1JFUVVFU1RfVElNRU9VVF9NUztcbiAgICBjb25zdCB0aW1lciA9IHNldFRpbWVvdXQoKCkgPT4ge1xuICAgICAgY29uc3QgcmVjb3JkID0gc3RhdGUucmVxdWVzdHMuZ2V0KGlkKTtcbiAgICAgIGlmICghcmVjb3JkKSByZXR1cm47XG4gICAgICBzdGF0ZS5yZXF1ZXN0cy5kZWxldGUoaWQpO1xuICAgICAgcmVzcG9uZEZhaWx1cmUocmVjb3JkLmNoYW5uZWwsIHJlY29yZC5yZXF1ZXN0LnZlcnNpb24sIGlkLCByZWNvcmQucmVxdWVzdC50eXBlLCAnVElNRU9VVCcsIHsgbWVzc2FnZTogYE5vIHJlc3VsdCB3aXRoaW4gJHt0aW1lb3V0TXN9bXNgIH0pO1xuICAgICAgLy8g6LaF5pe25Y+q6K6p5pys5qyh6LCD55So5aSx6LSl77ya55WM6Z2i5L6n5Y2z5L2/55yf55qE5Y2h5L2P77yM5Lmf5LiN6K+l55Sx5LiA5qyhIEFJIOiwg+eUqOe7iOatouaVtOS4quWuouaIt+err++8jFxuICAgICAgLy8g55So5oi35Y+v5Lul57un57ut5L2/55So5bm26Ieq6KGM6YeN5ZCv77yM6YG/5YWN5LiA5Liq5oWi6K+35rGC5oqK5q2j5Zyo57yW6L6R55qE5YaF5a655LiA6LW35bim6LWwXG4gICAgfSwgdGltZW91dE1zKTtcblxuICAgIGNvbnN0IHJlY29yZCA9IHsgcmVxdWVzdCwgY2hhbm5lbCwgZGVsaXZlcmVkOiBmYWxzZSwgdGltZXIgfTtcbiAgICBzdGF0ZS5yZXF1ZXN0cy5zZXQoaWQsIHJlY29yZCk7XG5cbiAgICBpZiAoc3RhdGUuZGVsaXZlcikge1xuICAgICAgcmVjb3JkLmRlbGl2ZXJlZCA9IHRydWU7XG4gICAgICBzdGF0ZS5kZWxpdmVyKHJlcXVlc3QpO1xuICAgIH1cbiAgfTtcblxuICBjb25zdCB1c2VyRGF0YUhhc2ggPSBjcmVhdGVIYXNoKCdzaGExJykudXBkYXRlKGVsZWN0cm9uLmFwcC5nZXRQYXRoKCd1c2VyRGF0YScpKS5kaWdlc3QoJ2hleCcpLnNsaWNlKDAsIDE2KTtcbiAgY29uc3QgcGlwZU5hbWUgPSBgXFxcXFxcXFwuXFxcXHBpcGVcXFxcJHtBSV9IQVJORVNTX1BJUEVfTkFNRV9QUkVGSVh9LSR7dXNlckRhdGFIYXNofWA7XG5cbiAgY29uc3Qgc2VydmVyID0gbmV0LmNyZWF0ZVNlcnZlcigoc29ja2V0KSA9PiB7XG4gICAgc29ja2V0LnNldEVuY29kaW5nKCd1dGY4Jyk7XG4gICAgY29uc3QgY2hhbm5lbDogQWlIYXJuZXNzQ2hhbm5lbCA9IHtcbiAgICAgIHdyaXRlOiAobGluZSkgPT4ge1xuICAgICAgICBpZiAoc29ja2V0LmRlc3Ryb3llZCkgcmV0dXJuO1xuICAgICAgICB0cnkge1xuICAgICAgICAgIHNvY2tldC53cml0ZShsaW5lKTtcbiAgICAgICAgfSBjYXRjaCB7XG4gICAgICAgICAgLy8g5YaZ5aSx6LSl6K+05piO6L+e5o6l5bey57uP5LiN5Y+v55So77yM6K+35rGC55qE5riF55CG57uf5LiA5Lqk57uZ5LiL6Z2i55qEIGNsb3NlIOWkhOeQhlxuICAgICAgICB9XG4gICAgICB9LFxuICAgIH07XG4gICAgbGV0IGJ1ZmZlciA9ICcnO1xuICAgIHNvY2tldC5vbignZGF0YScsIChjaHVuazogc3RyaW5nKSA9PiB7XG4gICAgICBidWZmZXIgKz0gY2h1bms7XG4gICAgICBsZXQgaW5kZXggPSBidWZmZXIuaW5kZXhPZignXFxuJyk7XG4gICAgICB3aGlsZSAoaW5kZXggPj0gMCkge1xuICAgICAgICBjb25zdCB0ZXh0ID0gYnVmZmVyLnNsaWNlKDAsIGluZGV4KS5yZXBsYWNlKC9cXHIkLywgJycpO1xuICAgICAgICBidWZmZXIgPSBidWZmZXIuc2xpY2UoaW5kZXggKyAxKTtcbiAgICAgICAgaWYgKHRleHQubGVuZ3RoID4gMCkgaGFuZGxlTGluZSh0ZXh0LCBjaGFubmVsKTtcbiAgICAgICAgaW5kZXggPSBidWZmZXIuaW5kZXhPZignXFxuJyk7XG4gICAgICB9XG4gICAgfSk7XG4gICAgc29ja2V0Lm9uKCdlcnJvcicsICgpID0+IHt9KTtcbiAgICAvLyDosIPnlKjmlrnkuK3pgJTnprvlvIDvvIjooqvkuK3mlq3jgIHotoXml7bmnYDmjonjgIHnrqHpgZPlhbPpl63vvInlkI7vvIzov5nkuKrpgJrpgZPkuIrnmoTor7fmsYLlt7Lnu4/msqHmnInkurrmjqXmlLbnu5PmnpzjgIJcbiAgICAvLyDnq4vliLvlh7rpmJ/vvIzlkKbliJnlroPku6zkvJrljaDnnYDpmJ/liJfnm7TliLDotoXml7bvvIzov5jlj6/og73nibXov57lkIzkuIDmrKHosIPnlKjph4znmoTlhbblroPor7fmsYJcbiAgICBzb2NrZXQub24oJ2Nsb3NlJywgKCkgPT4ge1xuICAgICAgZm9yIChjb25zdCBbaWQsIHJlY29yZF0gb2Ygc3RhdGUucmVxdWVzdHMpIHtcbiAgICAgICAgaWYgKHJlY29yZC5jaGFubmVsICE9PSBjaGFubmVsKSBjb250aW51ZTtcbiAgICAgICAgY2xlYXJUaW1lb3V0KHJlY29yZC50aW1lcik7XG4gICAgICAgIHN0YXRlLnJlcXVlc3RzLmRlbGV0ZShpZCk7XG4gICAgICB9XG4gICAgfSk7XG4gIH0pO1xuXG4gIHNlcnZlci5vbignZXJyb3InLCAoZXJyb3IpID0+IHtcbiAgICBjb25zb2xlLmVycm9yKCdbYWktaGFybmVzc10g5ZG95ZCN566h6YGT55uR5ZCs5aSx6LSlJywgZXJyb3IpO1xuICB9KTtcbiAgc2VydmVyLmxpc3RlbihwaXBlTmFtZSk7XG5cbiAgY29uc3QgYnJpZGdlID0gZ2xvYmFsVGhpcy5fX2FpSGFybmVzc0JyaWRnZTtcbiAgaWYgKGJyaWRnZSkge1xuICAgIGNvbnN0IGNoYW5uZWw6IEFpSGFybmVzc0NoYW5uZWwgPSB7IHdyaXRlOiAobGluZSkgPT4gYnJpZGdlLndyaXRlTGluZShsaW5lKSB9O1xuICAgIGJyaWRnZS5zZXREaXNwYXRjaCgobGluZSkgPT4gaGFuZGxlTGluZShsaW5lLCBjaGFubmVsKSk7XG4gIH1cbn07XG5cclxuIiwiaW1wb3J0ICcuL2FwcC91dGlscy9lbGVjdHJvbi50cyc7XG5pbXBvcnQgeyBkaXJuYW1lIH0gZnJvbSAncGF0aCc7XG5pbXBvcnQgeyBmaWxlVVJMVG9QYXRoIH0gZnJvbSAndXJsJztcbmltcG9ydCB7IGNyZWF0ZVdvcmxkLCBzZXRUZXN0RW52LCB0eXBlIE1pbGtpb0luaXQgfSBmcm9tICdtaWxraW8nO1xuaW1wb3J0IHsgY29uZmlnU2NoZW1hIH0gZnJvbSAnLi8ubWlsa2lvL2NvbmZpZy1zY2hlbWEudHMnO1xuaW1wb3J0IHsgZ2VuZXJhdGVkIH0gZnJvbSAnLi8ubWlsa2lvL2luZGV4LnRzJztcbmltcG9ydCB7IGNyZWF0ZUVsZWN0cm9uQXBwIH0gZnJvbSAnLi9hcHAvdXRpbHMvZWxlY3Ryb24udHMnO1xuaW1wb3J0IHsgbG9hZEVsZWN0cm9uVG9rZW4gfSBmcm9tICcuL2FwcC9ib290c3RyYXAvZWxlY3Ryb24tdG9rZW4vaW5kZXgudHMnO1xuaW1wb3J0IHsgbG9hZEFpSGFybmVzcyB9IGZyb20gJy4vYXBwL2Jvb3RzdHJhcC9haS1oYXJuZXNzL2luZGV4LnRzJztcblxuLy8g6LWE5rqQ5qC555uu5b2V5Y+q5Y+W5YWl5Y+j5paH5Lu25omA5Zyo55uu5b2V44CC5omT5YyF5Zmo5Lya5oqK5Lia5Yqh5qih5Z2X5ouG6L+bIGFzc2V0cy8g5a2Q55uu5b2V77yMXG4vLyDoi6XnlLHov5nkupvmqKHlnZfnlKggaW1wb3J0Lm1ldGEudXJsIOiHquihjOWumuS9je+8jOi3r+W+hOS8muiQveWIsCBhc3NldHMvIOS4i++8jFxuLy8g5a+86Ie0IHRyYXkucG5n44CBZmF2aWNvbi5wbmfjgIE3emEuZXhlIOetiei1hOa6kOWFqOmDqOaJvuS4jeWIsFxuZ2xvYmFsVGhpcy5hcHBSb290UGF0aCA9IGRpcm5hbWUoZmlsZVVSTFRvUGF0aChpbXBvcnQubWV0YS51cmwpKTtcbi8vIOaJk+WMheWQjueahOmdmeaAgei1hOS6p++8iHdlYi/jgIFib3gtbWVtZXMv44CB5Zu+5qCH5LiO5Y6L57yp5bel5YW377yJ5pS+5ZyoIGFzYXIg5aSW55qEIHJlc291cmNlcy/vvIzkvr/kuo7mm7TmlrDlmajpgJDmlofku7bmm7/mjaLvvJtcbi8vIOW8gOWPkeaAgeS4jiBhcHBSb290UGF0aCDnm7jlkIxcbntcbiAgY29uc3QgZWxlY3Ryb25BcHAgPSAoZ2xvYmFsVGhpcyBhcyB7IGVsZWN0cm9uPzogeyBhcHA/OiB7IGlzUGFja2FnZWQ/OiBib29sZWFuIH0gfSB9KS5lbGVjdHJvbj8uYXBwO1xuICBjb25zdCByZXNvdXJjZXNQYXRoID0gKHByb2Nlc3MgYXMgeyByZXNvdXJjZXNQYXRoPzogc3RyaW5nIH0pLnJlc291cmNlc1BhdGg7XG4gIGdsb2JhbFRoaXMuYXBwUHVibGljUGF0aCA9XG4gICAgZWxlY3Ryb25BcHA/LmlzUGFja2FnZWQgPT09IHRydWUgJiYgdHlwZW9mIHJlc291cmNlc1BhdGggPT09ICdzdHJpbmcnICYmIHJlc291cmNlc1BhdGggIT09ICcnID8gcmVzb3VyY2VzUGF0aCA6IGdsb2JhbFRoaXMuYXBwUm9vdFBhdGg7XG59XG5cbmV4cG9ydCBhc3luYyBmdW5jdGlvbiBjcmVhdGUob3B0aW9uczogTWlsa2lvSW5pdCkge1xuICBhd2FpdCBjcmVhdGVFbGVjdHJvbkFwcCgpO1xuICBzZXRUZXN0RW52KGdsb2JhbFRoaXMubWlsa2lvVGVzdEVudik7XG4gIGNvbnN0IHdvcmxkID0gYXdhaXQgY3JlYXRlV29ybGQoZ2VuZXJhdGVkLCBjb25maWdTY2hlbWEsIHtcbiAgICAuLi5vcHRpb25zLFxuICAgIHBvcnQ6IGdsb2JhbFRoaXMuZWxlY3Ryb25Qb3J0ID8/IDkwMDYsXG4gICAgYm9vdHN0cmFwczogW2xvYWRFbGVjdHJvblRva2VuLCBsb2FkQWlIYXJuZXNzXSxcbiAgICBodHRwOiB7XG4gICAgICAvLyBtaWxraW8gMS4zLjcyIOm7mOiupCBib2R5TGltaXQg5Y+q5pyJIDEwS0LvvIzljp8gMS4zLjcxIOS4uiAxME1C77yb5pi+5byP5oGi5aSNIDEwTULvvIxcbiAgICAgIC8vIOmBv+WFjSBsb2NhbC1maWxlL3dyaXRlLWZpbGUg562J5aSnIGNvbnRlbnQg6K+35rGC55u05o6lIDQxM1xuICAgICAgYm9keUxpbWl0OiAxMCAqIDEwMjQgKiAxMDI0LFxuICAgICAgY29yczoge1xuICAgICAgICBjb3JzQWxsb3dDcmVkZW50aWFsczogdHJ1ZSxcbiAgICAgICAgY29yc0FsbG93TWV0aG9kczogWydPUFRJT05TJywgJ0dFVCcsICdQT1NUJ10sXG4gICAgICAgIGNvcnNBbGxvd0hlYWRlcnM6IFsnQ29udGVudC1UeXBlJywgJ0F1dGhvcml6YXRpb24nLCAnTWlsa2lvLVRpbWVzdGFtcCcsICdNaWxraW8tQ2xpZW50LVZlcnNpb24nLCAnWC1FbGVjdHJvbi1Ub2tlbiddLFxuICAgICAgICBjb3JzQWxsb3dPcmlnaW46IFsnaHR0cHM6Ly9rZWNyZWFtLmNuJywgJ2h0dHBzOi8va2VjcmVhbS5saW5rJywgJ2h0dHBzOi8vYXBwLmtlY3JlYW0uY24nLCAnaHR0cHM6Ly9hcHAua2VjcmVhbS5saW5rJywgJ2h0dHA6Ly9sb2NhbGhvc3Q6OTAwMyddLFxuICAgICAgICBjb3JzTWF4QWdlOiA3MjAwLFxuICAgICAgfSxcbiAgICB9LFxuICB9KTtcblxuICByZXR1cm4gd29ybGQ7XG59XG4iLCJpbXBvcnQgKiBhcyBodHRwMiBmcm9tIFwibm9kZTpodHRwMlwiO1xuaW1wb3J0IHsgZGlybmFtZSB9IGZyb20gXCJub2RlOnBhdGhcIjtcbmltcG9ydCB7IGZpbGVVUkxUb1BhdGggfSBmcm9tIFwibm9kZTp1cmxcIjtcbmltcG9ydCB7IGNyZWF0ZUxvZ1JlY29yZFJlcG9ydGVyIH0gZnJvbSBcIm1pbGtpb1wiO1xuaW1wb3J0IHsgY3JlYXRlTm9kZUFkYXB0ZXIgfSBmcm9tIFwiQG1pbGtpby9ub2RlLWFkYXB0ZXJcIjtcbmltcG9ydCB7IGVudiB9IGZyb20gXCJub2RlOnByb2Nlc3NcIjtcbmltcG9ydCB7IGNyZWF0ZSB9IGZyb20gXCIuL2luZGV4LnRzXCI7XG5pbXBvcnQgeyBzdGFydEJveExvY2FsRGlyZWN0U2VydmVyIH0gZnJvbSBcIi4vYXBwL3V0aWxzL2JveC1sb2NhbC1kaXJlY3QudHNcIjtcblxuLy8g5YWl5Y+j5paH5Lu25omA5Zyo55uu5b2V5L2c5Li65Luj56CB5qC5IGFwcFJvb3RQYXRo77yI5omT5YyF5ZCO5Li6IGFwcC5hc2FyL3NyY++8ie+8m+mdmeaAgei1hOS6p+agueeUseS4i+aWuSBhcHBQdWJsaWNQYXRoIOaMh+WQkSBhc2FyIOWklueahCByZXNvdXJjZXMvXG5nbG9iYWxUaGlzLmFwcFJvb3RQYXRoID0gZGlybmFtZShmaWxlVVJMVG9QYXRoKGltcG9ydC5tZXRhLnVybCkpO1xuLy8g5omT5YyF5ZCO55qE6Z2Z5oCB6LWE5Lqn77yId2ViL+OAgWJveC1tZW1lcy/jgIHlm77moIfkuI7ljovnvKnlt6XlhbfvvInmlL7lnKggYXNhciDlpJbnmoQgcmVzb3VyY2VzL++8jOS+v+S6juabtOaWsOWZqOmAkOaWh+S7tuabv+aNou+8m1xuLy8g5byA5Y+R5oCB5LiOIGFwcFJvb3RQYXRoIOebuOWQjFxue1xuICBjb25zdCBlbGVjdHJvbkFwcCA9IChnbG9iYWxUaGlzIGFzIHsgZWxlY3Ryb24/OiB7IGFwcD86IHsgaXNQYWNrYWdlZD86IGJvb2xlYW4gfSB9IH0pLmVsZWN0cm9uPy5hcHA7XG4gIGNvbnN0IHJlc291cmNlc1BhdGggPSAocHJvY2VzcyBhcyB7IHJlc291cmNlc1BhdGg/OiBzdHJpbmcgfSkucmVzb3VyY2VzUGF0aDtcbiAgZ2xvYmFsVGhpcy5hcHBQdWJsaWNQYXRoID1cbiAgICBlbGVjdHJvbkFwcD8uaXNQYWNrYWdlZCA9PT0gdHJ1ZSAmJiB0eXBlb2YgcmVzb3VyY2VzUGF0aCA9PT0gJ3N0cmluZycgJiYgcmVzb3VyY2VzUGF0aCAhPT0gJycgPyByZXNvdXJjZXNQYXRoIDogZ2xvYmFsVGhpcy5hcHBSb290UGF0aDtcbn1cblxuYXN5bmMgZnVuY3Rpb24gYm9vdHN0cmFwKCkge1xuICAvLyBWSVRFX01PREUg57y65aSx5pe25LiN6IO96YCA5YyW5Li6IHRlc3TvvJpsaXN0ZW5lciDku6UgZW52TW9kZSA9PT0gXCJ0ZXN0XCIg5pS+6KGMICRleHBvcnRzIOWGhemDqOerr+eCueS4jiAkZXZlbnQg6YCa6YGT77yMXG4gIC8vIOe8uuecgeWNs+etieS6juaKiuWGhemDqOerr+eCueaatOmcsuWIsOWFrOe9keOAguWQr+WKqOaXtuebtOaOpeWksei0pe+8jOiuqemFjee9rumUmeivr+eri+WIu+aatOmcsu+8jOiAjOS4jeaYr+mdmem7mOaUvuihjOOAglxuICBjb25zdCBlbnZNb2RlID0gZW52LlZJVEVfTU9ERTtcbiAgaWYgKCFlbnZNb2RlKSB0aHJvdyBuZXcgRXJyb3IoXCJWSVRFX01PREUg5pyq6K6+572u77ya5b+F6aG75pi+5byP5oyH5a6a6L+Q6KGM5qih5byP77yIdGVzdCAvIHByb2QtKiDnrYnvvIlcIik7XG5cbiAgY29uc3Qgd29ybGQgPSBhd2FpdCBjcmVhdGUoe1xuICAgIHBvcnQ6IGdsb2JhbFRoaXMuZWxlY3Ryb25Qb3J0ID8/IDkwMDYsXG4gICAgZGV2ZWxvcDogQm9vbGVhbihlbnYuQ09PS0JPT0tfQkFTRV9VUkwpLFxuICAgIGZldGNoRW52OiAoa2V5OiBzdHJpbmcpID0+IGVudltrZXldID8/IHVuZGVmaW5lZCxcbiAgICBvbkV4ZWN1dGVSZXBvcnQ6IGVudi5DT09LQk9PS19CQVNFX1VSTFxuICAgICAgPyAocmVwb3J0OiBhbnkpID0+IHtcbiAgICAgICAgICB0cnkge1xuICAgICAgICAgICAgdm9pZCBmZXRjaChlbnYuQ09PS0JPT0tfQkFTRV9VUkwgKyBcIi9vYnNlcnZlci1hcGkvaW5nZXN0XCIsIHtcbiAgICAgICAgICAgICAgbWV0aG9kOiBcIlBPU1RcIixcbiAgICAgICAgICAgICAgaGVhZGVyczogeyBcImNvbnRlbnQtdHlwZVwiOiBcImFwcGxpY2F0aW9uL2pzb25cIiB9LFxuICAgICAgICAgICAgICBib2R5OiBKU09OLnN0cmluZ2lmeSh7IF9pbmdlc3Q6IFwicmVxdWVzdFwiLCAuLi5yZXBvcnQgfSksXG4gICAgICAgICAgICB9KS5jYXRjaCgoKSA9PiB7fSk7XG4gICAgICAgICAgfSBjYXRjaCB7fVxuICAgICAgICB9XG4gICAgICA6IHVuZGVmaW5lZCxcbiAgICBvbkxvZ2dlclJlY29yZDogZW52LkNPT0tCT09LX0JBU0VfVVJMXG4gICAgICA/IGNyZWF0ZUxvZ1JlY29yZFJlcG9ydGVyKHtcbiAgICAgICAgICB1cmw6IGVudi5DT09LQk9PS19CQVNFX1VSTCArIFwiL29ic2VydmVyLWFwaS9sb2dzL2luZ2VzdFwiLFxuICAgICAgICAgIHRhZ3M6IHsgcHJvamVjdDogZW52LkNPT0tCT09LX1BST0pFQ1QgPz8gXCJcIiB9LFxuICAgICAgICB9KVxuICAgICAgOiB1bmRlZmluZWQsXG4gIH0pO1xuXG4gIC8vIOesrOS6jOWunuS+i++8iOacquaLv+WIsOWNleWunuS+i+mUge+8ieS4jeebkeWQrOerr+WPo++8muerr+WPo+aYr+aMgeS5heWMlueahOWbuuWumuWAvO+8jOmHjeWkjeebkeWQrOS8muS4juS4u+WunuS+i+WGsueqgVxuICBpZiAoZ2xvYmFsVGhpcy5fX2VsZWN0cm9uU2luZ2xlSW5zdGFuY2VMb3N0KSB7XG4gICAgY29uc29sZS5sb2coXCJbbG9jYWwtc2VydmVyXSBzaW5nbGUgaW5zdGFuY2UgbG9zdCwgc2tpcCBsaXN0ZW5pbmdcIik7XG4gICAgcmV0dXJuO1xuICB9XG5cbiAgY29uc3QgdGxzID0gZ2xvYmFsVGhpcy5sb2NhbFRscztcbiAgaWYgKCF0bHMpIHRocm93IG5ldyBFcnJvcihcImxvY2FsIHRscyBtYXRlcmlhbCBpcyBub3QgcHJlcGFyZWRcIik7XG5cbiAgLy8g5Y2P6K6u57+76K+R5LiO5pat6L+e6K+t5LmJ57uf5LiA5Lqk57uZ6YCC6YWN5Zmo77ya6K+7IGJvZHnjgIHpmZDpop3jgIHmi7wgVVJM44CB6YCgIFJlcXVlc3TjgIHliKTmlq3ov57jgIHlhpnlm57lk43lupTpg73lnKjkuIDlpITjgIJcbiAgY29uc3QgYWRhcHRlciA9IGNyZWF0ZU5vZGVBZGFwdGVyKFxuICAgIChvcHRpb25zKSA9PiB3b3JsZC5saXN0ZW5lci5mZXRjaChvcHRpb25zKSxcbiAgICB7XG4gICAgICBlbnYsXG4gICAgICBlbnZNb2RlLFxuICAgICAgcmF3UmVzcG9uc2U6IHRydWUsXG4gICAgICBib2R5TGltaXQ6IHdvcmxkLmxpc3RlbmVyLmJvZHlMaW1pdCxcbiAgICB9LFxuICApO1xuXG4gIC8vIEhUVFAvMu+8iEFMUE4gaDLvvInlpJrot6/lpI3nlKjvvJrlpKfph4/lsI/mlofku7bkuI3lho3mkp4gSFRUUC8xLjEg55qE5q+P5rqQIDYg6L+e5o6l5LiK6ZmQ77ybXG4gIC8vIGFsbG93SFRUUDEg5L+d55WZ57uZ5LiN5pSv5oyBIGgyIOeahOWuouaIt+err++8iOWmgiBOb2RlIOS+pyBlMmUg6K+35rGC77yJ44CCXG4gIGNvbnN0IHNlcnZlciA9IGh0dHAyLmNyZWF0ZVNlY3VyZVNlcnZlcih7IGtleTogdGxzLmtleSwgY2VydDogdGxzLmNlcnQsIGFsbG93SFRUUDE6IHRydWUgfSk7XG5cbiAgc2VydmVyLm9uKFwicmVxdWVzdFwiLCAocmVxOiBhbnksIHJlczogYW55KSA9PiB7XG4gICAgLy8gSFRUUC8yIOWFvOWuuSBBUEkg55qEIGhlYWRlcnMg5bim5Lyq5aS05LiU5rKh5pyJIGhvc3TvvIzogIwgbWV0aG9kIC8gdXJsIOeahCBnZXR0ZXIg55u05o6l6K+75Lyq5aS077yaXG4gICAgLy8g5YWI5oqKIG1ldGhvZCAvIHVybCDlj5blh7rmnaXvvIzlho3mioogaGVhZGVycyDmjaLmiJDljrvmjonkvKrlpLTjgIHooaXlm54gaG9zdCDnmoTmma7pgJrlr7nosaHkuqTnu5npgILphY3lmahcbiAgICAvLyDvvIjnm7TmjqXliKDkvKrlpLTkvJrorqkgcmVxLm1ldGhvZCDpgIDljJbmiJAgR0VU44CBcmVxLnVybCDpgIDljJbmiJAgXCIvXCLvvInjgIJcbiAgICBpZiAocmVxLmh0dHBWZXJzaW9uTWFqb3IgPj0gMikge1xuICAgICAgY29uc3QgbWV0aG9kID0gcmVxLm1ldGhvZDtcbiAgICAgIGNvbnN0IHVybCA9IHJlcS51cmw7XG4gICAgICBjb25zdCBvcmlnaW5hbEhlYWRlcnMgPSByZXEuaGVhZGVycyBhcyBSZWNvcmQ8c3RyaW5nLCBzdHJpbmcgfCBzdHJpbmdbXSB8IHVuZGVmaW5lZD47XG4gICAgICBjb25zdCBub3JtYWxpemVkSGVhZGVyczogUmVjb3JkPHN0cmluZywgc3RyaW5nIHwgc3RyaW5nW10gfCB1bmRlZmluZWQ+ID0ge307XG4gICAgICBmb3IgKGNvbnN0IGtleSBvZiBPYmplY3Qua2V5cyhvcmlnaW5hbEhlYWRlcnMpKSB7XG4gICAgICAgIGlmIChrZXkuc3RhcnRzV2l0aChcIjpcIikpIGNvbnRpbnVlO1xuICAgICAgICBub3JtYWxpemVkSGVhZGVyc1trZXldID0gb3JpZ2luYWxIZWFkZXJzW2tleV07XG4gICAgICB9XG4gICAgICBjb25zdCBhdXRob3JpdHkgPSBvcmlnaW5hbEhlYWRlcnNbXCI6YXV0aG9yaXR5XCJdO1xuICAgICAgaWYgKHR5cGVvZiBhdXRob3JpdHkgPT09IFwic3RyaW5nXCIgJiYgbm9ybWFsaXplZEhlYWRlcnMuaG9zdCA9PT0gdW5kZWZpbmVkKSBub3JtYWxpemVkSGVhZGVycy5ob3N0ID0gYXV0aG9yaXR5O1xuICAgICAgT2JqZWN0LmRlZmluZVByb3BlcnR5KHJlcSwgXCJoZWFkZXJzXCIsIHsgdmFsdWU6IG5vcm1hbGl6ZWRIZWFkZXJzLCBjb25maWd1cmFibGU6IHRydWUsIHdyaXRhYmxlOiB0cnVlIH0pO1xuICAgICAgT2JqZWN0LmRlZmluZVByb3BlcnR5KHJlcSwgXCJtZXRob2RcIiwgeyB2YWx1ZTogbWV0aG9kLCBjb25maWd1cmFibGU6IHRydWUsIHdyaXRhYmxlOiB0cnVlIH0pO1xuICAgICAgT2JqZWN0LmRlZmluZVByb3BlcnR5KHJlcSwgXCJ1cmxcIiwgeyB2YWx1ZTogdXJsLCBjb25maWd1cmFibGU6IHRydWUsIHdyaXRhYmxlOiB0cnVlIH0pO1xuICAgIH1cbiAgICAvLyDpgILphY3lmajmjIkgZW5jcnlwdGVkIOagh+iusOWGs+WumuaLvOWHuueahCBVUkwg5Y2P6K6u77yb5q2k5pyN5Yqh5aeL57uI5pivIFRMU1xuICAgIHJlcS5lbmNyeXB0ZWQgPSB0cnVlO1xuICAgIHZvaWQgYWRhcHRlci5oYW5kbGUocmVxLCByZXMpO1xuICB9KTtcblxuICBzZXJ2ZXIub24oXCJlcnJvclwiLCAoZXJyb3I6IE5vZGVKUy5FcnJub0V4Y2VwdGlvbikgPT4ge1xuICAgIGNvbnN0IHBvcnQgPSB3b3JsZC5saXN0ZW5lci5wb3J0O1xuICAgIGNvbnNvbGUuZXJyb3IoYFtsb2NhbC1zZXJ2ZXJdIGZhaWxlZCB0byBsaXN0ZW4gb24gMTI3LjAuMC4xOiR7cG9ydH06YCwgZXJyb3IpO1xuICAgIC8vIOerr+WPo+WGsueqgeW/hemhu+aYvuW8j+Wksei0pe+8mumhtemdoiBvcmlnaW4g57uR5a6a56uv5Y+j77yM6Z2Z6buY5o2i56uv5Y+j5Lya5a+86Ie05pys5Zyw5pWw5o2u5LiN5Y+v6KeBXG4gICAgY29uc3QgZWxlY3Ryb24gPSBnbG9iYWxUaGlzLmVsZWN0cm9uO1xuICAgIGNvbnN0IG1lc3NhZ2UgPSBlcnJvci5jb2RlID09PSBcIkVBRERSSU5VU0VcIlxuICAgICAgPyBg5pys5Zyw5pyN5Yqh56uv5Y+jICR7cG9ydH0g5bey6KKr5YW25LuW56iL5bqP5Y2g55So77yM5YWU566x5peg5rOV5ZCv5Yqo44CC6K+35YWz6Zet5Y2g55So6K+l56uv5Y+j55qE56iL5bqP5ZCO6YeN6K+V44CCYFxuICAgICAgOiBg5pys5Zyw5pyN5Yqh5ZCv5Yqo5aSx6LSl77yI56uv5Y+jICR7cG9ydH3vvInvvJoke2Vycm9yLm1lc3NhZ2V9YDtcbiAgICB0cnkge1xuICAgICAgZWxlY3Ryb24/LmRpYWxvZy5zaG93RXJyb3JCb3goXCLlhZTnrrHlkK/liqjlpLHotKVcIiwgbWVzc2FnZSk7XG4gICAgfSBjYXRjaCB7fVxuICAgIGVsZWN0cm9uPy5hcHAuZXhpdCgxKTtcbiAgfSk7XG5cbiAgbGV0IG1hcmtMb2NhbFNlcnZlclJlYWR5OiAoKSA9PiB2b2lkO1xuICBnbG9iYWxUaGlzLl9fbG9jYWxTZXJ2ZXJSZWFkeSA9IG5ldyBQcm9taXNlPHZvaWQ+KChyZXNvbHZlKSA9PiB7XG4gICAgbWFya0xvY2FsU2VydmVyUmVhZHkgPSByZXNvbHZlO1xuICB9KTtcblxuICAvLyDlj6rnm5HlkKzmnKzmnLrlm57njq/vvIzkuI3mmrTpnLLliLDlsYDln5/nvZFcbiAgc2VydmVyLmxpc3Rlbih3b3JsZC5saXN0ZW5lci5wb3J0LCBcIjEyNy4wLjAuMVwiLCAoKSA9PiB7XG4gICAgY29uc29sZS5sb2coYFtsb2NhbC1zZXJ2ZXJdIGxpc3RlbmluZyBodHRwczovL2xvY2FsaG9zdDoke3dvcmxkLmxpc3RlbmVyLnBvcnR9IChIVFRQLzIpYCk7XG4gICAgdm9pZCBzdGFydEJveExvY2FsRGlyZWN0U2VydmVyKClcbiAgICAgIC5jYXRjaCgoZXJyb3IpID0+IHtcbiAgICAgICAgLy8g5pys5py655u06L+e5Y+q5piv5LyY5YWI6ZO+6Lev77yM5ZCv5Yqo5aSx6LSl5pe26aG16Z2i5LuN5Y+v5Zue6YCAIFdlYlJUQyAvIOacjeWKoeWZqOS4rei9rFxuICAgICAgICBjb25zb2xlLmVycm9yKFwiW2JveC1sb2NhbC1kaXJlY3RdIGZhaWxlZCB0byBzdGFydDpcIiwgZXJyb3IpO1xuICAgICAgfSlcbiAgICAgIC5maW5hbGx5KCgpID0+IG1hcmtMb2NhbFNlcnZlclJlYWR5KCkpO1xuICB9KTtcbn1cblxudm9pZCBib290c3RyYXAoKTtcbiJdLCJtYXBwaW5ncyI6Ijs7Ozs7Ozs7Ozs7Ozs7QUFzQkEsU0FBZ0Isd0JBQXdCLFNBQXdEO0NBQzVGLE1BQU0sWUFBWSxRQUFRLGFBQWE7Q0FDdkMsTUFBTSxrQkFBa0IsUUFBUSxtQkFBbUI7Q0FDbkQsTUFBTSxZQUFZLFFBQVEsYUFBYTtDQUN2QyxNQUFNLFlBQVk7Q0FDbEIsSUFBSSxRQUEwQixDQUFDO0NBQy9CLElBQUksUUFBOEM7Q0FDbEQsSUFBSSxVQUFVO0NBRWQsTUFBTSxpQkFBdUI7RUFDekIsSUFBSSxVQUFVLE1BQU07RUFDcEIsUUFBUSxpQkFBaUI7R0FDckIsUUFBUTtHQUNSLE1BQU07RUFDVixHQUFHLGVBQWU7RUFDbEIsTUFBNkMsUUFBUTtDQUN6RDtDQUVBLE1BQU0sY0FBb0I7RUFDdEIsSUFBSSxXQUFXLE1BQU0sV0FBVyxHQUFHO0VBQ25DLE1BQU0sUUFBUTtFQUNkLFFBQVEsQ0FBQztFQUNULFVBQVU7RUFFVixNQUFNLFFBQXVCLENBQUM7RUFDOUIsS0FBSyxNQUFNLFVBQVUsT0FDakIsSUFBSTtHQUNBLE1BQU0sS0FBSyxLQUFLLFVBQVUsTUFBTSxDQUFDO0VBQ3JDLFFBQVEsQ0FFUjtFQUVKLElBQUksTUFBTSxXQUFXLEdBQUc7R0FDcEIsVUFBVTtHQUNWO0VBQ0o7RUFDQSxJQUFJO0dBQ0EsTUFBTSxPQUFPLG1CQUFtQixNQUFNLEtBQUssR0FBRyxJQUFJO0dBQ2xELFFBQWEsUUFDVCxVQUFVLFFBQVEsS0FBSztJQUNuQixRQUFRO0lBQ1IsU0FBUyxFQUFFLGdCQUFnQixtQkFBbUI7SUFDOUM7R0FDSixDQUFDLENBQ0wsQ0FBQyxDQUNJLFlBQVksQ0FBQyxDQUFDLENBQUMsQ0FDZixjQUFjO0lBQ1gsVUFBVTtJQUNWLElBQUksTUFBTSxVQUFVLFdBQVcsTUFBTTtTQUNoQyxJQUFJLE1BQU0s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