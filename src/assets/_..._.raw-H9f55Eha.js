import { C as readAttachmentImage, k as readMemeImage } from "./box-host-O3lhBx0s.js";
import { i as endAttachment, n as appendAttachmentChunk, r as beginAttachment, t as abortAttachment } from "./box-attachments-keXolheu.js";
//#region app/modules/box/host/attachments/[...].raw.ts
var Meta = {};
/**
* 机箱附件上传 raw 端点：`/box/host/attachments/{begin|chunk|end|abort}`
*
* 隐藏 RTC 页把查看端传来的附件逐块转发到这里落盘到本机临时目录。
* 只接受 POST；POST 的 Electron token 已由 electron-token bootstrap 校验。
* 统一返回 JSON：成功 `{ ok: true, ... }`，失败 `{ ok: false, error: { code, message } }`。
*/
var ROUTE_PREFIX = "/box/host/attachments/";
function jsonResponse(status, body, extraHeaders) {
	return new Response(JSON.stringify(body), {
		status,
		headers: {
			"Content-Type": "application/json; charset=utf-8",
			"Cache-Control": "no-store",
			...extraHeaders
		}
	});
}
function failureResponse(status, code, message) {
	return jsonResponse(status, {
		ok: false,
		error: {
			code,
			message
		}
	});
}
function errorMessageOf(error) {
	return error instanceof Error ? error.message : String(error);
}
function errorCodeOf(error) {
	const code = error?.code;
	return typeof code === "string" && code !== "" ? code : "BOX_ATTACHMENT_INVALID";
}
/**
* 读取二进制块原始字节。
*
* node 适配器把请求体按 UTF-8 解码成文本，listener 在 raw 分支又用这份文本重建 handler 的 request，
* 二进制经“文本往返”会被替换字符损坏；context.http.request 是适配器传入的原始请求，保留原始字节。
* 调用方没有提供原始请求时（例如直接单元调用）回退到 handler 的 request。
*/
async function readRawBodyBytes(context, request) {
	const rawRequest = context.http?.request;
	return new Uint8Array(await (rawRequest !== void 0 && rawRequest !== null ? rawRequest : request).arrayBuffer());
}
async function handler(context, request) {
	if (request.method.toUpperCase() !== "POST") return jsonResponse(405, {
		ok: false,
		error: {
			code: "METHOD_NOT_ALLOWED",
			message: "只接受 POST 请求"
		}
	}, { Allow: "POST" });
	let pathname;
	try {
		pathname = new URL(request.url).pathname;
	} catch {
		return failureResponse(400, "BOX_ATTACHMENT_INVALID", "请求地址无效");
	}
	if (!pathname.startsWith(ROUTE_PREFIX)) return failureResponse(400, "BOX_ATTACHMENT_INVALID", "未知的附件端点");
	const action = pathname.slice(22);
	try {
		if (action === "chunk") {
			const id = request.headers.get("x-attachment-id");
			if (id === null || id === "") return failureResponse(400, "BOX_ATTACHMENT_INVALID", "缺少 X-Attachment-Id 请求头");
			await appendAttachmentChunk(id, await readRawBodyBytes(context, request));
			return jsonResponse(200, { ok: true });
		}
		if (action !== "begin" && action !== "end" && action !== "abort" && action !== "image") return failureResponse(400, "BOX_ATTACHMENT_INVALID", "未知的附件端点：" + action);
		let params;
		try {
			const parsed = await request.json();
			if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("not an object");
			params = parsed;
		} catch {
			return failureResponse(400, "BOX_ATTACHMENT_INVALID", "请求体不是合法的 JSON 对象");
		}
		if (action === "image") {
			const memeId = typeof params.memeId === "string" ? params.memeId : "";
			if (memeId !== "") {
				const meme = readMemeImage(memeId);
				return jsonResponse(200, {
					ok: true,
					base64: meme.base64,
					mediaType: meme.mediaType,
					bytes: meme.bytes
				});
			}
			const raw = params.attachment;
			if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return failureResponse(400, "BOX_ATTACHMENT_INVALID", "缺少附件引用");
			const ref = raw;
			const image = await readAttachmentImage({
				attachmentId: typeof ref.attachmentId === "string" ? ref.attachmentId : "",
				mediaType: typeof ref.mediaType === "string" ? ref.mediaType : "",
				bytes: typeof ref.bytes === "number" ? ref.bytes : 0,
				width: typeof ref.width === "number" ? ref.width : 0,
				height: typeof ref.height === "number" ? ref.height : 0,
				...typeof ref.name === "string" && ref.name !== "" ? { name: ref.name } : {}
			});
			return jsonResponse(200, {
				ok: true,
				base64: image.base64,
				mediaType: image.mediaType,
				bytes: image.bytes
			});
		}
		if (action === "begin") {
			const created = await beginAttachment({
				id: params.id,
				name: params.name,
				mime: params.mime,
				size: params.size
			});
			return jsonResponse(200, {
				ok: true,
				id: params.id,
				name: created.name,
				path: created.path
			});
		}
		if (action === "end") {
			const finished = await endAttachment(params.id);
			return jsonResponse(200, {
				ok: true,
				id: params.id,
				path: finished.path,
				size: finished.size
			});
		}
		await abortAttachment(params.id);
		return jsonResponse(200, {
			ok: true,
			id: params.id
		});
	} catch (error) {
		return failureResponse(400, errorCodeOf(error), errorMessageOf(error));
	}
}
//#endregion
export { Meta, handler };

//# sourceMappingURL=data:application/json;charset=utf-8;base64,eyJ2ZXJzaW9uIjozLCJmaWxlIjoiXy4uLl8ucmF3LUg5ZjU1RWhhLmpzIiwibmFtZXMiOltdLCJzb3VyY2VzIjpbIi4uLy4uL2FwcC9tb2R1bGVzL2JveC9ob3N0L2F0dGFjaG1lbnRzL1suLi5dLnJhdy50cyJdLCJzb3VyY2VzQ29udGVudCI6WyJpbXBvcnQgdHlwZSB7IE1pbGtpb0NvbnRleHQsIE1pbGtpb01ldGEgfSBmcm9tICcuLi8uLi8uLi8uLi8uLi8ubWlsa2lvL2RlY2xhcmVzLnRzJztcbmltcG9ydCB7XG4gIGFib3J0QXR0YWNobWVudCxcbiAgYXBwZW5kQXR0YWNobWVudENodW5rLFxuICBiZWdpbkF0dGFjaG1lbnQsXG4gIGVuZEF0dGFjaG1lbnQsXG59IGZyb20gJy4uLy4uLy4uLy4uL3V0aWxzL2JveC1hdHRhY2htZW50cy50cyc7XG5pbXBvcnQgeyByZWFkQXR0YWNobWVudEltYWdlLCByZWFkTWVtZUltYWdlIH0gZnJvbSAnLi4vLi4vLi4vLi4vdXRpbHMvYm94LWhvc3QudHMnO1xuXG5leHBvcnQgY29uc3QgTWV0YTogTWlsa2lvTWV0YSA9IHt9O1xuXG4vKipcbiAqIOacuueusemZhOS7tuS4iuS8oCByYXcg56uv54K577yaYC9ib3gvaG9zdC9hdHRhY2htZW50cy97YmVnaW58Y2h1bmt8ZW5kfGFib3J0fWBcbiAqXG4gKiDpmpDol48gUlRDIOmhteaKiuafpeeci+err+S8oOadpeeahOmZhOS7tumAkOWdl+i9rOWPkeWIsOi/memHjOiQveebmOWIsOacrOacuuS4tOaXtuebruW9leOAglxuICog5Y+q5o6l5Y+XIFBPU1TvvJtQT1NUIOeahCBFbGVjdHJvbiB0b2tlbiDlt7LnlLEgZWxlY3Ryb24tdG9rZW4gYm9vdHN0cmFwIOagoemqjOOAglxuICog57uf5LiA6L+U5ZueIEpTT07vvJrmiJDlip8gYHsgb2s6IHRydWUsIC4uLiB9YO+8jOWksei0pSBgeyBvazogZmFsc2UsIGVycm9yOiB7IGNvZGUsIG1lc3NhZ2UgfSB9YOOAglxuICovXG5cbmNvbnN0IFJPVVRFX1BSRUZJWCA9ICcvYm94L2hvc3QvYXR0YWNobWVudHMvJztcblxuZnVuY3Rpb24ganNvblJlc3BvbnNlKHN0YXR1czogbnVtYmVyLCBib2R5OiB1bmtub3duLCBleHRyYUhlYWRlcnM/OiBSZWNvcmQ8c3RyaW5nLCBzdHJpbmc+KTogUmVzcG9uc2Uge1xuICByZXR1cm4gbmV3IFJlc3BvbnNlKEpTT04uc3RyaW5naWZ5KGJvZHkpLCB7XG4gICAgc3RhdHVzLFxuICAgIGhlYWRlcnM6IHtcbiAgICAgICdDb250ZW50LVR5cGUnOiAnYXBwbGljYXRpb24vanNvbjsgY2hhcnNldD11dGYtOCcsXG4gICAgICAnQ2FjaGUtQ29udHJvbCc6ICduby1zdG9yZScsXG4gICAgICAuLi5leHRyYUhlYWRlcnMsXG4gICAgfSxcbiAgfSk7XG59XG5cbmZ1bmN0aW9uIGZhaWx1cmVSZXNwb25zZShzdGF0dXM6IG51bWJlciwgY29kZTogc3RyaW5nLCBtZXNzYWdlOiBzdHJpbmcpOiBSZXNwb25zZSB7XG4gIHJldHVybiBqc29uUmVzcG9uc2Uoc3RhdHVzLCB7IG9rOiBmYWxzZSwgZXJyb3I6IHsgY29kZSwgbWVzc2FnZSB9IH0pO1xufVxuXG5mdW5jdGlvbiBlcnJvck1lc3NhZ2VPZihlcnJvcjogdW5rbm93bik6IHN0cmluZyB7XG4gIHJldHVybiBlcnJvciBpbnN0YW5jZW9mIEVycm9yID8gZXJyb3IubWVzc2FnZSA6IFN0cmluZyhlcnJvcik7XG59XG5cbmZ1bmN0aW9uIGVycm9yQ29kZU9mKGVycm9yOiB1bmtub3duKTogc3RyaW5nIHtcbiAgY29uc3QgY29kZSA9IChlcnJvciBhcyB7IGNvZGU/OiB1bmtub3duIH0gfCBudWxsKT8uY29kZTtcbiAgcmV0dXJuIHR5cGVvZiBjb2RlID09PSAnc3RyaW5nJyAmJiBjb2RlICE9PSAnJyA/IGNvZGUgOiAnQk9YX0FUVEFDSE1FTlRfSU5WQUxJRCc7XG59XG5cbi8qKlxuICog6K+75Y+W5LqM6L+b5Yi25Z2X5Y6f5aeL5a2X6IqC44CCXG4gKlxuICogbm9kZSDpgILphY3lmajmioror7fmsYLkvZPmjIkgVVRGLTgg6Kej56CB5oiQ5paH5pys77yMbGlzdGVuZXIg5ZyoIHJhdyDliIbmlK/lj4jnlKjov5nku73mlofmnKzph43lu7ogaGFuZGxlciDnmoQgcmVxdWVzdO+8jFxuICog5LqM6L+b5Yi257uP4oCc5paH5pys5b6A6L+U4oCd5Lya6KKr5pu/5o2i5a2X56ym5o2f5Z2P77ybY29udGV4dC5odHRwLnJlcXVlc3Qg5piv6YCC6YWN5Zmo5Lyg5YWl55qE5Y6f5aeL6K+35rGC77yM5L+d55WZ5Y6f5aeL5a2X6IqC44CCXG4gKiDosIPnlKjmlrnmsqHmnInmj5Dkvpvljp/lp4vor7fmsYLml7bvvIjkvovlpoLnm7TmjqXljZXlhYPosIPnlKjvvInlm57pgIDliLAgaGFuZGxlciDnmoQgcmVxdWVzdOOAglxuICovXG5hc3luYyBmdW5jdGlvbiByZWFkUmF3Qm9keUJ5dGVzKGNvbnRleHQ6IE1pbGtpb0NvbnRleHQsIHJlcXVlc3Q6IFJlcXVlc3QpOiBQcm9taXNlPFVpbnQ4QXJyYXk+IHtcbiAgY29uc3QgcmF3UmVxdWVzdCA9IGNvbnRleHQuaHR0cD8ucmVxdWVzdDtcbiAgY29uc3Qgc291cmNlID0gcmF3UmVxdWVzdCAhPT0gdW5kZWZpbmVkICYmIHJhd1JlcXVlc3QgIT09IG51bGwgPyByYXdSZXF1ZXN0IDogcmVxdWVzdDtcbiAgcmV0dXJuIG5ldyBVaW50OEFycmF5KGF3YWl0IHNvdXJjZS5hcnJheUJ1ZmZlcigpKTtcbn1cblxuZXhwb3J0IGFzeW5jIGZ1bmN0aW9uIGhhbmRsZXIoY29udGV4dDogTWlsa2lvQ29udGV4dCwgcmVxdWVzdDogUmVxdWVzdCk6IFByb21pc2U8UmVzcG9uc2U+IHtcbiAgaWYgKHJlcXVlc3QubWV0aG9kLnRvVXBwZXJDYXNlKCkgIT09ICdQT1NUJykge1xuICAgIHJldHVybiBqc29uUmVzcG9uc2UoNDA1LCB7IG9rOiBmYWxzZSwgZXJyb3I6IHsgY29kZTogJ01FVEhPRF9OT1RfQUxMT1dFRCcsIG1lc3NhZ2U6ICflj6rmjqXlj5cgUE9TVCDor7fmsYInIH0gfSwgeyBBbGxvdzogJ1BPU1QnIH0pO1xuICB9XG5cbiAgbGV0IHBhdGhuYW1lOiBzdHJpbmc7XG4gIHRyeSB7XG4gICAgcGF0aG5hbWUgPSBuZXcgVVJMKHJlcXVlc3QudXJsKS5wYXRobmFtZTtcbiAgfSBjYXRjaCB7XG4gICAgcmV0dXJuIGZhaWx1cmVSZXNwb25zZSg0MDAsICdCT1hfQVRUQUNITUVOVF9JTlZBTElEJywgJ+ivt+axguWcsOWdgOaXoOaViCcpO1xuICB9XG4gIGlmICghcGF0aG5hbWUuc3RhcnRzV2l0aChST1VURV9QUkVGSVgpKSB7XG4gICAgcmV0dXJuIGZhaWx1cmVSZXNwb25zZSg0MDAsICdCT1hfQVRUQUNITUVOVF9JTlZBTElEJywgJ+acquefpeeahOmZhOS7tuerr+eCuScpO1xuICB9XG4gIGNvbnN0IGFjdGlvbiA9IHBhdGhuYW1lLnNsaWNlKFJPVVRFX1BSRUZJWC5sZW5ndGgpO1xuXG4gIHRyeSB7XG4gICAgaWYgKGFjdGlvbiA9PT0gJ2NodW5rJykge1xuICAgICAgY29uc3QgaWQgPSByZXF1ZXN0LmhlYWRlcnMuZ2V0KCd4LWF0dGFjaG1lbnQtaWQnKTtcbiAgICAgIGlmIChpZCA9PT0gbnVsbCB8fCBpZCA9PT0gJycpIHJldHVybiBmYWlsdXJlUmVzcG9uc2UoNDAwLCAnQk9YX0FUVEFDSE1FTlRfSU5WQUxJRCcsICfnvLrlsJEgWC1BdHRhY2htZW50LUlkIOivt+axguWktCcpO1xuICAgICAgY29uc3QgY2h1bmsgPSBhd2FpdCByZWFkUmF3Qm9keUJ5dGVzKGNvbnRleHQsIHJlcXVlc3QpO1xuICAgICAgYXdhaXQgYXBwZW5kQXR0YWNobWVudENodW5rKGlkLCBjaHVuayk7XG4gICAgICByZXR1cm4ganNvblJlc3BvbnNlKDIwMCwgeyBvazogdHJ1ZSB9KTtcbiAgICB9XG5cbiAgICBpZiAoYWN0aW9uICE9PSAnYmVnaW4nICYmIGFjdGlvbiAhPT0gJ2VuZCcgJiYgYWN0aW9uICE9PSAnYWJvcnQnICYmIGFjdGlvbiAhPT0gJ2ltYWdlJykge1xuICAgICAgcmV0dXJuIGZhaWx1cmVSZXNwb25zZSg0MDAsICdCT1hfQVRUQUNITUVOVF9JTlZBTElEJywgJ+acquefpeeahOmZhOS7tuerr+eCue+8micgKyBhY3Rpb24pO1xuICAgIH1cblxuICAgIGxldCBwYXJhbXM6IFJlY29yZDxzdHJpbmcsIHVua25vd24+O1xuICAgIHRyeSB7XG4gICAgICBjb25zdCBwYXJzZWQgPSBhd2FpdCByZXF1ZXN0Lmpzb24oKTtcbiAgICAgIGlmIChwYXJzZWQgPT09IG51bGwgfHwgdHlwZW9mIHBhcnNlZCAhPT0gJ29iamVjdCcgfHwgQXJyYXkuaXNBcnJheShwYXJzZWQpKSB0aHJvdyBuZXcgRXJyb3IoJ25vdCBhbiBvYmplY3QnKTtcbiAgICAgIHBhcmFtcyA9IHBhcnNlZCBhcyBSZWNvcmQ8c3RyaW5nLCB1bmtub3duPjtcbiAgICB9IGNhdGNoIHtcbiAgICAgIHJldHVybiBmYWlsdXJlUmVzcG9uc2UoNDAwLCAnQk9YX0FUVEFDSE1FTlRfSU5WQUxJRCcsICfor7fmsYLkvZPkuI3mmK/lkIjms5XnmoQgSlNPTiDlr7nosaEnKTtcbiAgICB9XG5cbiAgICBpZiAoYWN0aW9uID09PSAnaW1hZ2UnKSB7XG4gICAgICAvLyDlpbPku4booajmg4XljIXlm77niYflkIzmoLfotbDov5nkuKror7vlm77nq6/ngrnvvJrmn6XnnIvnq6/or7fmsYLluKYgbWVtZUlk77yM55u05o6l5LuO5pys5py66KGo5oOF5YyF5bqT6K+75Y6f5Zu+XG4gICAgICBjb25zdCBtZW1lSWQgPSB0eXBlb2YgcGFyYW1zLm1lbWVJZCA9PT0gJ3N0cmluZycgPyBwYXJhbXMubWVtZUlkIDogJyc7XG4gICAgICBpZiAobWVtZUlkICE9PSAnJykge1xuICAgICAgICBjb25zdCBtZW1lID0gcmVhZE1lbWVJbWFnZShtZW1lSWQpO1xuICAgICAgICByZXR1cm4ganNvblJlc3BvbnNlKDIwMCwgeyBvazogdHJ1ZSwgYmFzZTY0OiBtZW1lLmJhc2U2NCwgbWVkaWFUeXBlOiBtZW1lLm1lZGlhVHlwZSwgYnl0ZXM6IG1lbWUuYnl0ZXMgfSk7XG4gICAgICB9XG4gICAgICBjb25zdCByYXcgPSBwYXJhbXMuYXR0YWNobWVudDtcbiAgICAgIGlmIChyYXcgPT09IG51bGwgfHwgdHlwZW9mIHJhdyAhPT0gJ29iamVjdCcgfHwgQXJyYXkuaXNBcnJheShyYXcpKSB7XG4gICAgICAgIHJldHVybiBmYWlsdXJlUmVzcG9uc2UoNDAwLCAnQk9YX0FUVEFDSE1FTlRfSU5WQUxJRCcsICfnvLrlsJHpmYTku7blvJXnlKgnKTtcbiAgICAgIH1cbiAgICAgIGNvbnN0IHJlZiA9IHJhdyBhcyBSZWNvcmQ8c3RyaW5nLCB1bmtub3duPjtcbiAgICAgIGNvbnN0IGltYWdlID0gYXdhaXQgcmVhZEF0dGFjaG1lbnRJbWFnZSh7XG4gICAgICAgIGF0dGFjaG1lbnRJZDogdHlwZW9mIHJlZi5hdHRhY2htZW50SWQgPT09ICdzdHJpbmcnID8gcmVmLmF0dGFjaG1lbnRJZCA6ICcnLFxuICAgICAgICBtZWRpYVR5cGU6IHR5cGVvZiByZWYubWVkaWFUeXBlID09PSAnc3RyaW5nJyA/IHJlZi5tZWRpYVR5cGUgOiAnJyxcbiAgICAgICAgYnl0ZXM6IHR5cGVvZiByZWYuYnl0ZXMgPT09ICdudW1iZXInID8gcmVmLmJ5dGVzIDogMCxcbiAgICAgICAgd2lkdGg6IHR5cGVvZiByZWYud2lkdGggPT09ICdudW1iZXInID8gcmVmLndpZHRoIDogMCxcbiAgICAgICAgaGVpZ2h0OiB0eXBlb2YgcmVmLmhlaWdodCA9PT0gJ251bWJlcicgPyByZWYuaGVpZ2h0IDogMCxcbiAgICAgICAgLi4uKHR5cGVvZiByZWYubmFtZSA9PT0gJ3N0cmluZycgJiYgcmVmLm5hbWUgIT09ICcnID8geyBuYW1lOiByZWYubmFtZSB9IDoge30pLFxuICAgICAgfSk7XG4gICAgICByZXR1cm4ganNvblJlc3BvbnNlKDIwMCwgeyBvazogdHJ1ZSwgYmFzZTY0OiBpbWFnZS5iYXNlNjQsIG1lZGlhVHlwZTogaW1hZ2UubWVkaWFUeXBlLCBieXRlczogaW1hZ2UuYnl0ZXMgfSk7XG4gICAgfVxuICAgIGlmIChhY3Rpb24gPT09ICdiZWdpbicpIHtcbiAgICAgIGNvbnN0IGNyZWF0ZWQgPSBhd2FpdCBiZWdpbkF0dGFjaG1lbnQoeyBpZDogcGFyYW1zLmlkLCBuYW1lOiBwYXJhbXMubmFtZSwgbWltZTogcGFyYW1zLm1pbWUsIHNpemU6IHBhcmFtcy5zaXplIH0pO1xuICAgICAgcmV0dXJuIGpzb25SZXNwb25zZSgyMDAsIHsgb2s6IHRydWUsIGlkOiBwYXJhbXMuaWQsIG5hbWU6IGNyZWF0ZWQubmFtZSwgcGF0aDogY3JlYXRlZC5wYXRoIH0pO1xuICAgIH1cbiAgICBpZiAoYWN0aW9uID09PSAnZW5kJykge1xuICAgICAgY29uc3QgZmluaXNoZWQgPSBhd2FpdCBlbmRBdHRhY2htZW50KHBhcmFtcy5pZCk7XG4gICAgICByZXR1cm4ganNvblJlc3BvbnNlKDIwMCwgeyBvazogdHJ1ZSwgaWQ6IHBhcmFtcy5pZCwgcGF0aDogZmluaXNoZWQucGF0aCwgc2l6ZTogZmluaXNoZWQuc2l6ZSB9KTtcbiAgICB9XG4gICAgYXdhaXQgYWJvcnRBdHRhY2htZW50KHBhcmFtcy5pZCk7XG4gICAgcmV0dXJuIGpzb25SZXNwb25zZSgyMDAsIHsgb2s6IHRydWUsIGlkOiBwYXJhbXMuaWQgfSk7XG4gIH0gY2F0Y2ggKGVycm9yKSB7XG4gICAgcmV0dXJuIGZhaWx1cmVSZXNwb25zZSg0MDAsIGVycm9yQ29kZU9mKGVycm9yKSwgZXJyb3JNZXNzYWdlT2YoZXJyb3IpKTtcbiAgfVxufVxuIl0sIm1hcHBpbmdzIjoiOzs7QUFTQSxJQUFhLE9BQW1CLENBQUM7Ozs7Ozs7O0FBVWpDLElBQU0sZUFBZTtBQUVyQixTQUFTLGFBQWEsUUFBZ0IsTUFBZSxjQUFpRDtDQUNwRyxPQUFPLElBQUksU0FBUyxLQUFLLFVBQVUsSUFBSSxHQUFHO0VBQ3hDO0VBQ0EsU0FBUztHQUNQLGdCQUFnQjtHQUNoQixpQkFBaUI7R0FDakIsR0FBRztFQUNMO0NBQ0YsQ0FBQztBQUNIO0FBRUEsU0FBUyxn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