import { extname, join, resolve, sep } from "node:path";
import { lstat, readFile } from "node:fs/promises";
//#region app/utils/box-rtc-page.ts
/**
* 隐藏 RTC 宿主页（no external deps）。
*
* 该页面跑在 partition 'box-rtc' 的隐藏 BrowserWindow 里，负责：
* 1. 轮询本机入站信令（offer），建立 RTCPeerConnection 并回传 answer；
* 2. 通过 DataChannel 接收查看端 RPC，转发到本机 box 端点；
* 3. 轮询本机事件队列并广播给所有已打开的数据通道；
* 4. 懒加载屏幕采集视频轨并挂到每个 peer connection。
* 页面自身没有 UI，任何失败都只记录日志，不能影响数据通道。
*/
var BOX_RTC_PAGE_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Box RTC Host</title>
</head>
<body>
<script>
(function () {
  'use strict';

  var token = new URLSearchParams(window.location.search).get('token') || '';
  var peers = new Map();
  var eventCursor = 0;
  // 新通道建立后下一次轮询先以 cursor 0 把游标对齐到最新，避免把旧事件重放给新查看端
  var eventCursorNeedsSync = true;
  var channelWasOpen = false;
  var signalPolling = false;
  var eventPolling = false;
  var screenStream = null;
  var screenTrack = null;
  var screenRequestingPromise = null;
  var lastScreenRequestAt = 0;
  var lastOfferAt = 0;
  var SCREEN_RETRY_INTERVAL_MS = 5000;
  var ICE_GATHERING_TIMEOUT_MS = 1500;
  var DISCONNECT_GRACE_MS = 4000;
  var SIGNAL_POLL_FAST_MS = 250;
  var SIGNAL_POLL_IDLE_MS = 500;
  var OFFER_FAST_WINDOW_MS = 2000;
  // Chromium 的 RTCDataChannel 单帧上限实测为 256KiB；超过上限时 dc.send 会抛错。
  // 因此单帧超过安全阈值时按 UTF-8 字节拆成多个 chunk 帧（每次至多 32KiB 原始文本，
  // 转义后仍远低于 256KiB），由查看端按 chunk id 重新组装。
  var FRAME_SAFE_BYTES = 128 * 1024;
  var FRAME_CHUNK_BYTES = 32 * 1024;
  var nextChunkFrameId = 1;

  var METHOD_PATHS = new Map([
    ['hello', '/box/host/status.action.ts'],
    ['history', '/box/host/chat/history.action.ts'],
    ['send', '/box/host/chat/send.action.ts'],
    ['abort', '/box/host/chat/abort.action.ts'],
    ['sessions.list', '/box/host/sessions/list.action.ts'],
    ['sessions.records', '/box/host/sessions/records.action.ts'],
    ['sessions.messages', '/box/host/sessions/messages.action.ts'],
    ['servant.ack', '/box/host/sessions/ack.action.ts'],
    ['slash.list', '/box/host/chat/slash-list.action.ts'],
    ['workspace.list', '/box/host/workspace/list.action.ts'],
    ['workspace.errors', '/box/host/workspace/errors.action.ts'],
    ['question.answer', '/box/host/chat/answer-question.action.ts'],
    ['queue', '/box/host/chat/queue.action.ts'],
    ['model-config.read', '/box/host/model-config/read.action.ts'],
    ['model-config.write', '/box/host/model-config/write.action.ts'],
    ['model-config.discover', '/box/host/model-config/discover.action.ts'],
    ['connectors.read', '/box/host/connectors/read.action.ts'],
    ['connectors.write', '/box/host/connectors/write.action.ts'],
    ['connectors.status', '/box/host/connectors/status.action.ts'],
    ['connectors.wechat.qrcode', '/box/host/connectors/wechat/qrcode.action.ts']
  ]);

  // 日志里的错误文本不能带出 token 查询参数（例如 fetch/URL 错误会回显完整地址）
  function redactToken(text) {
    return String(text).replace(/([?&]token=)[^&#\\s'"]*/gi, '$1***');
  }

  function errorMessage(error) {
    var message = error && error.message ? error.message : String(error);
    return redactToken(message);
  }

  function api(path, params) {
    return fetch(path, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Electron-Token': token
      },
      body: JSON.stringify(params || {})
    }).then(function (response) {
      return response.json().catch(function () {
        return null;
      }).then(function (body) {
        if (body && body.success) return body.data;
        var errorInfo = body && body.error ? body.error : {};
        // Milkio 失败把业务说明放在 data.message / data.reason（例如附件保存失败原因），逐层取出再兜底错误码
        var errorData = errorInfo.data && typeof errorInfo.data === 'object' ? errorInfo.data : {};
        var message = errorInfo.message || errorData.message || errorData.reason || errorInfo.reason || errorInfo.code || ('HTTP ' + response.status);
        var error = new Error(message);
        error.code = errorInfo.code || ('HTTP_' + response.status);
        throw error;
      });
    });
  }

  function attachScreenTrack(peer) {
    if (!screenTrack || !screenStream || peer.screenAttached) return;
    try {
      peer.pc.addTrack(screenTrack, screenStream);
      peer.screenAttached = true;
    } catch (error) {
      console.warn('[box-rtc] attach screen track failed:', errorMessage(error));
      return;
    }
    // 已经发过 answer 的连接：新加的轨不会自动生效，需要通过已打开的数据通道做一次重协商，
    // 否则首连时采集慢于等待窗口的 viewer 会永远收不到屏幕画面
    if (peer.answered && peer.dc && peer.dc.readyState === 'open') renegotiateScreen(peer);
  }

  function renegotiateScreen(peer) {
    if (!peer || peer.renegotiating) return;
    if (!peer.pc || !peer.dc || peer.dc.readyState !== 'open') return;
    peer.renegotiating = true;
    peer.pc.createOffer().then(function (offer) {
      return peer.pc.setLocalDescription(offer);
    }).then(function () {
      return waitForIceGathering(peer.pc);
    }).then(function () {
      if (!peer.dc || peer.dc.readyState !== 'open') {
        peer.renegotiating = false;
        return;
      }
      var description = peer.pc.localDescription;
      if (!description || !description.sdp) {
        peer.renegotiating = false;
        return;
      }
      sendFrame(peer.dc, { kind: 'renegotiate', sdp: description.sdp });
    }).catch(function (error) {
      peer.renegotiating = false;
      console.warn('[box-rtc] screen renegotiation failed:', errorMessage(error));
    });
  }

  function ensureScreenStream() {
    if (screenTrack) return Promise.resolve();
    if (screenRequestingPromise) return screenRequestingPromise;
    var now = Date.now();
    if (now - lastScreenRequestAt < SCREEN_RETRY_INTERVAL_MS) return Promise.resolve();
    lastScreenRequestAt = now;
    screenRequestingPromise = Promise.resolve().then(function () {
      return navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 15 }, audio: false });
    }).then(function (stream) {
      screenStream = stream;
      screenTrack = stream.getVideoTracks()[0] || null;
      if (!screenTrack) {
        var tracks = stream.getTracks();
        for (var index = 0; index < tracks.length; index += 1) tracks[index].stop();
        screenStream = null;
        return;
      }
      screenTrack.addEventListener('ended', function () {
        screenTrack = null;
        screenStream = null;
        for (var peer of peers.values()) peer.screenAttached = false;
      });
      for (var peer of peers.values()) attachScreenTrack(peer);
    }).catch(function (error) {
      console.warn('[box-rtc] getDisplayMedia failed:', errorMessage(error));
    }).finally(function () {
      screenRequestingPromise = null;
    });
    return screenRequestingPromise;
  }

  function waitForIceGathering(pc) {
    if (pc.iceGatheringState === 'complete') return Promise.resolve();
    return new Promise(function (resolve) {
      var done = false;
      var timer = setTimeout(function () {
        if (done) return;
        done = true;
        pc.removeEventListener('icegatheringstatechange', onStateChange);
        resolve();
      }, ICE_GATHERING_TIMEOUT_MS);
      function onStateChange() {
        if (done) return;
        if (pc.iceGatheringState === 'complete') {
          done = true;
          clearTimeout(timer);
          pc.removeEventListener('icegatheringstatechange', onStateChange);
          resolve();
        }
      }
      pc.addEventListener('icegatheringstatechange', onStateChange);
    });
  }

  function closePeer(peerId, reason) {
    var peer = peers.get(peerId);
    if (!peer) return;
    peers.delete(peerId);
    if (peer.disconnectTimer) {
      clearTimeout(peer.disconnectTimer);
      peer.disconnectTimer = null;
    }
    peer.pc.onconnectionstatechange = null;
    peer.pc.ondatachannel = null;
    if (peer.dc) {
      peer.dc.onmessage = null;
      peer.dc.onclose = null;
      try {
        peer.dc.close();
      } catch (error) {
        console.warn('[box-rtc] close data channel failed:', errorMessage(error));
      }
    }
    if (peer.filesDc) {
      peer.filesDc.onmessage = null;
      peer.filesDc.onclose = null;
      try {
        peer.filesDc.close();
      } catch (error) {
        console.warn('[box-rtc] close files data channel failed:', errorMessage(error));
      }
    }
    try {
      peer.pc.close();
    } catch (error) {
      console.warn('[box-rtc] close peer connection failed:', errorMessage(error));
    }
    console.log('[box-rtc] peer closed:', peerId, reason);
  }

  function utf8ByteLength(text) {
    var total = 0;
    for (var index = 0; index < text.length; index += 1) {
      var code = text.charCodeAt(index);
      if (code < 0x80) {
        total += 1;
      } else if (code < 0x800) {
        total += 2;
      } else if (code >= 0xd800 && code <= 0xdbff && index + 1 < text.length) {
        var next = text.charCodeAt(index + 1);
        if (next >= 0xdc00 && next <= 0xdfff) {
          total += 4;
          index += 1;
        } else {
          total += 3;
        }
      } else {
        total += 3;
      }
    }
    return total;
  }

  // 按 UTF-8 字节预算切分字符串，不拆开代理对（保证每个 chunk 都是合法字符串）
  function splitFrameText(text, maxBytes) {
    var chunks = [];
    var start = 0;
    var bytes = 0;
    for (var index = 0; index < text.length; index += 1) {
      var code = text.charCodeAt(index);
      var step = 1;
      var charBytes = 1;
      if (code < 0x80) {
        charBytes = 1;
      } else if (code < 0x800) {
        charBytes = 2;
      } else if (code >= 0xd800 && code <= 0xdbff && index + 1 < text.length) {
        var next = text.charCodeAt(index + 1);
        if (next >= 0xdc00 && next <= 0xdfff) {
          charBytes = 4;
          step = 2;
        } else {
          charBytes = 3;
        }
      } else {
        charBytes = 3;
      }
      if (bytes + charBytes > maxBytes && index > start) {
        chunks.push(text.slice(start, index));
        start = index;
        bytes = 0;
      }
      bytes += charBytes;
      if (step === 2) index += 1;
    }
    if (start < text.length) chunks.push(text.slice(start));
    return chunks;
  }

  function sendFrame(dc, frame) {
    if (!dc || dc.readyState !== 'open') return false;
    try {
      var text = JSON.stringify(frame);
      if (utf8ByteLength(text) <= FRAME_SAFE_BYTES) {
        dc.send(text);
        return true;
      }
      var chunks = splitFrameText(text, FRAME_CHUNK_BYTES);
      var chunkId = nextChunkFrameId;
      nextChunkFrameId += 1;
      for (var index = 0; index < chunks.length; index += 1) {
        dc.send(JSON.stringify({ kind: 'chunk', id: chunkId, index: index, total: chunks.length, data: chunks[index] }));
      }
      return true;
    } catch (error) {
      console.warn('[box-rtc] send frame failed:', errorMessage(error));
      return false;
    }
  }

  // 响应发送失败时补发一个小的错误帧，让查看端立即 reject，而不是等到 30 秒请求超时
  function sendResponseFrame(dc, response) {
    if (sendFrame(dc, response)) return true;
    if (response.kind === 'res' && response.ok === true) {
      return sendFrame(dc, {
        kind: 'res',
        id: response.id,
        ok: false,
        error: { code: 'RESPONSE_SEND_FAILED', message: '机箱响应发送失败' }
      });
    }
    return false;
  }

  function buildRpcParams(method, params) {
    if (method === 'send') {
      var attachments = [];
      if (Array.isArray(params.attachments)) {
        for (var attachmentIndex = 0; attachmentIndex < params.attachments.length; attachmentIndex += 1) {
          var attachmentItem = params.attachments[attachmentIndex];
          if (
            attachmentItem
            && typeof attachmentItem.path === 'string'
            && typeof attachmentItem.name === 'string'
            && typeof attachmentItem.mime === 'string'
          ) {
            attachments.push({ path: attachmentItem.path, name: attachmentItem.name, mime: attachmentItem.mime });
          }
        }
      }
      return {
        text: typeof params.text === 'string' ? params.text : '',
        attachments: attachments
      };
    }
    if (method === 'sessions.list') {
      var sessionListPayload = params.scope === 'all' ? { scope: 'all' } : {};
      // 会话列表的筛选与游标分页参数：只透传类型合法的值，宿主再按同一口径校验
      if (params.origin === 'servant' || params.origin === 'all') sessionListPayload.origin = params.origin;
      if (typeof params.since === 'number' && isFinite(params.since) && params.since >= 0) sessionListPayload.since = params.since;
      if (typeof params.limit === 'number' && isFinite(params.limit) && params.limit >= 1) sessionListPayload.limit = Math.floor(params.limit);
      if (typeof params.beforeLastMessageAt === 'number' && isFinite(params.beforeLastMessageAt) && params.beforeLastMessageAt >= 0) sessionListPayload.beforeLastMessageAt = params.beforeLastMessageAt;
      if (typeof params.beforeId === 'string' && params.beforeId !== '' && params.beforeId.length <= 128) sessionListPayload.beforeId = params.beforeId;
      return sessionListPayload;
    }
    if (method === 'sessions.records' || method === 'sessions.messages') {
      var sessionPayload = { sessionId: params.sessionId };
      if (params.scope === 'all') sessionPayload.scope = 'all';
      if (method === 'sessions.messages') {
        // 会话正文读取的游标、分页、轻量模式与单条详情参数原样透传，宿主按同一套口径处理
        if (typeof params.afterSeq === 'number' && isFinite(params.afterSeq) && params.afterSeq >= 0) sessionPayload.afterSeq = Math.floor(params.afterSeq);
        if (typeof params.beforeSeq === 'number' && isFinite(params.beforeSeq) && params.beforeSeq >= 0) sessionPayload.beforeSeq = Math.floor(params.beforeSeq);
        if (typeof params.limit === 'number' && isFinite(params.limit) && params.limit >= 1) sessionPayload.limit = Math.floor(params.limit);
        if (params.light === true) sessionPayload.light = true;
        if (typeof params.detailMessageId === 'string' && params.detailMessageId !== '' && params.detailMessageId.length <= 128) sessionPayload.detailMessageId = params.detailMessageId;
      }
      return sessionPayload;
    }
    if (method === 'servant.ack') {
      return { sessionId: typeof params.sessionId === 'string' ? params.sessionId : '' };
    }
    if (method === 'workspace.list') return { query: typeof params.query === 'string' ? params.query : '' };
    if (method === 'history') {
      var payload = {};
      if (params.beforeSeq !== undefined && params.beforeSeq !== null) payload.beforeSeq = params.beforeSeq;
      if (params.limit !== undefined && params.limit !== null) payload.limit = params.limit;
      return payload;
    }
    if (method === 'question.answer') {
      var answers = [];
      if (Array.isArray(params.answers)) {
        for (var answerIndex = 0; answerIndex < params.answers.length; answerIndex += 1) {
          var answer = params.answers[answerIndex];
          if (!answer || typeof answer.id !== 'string' || !Array.isArray(answer.selected)) continue;
          var selected = [];
          for (var labelIndex = 0; labelIndex < answer.selected.length; labelIndex += 1) {
            if (typeof answer.selected[labelIndex] === 'string') selected.push(answer.selected[labelIndex]);
          }
          var normalizedAnswer = { id: answer.id, selected: selected };
          if (typeof answer.custom === 'string' && answer.custom !== '') normalizedAnswer.custom = answer.custom;
          answers.push(normalizedAnswer);
        }
      }
      return { requestId: typeof params.requestId === 'string' ? params.requestId : '', answers: answers };
    }
    if (method === 'queue') {
      var queueOp = params.op === 'remove' || params.op === 'reorder' ? params.op : '';
      var queuePayload = { op: queueOp };
      if (queueOp === 'remove' && typeof params.targetId === 'string') queuePayload.targetId = params.targetId;
      if (queueOp === 'reorder' && Array.isArray(params.order)) {
        var order = [];
        for (var orderIndex = 0; orderIndex < params.order.length; orderIndex += 1) {
          if (typeof params.order[orderIndex] === 'string') order.push(params.order[orderIndex]);
        }
        queuePayload.order = order;
      }
      return queuePayload;
    }
    if (method === 'model-config.write') {
      // 写入参数原样透传，字段由宿主写端点 schema 校验并裁剪
      return params && typeof params === 'object' ? params : {};
    }
    if (method === 'model-config.discover') {
      return {
        api: typeof params.api === 'string' ? params.api : '',
        baseUrl: typeof params.baseUrl === 'string' ? params.baseUrl : '',
        apiKey: typeof params.apiKey === 'string' ? params.apiKey : '',
        providerId: typeof params.providerId === 'string' ? params.providerId : ''
      };
    }
    if (method === 'connectors.write') {
      // 连接器写入只透传平台与配置字段；归属 userId 由隐藏页按已认证查看端身份注入，不接受查看端自报
      var connectorList = Array.isArray(params.connectors) ? params.connectors : [];
      var connectors = [];
      for (var connectorIndex = 0; connectorIndex < connectorList.length; connectorIndex += 1) {
        var connector = connectorList[connectorIndex];
        if (!connector || typeof connector !== 'object' || Array.isArray(connector)) continue;
        var config = connector.config && typeof connector.config === 'object' && !Array.isArray(connector.config) ? connector.config : {};
        var allowedIds = [];
        if (Array.isArray(config.allowedIds)) {
          for (var allowedIndex = 0; allowedIndex < config.allowedIds.length; allowedIndex += 1) {
            if (typeof config.allowedIds[allowedIndex] === 'string') allowedIds.push(config.allowedIds[allowedIndex]);
          }
        }
        var normalizedConfig = {
          appId: typeof config.appId === 'string' ? config.appId : '',
          appSecret: typeof config.appSecret === 'string' ? config.appSecret : '',
          allowedIds: allowedIds
        };
        if (typeof config.segmentMessages === 'boolean') normalizedConfig.segmentMessages = config.segmentMessages;
        if (config.clearSecret === true) normalizedConfig.clearSecret = true;
        connectors.push({
          platform: typeof connector.platform === 'string' ? connector.platform : '',
          name: typeof connector.name === 'string' ? connector.name : '',
          enabled: connector.enabled === true,
          config: normalizedConfig
        });
      }
      return { connectors: connectors };
    }
    return {};
  }

  function handleChannelMessage(peer, raw) {
    var frame;
    try {
      frame = JSON.parse(typeof raw === 'string' ? raw : String(raw));
    } catch (error) {
      console.warn('[box-rtc] malformed RPC frame:', errorMessage(error));
      return;
    }
    if (!frame) return;
    if (frame.kind === 'renegotiate-answer') {
      if (typeof frame.sdp === 'string' && frame.sdp !== '' && peer && peer.pc) {
        peer.pc.setRemoteDescription({ type: 'answer', sdp: frame.sdp }).then(function () {
          peer.renegotiating = false;
        }).catch(function (error) {
          peer.renegotiating = false;
          console.warn('[box-rtc] apply renegotiation answer failed:', errorMessage(error));
        });
      } else if (peer) {
        peer.renegotiating = false;
      }
      return;
    }
    if (frame.kind !== 'req') return;
    var dc = peer ? peer.dc : null;
    var method = frame.method;
    var path = METHOD_PATHS.get(method);
    if (typeof path !== 'string') {
      sendResponseFrame(dc, {
        kind: 'res',
        id: frame.id,
        ok: false,
        error: { code: 'UNKNOWN_METHOD', message: 'Unknown method: ' + String(method) }
      });
      return;
    }
    // 连接器端点按登录用户归属：查看端身份由服务端在信令 peerId 中带出，缺失时拒绝而不是退化成读全部用户
    if (String(method).indexOf('connectors.') === 0 && (!peer || !peer.userId)) {
      sendResponseFrame(dc, {
        kind: 'res',
        id: frame.id,
        ok: false,
        error: { code: 'RPC_ERROR', message: '无法识别查看端身份' }
      });
      return;
    }
    var params = frame.params || {};
    var rpcParams = buildRpcParams(method, params);
    if (peer && peer.userId) rpcParams.userId = peer.userId;
    api(path, rpcParams).then(function (result) {
      sendResponseFrame(dc, { kind: 'res', id: frame.id, ok: true, result: result });
    }).catch(function (error) {
      sendResponseFrame(dc, {
        kind: 'res',
        id: frame.id,
        ok: false,
        error: {
          code: error && error.code ? error.code : 'RPC_ERROR',
          message: errorMessage(error)
        }
      });
    });
  }

  // -------------------------------------------------------------------------
  // 附件通道（DataChannel label 'box-files'）
  //
  // 查看端把文件按 64KB 分块经二进制帧传来，控制帧是 JSON 字符串：
  // upload-begin / upload-end / upload-abort。这里转发到本机 raw 附件端点，
  // 同一 peer 的控制与块请求都排进 fileChain 串行执行，end 等链上所有块完成后再收尾。
  // -------------------------------------------------------------------------

  function postAttachmentJson(path, body) {
    return fetch(path, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Electron-Token': token
      },
      body: JSON.stringify(body || {})
    }).then(function (response) {
      return response.json().catch(function () {
        return null;
      }).then(function (payload) {
        if (payload && payload.ok) return payload;
        var errorInfo = payload && payload.error ? payload.error : {};
        var error = new Error(errorInfo.message || errorInfo.code || ('HTTP ' + response.status));
        error.code = errorInfo.code || ('HTTP_' + response.status);
        throw error;
      });
    });
  }

  function postAttachmentChunk(id, buffer) {
    return fetch('/box/host/attachments/chunk', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/octet-stream',
        'X-Electron-Token': token,
        'X-Attachment-Id': id
      },
      body: buffer
    }).then(function (response) {
      return response.json().catch(function () {
        return null;
      }).then(function (payload) {
        if (payload && payload.ok) return;
        var errorInfo = payload && payload.error ? payload.error : {};
        var error = new Error(errorInfo.message || errorInfo.code || ('HTTP ' + response.status));
        error.code = errorInfo.code || ('HTTP_' + response.status);
        throw error;
      });
    });
  }

  function enqueueAttachmentChunk(peer, buffer) {
    // 二进制帧本身不带 id，归属到当前正在进行的上传；没有进行中的上传（例如 begin 失败）就丢弃
    var id = peer.fileUploadId;
    if (!id) {
      console.warn('[box-rtc] attachment chunk without active upload ignored');
      return;
    }
    peer.fileChain = peer.fileChain.then(function () {
      if (peer.fileChunkError) return;
      return postAttachmentChunk(id, buffer).catch(function (error) {
        if (!peer.fileChunkError) peer.fileChunkError = error;
        console.warn('[box-rtc] attachment chunk forward failed:', errorMessage(error));
      });
    });
  }

  function handleUploadBegin(peer, frame) {
    var id = typeof frame.id === 'string' ? frame.id : String(frame.id || '');
    peer.fileUploadId = null;
    peer.fileChunkError = null;
    peer.fileChain = peer.fileChain.then(function () {
      return postAttachmentJson('/box/host/attachments/begin', {
        id: id,
        name: frame.name,
        mime: frame.mime,
        size: frame.size
      }).then(function (payload) {
        // begin 成功之后到达的二进制块才归属这个上传
        peer.fileUploadId = id;
        sendFrame(peer.filesDc, {
          kind: 'upload-begin-result',
          id: id,
          ok: true,
          path: payload && payload.path ? payload.path : ''
        });
      }).catch(function (error) {
        sendFrame(peer.filesDc, {
          kind: 'upload-begin-result',
          id: id,
          ok: false,
          error: {
            code: error && error.code ? error.code : 'ATTACHMENT_ERROR',
            message: errorMessage(error)
          }
        });
      });
    });
  }

  function handleUploadEnd(peer, frame) {
    var id = typeof frame.id === 'string' ? frame.id : String(frame.id || '');
    // 关掉块归属；end 排在链尾，等已入队的块全部转发完成
    peer.fileUploadId = null;
    peer.fileChain = peer.fileChain.then(function () {
      var chunkError = peer.fileChunkError;
      peer.fileChunkError = null;
      if (chunkError) {
        // 有块转发失败：让本机清理半成品，并把原始错误回传查看端
        return postAttachmentJson('/box/host/attachments/abort', { id: id }).catch(function () {
          return null;
        }).then(function () {
          sendFrame(peer.filesDc, {
            kind: 'upload-end-result',
            id: id,
            ok: false,
            error: {
              code: chunkError && chunkError.code ? chunkError.code : 'ATTACHMENT_ERROR',
              message: errorMessage(chunkError)
            }
          });
        });
      }
      return postAttachmentJson('/box/host/attachments/end', { id: id }).then(function (payload) {
        sendFrame(peer.filesDc, {
          kind: 'upload-end-result',
          id: id,
          ok: true,
          path: payload && payload.path ? payload.path : '',
          size: payload && typeof payload.size === 'number' ? payload.size : 0
        });
      }).catch(function (error) {
        sendFrame(peer.filesDc, {
          kind: 'upload-end-result',
          id: id,
          ok: false,
          error: {
            code: error && error.code ? error.code : 'ATTACHMENT_ERROR',
            message: errorMessage(error)
          }
        });
      });
    });
  }

  function handleUploadAbort(peer, frame) {
    var id = typeof frame.id === 'string' ? frame.id : String(frame.id || '');
    peer.fileUploadId = null;
    peer.fileChunkError = null;
    // abort 排在链尾，等已入队的块请求结束后再让本机删除文件，避免删除后仍有块写入
    peer.fileChain = peer.fileChain.then(function () {
      return postAttachmentJson('/box/host/attachments/abort', { id: id }).catch(function (error) {
        console.warn('[box-rtc] attachment abort forward failed:', errorMessage(error));
      });
    });
  }

  var DOWNLOAD_CHUNK_SIZE = 64 * 1024;

  function base64ToBytes(base64) {
    var binary = atob(base64);
    var bytes = new Uint8Array(binary.length);
    for (var index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index) & 0xff;
    return bytes;
  }

  /** 把字节按 64KB 分块经附件通道发给查看端；发送缓冲过高时等一次 drain，避免阻塞主通道控制帧 */
  function sendDownloadBytes(dc, bytes) {
    return new Promise(function (resolve, reject) {
      var offset = 0;
      function pump() {
        if (!dc || dc.readyState !== 'open') {
          reject(new Error('附件通道已关闭'));
          return;
        }
        if (offset >= bytes.byteLength) {
          resolve();
          return;
        }
        if (dc.bufferedAmount > 4 * 1024 * 1024) {
          dc.bufferedAmountLowThreshold = 1024 * 1024;
          var onLow = function () {
            dc.removeEventListener('bufferedamountlow', onLow);
            pump();
          };
          dc.addEventListener('bufferedamountlow', onLow);
          return;
        }
        var end = Math.min(offset + DOWNLOAD_CHUNK_SIZE, bytes.byteLength);
        dc.send(bytes.subarray(offset, end));
        offset = end;
        pump();
      }
      pump();
    });
  }

  /**
   * 查看端请求读取一张图片：既可能是本机 DSH 附件存储里的历史图片附件，也可能是表情包库里的女仆表情；
   * 两者都经 /box/host/attachments/image 读原图，先回 read-begin-result，再按 64KB 分块发二进制帧，最后回 read-end。
   */
  function handleReadBegin(peer, frame) {
    var id = typeof frame.id === 'string' ? frame.id : String(frame.id || '');
    var attachment = frame.attachment && typeof frame.attachment === 'object' ? frame.attachment : null;
    var memeId = typeof frame.memeId === 'string' ? frame.memeId : '';
    peer.fileChain = peer.fileChain.then(function () {
      if (attachment === null && memeId === '') {
        sendFrame(peer.filesDc, {
          kind: 'read-begin-result',
          id: id,
          ok: false,
          error: { code: 'BOX_ATTACHMENT_INVALID', message: '缺少图片引用' }
        });
        return;
      }
      var requestBody = memeId !== '' ? { memeId: memeId } : { attachment: attachment };
      return postAttachmentJson('/box/host/attachments/image', requestBody).then(function (payload) {
        var base64 = payload && typeof payload.base64 === 'string' ? payload.base64 : '';
        var bytes = base64ToBytes(base64);
        if (!sendFrame(peer.filesDc, {
          kind: 'read-begin-result',
          id: id,
          ok: true,
          size: bytes.byteLength,
          mediaType: payload && typeof payload.mediaType === 'string' ? payload.mediaType : ''
        })) {
          throw new Error('附件通道已关闭');
        }
        return sendDownloadBytes(peer.filesDc, bytes).then(function () {
          sendFrame(peer.filesDc, { kind: 'read-end', id: id, ok: true });
        });
      }).catch(function (error) {
        sendFrame(peer.filesDc, {
          kind: 'read-end',
          id: id,
          ok: false,
          error: {
            code: error && error.code ? error.code : 'ATTACHMENT_ERROR',
            message: errorMessage(error)
          }
        });
      });
    });
  }

  function handleFilesMessage(peer, raw) {
    if (raw instanceof ArrayBuffer || ArrayBuffer.isView(raw)) {
      var buffer = raw instanceof ArrayBuffer ? raw : raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength);
      enqueueAttachmentChunk(peer, buffer);
      return;
    }
    if (typeof raw !== 'string') {
      console.warn('[box-rtc] unexpected files channel payload');
      return;
    }
    var frame;
    try {
      frame = JSON.parse(raw);
    } catch (error) {
      console.warn('[box-rtc] malformed files frame:', errorMessage(error));
      return;
    }
    if (!frame) return;
    if (frame.kind === 'upload-begin') {
      handleUploadBegin(peer, frame);
      return;
    }
    if (frame.kind === 'upload-end') {
      handleUploadEnd(peer, frame);
      return;
    }
    if (frame.kind === 'upload-abort') {
      handleUploadAbort(peer, frame);
      return;
    }
    if (frame.kind === 'read-begin') {
      handleReadBegin(peer, frame);
    }
  }

  function handleOffer(offer) {
    if (!offer || offer.type !== 'offer' || !offer.peerId || !offer.payload) return Promise.resolve();
    if (peers.has(offer.peerId)) closePeer(offer.peerId, 'replaced by new offer');

    var pc = new RTCPeerConnection({ iceServers: [] });
    var peer = { pc: pc, dc: null, filesDc: null, fileUploadId: null, fileChain: Promise.resolve(), fileChunkError: null, screenAttached: false, answerHadTrack: false, answered: false, renegotiating: false, disconnectTimer: null, userId: String(offer.peerId).indexOf('|') > 0 ? String(offer.peerId).slice(0, String(offer.peerId).indexOf('|')) : '' };
    peers.set(offer.peerId, peer);

    pc.ondatachannel = function (event) {
      var dc = event.channel;
      if (dc.label === 'box-files') {
        peer.filesDc = dc;
        dc.binaryType = 'arraybuffer';
        dc.onmessage = function (messageEvent) {
          handleFilesMessage(peer, messageEvent.data);
        };
        dc.onclose = function () {
          peer.filesDc = null;
          console.log('[box-rtc] files data channel closed:', offer.peerId);
        };
        return;
      }
      peer.dc = dc;
      dc.onmessage = function (messageEvent) {
        handleChannelMessage(peer, messageEvent.data);
      };
      dc.onopen = function () {
        eventCursorNeedsSync = true;
        // 首条 answer 没带视频轨（屏幕采集晚于等待窗口）：通道一开就挂轨并重协商补发
        if (peer.answered && !peer.answerHadTrack && screenTrack && screenStream) {
          if (!peer.screenAttached) attachScreenTrack(peer);
          else renegotiateScreen(peer);
        }
      };
      dc.onclose = function () {
        console.log('[box-rtc] data channel closed:', offer.peerId);
      };
    };
    pc.onconnectionstatechange = function () {
      var state = pc.connectionState;
      if (state === 'failed' || state === 'closed') {
        closePeer(offer.peerId, 'connection ' + state);
        return;
      }
      if (state === 'disconnected') {
        // 瞬态断线给宽限期，期间恢复连接就取消关闭，避免网络抖动直接判失败
        if (peer.disconnectTimer) return;
        peer.disconnectTimer = setTimeout(function () {
          peer.disconnectTimer = null;
          var current = peers.get(offer.peerId);
          if (!current || current.pc !== pc) return;
          if (pc.connectionState === 'disconnected') closePeer(offer.peerId, 'connection disconnected timeout');
        }, DISCONNECT_GRACE_MS);
        return;
      }
      if (peer.disconnectTimer) {
        clearTimeout(peer.disconnectTimer);
        peer.disconnectTimer = null;
      }
    };

    return pc.setRemoteDescription({ type: 'offer', sdp: offer.payload }).then(function () {
      // 轨道已就绪就随 answer 一起带上；没有就绪时不等屏幕采集：
      // 首次采集冷启动可能超过 2 秒，offer 还可能先在请求队列里等过一段时间，再阻塞 answer 会直接打穿查看端的建连超时。
      // 先立即应答数据通道，采集完成后由 attachScreenTrack / dc.onopen 通过重协商补发视频轨。
      if (screenTrack && screenStream) attachScreenTrack(peer);
      peer.answerHadTrack = peer.screenAttached;
      return pc.createAnswer();
    }).then(function (answer) {
      return pc.setLocalDescription(answer);
    }).then(function () {
      return waitForIceGathering(pc);
    }).then(function () {
      var current = peers.get(offer.peerId);
      if (!current || current.pc !== pc) return null;
      var description = pc.localDescription;
      var sdp = description ? description.sdp : '';
      if (!sdp) throw new Error('local description is empty');
      return api('/box/host/signal/push.action.ts', { peerId: offer.peerId, type: 'answer', payload: sdp }).then(function () {
        peer.answered = true;
        // answer 已经发出后再开始/等待屏幕采集：就绪时若数据通道已开直接重协商，未开则由 dc.onopen 补挂
        void ensureScreenStream().then(function () { attachScreenTrack(peer); });
      });
    }).catch(function (error) {
      console.warn('[box-rtc] offer handling failed:', offer.peerId, errorMessage(error));
      closePeer(offer.peerId, 'offer failed');
    });
  }

  function hasOpenChannel() {
    for (var peer of peers.values()) {
      if (peer.dc && peer.dc.readyState === 'open') return true;
    }
    return false;
  }

  function broadcastEvent(event) {
    var eventUserId = event && typeof event.userId === 'string' ? event.userId : '';
    for (var peer of peers.values()) {
      if (!peer.dc || peer.dc.readyState !== 'open') continue;
      // 聊天事件带归属 userId：只发给对应用户的查看端，避免协作者收到他人的会话流
      if (eventUserId !== '' && peer.userId !== eventUserId) continue;
      sendFrame(peer.dc, { kind: 'evt', event: event });
    }
  }

  function nextSignalPollDelay() {
    if (peers.size > 0) return SIGNAL_POLL_FAST_MS;
    if (Date.now() - lastOfferAt < OFFER_FAST_WINDOW_MS) return SIGNAL_POLL_FAST_MS;
    return SIGNAL_POLL_IDLE_MS;
  }

  function pollSignals() {
    if (signalPolling) return;
    signalPolling = true;
    api('/box/host/signal/pull.action.ts', {}).then(function (result) {
      var offers = result && Array.isArray(result.data) ? result.data : [];
      if (offers.length > 0) lastOfferAt = Date.now();
      for (var offer of offers) handleOffer(offer);
    }).catch(function (error) {
      console.warn('[box-rtc] signal poll failed:', errorMessage(error));
    }).finally(function () {
      signalPolling = false;
      // 串行链式调度：上一轮完成后再定下一轮间隔，不叠加并发请求
      setTimeout(pollSignals, nextSignalPollDelay());
    });
  }

  function pollEvents() {
    if (eventPolling) return;
    if (!hasOpenChannel()) {
      channelWasOpen = false;
      return;
    }
    // 从没有打开通道变为有通道（或新通道 onopen）时，先以 cursor 0 对齐到最新游标；
    // 该调用只返回空事件与最新游标，不会把历史 delta 重放给新查看端
    var needsAlign = !channelWasOpen || eventCursorNeedsSync;
    channelWasOpen = true;
    eventCursorNeedsSync = false;
    eventPolling = true;
    var cursor = needsAlign ? 0 : eventCursor;
    api('/box/host/events/pull.action.ts', { cursor: cursor }).then(function (result) {
      var data = result && result.data ? result.data : null;
      if (!data) return;
      if (typeof data.cursor === 'number') eventCursor = data.cursor;
      if (needsAlign) return;
      var events = Array.isArray(data.events) ? data.events : [];
      for (var event of events) broadcastEvent(event);
    }).catch(function (error) {
      if (needsAlign) eventCursorNeedsSync = true;
      console.warn('[box-rtc] event poll failed:', errorMessage(error));
    }).finally(function () {
      eventPolling = false;
    });
  }

  setTimeout(pollSignals, SIGNAL_POLL_FAST_MS);
  setInterval(pollEvents, 120);
  setInterval(function () {
    if (peers.size > 0 && !screenTrack) ensureScreenStream();
  }, 1000);
})();
<\/script>
</body>
</html>
`;
//#endregion
//#region app/modules/[...].raw.ts
var Meta = {};
/**
* 桌面端内置页面的静态文件服务（根 catch-all raw）。
*
* 打包后的网页产物放在 appPublicPath/web（打包后在 asar 外的 resources/web；开发态同 appRootPath），
* 页面与 Milkio 端点共用同一个本地 HTTPS/HTTP2 端口，因此同源、无 CORS、无混合内容。
* 路由匹配由 listener 放在所有真实端点之后：根兜底 raw 不能遮蔽 action / stream。
*/
var MIGRATION_PAGE_PATH = "/__migrate__";
var BOX_RTC_PAGE_PATH = "/__box_rtc__";
var MIME_TYPES = {
	html: "text/html; charset=utf-8",
	css: "text/css; charset=utf-8",
	js: "text/javascript; charset=utf-8",
	mjs: "text/javascript; charset=utf-8",
	json: "application/json; charset=utf-8",
	map: "application/json; charset=utf-8",
	svg: "image/svg+xml",
	png: "image/png",
	jpg: "image/jpeg",
	jpeg: "image/jpeg",
	webp: "image/webp",
	gif: "image/gif",
	ico: "image/x-icon",
	avif: "image/avif",
	woff: "font/woff",
	woff2: "font/woff2",
	ttf: "font/ttf",
	otf: "font/otf",
	eot: "application/vnd.ms-fontobject",
	wasm: "application/wasm",
	mp3: "audio/mpeg",
	ogg: "audio/ogg",
	wav: "audio/wav",
	m4a: "audio/mp4",
	mp4: "video/mp4",
	webm: "video/webm",
	webmanifest: "application/manifest+json",
	txt: "text/plain; charset=utf-8",
	xml: "application/xml; charset=utf-8"
};
var IMMUTABLE_CACHE_CONTROL = "public, max-age=31536000, immutable";
var HTML_CACHE_CONTROL = "no-cache";
var DEFAULT_CACHE_CONTROL = "public, max-age=3600";
function textResponse(status, message, extraHeaders) {
	return new Response(message, {
		status,
		headers: {
			"Content-Type": "text/plain; charset=utf-8",
			"Cache-Control": "no-store",
			...extraHeaders
		}
	});
}
function notFoundResponse() {
	return textResponse(404, "Not Found");
}
/** 逐级 lstat：拒绝符号链接/junction，并保证每一级都在 web 根目录内 */
async function inspectPath(webRoot, segments) {
	let current = webRoot;
	const chain = [webRoot];
	for (const segment of segments) {
		current = join(current, segment);
		chain.push(current);
	}
	let lastStat = null;
	for (let index = 0; index < chain.length; index += 1) {
		const pathItem = chain[index];
		if (index > 0 && pathItem.startsWith(webRoot + sep) === false) return null;
		let itemStat;
		try {
			itemStat = await lstat(pathItem);
		} catch {
			return null;
		}
		if (itemStat.isSymbolicLink()) return null;
		if (index === 0 && itemStat.isDirectory() === false) return null;
		if (index > 0 && index < chain.length - 1 && itemStat.isDirectory() === false) return null;
		lastStat = itemStat;
	}
	if (lastStat === null) return null;
	return {
		path: current,
		stat: lastStat
	};
}
/** try_files 语义：文件本身 → 目录下 index.html；未命中且请求路径没有扩展名时回落 200.html */
async function resolveRequestedFile(webRoot, segments) {
	const direct = await inspectPath(webRoot, segments);
	if (direct !== null) {
		if (direct.stat.isFile()) return direct;
		if (direct.stat.isDirectory()) {
			const directoryIndex = await inspectPath(webRoot, [...segments, "index.html"]);
			if (directoryIndex !== null && directoryIndex.stat.isFile()) return directoryIndex;
		}
	}
	if (extname(segments[segments.length - 1] ?? "") !== "") return null;
	const fallback = await inspectPath(webRoot, ["200.html"]);
	if (fallback !== null && fallback.stat.isFile()) return fallback;
	const indexFallback = await inspectPath(webRoot, ["index.html"]);
	if (indexFallback !== null && indexFallback.stat.isFile()) return indexFallback;
	return null;
}
function buildRtcPage() {
	return new Response(BOX_RTC_PAGE_HTML, {
		status: 200,
		headers: {
			"Content-Type": "text/html; charset=utf-8",
			"Cache-Control": "no-store",
			"X-Content-Type-Options": "nosniff"
		}
	});
}
function buildMigrationPage() {
	return new Response("<!doctype html><html><head><meta charset=\"utf-8\"><title>RabbiX Migration</title></head><body></body></html>", {
		status: 200,
		headers: {
			"Content-Type": "text/html; charset=utf-8",
			"Cache-Control": "no-store",
			"X-Content-Type-Options": "nosniff"
		}
	});
}
async function handler(context, request) {
	const method = request.method.toUpperCase();
	if (method !== "GET" && method !== "HEAD") return textResponse(405, "Method Not Allowed", { Allow: "GET, HEAD" });
	let pathString;
	try {
		pathString = new URL(request.url).pathname;
	} catch {
		return notFoundResponse();
	}
	if ((request.headers.get("host") ?? "") !== "localhost:" + String(globalThis.electronPort ?? "")) return notFoundResponse();
	if (pathString === BOX_RTC_PAGE_PATH) return buildRtcPage();
	if (pathString === MIGRATION_PAGE_PATH) return buildMigrationPage();
	const rawSegments = pathString.split("/");
	const relativeSegments = [];
	for (const rawSegment of rawSegments) {
		if (rawSegment === "") continue;
		let decodedSegment;
		try {
			decodedSegment = decodeURIComponent(rawSegment);
		} catch {
			return notFoundResponse();
		}
		if (decodedSegment === "" || decodedSegment === ".") continue;
		if (decodedSegment === ".." || decodedSegment.includes("/") || decodedSegment.includes("\\") || decodedSegment.includes("\0") || decodedSegment.includes(":")) return notFoundResponse();
		relativeSegments.push(decodedSegment);
	}
	const inspected = await resolveRequestedFile(resolve(globalThis.appPublicPath || globalThis.appRootPath, "web"), relativeSegments);
	if (inspected === null) return notFoundResponse();
	const fileExtension = extname(inspected.path).toLowerCase().replace(/^\./, "");
	const contentType = MIME_TYPES[fileExtension];
	if (contentType === void 0) return notFoundResponse();
	const isNuxtAsset = relativeSegments[0] === "_nuxt";
	const headers = {
		"Content-Type": contentType,
		"Cache-Control": fileExtension === "html" ? HTML_CACHE_CONTROL : isNuxtAsset ? IMMUTABLE_CACHE_CONTROL : DEFAULT_CACHE_CONTROL,
		"X-Content-Type-Options": "nosniff"
	};
	if (method === "HEAD") return new Response(null, {
		status: 200,
		headers
	});
	let body;
	try {
		const source = await readFile(inspected.path);
		body = new Uint8Array(source.byteLength);
		body.set(source);
	} catch {
		return notFoundResponse();
	}
	return new Response(body, {
		status: 200,
		headers
	});
}
//#endregion
export { Meta, handler };

//# sourceMappingURL=data:application/json;charset=utf-8;base64,eyJ2ZXJzaW9uIjozLCJmaWxlIjoiXy4uLl8ucmF3LUQ3MXpUUGs0LmpzIiwibmFtZXMiOltdLCJzb3VyY2VzIjpbIi4uLy4uL2FwcC91dGlscy9ib3gtcnRjLXBhZ2UudHMiLCIuLi8uLi9hcHAvbW9kdWxlcy9bLi4uXS5yYXcudHMiXSwic291cmNlc0NvbnRlbnQiOlsiLyoqXG4gKiDpmpDol48gUlRDIOWuv+S4u+mhte+8iG5vIGV4dGVybmFsIGRlcHPvvInjgIJcbiAqXG4gKiDor6XpobXpnaLot5HlnKggcGFydGl0aW9uICdib3gtcnRjJyDnmoTpmpDol48gQnJvd3NlcldpbmRvdyDph4zvvIzotJ/otKPvvJpcbiAqIDEuIOi9ruivouacrOacuuWFpeermeS/oeS7pO+8iG9mZmVy77yJ77yM5bu656uLIFJUQ1BlZXJDb25uZWN0aW9uIOW5tuWbnuS8oCBhbnN3ZXLvvJtcbiAqIDIuIOmAmui/hyBEYXRhQ2hhbm5lbCDmjqXmlLbmn6XnnIvnq68gUlBD77yM6L2s5Y+R5Yiw5pys5py6IGJveCDnq6/ngrnvvJtcbiAqIDMuIOi9ruivouacrOacuuS6i+S7tumYn+WIl+W5tuW5v+aSree7meaJgOacieW3suaJk+W8gOeahOaVsOaNrumAmumBk++8m1xuICogNC4g5oeS5Yqg6L295bGP5bmV6YeH6ZuG6KeG6aKR6L2o5bm25oyC5Yiw5q+P5LiqIHBlZXIgY29ubmVjdGlvbuOAglxuICog6aG16Z2i6Ieq6Lqr5rKh5pyJIFVJ77yM5Lu75L2V5aSx6LSl6YO95Y+q6K6w5b2V5pel5b+X77yM5LiN6IO95b2x5ZON5pWw5o2u6YCa6YGT44CCXG4gKi9cbmV4cG9ydCBjb25zdCBCT1hfUlRDX1BBR0VfSFRNTCA9IGA8IWRvY3R5cGUgaHRtbD5cbjxodG1sIGxhbmc9XCJlblwiPlxuPGhlYWQ+XG48bWV0YSBjaGFyc2V0PVwidXRmLThcIj5cbjx0aXRsZT5Cb3ggUlRDIEhvc3Q8L3RpdGxlPlxuPC9oZWFkPlxuPGJvZHk+XG48c2NyaXB0PlxuKGZ1bmN0aW9uICgpIHtcbiAgJ3VzZSBzdHJpY3QnO1xuXG4gIHZhciB0b2tlbiA9IG5ldyBVUkxTZWFyY2hQYXJhbXMod2luZG93LmxvY2F0aW9uLnNlYXJjaCkuZ2V0KCd0b2tlbicpIHx8ICcnO1xuICB2YXIgcGVlcnMgPSBuZXcgTWFwKCk7XG4gIHZhciBldmVudEN1cnNvciA9IDA7XG4gIC8vIOaWsOmAmumBk+W7uueri+WQjuS4i+S4gOasoei9ruivouWFiOS7pSBjdXJzb3IgMCDmiormuLjmoIflr7npvZDliLDmnIDmlrDvvIzpgb/lhY3miorml6fkuovku7bph43mlL7nu5nmlrDmn6XnnIvnq69cbiAgdmFyIGV2ZW50Q3Vyc29yTmVlZHNTeW5jID0gdHJ1ZTtcbiAgdmFyIGNoYW5uZWxXYXNPcGVuID0gZmFsc2U7XG4gIHZhciBzaWduYWxQb2xsaW5nID0gZmFsc2U7XG4gIHZhciBldmVudFBvbGxpbmcgPSBmYWxzZTtcbiAgdmFyIHNjcmVlblN0cmVhbSA9IG51bGw7XG4gIHZhciBzY3JlZW5UcmFjayA9IG51bGw7XG4gIHZhciBzY3JlZW5SZXF1ZXN0aW5nUHJvbWlzZSA9IG51bGw7XG4gIHZhciBsYXN0U2NyZWVuUmVxdWVzdEF0ID0gMDtcbiAgdmFyIGxhc3RPZmZlckF0ID0gMDtcbiAgdmFyIFNDUkVFTl9SRVRSWV9JTlRFUlZBTF9NUyA9IDUwMDA7XG4gIHZhciBJQ0VfR0FUSEVSSU5HX1RJTUVPVVRfTVMgPSAxNTAwO1xuICB2YXIgRElTQ09OTkVDVF9HUkFDRV9NUyA9IDQwMDA7XG4gIHZhciBTSUdOQUxfUE9MTF9GQVNUX01TID0gMjUwO1xuICB2YXIgU0lHTkFMX1BPTExfSURMRV9NUyA9IDUwMDtcbiAgdmFyIE9GRkVSX0ZBU1RfV0lORE9XX01TID0gMjAwMDtcbiAgLy8gQ2hyb21pdW0g55qEIFJUQ0RhdGFDaGFubmVsIOWNleW4p+S4iumZkOWunua1i+S4uiAyNTZLaULvvJvotoXov4fkuIrpmZDml7YgZGMuc2VuZCDkvJrmipvplJnjgIJcbiAgLy8g5Zug5q2k5Y2V5bin6LaF6L+H5a6J5YWo6ZiI5YC85pe25oyJIFVURi04IOWtl+iKguaLhuaIkOWkmuS4qiBjaHVuayDluKfvvIjmr4/mrKHoh7PlpJogMzJLaUIg5Y6f5aeL5paH5pys77yMXG4gIC8vIOi9rOS5ieWQjuS7jei/nOS9juS6jiAyNTZLaULvvInvvIznlLHmn6XnnIvnq6/mjIkgY2h1bmsgaWQg6YeN5paw57uE6KOF44CCXG4gIHZhciBGUkFNRV9TQUZFX0JZVEVTID0gMTI4ICogMTAyNDtcbiAgdmFyIEZSQU1FX0NIVU5LX0JZVEVTID0gMzIgKiAxMDI0O1xuICB2YXIgbmV4dENodW5rRnJhbWVJZCA9IDE7XG5cbiAgdmFyIE1FVEhPRF9QQVRIUyA9IG5ldyBNYXAoW1xuICAgIFsnaGVsbG8nLCAnL2JveC9ob3N0L3N0YXR1cy5hY3Rpb24udHMnXSxcbiAgICBbJ2hpc3RvcnknLCAnL2JveC9ob3N0L2NoYXQvaGlzdG9yeS5hY3Rpb24udHMnXSxcbiAgICBbJ3NlbmQnLCAnL2JveC9ob3N0L2NoYXQvc2VuZC5hY3Rpb24udHMnXSxcbiAgICBbJ2Fib3J0JywgJy9ib3gvaG9zdC9jaGF0L2Fib3J0LmFjdGlvbi50cyddLFxuICAgIFsnc2Vzc2lvbnMubGlzdCcsICcvYm94L2hvc3Qvc2Vzc2lvbnMvbGlzdC5hY3Rpb24udHMnXSxcbiAgICBbJ3Nlc3Npb25zLnJlY29yZHMnLCAnL2JveC9ob3N0L3Nlc3Npb25zL3JlY29yZHMuYWN0aW9uLnRzJ10sXG4gICAgWydzZXNzaW9ucy5tZXNzYWdlcycsICcvYm94L2hvc3Qvc2Vzc2lvbnMvbWVzc2FnZXMuYWN0aW9uLnRzJ10sXG4gICAgWydzZXJ2YW50LmFjaycsICcvYm94L2hvc3Qvc2Vzc2lvbnMvYWNrLmFjdGlvbi50cyddLFxuICAgIFsnc2xhc2gubGlzdCcsICcvYm94L2hvc3QvY2hhdC9zbGFzaC1saXN0LmFjdGlvbi50cyddLFxuICAgIFsnd29ya3NwYWNlLmxpc3QnLCAnL2JveC9ob3N0L3dvcmtzcGFjZS9saXN0LmFjdGlvbi50cyddLFxuICAgIFsnd29ya3NwYWNlLmVycm9ycycsICcvYm94L2hvc3Qvd29ya3NwYWNlL2Vycm9ycy5hY3Rpb24udHMnXSxcbiAgICBbJ3F1ZXN0aW9uLmFuc3dlcicsICcvYm94L2hvc3QvY2hhdC9hbnN3ZXItcXVlc3Rpb24uYWN0aW9uLnRzJ10sXG4gICAgWydxdWV1ZScsICcvYm94L2hvc3QvY2hhdC9xdWV1ZS5hY3Rpb24udHMnXSxcbiAgICBbJ21vZGVsLWNvbmZpZy5yZWFkJywgJy9ib3gvaG9zdC9tb2RlbC1jb25maWcvcmVhZC5hY3Rpb24udHMnXSxcbiAgICBbJ21vZGVsLWNvbmZpZy53cml0ZScsICcvYm94L2hvc3QvbW9kZWwtY29uZmlnL3dyaXRlLmFjdGlvbi50cyddLFxuICAgIFsnbW9kZWwtY29uZmlnLmRpc2NvdmVyJywgJy9ib3gvaG9zdC9tb2RlbC1jb25maWcvZGlzY292ZXIuYWN0aW9uLnRzJ10sXG4gICAgWydjb25uZWN0b3JzLnJlYWQnLCAnL2JveC9ob3N0L2Nvbm5lY3RvcnMvcmVhZC5hY3Rpb24udHMnXSxcbiAgICBbJ2Nvbm5lY3RvcnMud3JpdGUnLCAnL2JveC9ob3N0L2Nvbm5lY3RvcnMvd3JpdGUuYWN0aW9uLnRzJ10sXG4gICAgWydjb25uZWN0b3JzLnN0YXR1cycsICcvYm94L2hvc3QvY29ubmVjdG9ycy9zdGF0dXMuYWN0aW9uLnRzJ10sXG4gICAgWydjb25uZWN0b3JzLndlY2hhdC5xcmNvZGUnLCAnL2JveC9ob3N0L2Nvbm5lY3RvcnMvd2VjaGF0L3FyY29kZS5hY3Rpb24udHMnXVxuICBdKTtcblxuICAvLyDml6Xlv5fph4znmoTplJnor6/mlofmnKzkuI3og73luKblh7ogdG9rZW4g5p+l6K+i5Y+C5pWw77yI5L6L5aaCIGZldGNoL1VSTCDplJnor6/kvJrlm57mmL7lrozmlbTlnLDlnYDvvIlcbiAgZnVuY3Rpb24gcmVkYWN0VG9rZW4odGV4dCkge1xuICAgIHJldHVybiBTdHJpbmcodGV4dCkucmVwbGFjZSgvKFs/Jl10b2tlbj0pW14mI1xcXFxzJ1wiXSovZ2ksICckMSoqKicpO1xuICB9XG5cbiAgZnVuY3Rpb24gZXJyb3JNZXNzYWdlKGVycm9yKSB7XG4gICAgdmFyIG1lc3NhZ2UgPSBlcnJvciAmJiBlcnJvci5tZXNzYWdlID8gZXJyb3IubWVzc2FnZSA6IFN0cmluZyhlcnJvcik7XG4gICAgcmV0dXJuIHJlZGFjdFRva2VuKG1lc3NhZ2UpO1xuICB9XG5cbiAgZnVuY3Rpb24gYXBpKHBhdGgsIHBhcmFtcykge1xuICAgIHJldHVybiBmZXRjaChwYXRoLCB7XG4gICAgICBtZXRob2Q6ICdQT1NUJyxcbiAgICAgIGhlYWRlcnM6IHtcbiAgICAgICAgJ0NvbnRlbnQtVHlwZSc6ICdhcHBsaWNhdGlvbi9qc29uJyxcbiAgICAgICAgJ1gtRWxlY3Ryb24tVG9rZW4nOiB0b2tlblxuICAgICAgfSxcbiAgICAgIGJvZHk6IEpTT04uc3RyaW5naWZ5KHBhcmFtcyB8fCB7fSlcbiAgICB9KS50aGVuKGZ1bmN0aW9uIChyZXNwb25zZSkge1xuICAgICAgcmV0dXJuIHJlc3BvbnNlLmpzb24oKS5jYXRjaChmdW5jdGlvbiAoKSB7XG4gICAgICAgIHJldHVybiBudWxsO1xuICAgICAgfSkudGhlbihmdW5jdGlvbiAoYm9keSkge1xuICAgICAgICBpZiAoYm9keSAmJiBib2R5LnN1Y2Nlc3MpIHJldHVybiBib2R5LmRhdGE7XG4gICAgICAgIHZhciBlcnJvckluZm8gPSBib2R5ICYmIGJvZHkuZXJyb3IgPyBib2R5LmVycm9yIDoge307XG4gICAgICAgIC8vIE1pbGtpbyDlpLHotKXmiorkuJrliqHor7TmmI7mlL7lnKggZGF0YS5tZXNzYWdlIC8gZGF0YS5yZWFzb27vvIjkvovlpoLpmYTku7bkv53lrZjlpLHotKXljp/lm6DvvInvvIzpgJDlsYLlj5blh7rlho3lhZzlupXplJnor6/noIFcbiAgICAgICAgdmFyIGVycm9yRGF0YSA9IGVycm9ySW5mby5kYXRhICYmIHR5cGVvZiBlcnJvckluZm8uZGF0YSA9PT0gJ29iamVjdCcgPyBlcnJvckluZm8uZGF0YSA6IHt9O1xuICAgICAgICB2YXIgbWVzc2FnZSA9IGVycm9ySW5mby5tZXNzYWdlIHx8IGVycm9yRGF0YS5tZXNzYWdlIHx8IGVycm9yRGF0YS5yZWFzb24gfHwgZXJyb3JJbmZvLnJlYXNvbiB8fCBlcnJvckluZm8uY29kZSB8fCAoJ0hUVFAgJyArIHJlc3BvbnNlLnN0YXR1cyk7XG4gICAgICAgIHZhciBlcnJvciA9IG5ldyBFcnJvcihtZXNzYWdlKTtcbiAgICAgICAgZXJyb3IuY29kZSA9IGVycm9ySW5mby5jb2RlIHx8ICgnSFRUUF8nICsgcmVzcG9uc2Uuc3RhdHVzKTtcbiAgICAgICAgdGhyb3cgZXJyb3I7XG4gICAgICB9KTtcbiAgICB9KTtcbiAgfVxuXG4gIGZ1bmN0aW9uIGF0dGFjaFNjcmVlblRyYWNrKHBlZXIpIHtcbiAgICBpZiAoIXNjcmVlblRyYWNrIHx8ICFzY3JlZW5TdHJlYW0gfHwgcGVlci5zY3JlZW5BdHRhY2hlZCkgcmV0dXJuO1xuICAgIHRyeSB7XG4gICAgICBwZWVyLnBjLmFkZFRyYWNrKHNjcmVlblRyYWNrLCBzY3JlZW5TdHJlYW0pO1xuICAgICAgcGVlci5zY3JlZW5BdHRhY2hlZCA9IHRydWU7XG4gICAgfSBjYXRjaCAoZXJyb3IpIHtcbiAgICAgIGNvbnNvbGUud2FybignW2JveC1ydGNdIGF0dGFjaCBzY3JlZW4gdHJhY2sgZmFpbGVkOicsIGVycm9yTWVzc2FnZShlcnJvcikpO1xuICAgICAgcmV0dXJuO1xuICAgIH1cbiAgICAvLyDlt7Lnu4/lj5Hov4cgYW5zd2VyIOeahOi/nuaOpe+8muaWsOWKoOeahOi9qOS4jeS8muiHquWKqOeUn+aViO+8jOmcgOimgemAmui/h+W3suaJk+W8gOeahOaVsOaNrumAmumBk+WBmuS4gOasoemHjeWNj+WVhu+8jFxuICAgIC8vIOWQpuWImemmlui/nuaXtumHh+mbhuaFouS6juetieW+heeql+WPo+eahCB2aWV3ZXIg5Lya5rC46L+c5pS25LiN5Yiw5bGP5bmV55S76Z2iXG4gICAgaWYgKHBlZXIuYW5zd2VyZWQgJiYgcGVlci5kYyAmJiBwZWVyLmRjLnJlYWR5U3RhdGUgPT09ICdvcGVuJykgcmVuZWdvdGlhdGVTY3JlZW4ocGVlcik7XG4gIH1cblxuICBmdW5jdGlvbiByZW5lZ290aWF0ZVNjcmVlbihwZWVyKSB7XG4gICAgaWYgKCFwZWVyIHx8IHBlZXIucmVuZWdvdGlhdGluZykgcmV0dXJuO1xuICAgIGlmICghcGVlci5wYyB8fCAhcGVlci5kYyB8fCBwZWVyLmRjLnJlYWR5U3RhdGUgIT09ICdvcGVuJykgcmV0dXJuO1xuICAgIHBlZXIucmVuZWdvdGlhdGluZyA9IHRydWU7XG4gICAgcGVlci5wYy5jcmVhdGVPZmZlcigpLnRoZW4oZnVuY3Rpb24gKG9mZmVyKSB7XG4gICAgICByZXR1cm4gcGVlci5wYy5zZXRMb2NhbERlc2NyaXB0aW9uKG9mZmVyKTtcbiAgICB9KS50aGVuKGZ1bmN0aW9uICgpIHtcbiAgICAgIHJldHVybiB3YWl0Rm9ySWNlR2F0aGVyaW5nKHBlZXIucGMpO1xuICAgIH0pLnRoZW4oZnVuY3Rpb24gKCkge1xuICAgICAgaWYgKCFwZWVyLmRjIHx8IHBlZXIuZGMucmVhZHlTdGF0ZSAhPT0gJ29wZW4nKSB7XG4gICAgICAgIHBlZXIucmVuZWdvdGlhdGluZyA9IGZhbHNlO1xuICAgICAgICByZXR1cm47XG4gICAgICB9XG4gICAgICB2YXIgZGVzY3JpcHRpb24gPSBwZWVyLnBjLmxvY2FsRGVzY3JpcHRpb247XG4gICAgICBpZiAoIWRlc2NyaXB0aW9uIHx8ICFkZXNjcmlwdGlvbi5zZHApIHtcbiAgICAgICAgcGVlci5yZW5lZ290aWF0aW5nID0gZmFsc2U7XG4gICAgICAgIHJldHVybjtcbiAgICAgIH1cbiAgICAgIHNlbmRGcmFtZShwZWVyLmRjLCB7IGtpbmQ6ICdyZW5lZ290aWF0ZScsIHNkcDogZGVzY3JpcHRpb24uc2RwIH0pO1xuICAgIH0pLmNhdGNoKGZ1bmN0aW9uIChlcnJvcikge1xuICAgICAgcGVlci5yZW5lZ290aWF0aW5nID0gZmFsc2U7XG4gICAgICBjb25zb2xlLndhcm4oJ1tib3gtcnRjXSBzY3JlZW4gcmVuZWdvdGlhdGlvbiBmYWlsZWQ6JywgZXJyb3JNZXNzYWdlKGVycm9yKSk7XG4gICAgfSk7XG4gIH1cblxuICBmdW5jdGlvbiBlbnN1cmVTY3JlZW5TdHJlYW0oKSB7XG4gICAgaWYgKHNjcmVlblRyYWNrKSByZXR1cm4gUHJvbWlzZS5yZXNvbHZlKCk7XG4gICAgaWYgKHNjcmVlblJlcXVlc3RpbmdQcm9taXNlKSByZXR1cm4gc2NyZWVuUmVxdWVzdGluZ1Byb21pc2U7XG4gICAgdmFyIG5vdyA9IERhdGUubm93KCk7XG4gICAgaWYgKG5vdyAtIGxhc3RTY3JlZW5SZXF1ZXN0QXQgPCBTQ1JFRU5fUkVUUllfSU5URVJWQUxfTVMpIHJldHVybiBQcm9taXNlLnJlc29sdmUoKTtcbiAgICBsYXN0U2NyZWVuUmVxdWVzdEF0ID0gbm93O1xuICAgIHNjcmVlblJlcXVlc3RpbmdQcm9taXNlID0gUHJvbWlzZS5yZXNvbHZlKCkudGhlbihmdW5jdGlvbiAoKSB7XG4gICAgICByZXR1cm4gbmF2aWdhdG9yLm1lZGlhRGV2aWNlcy5nZXREaXNwbGF5TWVkaWEoeyB2aWRlbzogeyBmcmFtZVJhdGU6IDE1IH0sIGF1ZGlvOiBmYWxzZSB9KTtcbiAgICB9KS50aGVuKGZ1bmN0aW9uIChzdHJlYW0pIHtcbiAgICAgIHNjcmVlblN0cmVhbSA9IHN0cmVhbTtcbiAgICAgIHNjcmVlblRyYWNrID0gc3RyZWFtLmdldFZpZGVvVHJhY2tzKClbMF0gfHwgbnVsbDtcbiAgICAgIGlmICghc2NyZWVuVHJhY2spIHtcbiAgICAgICAgdmFyIHRyYWNrcyA9IHN0cmVhbS5nZXRUcmFja3MoKTtcbiAgICAgICAgZm9yICh2YXIgaW5kZXggPSAwOyBpbmRleCA8IHRyYWNrcy5sZW5ndGg7IGluZGV4ICs9IDEpIHRyYWNrc1tpbmRleF0uc3RvcCgpO1xuICAgICAgICBzY3JlZW5TdHJlYW0gPSBudWxsO1xuICAgICAgICByZXR1cm47XG4gICAgICB9XG4gICAgICBzY3JlZW5UcmFjay5hZGRFdmVudExpc3RlbmVyKCdlbmRlZCcsIGZ1bmN0aW9uICgpIHtcbiAgICAgICAgc2NyZWVuVHJhY2sgPSBudWxsO1xuICAgICAgICBzY3JlZW5TdHJlYW0gPSBudWxsO1xuICAgICAgICBmb3IgKHZhciBwZWVyIG9mIHBlZXJzLnZhbHVlcygpKSBwZWVyLnNjcmVlbkF0dGFjaGVkID0gZmFsc2U7XG4gICAgICB9KTtcbiAgICAgIGZvciAodmFyIHBlZXIgb2YgcGVlcnMudmFsdWVzKCkpIGF0dGFjaFNjcmVlblRyYWNrKHBlZXIpO1xuICAgIH0pLmNhdGNoKGZ1bmN0aW9uIChlcnJvcikge1xuICAgICAgY29uc29sZS53YXJuKCdbYm94LXJ0Y10gZ2V0RGlzcGxheU1lZGlhIGZhaWxlZDonLCBlcnJvck1lc3NhZ2UoZXJyb3IpKTtcbiAgICB9KS5maW5hbGx5KGZ1bmN0aW9uICgpIHtcbiAgICAgIHNjcmVlblJlcXVlc3RpbmdQcm9taXNlID0gbnVsbDtcbiAgICB9KTtcbiAgICByZXR1cm4gc2NyZWVuUmVxdWVzdGluZ1Byb21pc2U7XG4gIH1cblxuICBmdW5jdGlvbiB3YWl0Rm9ySWNlR2F0aGVyaW5nKHBjKSB7XG4gICAgaWYgKHBjLmljZUdhdGhlcmluZ1N0YXRlID09PSAnY29tcGxldGUnKSByZXR1cm4gUHJvbWlzZS5yZXNvbHZlKCk7XG4gICAgcmV0dXJuIG5ldyBQcm9taXNlKGZ1bmN0aW9uIChyZXNvbHZlKSB7XG4gICAgICB2YXIgZG9uZSA9IGZhbHNlO1xuICAgICAgdmFyIHRpbWVyID0gc2V0VGltZW91dChmdW5jdGlvbiAoKSB7XG4gICAgICAgIGlmIChkb25lKSByZXR1cm47XG4gICAgICAgIGRvbmUgPSB0cnVlO1xuICAgICAgICBwYy5yZW1vdmVFdmVudExpc3RlbmVyKCdpY2VnYXRoZXJpbmdzdGF0ZWNoYW5nZScsIG9uU3RhdGVDaGFuZ2UpO1xuICAgICAgICByZXNvbHZlKCk7XG4gICAgICB9LCBJQ0VfR0FUSEVSSU5HX1RJTUVPVVRfTVMpO1xuICAgICAgZnVuY3Rpb24gb25TdGF0ZUNoYW5nZSgpIHtcbiAgICAgICAgaWYgKGRvbmUpIHJldHVybjtcbiAgICAgICAgaWYgKHBjLmljZUdhdGhlcmluZ1N0YXRlID09PSAnY29tcGxldGUnKSB7XG4gICAgICAgICAgZG9uZSA9IHRydWU7XG4gICAgICAgICAgY2xlYXJUaW1lb3V0KHRpbWVyKTtcbiAgICAgICAgICBwYy5yZW1vdmVFdmVudExpc3RlbmVyKCdpY2VnYXRoZXJpbmdzdGF0ZWNoYW5nZScsIG9uU3RhdGVDaGFuZ2UpO1xuICAgICAgICAgIHJlc29sdmUoKTtcbiAgICAgICAgfVxuICAgICAgfVxuICAgICAgcGMuYWRkRXZlbnRMaXN0ZW5lcignaWNlZ2F0aGVyaW5nc3RhdGVjaGFuZ2UnLCBvblN0YXRlQ2hhbmdlKTtcbiAgICB9KTtcbiAgfVxuXG4gIGZ1bmN0aW9uIGNsb3NlUGVlcihwZWVySWQsIHJlYXNvbikge1xuICAgIHZhciBwZWVyID0gcGVlcnMuZ2V0KHBlZXJJZCk7XG4gICAgaWYgKCFwZWVyKSByZXR1cm47XG4gICAgcGVlcnMuZGVsZXRlKHBlZXJJZCk7XG4gICAgaWYgKHBlZXIuZGlzY29ubmVjdFRpbWVyKSB7XG4gICAgICBjbGVhclRpbWVvdXQocGVlci5kaXNjb25uZWN0VGltZXIpO1xuICAgICAgcGVlci5kaXNjb25uZWN0VGltZXIgPSBudWxsO1xuICAgIH1cbiAgICBwZWVyLnBjLm9uY29ubmVjdGlvbnN0YXRlY2hhbmdlID0gbnVsbDtcbiAgICBwZWVyLnBjLm9uZGF0YWNoYW5uZWwgPSBudWxsO1xuICAgIGlmIChwZWVyLmRjKSB7XG4gICAgICBwZWVyLmRjLm9ubWVzc2FnZSA9IG51bGw7XG4gICAgICBwZWVyLmRjLm9uY2xvc2UgPSBudWxsO1xuICAgICAgdHJ5IHtcbiAgICAgICAgcGVlci5kYy5jbG9zZSgpO1xuICAgICAgfSBjYXRjaCAoZXJyb3IpIHtcbiAgICAgICAgY29uc29sZS53YXJuKCdbYm94LXJ0Y10gY2xvc2UgZGF0YSBjaGFubmVsIGZhaWxlZDonLCBlcnJvck1lc3NhZ2UoZXJyb3IpKTtcbiAgICAgIH1cbiAgICB9XG4gICAgaWYgKHBlZXIuZmlsZXNEYykge1xuICAgICAgcGVlci5maWxlc0RjLm9ubWVzc2FnZSA9IG51bGw7XG4gICAgICBwZWVyLmZpbGVzRGMub25jbG9zZSA9IG51bGw7XG4gICAgICB0cnkge1xuICAgICAgICBwZWVyLmZpbGVzRGMuY2xvc2UoKTtcbiAgICAgIH0gY2F0Y2ggKGVycm9yKSB7XG4gICAgICAgIGNvbnNvbGUud2FybignW2JveC1ydGNdIGNsb3NlIGZpbGVzIGRhdGEgY2hhbm5lbCBmYWlsZWQ6JywgZXJyb3JNZXNzYWdlKGVycm9yKSk7XG4gICAgICB9XG4gICAgfVxuICAgIHRyeSB7XG4gICAgICBwZWVyLnBjLmNsb3NlKCk7XG4gICAgfSBjYXRjaCAoZXJyb3IpIHtcbiAgICAgIGNvbnNvbGUud2FybignW2JveC1ydGNdIGNsb3NlIHBlZXIgY29ubmVjdGlvbiBmYWlsZWQ6JywgZXJyb3JNZXNzYWdlKGVycm9yKSk7XG4gICAgfVxuICAgIGNvbnNvbGUubG9nKCdbYm94LXJ0Y10gcGVlciBjbG9zZWQ6JywgcGVlcklkLCByZWFzb24pO1xuICB9XG5cbiAgZnVuY3Rpb24gdXRmOEJ5dGVMZW5ndGgodGV4dCkge1xuICAgIHZhciB0b3RhbCA9IDA7XG4gICAgZm9yICh2YXIgaW5kZXggPSAwOyBpbmRleCA8IHRleHQubGVuZ3RoOyBpbmRleCArPSAxKSB7XG4gICAgICB2YXIgY29kZSA9IHRleHQuY2hhckNvZGVBdChpbmRleCk7XG4gICAgICBpZiAoY29kZSA8IDB4ODApIHtcbiAgICAgICAgdG90YWwgKz0gMTtcbiAgICAgIH0gZWxzZSBpZiAoY29kZSA8IDB4ODAwKSB7XG4gICAgICAgIHRvdGFsICs9IDI7XG4gICAgICB9IGVsc2UgaWYgKGNvZGUgPj0gMHhkODAwICYmIGNvZGUgPD0gMHhkYmZmICYmIGluZGV4ICsgMSA8IHRleHQubGVuZ3RoKSB7XG4gICAgICAgIHZhciBuZXh0ID0gdGV4dC5jaGFyQ29kZUF0KGluZGV4ICsgMSk7XG4gICAgICAgIGlmIChuZXh0ID49IDB4ZGMwMCAmJiBuZXh0IDw9IDB4ZGZmZikge1xuICAgICAgICAgIHRvdGFsICs9IDQ7XG4gICAgICAgICAgaW5kZXggKz0gMTtcbiAgICAgICAgfSBlbHNlIHtcbiAgICAgICAgICB0b3RhbCArPSAzO1xuICAgICAgICB9XG4gICAgICB9IGVsc2Uge1xuICAgICAgICB0b3RhbCArPSAzO1xuICAgICAgfVxuICAgIH1cbiAgICByZXR1cm4gdG90YWw7XG4gIH1cblxuICAvLyDmjIkgVVRGLTgg5a2X6IqC6aKE566X5YiH5YiG5a2X56ym5Liy77yM5LiN5ouG5byA5Luj55CG5a+577yI5L+d6K+B5q+P5LiqIGNodW5rIOmDveaYr+WQiOazleWtl+espuS4su+8iVxuICBmdW5jdGlvbiBzcGxpdEZyYW1lVGV4dCh0ZXh0LCBtYXhCeXRlcykge1xuICAgIHZhciBjaHVua3MgPSBbXTtcbiAgICB2YXIgc3RhcnQgPSAwO1xuICAgIHZhciBieXRlcyA9IDA7XG4gICAgZm9yICh2YXIgaW5kZXggPSAwOyBpbmRleCA8IHRleHQubGVuZ3RoOyBpbmRleCArPSAxKSB7XG4gICAgICB2YXIgY29kZSA9IHRleHQuY2hhckNvZGVBdChpbmRleCk7XG4gICAgICB2YXIgc3RlcCA9IDE7XG4gICAgICB2YXIgY2hhckJ5dGVzID0gMTtcbiAgICAgIGlmIChjb2RlIDwgMHg4MCkge1xuICAgICAgICBjaGFyQnl0ZXMgPSAxO1xuICAgICAgfSBlbHNlIGlmIChjb2RlIDwgMHg4MDApIHtcbiAgICAgICAgY2hhckJ5dGVzID0gMjtcbiAgICAgIH0gZWxzZSBpZiAoY29kZSA+PSAweGQ4MDAgJiYgY29kZSA8PSAweGRiZmYgJiYgaW5kZXggKyAxIDwgdGV4dC5sZW5ndGgpIHtcbiAgICAgICAgdmFyIG5leHQgPSB0ZXh0LmNoYXJDb2RlQXQoaW5kZXggKyAxKTtcbiAgICAgICAgaWYgKG5leHQgPj0gMHhkYzAwICYmIG5leHQgPD0gMHhkZmZmKSB7XG4gICAgICAgICAgY2hhckJ5dGVzID0gNDtcbiAgICAgICAgICBzdGVwID0gMjtcbiAgICAgICAgfSBlbHNlIHtcbiAgICAgICAgICBjaGFyQnl0ZXMgPSAzO1xuICAgICAgICB9XG4gICAgICB9IGVsc2Uge1xuICAgICAgICBjaGFyQnl0ZXMgPSAzO1xuICAgICAgfVxuICAgICAgaWYgKGJ5dGVzICsgY2hhckJ5dGVzID4gbWF4Qnl0ZXMgJiYgaW5kZXggPiBzdGFydCkge1xuICAgICAgICBjaHVua3MucHVzaCh0ZXh0LnNsaWNlKHN0YXJ0LCBpbmRleCkpO1xuICAgICAgICBzdGFydCA9IGluZGV4O1xuICAgICAgICBieXRlcyA9IDA7XG4gICAgICB9XG4gICAgICBieXRlcyArPSBjaGFyQnl0ZXM7XG4gICAgICBpZiAoc3RlcCA9PT0gMikgaW5kZXggKz0gMTtcbiAgICB9XG4gICAgaWYgKHN0YXJ0IDwgdGV4dC5sZW5ndGgpIGNodW5rcy5wdXNoKHRleHQuc2xpY2Uoc3RhcnQpKTtcbiAgICByZXR1cm4gY2h1bmtzO1xuICB9XG5cbiAgZnVuY3Rpb24gc2VuZEZyYW1lKGRjLCBmcmFtZSkge1xuICAgIGlmICghZGMgfHwgZGMucmVhZHlTdGF0ZSAhPT0gJ29wZW4nKSByZXR1cm4gZmFsc2U7XG4gICAgdHJ5IHtcbiAgICAgIHZhciB0ZXh0ID0gSlNPTi5zdHJpbmdpZnkoZnJhbWUpO1xuICAgICAgaWYgKHV0ZjhCeXRlTGVuZ3RoKHRleHQpIDw9IEZSQU1FX1NBRkVfQllURVMpIHtcbiAgICAgICAgZGMuc2VuZCh0ZXh0KTtcbiAgICAgICAgcmV0dXJuIHRydWU7XG4gICAgICB9XG4gICAgICB2YXIgY2h1bmtzID0gc3BsaXRGcmFtZVRleHQodGV4dCwgRlJBTUVfQ0hVTktfQllURVMpO1xuICAgICAgdmFyIGNodW5rSWQgPSBuZXh0Q2h1bmtGcmFtZUlkO1xuICAgICAgbmV4dENodW5rRnJhbWVJZCArPSAxO1xuICAgICAgZm9yICh2YXIgaW5kZXggPSAwOyBpbmRleCA8IGNodW5rcy5sZW5ndGg7IGluZGV4ICs9IDEpIHtcbiAgICAgICAgZGMuc2VuZChKU09OLnN0cmluZ2lmeSh7IGtpbmQ6ICdjaHVuaycsIGlkOiBjaHVua0lkLCBpbmRleDogaW5kZXgsIHRvdGFsOiBjaHVua3MubGVuZ3RoLCBkYXRhOiBjaHVua3NbaW5kZXhdIH0pKTtcbiAgICAgIH1cbiAgICAgIHJldHVybiB0cnVlO1xuICAgIH0gY2F0Y2ggKGVycm9yKSB7XG4gICAgICBjb25zb2xlLndhcm4oJ1tib3gtcnRjXSBzZW5kIGZyYW1lIGZhaWxlZDonLCBlcnJvck1lc3NhZ2UoZXJyb3IpKTtcbiAgICAgIHJldHVybiBmYWxzZTtcbiAgICB9XG4gIH1cblxuICAvLyDlk43lupTlj5HpgIHlpLHotKXml7booaXlj5HkuIDkuKrlsI/nmoTplJnor6/luKfvvIzorqnmn6XnnIvnq6/nq4vljbMgcmVqZWN077yM6ICM5LiN5piv562J5YiwIDMwIOenkuivt+axgui2heaXtlxuICBmdW5jdGlvbiBzZW5kUmVzcG9uc2VGcmFtZShkYywgcmVzcG9uc2UpIHtcbiAgICBpZiAoc2VuZEZyYW1lKGRjLCByZXNwb25zZSkpIHJldHVybiB0cnVlO1xuICAgIGlmIChyZXNwb25zZS5raW5kID09PSAncmVzJyAmJiByZXNwb25zZS5vayA9PT0gdHJ1ZSkge1xuICAgICAgcmV0dXJuIHNlbmRGcmFtZShkYywge1xuICAgICAgICBraW5kOiAncmVzJyxcbiAgICAgICAgaWQ6IHJlc3BvbnNlLmlkLFxuICAgICAgICBvazogZmFsc2UsXG4gICAgICAgIGVycm9yOiB7IGNvZGU6ICdSRVNQT05TRV9TRU5EX0ZBSUxFRCcsIG1lc3NhZ2U6ICfmnLrnrrHlk43lupTlj5HpgIHlpLHotKUnIH1cbiAgICAgIH0pO1xuICAgIH1cbiAgICByZXR1cm4gZmFsc2U7XG4gIH1cblxuICBmdW5jdGlvbiBidWlsZFJwY1BhcmFtcyhtZXRob2QsIHBhcmFtcykge1xuICAgIGlmIChtZXRob2QgPT09ICdzZW5kJykge1xuICAgICAgdmFyIGF0dGFjaG1lbnRzID0gW107XG4gICAgICBpZiAoQXJyYXkuaXNBcnJheShwYXJhbXMuYXR0YWNobWVudHMpKSB7XG4gICAgICAgIGZvciAodmFyIGF0dGFjaG1lbnRJbmRleCA9IDA7IGF0dGFjaG1lbnRJbmRleCA8IHBhcmFtcy5hdHRhY2htZW50cy5sZW5ndGg7IGF0dGFjaG1lbnRJbmRleCArPSAxKSB7XG4gICAgICAgICAgdmFyIGF0dGFjaG1lbnRJdGVtID0gcGFyYW1zLmF0dGFjaG1lbnRzW2F0dGFjaG1lbnRJbmRleF07XG4gICAgICAgICAgaWYgKFxuICAgICAgICAgICAgYXR0YWNobWVudEl0ZW1cbiAgICAgICAgICAgICYmIHR5cGVvZiBhdHRhY2htZW50SXRlbS5wYXRoID09PSAnc3RyaW5nJ1xuICAgICAgICAgICAgJiYgdHlwZW9mIGF0dGFjaG1lbnRJdGVtLm5hbWUgPT09ICdzdHJpbmcnXG4gICAgICAgICAgICAmJiB0eXBlb2YgYXR0YWNobWVudEl0ZW0ubWltZSA9PT0gJ3N0cmluZydcbiAgICAgICAgICApIHtcbiAgICAgICAgICAgIGF0dGFjaG1lbnRzLnB1c2goeyBwYXRoOiBhdHRhY2htZW50SXRlbS5wYXRoLCBuYW1lOiBhdHRhY2htZW50SXRlbS5uYW1lLCBtaW1lOiBhdHRhY2htZW50SXRlbS5taW1lIH0pO1xuICAgICAgICAgIH1cbiAgICAgICAgfVxuICAgICAgfVxuICAgICAgcmV0dXJuIHtcbiAgICAgICAgdGV4dDogdHlwZW9mIHBhcmFtcy50ZXh0ID09PSAnc3RyaW5nJyA/IHBhcmFtcy50ZXh0IDogJycsXG4gICAgICAgIGF0dGFjaG1lbnRzOiBhdHRhY2htZW50c1xuICAgICAgfTtcbiAgICB9XG4gICAgaWYgKG1ldGhvZCA9PT0gJ3Nlc3Npb25zLmxpc3QnKSB7XG4gICAgICB2YXIgc2Vzc2lvbkxpc3RQYXlsb2FkID0gcGFyYW1zLnNjb3BlID09PSAnYWxsJyA/IHsgc2NvcGU6ICdhbGwnIH0gOiB7fTtcbiAgICAgIC8vIOS8muivneWIl+ihqOeahOetm+mAieS4jua4uOagh+WIhumhteWPguaVsO+8muWPqumAj+S8oOexu+Wei+WQiOazleeahOWAvO+8jOWuv+S4u+WGjeaMieWQjOS4gOWPo+W+hOagoemqjFxuICAgICAgaWYgKHBhcmFtcy5vcmlnaW4gPT09ICdzZXJ2YW50JyB8fCBwYXJhbXMub3JpZ2luID09PSAnYWxsJykgc2Vzc2lvbkxpc3RQYXlsb2FkLm9yaWdpbiA9IHBhcmFtcy5vcmlnaW47XG4gICAgICBpZiAodHlwZW9mIHBhcmFtcy5zaW5jZSA9PT0gJ251bWJlcicgJiYgaXNGaW5pdGUocGFyYW1zLnNpbmNlKSAmJiBwYXJhbXMuc2luY2UgPj0gMCkgc2Vzc2lvbkxpc3RQYXlsb2FkLnNpbmNlID0gcGFyYW1zLnNpbmNlO1xuICAgICAgaWYgKHR5cGVvZiBwYXJhbXMubGltaXQgPT09ICdudW1iZXInICYmIGlzRmluaXRlKHBhcmFtcy5saW1pdCkgJiYgcGFyYW1zLmxpbWl0ID49IDEpIHNlc3Npb25MaXN0UGF5bG9hZC5saW1pdCA9IE1hdGguZmxvb3IocGFyYW1zLmxpbWl0KTtcbiAgICAgIGlmICh0eXBlb2YgcGFyYW1zLmJlZm9yZUxhc3RNZXNzYWdlQXQgPT09ICdudW1iZXInICYmIGlzRmluaXRlKHBhcmFtcy5iZWZvcmVMYXN0TWVzc2FnZUF0KSAmJiBwYXJhbXMuYmVmb3JlTGFzdE1lc3NhZ2VBdCA+PSAwKSBzZXNzaW9uTGlzdFBheWxvYWQuYmVmb3JlTGFzdE1lc3NhZ2VBdCA9IHBhcmFtcy5iZWZvcmVMYXN0TWVzc2FnZUF0O1xuICAgICAgaWYgKHR5cGVvZiBwYXJhbXMuYmVmb3JlSWQgPT09ICdzdHJpbmcnICYmIHBhcmFtcy5iZWZvcmVJZCAhPT0gJycgJiYgcGFyYW1zLmJlZm9yZUlkLmxlbmd0aCA8PSAxMjgpIHNlc3Npb25MaXN0UGF5bG9hZC5iZWZvcmVJZCA9IHBhcmFtcy5iZWZvcmVJZDtcbiAgICAgIHJldHVybiBzZXNzaW9uTGlzdFBheWxvYWQ7XG4gICAgfVxuICAgIGlmIChtZXRob2QgPT09ICdzZXNzaW9ucy5yZWNvcmRzJyB8fCBtZXRob2QgPT09ICdzZXNzaW9ucy5tZXNzYWdlcycpIHtcbiAgICAgIHZhciBzZXNzaW9uUGF5bG9hZCA9IHsgc2Vzc2lvbklkOiBwYXJhbXMuc2Vzc2lvbklkIH07XG4gICAgICBpZiAocGFyYW1zLnNjb3BlID09PSAnYWxsJykgc2Vzc2lvblBheWxvYWQuc2NvcGUgPSAnYWxsJztcbiAgICAgIGlmIChtZXRob2QgPT09ICdzZXNzaW9ucy5tZXNzYWdlcycpIHtcbiAgICAgICAgLy8g5Lya6K+d5q2j5paH6K+75Y+W55qE5ri45qCH44CB5YiG6aG144CB6L276YeP5qih5byP5LiO5Y2V5p2h6K+m5oOF5Y+C5pWw5Y6f5qC36YCP5Lyg77yM5a6/5Li75oyJ5ZCM5LiA5aWX5Y+j5b6E5aSE55CGXG4gICAgICAgIGlmICh0eXBlb2YgcGFyYW1zLmFmdGVyU2VxID09PSAnbnVtYmVyJyAmJiBpc0Zpbml0ZShwYXJhbXMuYWZ0ZXJTZXEpICYmIHBhcmFtcy5hZnRlclNlcSA+PSAwKSBzZXNzaW9uUGF5bG9hZC5hZnRlclNlcSA9IE1hdGguZmxvb3IocGFyYW1zLmFmdGVyU2VxKTtcbiAgICAgICAgaWYgKHR5cGVvZiBwYXJhbXMuYmVmb3JlU2VxID09PSAnbnVtYmVyJyAmJiBpc0Zpbml0ZShwYXJhbXMuYmVmb3JlU2VxKSAmJiBwYXJhbXMuYmVmb3JlU2VxID49IDApIHNlc3Npb25QYXlsb2FkLmJlZm9yZVNlcSA9IE1hdGguZmxvb3IocGFyYW1zLmJlZm9yZVNlcSk7XG4gICAgICAgIGlmICh0eXBlb2YgcGFyYW1zLmxpbWl0ID09PSAnbnVtYmVyJyAmJiBpc0Zpbml0ZShwYXJhbXMubGltaXQpICYmIHBhcmFtcy5saW1pdCA+PSAxKSBzZXNzaW9uUGF5bG9hZC5saW1pdCA9IE1hdGguZmxvb3IocGFyYW1zLmxpbWl0KTtcbiAgICAgICAgaWYgKHBhcmFtcy5saWdodCA9PT0gdHJ1ZSkgc2Vzc2lvblBheWxvYWQubGlnaHQgPSB0cnVlO1xuICAgICAgICBpZiAodHlwZW9mIHBhcmFtcy5kZXRhaWxNZXNzYWdlSWQgPT09ICdzdHJpbmcnICYmIHBhcmFtcy5kZXRhaWxNZXNzYWdlSWQgIT09ICcnICYmIHBhcmFtcy5kZXRhaWxNZXNzYWdlSWQubGVuZ3RoIDw9IDEyOCkgc2Vzc2lvblBheWxvYWQuZGV0YWlsTWVzc2FnZUlkID0gcGFyYW1zLmRldGFpbE1lc3NhZ2VJZDtcbiAgICAgIH1cbiAgICAgIHJldHVybiBzZXNzaW9uUGF5bG9hZDtcbiAgICB9XG4gICAgaWYgKG1ldGhvZCA9PT0gJ3NlcnZhbnQuYWNrJykge1xuICAgICAgcmV0dXJuIHsgc2Vzc2lvbklkOiB0eXBlb2YgcGFyYW1zLnNlc3Npb25JZCA9PT0gJ3N0cmluZycgPyBwYXJhbXMuc2Vzc2lvbklkIDogJycgfTtcbiAgICB9XG4gICAgaWYgKG1ldGhvZCA9PT0gJ3dvcmtzcGFjZS5saXN0JykgcmV0dXJuIHsgcXVlcnk6IHR5cGVvZiBwYXJhbXMucXVlcnkgPT09ICdzdHJpbmcnID8gcGFyYW1zLnF1ZXJ5IDogJycgfTtcbiAgICBpZiAobWV0aG9kID09PSAnaGlzdG9yeScpIHtcbiAgICAgIHZhciBwYXlsb2FkID0ge307XG4gICAgICBpZiAocGFyYW1zLmJlZm9yZVNlcSAhPT0gdW5kZWZpbmVkICYmIHBhcmFtcy5iZWZvcmVTZXEgIT09IG51bGwpIHBheWxvYWQuYmVmb3JlU2VxID0gcGFyYW1zLmJlZm9yZVNlcTtcbiAgICAgIGlmIChwYXJhbXMubGltaXQgIT09IHVuZGVmaW5lZCAmJiBwYXJhbXMubGltaXQgIT09IG51bGwpIHBheWxvYWQubGltaXQgPSBwYXJhbXMubGltaXQ7XG4gICAgICByZXR1cm4gcGF5bG9hZDtcbiAgICB9XG4gICAgaWYgKG1ldGhvZCA9PT0gJ3F1ZXN0aW9uLmFuc3dlcicpIHtcbiAgICAgIHZhciBhbnN3ZXJzID0gW107XG4gICAgICBpZiAoQXJyYXkuaXNBcnJheShwYXJhbXMuYW5zd2VycykpIHtcbiAgICAgICAgZm9yICh2YXIgYW5zd2VySW5kZXggPSAwOyBhbnN3ZXJJbmRleCA8IHBhcmFtcy5hbnN3ZXJzLmxlbmd0aDsgYW5zd2VySW5kZXggKz0gMSkge1xuICAgICAgICAgIHZhciBhbnN3ZXIgPSBwYXJhbXMuYW5zd2Vyc1thbnN3ZXJJbmRleF07XG4gICAgICAgICAgaWYgKCFhbnN3ZXIgfHwgdHlwZW9mIGFuc3dlci5pZCAhPT0gJ3N0cmluZycgfHwgIUFycmF5LmlzQXJyYXkoYW5zd2VyLnNlbGVjdGVkKSkgY29udGludWU7XG4gICAgICAgICAgdmFyIHNlbGVjdGVkID0gW107XG4gICAgICAgICAgZm9yICh2YXIgbGFiZWxJbmRleCA9IDA7IGxhYmVsSW5kZXggPCBhbnN3ZXIuc2VsZWN0ZWQubGVuZ3RoOyBsYWJlbEluZGV4ICs9IDEpIHtcbiAgICAgICAgICAgIGlmICh0eXBlb2YgYW5zd2VyLnNlbGVjdGVkW2xhYmVsSW5kZXhdID09PSAnc3RyaW5nJykgc2VsZWN0ZWQucHVzaChhbnN3ZXIuc2VsZWN0ZWRbbGFiZWxJbmRleF0pO1xuICAgICAgICAgIH1cbiAgICAgICAgICB2YXIgbm9ybWFsaXplZEFuc3dlciA9IHsgaWQ6IGFuc3dlci5pZCwgc2VsZWN0ZWQ6IHNlbGVjdGVkIH07XG4gICAgICAgICAgaWYgKHR5cGVvZiBhbnN3ZXIuY3VzdG9tID09PSAnc3RyaW5nJyAmJiBhbnN3ZXIuY3VzdG9tICE9PSAnJykgbm9ybWFsaXplZEFuc3dlci5jdXN0b20gPSBhbnN3ZXIuY3VzdG9tO1xuICAgICAgICAgIGFuc3dlcnMucHVzaChub3JtYWxpemVkQW5zd2VyKTtcbiAgICAgICAgfVxuICAgICAgfVxuICAgICAgcmV0dXJuIHsgcmVxdWVzdElkOiB0eXBlb2YgcGFyYW1zLnJlcXVlc3RJZCA9PT0gJ3N0cmluZycgPyBwYXJhbXMucmVxdWVzdElkIDogJycsIGFuc3dlcnM6IGFuc3dlcnMgfTtcbiAgICB9XG4gICAgaWYgKG1ldGhvZCA9PT0gJ3F1ZXVlJykge1xuICAgICAgdmFyIHF1ZXVlT3AgPSBwYXJhbXMub3AgPT09ICdyZW1vdmUnIHx8IHBhcmFtcy5vcCA9PT0gJ3Jlb3JkZXInID8gcGFyYW1zLm9wIDogJyc7XG4gICAgICB2YXIgcXVldWVQYXlsb2FkID0geyBvcDogcXVldWVPcCB9O1xuICAgICAgaWYgKHF1ZXVlT3AgPT09ICdyZW1vdmUnICYmIHR5cGVvZiBwYXJhbXMudGFyZ2V0SWQgPT09ICdzdHJpbmcnKSBxdWV1ZVBheWxvYWQudGFyZ2V0SWQgPSBwYXJhbXMudGFyZ2V0SWQ7XG4gICAgICBpZiAocXVldWVPcCA9PT0gJ3Jlb3JkZXInICYmIEFycmF5LmlzQXJyYXkocGFyYW1zLm9yZGVyKSkge1xuICAgICAgICB2YXIgb3JkZXIgPSBbXTtcbiAgICAgICAgZm9yICh2YXIgb3JkZXJJbmRleCA9IDA7IG9yZGVySW5kZXggPCBwYXJhbXMub3JkZXIubGVuZ3RoOyBvcmRlckluZGV4ICs9IDEpIHtcbiAgICAgICAgICBpZiAodHlwZW9mIHBhcmFtcy5vcmRlcltvcmRlckluZGV4XSA9PT0gJ3N0cmluZycpIG9yZGVyLnB1c2gocGFyYW1zLm9yZGVyW29yZGVySW5kZXhdKTtcbiAgICAgICAgfVxuICAgICAgICBxdWV1ZVBheWxvYWQub3JkZXIgPSBvcmRlcjtcbiAgICAgIH1cbiAgICAgIHJldHVybiBxdWV1ZVBheWxvYWQ7XG4gICAgfVxuICAgIGlmIChtZXRob2QgPT09ICdtb2RlbC1jb25maWcud3JpdGUnKSB7XG4gICAgICAvLyDlhpnlhaXlj4LmlbDljp/moLfpgI/kvKDvvIzlrZfmrrXnlLHlrr/kuLvlhpnnq6/ngrkgc2NoZW1hIOagoemqjOW5tuijgeWJqlxuICAgICAgcmV0dXJuIHBhcmFtcyAmJiB0eXBlb2YgcGFyYW1zID09PSAnb2JqZWN0JyA/IHBhcmFtcyA6IHt9O1xuICAgIH1cbiAgICBpZiAobWV0aG9kID09PSAnbW9kZWwtY29uZmlnLmRpc2NvdmVyJykge1xuICAgICAgcmV0dXJuIHtcbiAgICAgICAgYXBpOiB0eXBlb2YgcGFyYW1zLmFwaSA9PT0gJ3N0cmluZycgPyBwYXJhbXMuYXBpIDogJycsXG4gICAgICAgIGJhc2VVcmw6IHR5cGVvZiBwYXJhbXMuYmFzZVVybCA9PT0gJ3N0cmluZycgPyBwYXJhbXMuYmFzZVVybCA6ICcnLFxuICAgICAgICBhcGlLZXk6IHR5cGVvZiBwYXJhbXMuYXBpS2V5ID09PSAnc3RyaW5nJyA/IHBhcmFtcy5hcGlLZXkgOiAnJyxcbiAgICAgICAgcHJvdmlkZXJJZDogdHlwZW9mIHBhcmFtcy5wcm92aWRlcklkID09PSAnc3RyaW5nJyA/IHBhcmFtcy5wcm92aWRlcklkIDogJydcbiAgICAgIH07XG4gICAgfVxuICAgIGlmIChtZXRob2QgPT09ICdjb25uZWN0b3JzLndyaXRlJykge1xuICAgICAgLy8g6L+e5o6l5Zmo5YaZ5YWl5Y+q6YCP5Lyg5bmz5Y+w5LiO6YWN572u5a2X5q6177yb5b2S5bGeIHVzZXJJZCDnlLHpmpDol4/pobXmjInlt7LorqTor4Hmn6XnnIvnq6/ouqvku73ms6jlhaXvvIzkuI3mjqXlj5fmn6XnnIvnq6/oh6rmiqVcbiAgICAgIHZhciBjb25uZWN0b3JMaXN0ID0gQXJyYXkuaXNBcnJheShwYXJhbXMuY29ubmVjdG9ycykgPyBwYXJhbXMuY29ubmVjdG9ycyA6IFtdO1xuICAgICAgdmFyIGNvbm5lY3RvcnMgPSBbXTtcbiAgICAgIGZvciAodmFyIGNvbm5lY3RvckluZGV4ID0gMDsgY29ubmVjdG9ySW5kZXggPCBjb25uZWN0b3JMaXN0Lmxlbmd0aDsgY29ubmVjdG9ySW5kZXggKz0gMSkge1xuICAgICAgICB2YXIgY29ubmVjdG9yID0gY29ubmVjdG9yTGlzdFtjb25uZWN0b3JJbmRleF07XG4gICAgICAgIGlmICghY29ubmVjdG9yIHx8IHR5cGVvZiBjb25uZWN0b3IgIT09ICdvYmplY3QnIHx8IEFycmF5LmlzQXJyYXkoY29ubmVjdG9yKSkgY29udGludWU7XG4gICAgICAgIHZhciBjb25maWcgPSBjb25uZWN0b3IuY29uZmlnICYmIHR5cGVvZiBjb25uZWN0b3IuY29uZmlnID09PSAnb2JqZWN0JyAmJiAhQXJyYXkuaXNBcnJheShjb25uZWN0b3IuY29uZmlnKSA/IGNvbm5lY3Rvci5jb25maWcgOiB7fTtcbiAgICAgICAgdmFyIGFsbG93ZWRJZHMgPSBbXTtcbiAgICAgICAgaWYgKEFycmF5LmlzQXJyYXkoY29uZmlnLmFsbG93ZWRJZHMpKSB7XG4gICAgICAgICAgZm9yICh2YXIgYWxsb3dlZEluZGV4ID0gMDsgYWxsb3dlZEluZGV4IDwgY29uZmlnLmFsbG93ZWRJZHMubGVuZ3RoOyBhbGxvd2VkSW5kZXggKz0gMSkge1xuICAgICAgICAgICAgaWYgKHR5cGVvZiBjb25maWcuYWxsb3dlZElkc1thbGxvd2VkSW5kZXhdID09PSAnc3RyaW5nJykgYWxsb3dlZElkcy5wdXNoKGNvbmZpZy5hbGxvd2VkSWRzW2FsbG93ZWRJbmRleF0pO1xuICAgICAgICAgIH1cbiAgICAgICAgfVxuICAgICAgICB2YXIgbm9ybWFsaXplZENvbmZpZyA9IHtcbiAgICAgICAgICBhcHBJZDogdHlwZW9mIGNvbmZpZy5hcHBJZCA9PT0gJ3N0cmluZycgPyBjb25maWcuYXBwSWQgOiAnJyxcbiAgICAgICAgICBhcHBTZWNyZXQ6IHR5cGVvZiBjb25maWcuYXBwU2VjcmV0ID09PSAnc3RyaW5nJyA/IGNvbmZpZy5hcHBTZWNyZXQgOiAnJyxcbiAgICAgICAgICBhbGxvd2VkSWRzOiBhbGxvd2VkSWRzXG4gICAgICAgIH07XG4gICAgICAgIGlmICh0eXBlb2YgY29uZmlnLnNlZ21lbnRNZXNzYWdlcyA9PT0gJ2Jvb2xlYW4nKSBub3JtYWxpemVkQ29uZmlnLnNlZ21lbnRNZXNzYWdlcyA9IGNvbmZpZy5zZWdtZW50TWVzc2FnZXM7XG4gICAgICAgIGlmIChjb25maWcuY2xlYXJTZWNyZXQgPT09IHRydWUpIG5vcm1hbGl6ZWRDb25maWcuY2xlYXJTZWNyZXQgPSB0cnVlO1xuICAgICAgICBjb25uZWN0b3JzLnB1c2goe1xuICAgICAgICAgIHBsYXRmb3JtOiB0eXBlb2YgY29ubmVjdG9yLnBsYXRmb3JtID09PSAnc3RyaW5nJyA/IGNvbm5lY3Rvci5wbGF0Zm9ybSA6ICcnLFxuICAgICAgICAgIG5hbWU6IHR5cGVvZiBjb25uZWN0b3IubmFtZSA9PT0gJ3N0cmluZycgPyBjb25uZWN0b3IubmFtZSA6ICcnLFxuICAgICAgICAgIGVuYWJsZWQ6IGNvbm5lY3Rvci5lbmFibGVkID09PSB0cnVlLFxuICAgICAgICAgIGNvbmZpZzogbm9ybWFsaXplZENvbmZpZ1xuICAgICAgICB9KTtcbiAgICAgIH1cbiAgICAgIHJldHVybiB7IGNvbm5lY3RvcnM6IGNvbm5lY3RvcnMgfTtcbiAgICB9XG4gICAgcmV0dXJuIHt9O1xuICB9XG5cbiAgZnVuY3Rpb24gaGFuZGxlQ2hhbm5lbE1lc3NhZ2UocGVlciwgcmF3KSB7XG4gICAgdmFyIGZyYW1lO1xuICAgIHRyeSB7XG4gICAgICBmcmFtZSA9IEpTT04ucGFyc2UodHlwZW9mIHJhdyA9PT0gJ3N0cmluZycgPyByYXcgOiBTdHJpbmcocmF3KSk7XG4gICAgfSBjYXRjaCAoZXJyb3IpIHtcbiAgICAgIGNvbnNvbGUud2FybignW2JveC1ydGNdIG1hbGZvcm1lZCBSUEMgZnJhbWU6JywgZXJyb3JNZXNzYWdlKGVycm9yKSk7XG4gICAgICByZXR1cm47XG4gICAgfVxuICAgIGlmICghZnJhbWUpIHJldHVybjtcbiAgICBpZiAoZnJhbWUua2luZCA9PT0gJ3JlbmVnb3RpYXRlLWFuc3dlcicpIHtcbiAgICAgIGlmICh0eXBlb2YgZnJhbWUuc2RwID09PSAnc3RyaW5nJyAmJiBmcmFtZS5zZHAgIT09ICcnICYmIHBlZXIgJiYgcGVlci5wYykge1xuICAgICAgICBwZWVyLnBjLnNldFJlbW90ZURlc2NyaXB0aW9uKHsgdHlwZTogJ2Fuc3dlcicsIHNkcDogZnJhbWUuc2RwIH0pLnRoZW4oZnVuY3Rpb24gKCkge1xuICAgICAgICAgIHBlZXIucmVuZWdvdGlhdGluZyA9IGZhbHNlO1xuICAgICAgICB9KS5jYXRjaChmdW5jdGlvbiAoZXJyb3IpIHtcbiAgICAgICAgICBwZWVyLnJlbmVnb3RpYXRpbmcgPSBmYWxzZTtcbiAgICAgICAgICBjb25zb2xlLndhcm4oJ1tib3gtcnRjXSBhcHBseSByZW5lZ290aWF0aW9uIGFuc3dlciBmYWlsZWQ6JywgZXJyb3JNZXNzYWdlKGVycm9yKSk7XG4gICAgICAgIH0pO1xuICAgICAgfSBlbHNlIGlmIChwZWVyKSB7XG4gICAgICAgIHBlZXIucmVuZWdvdGlhdGluZyA9IGZhbHNlO1xuICAgICAgfVxuICAgICAgcmV0dXJuO1xuICAgIH1cbiAgICBpZiAoZnJhbWUua2luZCAhPT0gJ3JlcScpIHJldHVybjtcbiAgICB2YXIgZGMgPSBwZWVyID8gcGVlci5kYyA6IG51bGw7XG4gICAgdmFyIG1ldGhvZCA9IGZyYW1lLm1ldGhvZDtcbiAgICB2YXIgcGF0aCA9IE1FVEhPRF9QQVRIUy5nZXQobWV0aG9kKTtcbiAgICBpZiAodHlwZW9mIHBhdGggIT09ICdzdHJpbmcnKSB7XG4gICAgICBzZW5kUmVzcG9uc2VGcmFtZShkYywge1xuICAgICAgICBraW5kOiAncmVzJyxcbiAgICAgICAgaWQ6IGZyYW1lLmlkLFxuICAgICAgICBvazogZmFsc2UsXG4gICAgICAgIGVycm9yOiB7IGNvZGU6ICdVTktOT1dOX01FVEhPRCcsIG1lc3NhZ2U6ICdVbmtub3duIG1ldGhvZDogJyArIFN0cmluZyhtZXRob2QpIH1cbiAgICAgIH0pO1xuICAgICAgcmV0dXJuO1xuICAgIH1cbiAgICAvLyDov57mjqXlmajnq6/ngrnmjInnmbvlvZXnlKjmiLflvZLlsZ7vvJrmn6XnnIvnq6/ouqvku73nlLHmnI3liqHnq6/lnKjkv6Hku6QgcGVlcklkIOS4reW4puWHuu+8jOe8uuWkseaXtuaLkue7neiAjOS4jeaYr+mAgOWMluaIkOivu+WFqOmDqOeUqOaIt1xuICAgIGlmIChTdHJpbmcobWV0aG9kKS5pbmRleE9mKCdjb25uZWN0b3JzLicpID09PSAwICYmICghcGVlciB8fCAhcGVlci51c2VySWQpKSB7XG4gICAgICBzZW5kUmVzcG9uc2VGcmFtZShkYywge1xuICAgICAgICBraW5kOiAncmVzJyxcbiAgICAgICAgaWQ6IGZyYW1lLmlkLFxuICAgICAgICBvazogZmFsc2UsXG4gICAgICAgIGVycm9yOiB7IGNvZGU6ICdSUENfRVJST1InLCBtZXNzYWdlOiAn5peg5rOV6K+G5Yir5p+l55yL56uv6Lqr5Lu9JyB9XG4gICAgICB9KTtcbiAgICAgIHJldHVybjtcbiAgICB9XG4gICAgdmFyIHBhcmFtcyA9IGZyYW1lLnBhcmFtcyB8fCB7fTtcbiAgICB2YXIgcnBjUGFyYW1zID0gYnVpbGRScGNQYXJhbXMobWV0aG9kLCBwYXJhbXMpO1xuICAgIGlmIChwZWVyICYmIHBlZXIudXNlcklkKSBycGNQYXJhbXMudXNlcklkID0gcGVlci51c2VySWQ7XG4gICAgYXBpKHBhdGgsIHJwY1BhcmFtcykudGhlbihmdW5jdGlvbiAocmVzdWx0KSB7XG4gICAgICBzZW5kUmVzcG9uc2VGcmFtZShkYywgeyBraW5kOiAncmVzJywgaWQ6IGZyYW1lLmlkLCBvazogdHJ1ZSwgcmVzdWx0OiByZXN1bHQgfSk7XG4gICAgfSkuY2F0Y2goZnVuY3Rpb24gKGVycm9yKSB7XG4gICAgICBzZW5kUmVzcG9uc2VGcmFtZShkYywge1xuICAgICAgICBraW5kOiAncmVzJyxcbiAgICAgICAgaWQ6IGZyYW1lLmlkLFxuICAgICAgICBvazogZmFsc2UsXG4gICAgICAgIGVycm9yOiB7XG4gICAgICAgICAgY29kZTogZXJyb3IgJiYgZXJyb3IuY29kZSA/IGVycm9yLmNvZGUgOiAnUlBDX0VSUk9SJyxcbiAgICAgICAgICBtZXNzYWdlOiBlcnJvck1lc3NhZ2UoZXJyb3IpXG4gICAgICAgIH1cbiAgICAgIH0pO1xuICAgIH0pO1xuICB9XG5cbiAgLy8gLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLVxuICAvLyDpmYTku7bpgJrpgZPvvIhEYXRhQ2hhbm5lbCBsYWJlbCAnYm94LWZpbGVzJ++8iVxuICAvL1xuICAvLyDmn6XnnIvnq6/miormlofku7bmjIkgNjRLQiDliIblnZfnu4/kuozov5vliLbluKfkvKDmnaXvvIzmjqfliLbluKfmmK8gSlNPTiDlrZfnrKbkuLLvvJpcbiAgLy8gdXBsb2FkLWJlZ2luIC8gdXBsb2FkLWVuZCAvIHVwbG9hZC1hYm9ydOOAgui/memHjOi9rOWPkeWIsOacrOacuiByYXcg6ZmE5Lu256uv54K577yMXG4gIC8vIOWQjOS4gCBwZWVyIOeahOaOp+WItuS4juWdl+ivt+axgumDveaOkui/myBmaWxlQ2hhaW4g5Liy6KGM5omn6KGM77yMZW5kIOetiemTvuS4iuaJgOacieWdl+WujOaIkOWQjuWGjeaUtuWwvuOAglxuICAvLyAtLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tXG5cbiAgZnVuY3Rpb24gcG9zdEF0dGFjaG1lbnRKc29uKHBhdGgsIGJvZHkpIHtcbiAgICByZXR1cm4gZmV0Y2gocGF0aCwge1xuICAgICAgbWV0aG9kOiAnUE9TVCcsXG4gICAgICBoZWFkZXJzOiB7XG4gICAgICAgICdDb250ZW50LVR5cGUnOiAnYXBwbGljYXRpb24vanNvbicsXG4gICAgICAgICdYLUVsZWN0cm9uLVRva2VuJzogdG9rZW5cbiAgICAgIH0sXG4gICAgICBib2R5OiBKU09OLnN0cmluZ2lmeShib2R5IHx8IHt9KVxuICAgIH0pLnRoZW4oZnVuY3Rpb24gKHJlc3BvbnNlKSB7XG4gICAgICByZXR1cm4gcmVzcG9uc2UuanNvbigpLmNhdGNoKGZ1bmN0aW9uICgpIHtcbiAgICAgICAgcmV0dXJuIG51bGw7XG4gICAgICB9KS50aGVuKGZ1bmN0aW9uIChwYXlsb2FkKSB7XG4gICAgICAgIGlmIChwYXlsb2FkICYmIHBheWxvYWQub2spIHJldHVybiBwYXlsb2FkO1xuICAgICAgICB2YXIgZXJyb3JJbmZvID0gcGF5bG9hZCAmJiBwYXlsb2FkLmVycm9yID8gcGF5bG9hZC5lcnJvciA6IHt9O1xuICAgICAgICB2YXIgZXJyb3IgPSBuZXcgRXJyb3IoZXJyb3JJbmZvLm1lc3NhZ2UgfHwgZXJyb3JJbmZvLmNvZGUgfHwgKCdIVFRQICcgKyByZXNwb25zZS5zdGF0dXMpKTtcbiAgICAgICAgZXJyb3IuY29kZSA9IGVycm9ySW5mby5jb2RlIHx8ICgnSFRUUF8nICsgcmVzcG9uc2Uuc3RhdHVzKTtcbiAgICAgICAgdGhyb3cgZXJyb3I7XG4gICAgICB9KTtcbiAgICB9KTtcbiAgfVxuXG4gIGZ1bmN0aW9uIHBvc3RBdHRhY2htZW50Q2h1bmsoaWQsIGJ1ZmZlcikge1xuICAgIHJldHVybiBmZXRjaCgnL2JveC9ob3N0L2F0dGFjaG1lbnRzL2NodW5rJywge1xuICAgICAgbWV0aG9kOiAnUE9TVCcsXG4gICAgICBoZWFkZXJzOiB7XG4gICAgICAgICdDb250ZW50LVR5cGUnOiAnYXBwbGljYXRpb24vb2N0ZXQtc3RyZWFtJyxcbiAgICAgICAgJ1gtRWxlY3Ryb24tVG9rZW4nOiB0b2tlbixcbiAgICAgICAgJ1gtQXR0YWNobWVudC1JZCc6IGlkXG4gICAgICB9LFxuICAgICAgYm9keTogYnVmZmVyXG4gICAgfSkudGhlbihmdW5jdGlvbiAocmVzcG9uc2UpIHtcbiAgICAgIHJldHVybiByZXNwb25zZS5qc29uKCkuY2F0Y2goZnVuY3Rpb24gKCkge1xuICAgICAgICByZXR1cm4gbnVsbDtcbiAgICAgIH0pLnRoZW4oZnVuY3Rpb24gKHBheWxvYWQpIHtcbiAgICAgICAgaWYgKHBheWxvYWQgJiYgcGF5bG9hZC5vaykgcmV0dXJuO1xuICAgICAgICB2YXIgZXJyb3JJbmZvID0gcGF5bG9hZCAmJiBwYXlsb2FkLmVycm9yID8gcGF5bG9hZC5lcnJvciA6IHt9O1xuICAgICAgICB2YXIgZXJyb3IgPSBuZXcgRXJyb3IoZXJyb3JJbmZvLm1lc3NhZ2UgfHwgZXJyb3JJbmZvLmNvZGUgfHwgKCdIVFRQICcgKyByZXNwb25zZS5zdGF0dXMpKTtcbiAgICAgICAgZXJyb3IuY29kZSA9IGVycm9ySW5mby5jb2RlIHx8ICgnSFRUUF8nICsgcmVzcG9uc2Uuc3RhdHVzKTtcbiAgICAgICAgdGhyb3cgZXJyb3I7XG4gICAgICB9KTtcbiAgICB9KTtcbiAgfVxuXG4gIGZ1bmN0aW9uIGVucXVldWVBdHRhY2htZW50Q2h1bmsocGVlciwgYnVmZmVyKSB7XG4gICAgLy8g5LqM6L+b5Yi25bin5pys6Lqr5LiN5bimIGlk77yM5b2S5bGe5Yiw5b2T5YmN5q2j5Zyo6L+b6KGM55qE5LiK5Lyg77yb5rKh5pyJ6L+b6KGM5Lit55qE5LiK5Lyg77yI5L6L5aaCIGJlZ2luIOWksei0pe+8ieWwseS4ouW8g1xuICAgIHZhciBpZCA9IHBlZXIuZmlsZVVwbG9hZElkO1xuICAgIGlmICghaWQpIHtcbiAgICAgIGNvbnNvbGUud2FybignW2JveC1ydGNdIGF0dGFjaG1lbnQgY2h1bmsgd2l0aG91dCBhY3RpdmUgdXBsb2FkIGlnbm9yZWQnKTtcbiAgICAgIHJldHVybjtcbiAgICB9XG4gICAgcGVlci5maWxlQ2hhaW4gPSBwZWVyLmZpbGVDaGFpbi50aGVuKGZ1bmN0aW9uICgpIHtcbiAgICAgIGlmIChwZWVyLmZpbGVDaHVua0Vycm9yKSByZXR1cm47XG4gICAgICByZXR1cm4gcG9zdEF0dGFjaG1lbnRDaHVuayhpZCwgYnVmZmVyKS5jYXRjaChmdW5jdGlvbiAoZXJyb3IpIHtcbiAgICAgICAgaWYgKCFwZWVyLmZpbGVDaHVua0Vycm9yKSBwZWVyLmZpbGVDaHVua0Vycm9yID0gZXJyb3I7XG4gICAgICAgIGNvbnNvbGUud2FybignW2JveC1ydGNdIGF0dGFjaG1lbnQgY2h1bmsgZm9yd2FyZCBmYWlsZWQ6JywgZXJyb3JNZXNzYWdlKGVycm9yKSk7XG4gICAgICB9KTtcbiAgICB9KTtcbiAgfVxuXG4gIGZ1bmN0aW9uIGhhbmRsZVVwbG9hZEJlZ2luKHBlZXIsIGZyYW1lKSB7XG4gICAgdmFyIGlkID0gdHlwZW9mIGZyYW1lLmlkID09PSAnc3RyaW5nJyA/IGZyYW1lLmlkIDogU3RyaW5nKGZyYW1lLmlkIHx8ICcnKTtcbiAgICBwZWVyLmZpbGVVcGxvYWRJZCA9IG51bGw7XG4gICAgcGVlci5maWxlQ2h1bmtFcnJvciA9IG51bGw7XG4gICAgcGVlci5maWxlQ2hhaW4gPSBwZWVyLmZpbGVDaGFpbi50aGVuKGZ1bmN0aW9uICgpIHtcbiAgICAgIHJldHVybiBwb3N0QXR0YWNobWVudEpzb24oJy9ib3gvaG9zdC9hdHRhY2htZW50cy9iZWdpbicsIHtcbiAgICAgICAgaWQ6IGlkLFxuICAgICAgICBuYW1lOiBmcmFtZS5uYW1lLFxuICAgICAgICBtaW1lOiBmcmFtZS5taW1lLFxuICAgICAgICBzaXplOiBmcmFtZS5zaXplXG4gICAgICB9KS50aGVuKGZ1bmN0aW9uIChwYXlsb2FkKSB7XG4gICAgICAgIC8vIGJlZ2luIOaIkOWKn+S5i+WQjuWIsOi+vueahOS6jOi/m+WItuWdl+aJjeW9kuWxnui/meS4quS4iuS8oFxuICAgICAgICBwZWVyLmZpbGVVcGxvYWRJZCA9IGlkO1xuICAgICAgICBzZW5kRnJhbWUocGVlci5maWxlc0RjLCB7XG4gICAgICAgICAga2luZDogJ3VwbG9hZC1iZWdpbi1yZXN1bHQnLFxuICAgICAgICAgIGlkOiBpZCxcbiAgICAgICAgICBvazogdHJ1ZSxcbiAgICAgICAgICBwYXRoOiBwYXlsb2FkICYmIHBheWxvYWQucGF0aCA/IHBheWxvYWQucGF0aCA6ICcnXG4gICAgICAgIH0pO1xuICAgICAgfSkuY2F0Y2goZnVuY3Rpb24gKGVycm9yKSB7XG4gICAgICAgIHNlbmRGcmFtZShwZWVyLmZpbGVzRGMsIHtcbiAgICAgICAgICBraW5kOiAndXBsb2FkLWJlZ2luLXJlc3VsdCcsXG4gICAgICAgICAgaWQ6IGlkLFxuICAgICAgICAgIG9rOiBmYWxzZSxcbiAgICAgICAgICBlcnJvcjoge1xuICAgICAgICAgICAgY29kZTogZXJyb3IgJiYgZXJyb3IuY29kZSA/IGVycm9yLmNvZGUgOiAnQVRUQUNITUVOVF9FUlJPUicsXG4gICAgICAgICAgICBtZXNzYWdlOiBlcnJvck1lc3NhZ2UoZXJyb3IpXG4gICAgICAgICAgfVxuICAgICAgICB9KTtcbiAgICAgIH0pO1xuICAgIH0pO1xuICB9XG5cbiAgZnVuY3Rpb24gaGFuZGxlVXBsb2FkRW5kKHBlZXIsIGZyYW1lKSB7XG4gICAgdmFyIGlkID0gdHlwZW9mIGZyYW1lLmlkID09PSAnc3RyaW5nJyA/IGZyYW1lLmlkIDogU3RyaW5nKGZyYW1lLmlkIHx8ICcnKTtcbiAgICAvLyDlhbPmjonlnZflvZLlsZ7vvJtlbmQg5o6S5Zyo6ZO+5bC+77yM562J5bey5YWl6Zif55qE5Z2X5YWo6YOo6L2s5Y+R5a6M5oiQXG4gICAgcGVlci5maWxlVXBsb2FkSWQgPSBudWxsO1xuICAgIHBlZXIuZmlsZUNoYWluID0gcGVlci5maWxlQ2hhaW4udGhlbihmdW5jdGlvbiAoKSB7XG4gICAgICB2YXIgY2h1bmtFcnJvciA9IHBlZXIuZmlsZUNodW5rRXJyb3I7XG4gICAgICBwZWVyLmZpbGVDaHVua0Vycm9yID0gbnVsbDtcbiAgICAgIGlmIChjaHVua0Vycm9yKSB7XG4gICAgICAgIC8vIOacieWdl+i9rOWPkeWksei0pe+8muiuqeacrOacuua4heeQhuWNiuaIkOWTge+8jOW5tuaKiuWOn+Wni+mUmeivr+WbnuS8oOafpeeci+err1xuICAgICAgICByZXR1cm4gcG9zdEF0dGFjaG1lbnRKc29uKCcvYm94L2hvc3QvYXR0YWNobWVudHMvYWJvcnQnLCB7IGlkOiBpZCB9KS5jYXRjaChmdW5jdGlvbiAoKSB7XG4gICAgICAgICAgcmV0dXJuIG51bGw7XG4gICAgICAgIH0pLnRoZW4oZnVuY3Rpb24gKCkge1xuICAgICAgICAgIHNlbmRGcmFtZShwZWVyLmZpbGVzRGMsIHtcbiAgICAgICAgICAgIGtpbmQ6ICd1cGxvYWQtZW5kLXJlc3VsdCcsXG4gICAgICAgICAgICBpZDogaWQsXG4gICAgICAgICAgICBvazogZmFsc2UsXG4gICAgICAgICAgICBlcnJvcjoge1xuICAgICAgICAgICAgICBjb2RlOiBjaHVua0Vycm9yICYmIGNodW5rRXJyb3IuY29kZSA/IGNodW5rRXJyb3IuY29kZSA6ICdBVFRBQ0hNRU5UX0VSUk9SJyxcbiAgICAgICAgICAgICAgbWVzc2FnZTogZXJyb3JNZXNzYWdlKGNodW5rRXJyb3IpXG4gICAgICAgICAgICB9XG4gICAgICAgICAgfSk7XG4gICAgICAgIH0pO1xuICAgICAgfVxuICAgICAgcmV0dXJuIHBvc3RBdHRhY2htZW50SnNvbignL2JveC9ob3N0L2F0dGFjaG1lbnRzL2VuZCcsIHsgaWQ6IGlkIH0pLnRoZW4oZnVuY3Rpb24gKHBheWxvYWQpIHtcbiAgICAgICAgc2VuZEZyYW1lKHBlZXIuZmlsZXNEYywge1xuICAgICAgICAgIGtpbmQ6ICd1cGxvYWQtZW5kLXJlc3VsdCcsXG4gICAgICAgICAgaWQ6IGlkLFxuICAgICAgICAgIG9rOiB0cnVlLFxuICAgICAgICAgIHBhdGg6IHBheWxvYWQgJiYgcGF5bG9hZC5wYXRoID8gcGF5bG9hZC5wYXRoIDogJycsXG4gICAgICAgICAgc2l6ZTogcGF5bG9hZCAmJiB0eXBlb2YgcGF5bG9hZC5zaXplID09PSAnbnVtYmVyJyA/IHBheWxvYWQuc2l6ZSA6IDBcbiAgICAgICAgfSk7XG4gICAgICB9KS5jYXRjaChmdW5jdGlvbiAoZXJyb3IpIHtcbiAgICAgICAgc2VuZEZyYW1lKHBlZXIuZmlsZXNEYywge1xuICAgICAgICAgIGtpbmQ6ICd1cGxvYWQtZW5kLXJlc3VsdCcsXG4gICAgICAgICAgaWQ6IGlkLFxuICAgICAgICAgIG9rOiBmYWxzZSxcbiAgICAgICAgICBlcnJvcjoge1xuICAgICAgICAgICAgY29kZTogZXJyb3IgJiYgZXJyb3IuY29kZSA/IGVycm9yLmNvZGUgOiAnQVRUQUNITUVOVF9FUlJPUicsXG4gICAgICAgICAgICBtZXNzYWdlOiBlcnJvck1lc3NhZ2UoZXJyb3IpXG4gICAgICAgICAgfVxuICAgICAgICB9KTtcbiAgICAgIH0pO1xuICAgIH0pO1xuICB9XG5cbiAgZnVuY3Rpb24gaGFuZGxlVXBsb2FkQWJvcnQocGVlciwgZnJhbWUpIHtcbiAgICB2YXIgaWQgPSB0eXBlb2YgZnJhbWUuaWQgPT09ICdzdHJpbmcnID8gZnJhbWUuaWQgOiBTdHJpbmcoZnJhbWUuaWQgfHwgJycpO1xuICAgIHBlZXIuZmlsZVVwbG9hZElkID0gbnVsbDtcbiAgICBwZWVyLmZpbGVDaHVua0Vycm9yID0gbnVsbDtcbiAgICAvLyBhYm9ydCDmjpLlnKjpk77lsL7vvIznrYnlt7LlhaXpmJ/nmoTlnZfor7fmsYLnu5PmnZ/lkI7lho3orqnmnKzmnLrliKDpmaTmlofku7bvvIzpgb/lhY3liKDpmaTlkI7ku43mnInlnZflhpnlhaVcbiAgICBwZWVyLmZpbGVDaGFpbiA9IHBlZXIuZmlsZUNoYWluLnRoZW4oZnVuY3Rpb24gKCkge1xuICAgICAgcmV0dXJuIHBvc3RBdHRhY2htZW50SnNvbignL2JveC9ob3N0L2F0dGFjaG1lbnRzL2Fib3J0JywgeyBpZDogaWQgfSkuY2F0Y2goZnVuY3Rpb24gKGVycm9yKSB7XG4gICAgICAgIGNvbnNvbGUud2FybignW2JveC1ydGNdIGF0dGFjaG1lbnQgYWJvcnQgZm9yd2FyZCBmYWlsZWQ6JywgZXJyb3JNZXNzYWdlKGVycm9yKSk7XG4gICAgICB9KTtcbiAgICB9KTtcbiAgfVxuXG4gIHZhciBET1dOTE9BRF9DSFVOS19TSVpFID0gNjQgKiAxMDI0O1xuXG4gIGZ1bmN0aW9uIGJhc2U2NFRvQnl0ZXMoYmFzZTY0KSB7XG4gICAgdmFyIGJpbmFyeSA9IGF0b2IoYmFzZTY0KTtcbiAgICB2YXIgYnl0ZXMgPSBuZXcgVWludDhBcnJheShiaW5hcnkubGVuZ3RoKTtcbiAgICBmb3IgKHZhciBpbmRleCA9IDA7IGluZGV4IDwgYmluYXJ5Lmxlbmd0aDsgaW5kZXggKz0gMSkgYnl0ZXNbaW5kZXhdID0gYmluYXJ5LmNoYXJDb2RlQXQoaW5kZXgpICYgMHhmZjtcbiAgICByZXR1cm4gYnl0ZXM7XG4gIH1cblxuICAvKiog5oqK5a2X6IqC5oyJIDY0S0Ig5YiG5Z2X57uP6ZmE5Lu26YCa6YGT5Y+R57uZ5p+l55yL56uv77yb5Y+R6YCB57yT5Yay6L+H6auY5pe2562J5LiA5qyhIGRyYWlu77yM6YG/5YWN6Zi75aGe5Li76YCa6YGT5o6n5Yi25binICovXG4gIGZ1bmN0aW9uIHNlbmREb3dubG9hZEJ5dGVzKGRjLCBieXRlcykge1xuICAgIHJldHVybiBuZXcgUHJvbWlzZShmdW5jdGlvbiAocmVzb2x2ZSwgcmVqZWN0KSB7XG4gICAgICB2YXIgb2Zmc2V0ID0gMDtcbiAgICAgIGZ1bmN0aW9uIHB1bXAoKSB7XG4gICAgICAgIGlmICghZGMgfHwgZGMucmVhZHlTdGF0ZSAhPT0gJ29wZW4nKSB7XG4gICAgICAgICAgcmVqZWN0KG5ldyBFcnJvcign6ZmE5Lu26YCa6YGT5bey5YWz6ZetJykpO1xuICAgICAgICAgIHJldHVybjtcbiAgICAgICAgfVxuICAgICAgICBpZiAob2Zmc2V0ID49IGJ5dGVzLmJ5dGVMZW5ndGgpIHtcbiAgICAgICAgICByZXNvbHZlKCk7XG4gICAgICAgICAgcmV0dXJuO1xuICAgICAgICB9XG4gICAgICAgIGlmIChkYy5idWZmZXJlZEFtb3VudCA+IDQgKiAxMDI0ICogMTAyNCkge1xuICAgICAgICAgIGRjLmJ1ZmZlcmVkQW1vdW50TG93VGhyZXNob2xkID0gMTAyNCAqIDEwMjQ7XG4gICAgICAgICAgdmFyIG9uTG93ID0gZnVuY3Rpb24gKCkge1xuICAgICAgICAgICAgZGMucmVtb3ZlRXZlbnRMaXN0ZW5lcignYnVmZmVyZWRhbW91bnRsb3cnLCBvbkxvdyk7XG4gICAgICAgICAgICBwdW1wKCk7XG4gICAgICAgICAgfTtcbiAgICAgICAgICBkYy5hZGRFdmVudExpc3RlbmVyKCdidWZmZXJlZGFtb3VudGxvdycsIG9uTG93KTtcbiAgICAgICAgICByZXR1cm47XG4gICAgICAgIH1cbiAgICAgICAgdmFyIGVuZCA9IE1hdGgubWluKG9mZnNldCArIERPV05MT0FEX0NIVU5LX1NJWkUsIGJ5dGVzLmJ5dGVMZW5ndGgpO1xuICAgICAgICBkYy5zZW5kKGJ5dGVzLnN1YmFycmF5KG9mZnNldCwgZW5kKSk7XG4gICAgICAgIG9mZnNldCA9IGVuZDtcbiAgICAgICAgcHVtcCgpO1xuICAgICAgfVxuICAgICAgcHVtcCgpO1xuICAgIH0pO1xuICB9XG5cbiAgLyoqXG4gICAqIOafpeeci+err+ivt+axguivu+WPluS4gOW8oOWbvueJh++8muaXouWPr+iDveaYr+acrOacuiBEU0gg6ZmE5Lu25a2Y5YKo6YeM55qE5Y6G5Y+y5Zu+54mH6ZmE5Lu277yM5Lmf5Y+v6IO95piv6KGo5oOF5YyF5bqT6YeM55qE5aWz5LuG6KGo5oOF77ybXG4gICAqIOS4pOiAhemDvee7jyAvYm94L2hvc3QvYXR0YWNobWVudHMvaW1hZ2Ug6K+75Y6f5Zu+77yM5YWI5ZueIHJlYWQtYmVnaW4tcmVzdWx077yM5YaN5oyJIDY0S0Ig5YiG5Z2X5Y+R5LqM6L+b5Yi25bin77yM5pyA5ZCO5ZueIHJlYWQtZW5k44CCXG4gICAqL1xuICBmdW5jdGlvbiBoYW5kbGVSZWFkQmVnaW4ocGVlciwgZnJhbWUpIHtcbiAgICB2YXIgaWQgPSB0eXBlb2YgZnJhbWUuaWQgPT09ICdzdHJpbmcnID8gZnJhbWUuaWQgOiBTdHJpbmcoZnJhbWUuaWQgfHwgJycpO1xuICAgIHZhciBhdHRhY2htZW50ID0gZnJhbWUuYXR0YWNobWVudCAmJiB0eXBlb2YgZnJhbWUuYXR0YWNobWVudCA9PT0gJ29iamVjdCcgPyBmcmFtZS5hdHRhY2htZW50IDogbnVsbDtcbiAgICB2YXIgbWVtZUlkID0gdHlwZW9mIGZyYW1lLm1lbWVJZCA9PT0gJ3N0cmluZycgPyBmcmFtZS5tZW1lSWQgOiAnJztcbiAgICBwZWVyLmZpbGVDaGFpbiA9IHBlZXIuZmlsZUNoYWluLnRoZW4oZnVuY3Rpb24gKCkge1xuICAgICAgaWYgKGF0dGFjaG1lbnQgPT09IG51bGwgJiYgbWVtZUlkID09PSAnJykge1xuICAgICAgICBzZW5kRnJhbWUocGVlci5maWxlc0RjLCB7XG4gICAgICAgICAga2luZDogJ3JlYWQtYmVnaW4tcmVzdWx0JyxcbiAgICAgICAgICBpZDogaWQsXG4gICAgICAgICAgb2s6IGZhbHNlLFxuICAgICAgICAgIGVycm9yOiB7IGNvZGU6ICdCT1hfQVRUQUNITUVOVF9JTlZBTElEJywgbWVzc2FnZTogJ+e8uuWwkeWbvueJh+W8leeUqCcgfVxuICAgICAgICB9KTtcbiAgICAgICAgcmV0dXJuO1xuICAgICAgfVxuICAgICAgdmFyIHJlcXVlc3RCb2R5ID0gbWVtZUlkICE9PSAnJyA/IHsgbWVtZUlkOiBtZW1lSWQgfSA6IHsgYXR0YWNobWVudDogYXR0YWNobWVudCB9O1xuICAgICAgcmV0dXJuIHBvc3RBdHRhY2htZW50SnNvbignL2JveC9ob3N0L2F0dGFjaG1lbnRzL2ltYWdlJywgcmVxdWVzdEJvZHkpLnRoZW4oZnVuY3Rpb24gKHBheWxvYWQpIHtcbiAgICAgICAgdmFyIGJhc2U2NCA9IHBheWxvYWQgJiYgdHlwZW9mIHBheWxvYWQuYmFzZTY0ID09PSAnc3RyaW5nJyA/IHBheWxvYWQuYmFzZTY0IDogJyc7XG4gICAgICAgIHZhciBieXRlcyA9IGJhc2U2NFRvQnl0ZXMoYmFzZTY0KTtcbiAgICAgICAgaWYgKCFzZW5kRnJhbWUocGVlci5maWxlc0RjLCB7XG4gICAgICAgICAga2luZDogJ3JlYWQtYmVnaW4tcmVzdWx0JyxcbiAgICAgICAgICBpZDogaWQsXG4gICAgICAgICAgb2s6IHRydWUsXG4gICAgICAgICAgc2l6ZTogYnl0ZXMuYnl0ZUxlbmd0aCxcbiAgICAgICAgICBtZWRpYVR5cGU6IHBheWxvYWQgJiYgdHlwZW9mIHBheWxvYWQubWVkaWFUeXBlID09PSAnc3RyaW5nJyA/IHBheWxvYWQubWVkaWFUeXBlIDogJydcbiAgICAgICAgfSkpIHtcbiAgICAgICAgICB0aHJvdyBuZXcgRXJyb3IoJ+mZhOS7tumAmumBk+W3suWFs+mXrScpO1xuICAgICAgICB9XG4gICAgICAgIHJldHVybiBzZW5kRG93bmxvYWRCeXRlcyhwZWVyLmZpbGVzRGMsIGJ5dGVzKS50aGVuKGZ1bmN0aW9uICgpIHtcbiAgICAgICAgICBzZW5kRnJhbWUocGVlci5maWxlc0RjLCB7IGtpbmQ6ICdyZWFkLWVuZCcsIGlkOiBpZCwgb2s6IHRydWUgfSk7XG4gICAgICAgIH0pO1xuICAgICAgfSkuY2F0Y2goZnVuY3Rpb24gKGVycm9yKSB7XG4gICAgICAgIHNlbmRGcmFtZShwZWVyLmZpbGVzRGMsIHtcbiAgICAgICAgICBraW5kOiAncmVhZC1lbmQnLFxuICAgICAgICAgIGlkOiBpZCxcbiAgICAgICAgICBvazogZmFsc2UsXG4gICAgICAgICAgZXJyb3I6IHtcbiAgICAgICAgICAgIGNvZGU6IGVycm9yICYmIGVycm9yLmNvZGUgPyBlcnJvci5jb2RlIDogJ0FUVEFDSE1FTlRfRVJST1InLFxuICAgICAgICAgICAgbWVzc2FnZTogZXJyb3JNZXNzYWdlKGVycm9yKVxuICAgICAgICAgIH1cbiAgICAgICAgfSk7XG4gICAgICB9KTtcbiAgICB9KTtcbiAgfVxuXG4gIGZ1bmN0aW9uIGhhbmRsZUZpbGVzTWVzc2FnZShwZWVyLCByYXcpIHtcbiAgICBpZiAocmF3IGluc3RhbmNlb2YgQXJyYXlCdWZmZXIgfHwgQXJyYXlCdWZmZXIuaXNWaWV3KHJhdykpIHtcbiAgICAgIHZhciBidWZmZXIgPSByYXcgaW5zdGFuY2VvZiBBcnJheUJ1ZmZlciA/IHJhdyA6IHJhdy5idWZmZXIuc2xpY2UocmF3LmJ5dGVPZmZzZXQsIHJhdy5ieXRlT2Zmc2V0ICsgcmF3LmJ5dGVMZW5ndGgpO1xuICAgICAgZW5xdWV1ZUF0dGFjaG1lbnRDaHVuayhwZWVyLCBidWZmZXIpO1xuICAgICAgcmV0dXJuO1xuICAgIH1cbiAgICBpZiAodHlwZW9mIHJhdyAhPT0gJ3N0cmluZycpIHtcbiAgICAgIGNvbnNvbGUud2FybignW2JveC1ydGNdIHVuZXhwZWN0ZWQgZmlsZXMgY2hhbm5lbCBwYXlsb2FkJyk7XG4gICAgICByZXR1cm47XG4gICAgfVxuICAgIHZhciBmcmFtZTtcbiAgICB0cnkge1xuICAgICAgZnJhbWUgPSBKU09OLnBhcnNlKHJhdyk7XG4gICAgfSBjYXRjaCAoZXJyb3IpIHtcbiAgICAgIGNvbnNvbGUud2FybignW2JveC1ydGNdIG1hbGZvcm1lZCBmaWxlcyBmcmFtZTonLCBlcnJvck1lc3NhZ2UoZXJyb3IpKTtcbiAgICAgIHJldHVybjtcbiAgICB9XG4gICAgaWYgKCFmcmFtZSkgcmV0dXJuO1xuICAgIGlmIChmcmFtZS5raW5kID09PSAndXBsb2FkLWJlZ2luJykge1xuICAgICAgaGFuZGxlVXBsb2FkQmVnaW4ocGVlciwgZnJhbWUpO1xuICAgICAgcmV0dXJuO1xuICAgIH1cbiAgICBpZiAoZnJhbWUua2luZCA9PT0gJ3VwbG9hZC1lbmQnKSB7XG4gICAgICBoYW5kbGVVcGxvYWRFbmQocGVlciwgZnJhbWUpO1xuICAgICAgcmV0dXJuO1xuICAgIH1cbiAgICBpZiAoZnJhbWUua2luZCA9PT0gJ3VwbG9hZC1hYm9ydCcpIHtcbiAgICAgIGhhbmRsZVVwbG9hZEFib3J0KHBlZXIsIGZyYW1lKTtcbiAgICAgIHJldHVybjtcbiAgICB9XG4gICAgaWYgKGZyYW1lLmtpbmQgPT09ICdyZWFkLWJlZ2luJykge1xuICAgICAgaGFuZGxlUmVhZEJlZ2luKHBlZXIsIGZyYW1lKTtcbiAgICB9XG4gIH1cblxuICBmdW5jdGlvbiBoYW5kbGVPZmZlcihvZmZlcikge1xuICAgIGlmICghb2ZmZXIgfHwgb2ZmZXIudHlwZSAhPT0gJ29mZmVyJyB8fCAhb2ZmZXIucGVlcklkIHx8ICFvZmZlci5wYXlsb2FkKSByZXR1cm4gUHJvbWlzZS5yZXNvbHZlKCk7XG4gICAgaWYgKHBlZXJzLmhhcyhvZmZlci5wZWVySWQpKSBjbG9zZVBlZXIob2ZmZXIucGVlcklkLCAncmVwbGFjZWQgYnkgbmV3IG9mZmVyJyk7XG5cbiAgICB2YXIgcGMgPSBuZXcgUlRDUGVlckNvbm5lY3Rpb24oeyBpY2VTZXJ2ZXJzOiBbXSB9KTtcbiAgICB2YXIgcGVlciA9IHsgcGM6IHBjLCBkYzogbnVsbCwgZmlsZXNEYzogbnVsbCwgZmlsZVVwbG9hZElkOiBudWxsLCBmaWxlQ2hhaW46IFByb21pc2UucmVzb2x2ZSgpLCBmaWxlQ2h1bmtFcnJvcjogbnVsbCwgc2NyZWVuQXR0YWNoZWQ6IGZhbHNlLCBhbnN3ZXJIYWRUcmFjazogZmFsc2UsIGFuc3dlcmVkOiBmYWxzZSwgcmVuZWdvdGlhdGluZzogZmFsc2UsIGRpc2Nvbm5lY3RUaW1lcjogbnVsbCwgdXNlcklkOiBTdHJpbmcob2ZmZXIucGVlcklkKS5pbmRleE9mKCd8JykgPiAwID8gU3RyaW5nKG9mZmVyLnBlZXJJZCkuc2xpY2UoMCwgU3RyaW5nKG9mZmVyLnBlZXJJZCkuaW5kZXhPZignfCcpKSA6ICcnIH07XG4gICAgcGVlcnMuc2V0KG9mZmVyLnBlZXJJZCwgcGVlcik7XG5cbiAgICBwYy5vbmRhdGFjaGFubmVsID0gZnVuY3Rpb24gKGV2ZW50KSB7XG4gICAgICB2YXIgZGMgPSBldmVudC5jaGFubmVsO1xuICAgICAgaWYgKGRjLmxhYmVsID09PSAnYm94LWZpbGVzJykge1xuICAgICAgICBwZWVyLmZpbGVzRGMgPSBkYztcbiAgICAgICAgZGMuYmluYXJ5VHlwZSA9ICdhcnJheWJ1ZmZlcic7XG4gICAgICAgIGRjLm9ubWVzc2FnZSA9IGZ1bmN0aW9uIChtZXNzYWdlRXZlbnQpIHtcbiAgICAgICAgICBoYW5kbGVGaWxlc01lc3NhZ2UocGVlciwgbWVzc2FnZUV2ZW50LmRhdGEpO1xuICAgICAgICB9O1xuICAgICAgICBkYy5vbmNsb3NlID0gZnVuY3Rpb24gKCkge1xuICAgICAgICAgIHBlZXIuZmlsZXNEYyA9IG51bGw7XG4gICAgICAgICAgY29uc29sZS5sb2coJ1tib3gtcnRjXSBmaWxlcyBkYXRhIGNoYW5uZWwgY2xvc2VkOicsIG9mZmVyLnBlZXJJZCk7XG4gICAgICAgIH07XG4gICAgICAgIHJldHVybjtcbiAgICAgIH1cbiAgICAgIHBlZXIuZGMgPSBkYztcbiAgICAgIGRjLm9ubWVzc2FnZSA9IGZ1bmN0aW9uIChtZXNzYWdlRXZlbnQpIHtcbiAgICAgICAgaGFuZGxlQ2hhbm5lbE1lc3NhZ2UocGVlciwgbWVzc2FnZUV2ZW50LmRhdGEpO1xuICAgICAgfTtcbiAgICAgIGRjLm9ub3BlbiA9IGZ1bmN0aW9uICgpIHtcbiAgICAgICAgZXZlbnRDdXJzb3JOZWVkc1N5bmMgPSB0cnVlO1xuICAgICAgICAvLyDpppbmnaEgYW5zd2VyIOayoeW4puinhumikei9qO+8iOWxj+W5lemHh+mbhuaZmuS6juetieW+heeql+WPo++8ie+8mumAmumBk+S4gOW8gOWwseaMgui9qOW5tumHjeWNj+WVhuihpeWPkVxuICAgICAgICBpZiAocGVlci5hbnN3ZXJlZCAmJiAhcGVlci5hbnN3ZXJIYWRUcmFjayAmJiBzY3JlZW5UcmFjayAmJiBzY3JlZW5TdHJlYW0pIHtcbiAgICAgICAgICBpZiAoIXBlZXIuc2NyZWVuQXR0YWNoZWQpIGF0dGFjaFNjcmVlblRyYWNrKHBlZXIpO1xuICAgICAgICAgIGVsc2UgcmVuZWdvdGlhdGVTY3JlZW4ocGVlcik7XG4gICAgICAgIH1cbiAgICAgIH07XG4gICAgICBkYy5vbmNsb3NlID0gZnVuY3Rpb24gKCkge1xuICAgICAgICBjb25zb2xlLmxvZygnW2JveC1ydGNdIGRhdGEgY2hhbm5lbCBjbG9zZWQ6Jywgb2ZmZXIucGVlcklkKTtcbiAgICAgIH07XG4gICAgfTtcbiAgICBwYy5vbmNvbm5lY3Rpb25zdGF0ZWNoYW5nZSA9IGZ1bmN0aW9uICgpIHtcbiAgICAgIHZhciBzdGF0ZSA9IHBjLmNvbm5lY3Rpb25TdGF0ZTtcbiAgICAgIGlmIChzdGF0ZSA9PT0gJ2ZhaWxlZCcgfHwgc3RhdGUgPT09ICdjbG9zZWQnKSB7XG4gICAgICAgIGNsb3NlUGVlcihvZmZlci5wZWVySWQsICdjb25uZWN0aW9uICcgKyBzdGF0ZSk7XG4gICAgICAgIHJldHVybjtcbiAgICAgIH1cbiAgICAgIGlmIChzdGF0ZSA9PT0gJ2Rpc2Nvbm5lY3RlZCcpIHtcbiAgICAgICAgLy8g556s5oCB5pat57q/57uZ5a696ZmQ5pyf77yM5pyf6Ze05oGi5aSN6L+e5o6l5bCx5Y+W5raI5YWz6Zet77yM6YG/5YWN572R57uc5oqW5Yqo55u05o6l5Yik5aSx6LSlXG4gICAgICAgIGlmIChwZWVyLmRpc2Nvbm5lY3RUaW1lcikgcmV0dXJuO1xuICAgICAgICBwZWVyLmRpc2Nvbm5lY3RUaW1lciA9IHNldFRpbWVvdXQoZnVuY3Rpb24gKCkge1xuICAgICAgICAgIHBlZXIuZGlzY29ubmVjdFRpbWVyID0gbnVsbDtcbiAgICAgICAgICB2YXIgY3VycmVudCA9IHBlZXJzLmdldChvZmZlci5wZWVySWQpO1xuICAgICAgICAgIGlmICghY3VycmVudCB8fCBjdXJyZW50LnBjICE9PSBwYykgcmV0dXJuO1xuICAgICAgICAgIGlmIChwYy5jb25uZWN0aW9uU3RhdGUgPT09ICdkaXNjb25uZWN0ZWQnKSBjbG9zZVBlZXIob2ZmZXIucGVlcklkLCAnY29ubmVjdGlvbiBkaXNjb25uZWN0ZWQgdGltZW91dCcpO1xuICAgICAgICB9LCBESVNDT05ORUNUX0dSQUNFX01TKTtcbiAgICAgICAgcmV0dXJuO1xuICAgICAgfVxuICAgICAgaWYgKHBlZXIuZGlzY29ubmVjdFRpbWVyKSB7XG4gICAgICAgIGNsZWFyVGltZW91dChwZWVyLmRpc2Nvbm5lY3RUaW1lcik7XG4gICAgICAgIHBlZXIuZGlzY29ubmVjdFRpbWVyID0gbnVsbDtcbiAgICAgIH1cbiAgICB9O1xuXG4gICAgcmV0dXJuIHBjLnNldFJlbW90ZURlc2NyaXB0aW9uKHsgdHlwZTogJ29mZmVyJywgc2RwOiBvZmZlci5wYXlsb2FkIH0pLnRoZW4oZnVuY3Rpb24gKCkge1xuICAgICAgLy8g6L2o6YGT5bey5bCx57uq5bCx6ZqPIGFuc3dlciDkuIDotbfluKbkuIrvvJvmsqHmnInlsLHnu6rml7bkuI3nrYnlsY/luZXph4fpm4bvvJpcbiAgICAgIC8vIOmmluasoemHh+mbhuWGt+WQr+WKqOWPr+iDvei2hei/hyAyIOenku+8jG9mZmVyIOi/mOWPr+iDveWFiOWcqOivt+axgumYn+WIl+mHjOetiei/h+S4gOauteaXtumXtO+8jOWGjemYu+WhniBhbnN3ZXIg5Lya55u05o6l5omT56m/5p+l55yL56uv55qE5bu66L+e6LaF5pe244CCXG4gICAgICAvLyDlhYjnq4vljbPlupTnrZTmlbDmja7pgJrpgZPvvIzph4fpm4blrozmiJDlkI7nlLEgYXR0YWNoU2NyZWVuVHJhY2sgLyBkYy5vbm9wZW4g6YCa6L+H6YeN5Y2P5ZWG6KGl5Y+R6KeG6aKR6L2o44CCXG4gICAgICBpZiAoc2NyZWVuVHJhY2sgJiYgc2NyZWVuU3RyZWFtKSBhdHRhY2hTY3JlZW5UcmFjayhwZWVyKTtcbiAgICAgIHBlZXIuYW5zd2VySGFkVHJhY2sgPSBwZWVyLnNjcmVlbkF0dGFjaGVkO1xuICAgICAgcmV0dXJuIHBjLmNyZWF0ZUFuc3dlcigpO1xuICAgIH0pLnRoZW4oZnVuY3Rpb24gKGFuc3dlcikge1xuICAgICAgcmV0dXJuIHBjLnNldExvY2FsRGVzY3JpcHRpb24oYW5zd2VyKTtcbiAgICB9KS50aGVuKGZ1bmN0aW9uICgpIHtcbiAgICAgIHJldHVybiB3YWl0Rm9ySWNlR2F0aGVyaW5nKHBjKTtcbiAgICB9KS50aGVuKGZ1bmN0aW9uICgpIHtcbiAgICAgIHZhciBjdXJyZW50ID0gcGVlcnMuZ2V0KG9mZmVyLnBlZXJJZCk7XG4gICAgICBpZiAoIWN1cnJlbnQgfHwgY3VycmVudC5wYyAhPT0gcGMpIHJldHVybiBudWxsO1xuICAgICAgdmFyIGRlc2NyaXB0aW9uID0gcGMubG9jYWxEZXNjcmlwdGlvbjtcbiAgICAgIHZhciBzZHAgPSBkZXNjcmlwdGlvbiA/IGRlc2NyaXB0aW9uLnNkcCA6ICcnO1xuICAgICAgaWYgKCFzZHApIHRocm93IG5ldyBFcnJvcignbG9jYWwgZGVzY3JpcHRpb24gaXMgZW1wdHknKTtcbiAgICAgIHJldHVybiBhcGkoJy9ib3gvaG9zdC9zaWduYWwvcHVzaC5hY3Rpb24udHMnLCB7IHBlZXJJZDogb2ZmZXIucGVlcklkLCB0eXBlOiAnYW5zd2VyJywgcGF5bG9hZDogc2RwIH0pLnRoZW4oZnVuY3Rpb24gKCkge1xuICAgICAgICBwZWVyLmFuc3dlcmVkID0gdHJ1ZTtcbiAgICAgICAgLy8gYW5zd2VyIOW3sue7j+WPkeWHuuWQjuWGjeW8gOWniy/nrYnlvoXlsY/luZXph4fpm4bvvJrlsLHnu6rml7boi6XmlbDmja7pgJrpgZPlt7LlvIDnm7TmjqXph43ljY/llYbvvIzmnKrlvIDliJnnlLEgZGMub25vcGVuIOihpeaMglxuICAgICAgICB2b2lkIGVuc3VyZVNjcmVlblN0cmVhbSgpLnRoZW4oZnVuY3Rpb24gKCkgeyBhdHRhY2hTY3JlZW5UcmFjayhwZWVyKTsgfSk7XG4gICAgICB9KTtcbiAgICB9KS5jYXRjaChmdW5jdGlvbiAoZXJyb3IpIHtcbiAgICAgIGNvbnNvbGUud2FybignW2JveC1ydGNdIG9mZmVyIGhhbmRsaW5nIGZhaWxlZDonLCBvZmZlci5wZWVySWQsIGVycm9yTWVzc2FnZShlcnJvcikpO1xuICAgICAgY2xvc2VQZWVyKG9mZmVyLnBlZXJJZCwgJ29mZmVyIGZhaWxlZCcpO1xuICAgIH0pO1xuICB9XG5cbiAgZnVuY3Rpb24gaGFzT3BlbkNoYW5uZWwoKSB7XG4gICAgZm9yICh2YXIgcGVlciBvZiBwZWVycy52YWx1ZXMoKSkge1xuICAgICAgaWYgKHBlZXIuZGMgJiYgcGVlci5kYy5yZWFkeVN0YXRlID09PSAnb3BlbicpIHJldHVybiB0cnVlO1xuICAgIH1cbiAgICByZXR1cm4gZmFsc2U7XG4gIH1cblxuICBmdW5jdGlvbiBicm9hZGNhc3RFdmVudChldmVudCkge1xuICAgIHZhciBldmVudFVzZXJJZCA9IGV2ZW50ICYmIHR5cGVvZiBldmVudC51c2VySWQgPT09ICdzdHJpbmcnID8gZXZlbnQudXNlcklkIDogJyc7XG4gICAgZm9yICh2YXIgcGVlciBvZiBwZWVycy52YWx1ZXMoKSkge1xuICAgICAgaWYgKCFwZWVyLmRjIHx8IHBlZXIuZGMucmVhZHlTdGF0ZSAhPT0gJ29wZW4nKSBjb250aW51ZTtcbiAgICAgIC8vIOiBiuWkqeS6i+S7tuW4puW9kuWxniB1c2VySWTvvJrlj6rlj5Hnu5nlr7nlupTnlKjmiLfnmoTmn6XnnIvnq6/vvIzpgb/lhY3ljY/kvZzogIXmlLbliLDku5bkurrnmoTkvJror53mtYFcbiAgICAgIGlmIChldmVudFVzZXJJZCAhPT0gJycgJiYgcGVlci51c2VySWQgIT09IGV2ZW50VXNlcklkKSBjb250aW51ZTtcbiAgICAgIHNlbmRGcmFtZShwZWVyLmRjLCB7IGtpbmQ6ICdldnQnLCBldmVudDogZXZlbnQgfSk7XG4gICAgfVxuICB9XG5cbiAgZnVuY3Rpb24gbmV4dFNpZ25hbFBvbGxEZWxheSgpIHtcbiAgICBpZiAocGVlcnMuc2l6ZSA+IDApIHJldHVybiBTSUdOQUxfUE9MTF9GQVNUX01TO1xuICAgIGlmIChEYXRlLm5vdygpIC0gbGFzdE9mZmVyQXQgPCBPRkZFUl9GQVNUX1dJTkRPV19NUykgcmV0dXJuIFNJR05BTF9QT0xMX0ZBU1RfTVM7XG4gICAgcmV0dXJuIFNJR05BTF9QT0xMX0lETEVfTVM7XG4gIH1cblxuICBmdW5jdGlvbiBwb2xsU2lnbmFscygpIHtcbiAgICBpZiAoc2lnbmFsUG9sbGluZykgcmV0dXJuO1xuICAgIHNpZ25hbFBvbGxpbmcgPSB0cnVlO1xuICAgIGFwaSgnL2JveC9ob3N0L3NpZ25hbC9wdWxsLmFjdGlvbi50cycsIHt9KS50aGVuKGZ1bmN0aW9uIChyZXN1bHQpIHtcbiAgICAgIHZhciBvZmZlcnMgPSByZXN1bHQgJiYgQXJyYXkuaXNBcnJheShyZXN1bHQuZGF0YSkgPyByZXN1bHQuZGF0YSA6IFtdO1xuICAgICAgaWYgKG9mZmVycy5sZW5ndGggPiAwKSBsYXN0T2ZmZXJBdCA9IERhdGUubm93KCk7XG4gICAgICBmb3IgKHZhciBvZmZlciBvZiBvZmZlcnMpIGhhbmRsZU9mZmVyKG9mZmVyKTtcbiAgICB9KS5jYXRjaChmdW5jdGlvbiAoZXJyb3IpIHtcbiAgICAgIGNvbnNvbGUud2FybignW2JveC1ydGNdIHNpZ25hbCBwb2xsIGZhaWxlZDonLCBlcnJvck1lc3NhZ2UoZXJyb3IpKTtcbiAgICB9KS5maW5hbGx5KGZ1bmN0aW9uICgpIHtcbiAgICAgIHNpZ25hbFBvbGxpbmcgPSBmYWxzZTtcbiAgICAgIC8vIOS4suihjOmTvuW8j+iwg+W6pu+8muS4iuS4gOi9ruWujOaIkOWQjuWGjeWumuS4i+S4gOi9rumXtOmalO+8jOS4jeWPoOWKoOW5tuWPkeivt+axglxuICAgICAgc2V0VGltZW91dChwb2xsU2lnbmFscywgbmV4dFNpZ25hbFBvbGxEZWxheSgpKTtcbiAgICB9KTtcbiAgfVxuXG4gIGZ1bmN0aW9uIHBvbGxFdmVudHMoKSB7XG4gICAgaWYgKGV2ZW50UG9sbGluZykgcmV0dXJuO1xuICAgIGlmICghaGFzT3BlbkNoYW5uZWwoKSkge1xuICAgICAgY2hhbm5lbFdhc09wZW4gPSBmYWxzZTtcbiAgICAgIHJldHVybjtcbiAgICB9XG4gICAgLy8g5LuO5rKh5pyJ5omT5byA6YCa6YGT5Y+Y5Li65pyJ6YCa6YGT77yI5oiW5paw6YCa6YGTIG9ub3Blbu+8ieaXtu+8jOWFiOS7pSBjdXJzb3IgMCDlr7npvZDliLDmnIDmlrDmuLjmoIfvvJtcbiAgICAvLyDor6XosIPnlKjlj6rov5Tlm57nqbrkuovku7bkuI7mnIDmlrDmuLjmoIfvvIzkuI3kvJrmiorljoblj7IgZGVsdGEg6YeN5pS+57uZ5paw5p+l55yL56uvXG4gICAgdmFyIG5lZWRzQWxpZ24gPSAhY2hhbm5lbFdhc09wZW4gfHwgZXZlbnRDdXJzb3JOZWVkc1N5bmM7XG4gICAgY2hhbm5lbFdhc09wZW4gPSB0cnVlO1xuICAgIGV2ZW50Q3Vyc29yTmVlZHNTeW5jID0gZmFsc2U7XG4gICAgZXZlbnRQb2xsaW5nID0gdHJ1ZTtcbiAgICB2YXIgY3Vyc29yID0gbmVlZHNBbGlnbiA/IDAgOiBldmVudEN1cnNvcjtcbiAgICBhcGkoJy9ib3gvaG9zdC9ldmVudHMvcHVsbC5hY3Rpb24udHMnLCB7IGN1cnNvcjogY3Vyc29yIH0pLnRoZW4oZnVuY3Rpb24gKHJlc3VsdCkge1xuICAgICAgdmFyIGRhdGEgPSByZXN1bHQgJiYgcmVzdWx0LmRhdGEgPyByZXN1bHQuZGF0YSA6IG51bGw7XG4gICAgICBpZiAoIWRhdGEpIHJldHVybjtcbiAgICAgIGlmICh0eXBlb2YgZGF0YS5jdXJzb3IgPT09ICdudW1iZXInKSBldmVudEN1cnNvciA9IGRhdGEuY3Vyc29yO1xuICAgICAgaWYgKG5lZWRzQWxpZ24pIHJldHVybjtcbiAgICAgIHZhciBldmVudHMgPSBBcnJheS5pc0FycmF5KGRhdGEuZXZlbnRzKSA/IGRhdGEuZXZlbnRzIDogW107XG4gICAgICBmb3IgKHZhciBldmVudCBvZiBldmVudHMpIGJyb2FkY2FzdEV2ZW50KGV2ZW50KTtcbiAgICB9KS5jYXRjaChmdW5jdGlvbiAoZXJyb3IpIHtcbiAgICAgIGlmIChuZWVkc0FsaWduKSBldmVudEN1cnNvck5lZWRzU3luYyA9IHRydWU7XG4gICAgICBjb25zb2xlLndhcm4oJ1tib3gtcnRjXSBldmVudCBwb2xsIGZhaWxlZDonLCBlcnJvck1lc3NhZ2UoZXJyb3IpKTtcbiAgICB9KS5maW5hbGx5KGZ1bmN0aW9uICgpIHtcbiAgICAgIGV2ZW50UG9sbGluZyA9IGZhbHNlO1xuICAgIH0pO1xuICB9XG5cbiAgc2V0VGltZW91dChwb2xsU2lnbmFscywgU0lHTkFMX1BPTExfRkFTVF9NUyk7XG4gIHNldEludGVydmFsKHBvbGxFdmVudHMsIDEyMCk7XG4gIHNldEludGVydmFsKGZ1bmN0aW9uICgpIHtcbiAgICBpZiAocGVlcnMuc2l6ZSA+IDAgJiYgIXNjcmVlblRyYWNrKSBlbnN1cmVTY3JlZW5TdHJlYW0oKTtcbiAgfSwgMTAwMCk7XG59KSgpO1xuPC9zY3JpcHQ+XG48L2JvZHk+XG48L2h0bWw+XG5gO1xuIiwiaW1wb3J0IHR5cGUgeyBNaWxraW9Db250ZXh0LCBNaWxraW9NZXRhIH0gZnJvbSAnLi4vLi4vLm1pbGtpby9kZWNsYXJlcy50cyc7XG5pbXBvcnQgdHlwZSB7IFN0YXRzIH0gZnJvbSAnbm9kZTpmcyc7XG5pbXBvcnQgeyBsc3RhdCwgcmVhZEZpbGUgfSBmcm9tICdub2RlOmZzL3Byb21pc2VzJztcbmltcG9ydCB7IGV4dG5hbWUsIGpvaW4sIHJlc29sdmUsIHNlcCB9IGZyb20gJ25vZGU6cGF0aCc7XG5pbXBvcnQgeyBCT1hfUlRDX1BBR0VfSFRNTCB9IGZyb20gJy4uL3V0aWxzL2JveC1ydGMtcGFnZS50cyc7XG5cbmV4cG9ydCBjb25zdCBNZXRhOiBNaWxraW9NZXRhID0ge307XG5cbi8qKlxuICog5qGM6Z2i56uv5YaF572u6aG16Z2i55qE6Z2Z5oCB5paH5Lu25pyN5Yqh77yI5qC5IGNhdGNoLWFsbCByYXfvvInjgIJcbiAqXG4gKiDmiZPljIXlkI7nmoTnvZHpobXkuqfnianmlL7lnKggYXBwUHVibGljUGF0aC93ZWLvvIjmiZPljIXlkI7lnKggYXNhciDlpJbnmoQgcmVzb3VyY2VzL3dlYu+8m+W8gOWPkeaAgeWQjCBhcHBSb290UGF0aO+8ie+8jFxuICog6aG16Z2i5LiOIE1pbGtpbyDnq6/ngrnlhbHnlKjlkIzkuIDkuKrmnKzlnLAgSFRUUFMvSFRUUDIg56uv5Y+j77yM5Zug5q2k5ZCM5rqQ44CB5pegIENPUlPjgIHml6Dmt7flkIjlhoXlrrnjgIJcbiAqIOi3r+eUseWMuemFjeeUsSBsaXN0ZW5lciDmlL7lnKjmiYDmnInnnJ/lrp7nq6/ngrnkuYvlkI7vvJrmoLnlhZzlupUgcmF3IOS4jeiDvemBruiUvSBhY3Rpb24gLyBzdHJlYW3jgIJcbiAqL1xuXG5jb25zdCBNSUdSQVRJT05fUEFHRV9QQVRIID0gJy9fX21pZ3JhdGVfXyc7XG5jb25zdCBCT1hfUlRDX1BBR0VfUEFUSCA9ICcvX19ib3hfcnRjX18nO1xuXG4vLyDkuI7ml6fnq5kgbmdpbngg55qEIHRyeV9maWxlcyAvIOe8lueggeinhOWImeS/neaMgeS4gOiHtO+8mumdmeaAgei1hOa6kOaJvuS4jeWIsOWwsSA0MDTvvIzkuI3lm57okL3pobXpnaJcbmNvbnN0IE1JTUVfVFlQRVM6IFJlY29yZDxzdHJpbmcsIHN0cmluZz4gPSB7XG4gIGh0bWw6ICd0ZXh0L2h0bWw7IGNoYXJzZXQ9dXRmLTgnLFxuICBjc3M6ICd0ZXh0L2NzczsgY2hhcnNldD11dGYtOCcsXG4gIGpzOiAndGV4dC9qYXZhc2NyaXB0OyBjaGFyc2V0PXV0Zi04JyxcbiAgbWpzOiAndGV4dC9qYXZhc2NyaXB0OyBjaGFyc2V0PXV0Zi04JyxcbiAganNvbjogJ2FwcGxpY2F0aW9uL2pzb247IGNoYXJzZXQ9dXRmLTgnLFxuICBtYXA6ICdhcHBsaWNhdGlvbi9qc29uOyBjaGFyc2V0PXV0Zi04JyxcbiAgc3ZnOiAnaW1hZ2Uvc3ZnK3htbCcsXG4gIHBuZzogJ2ltYWdlL3BuZycsXG4gIGpwZzogJ2ltYWdlL2pwZWcnLFxuICBqcGVnOiAnaW1hZ2UvanBlZycsXG4gIHdlYnA6ICdpbWFnZS93ZWJwJyxcbiAgZ2lmOiAnaW1hZ2UvZ2lmJyxcbiAgaWNvOiAnaW1hZ2UveC1pY29uJyxcbiAgYXZpZjogJ2ltYWdlL2F2aWYnLFxuICB3b2ZmOiAnZm9udC93b2ZmJyxcbiAgd29mZjI6ICdmb250L3dvZmYyJyxcbiAgdHRmOiAnZm9udC90dGYnLFxuICBvdGY6ICdmb250L290ZicsXG4gIGVvdDogJ2FwcGxpY2F0aW9uL3ZuZC5tcy1mb250b2JqZWN0JyxcbiAgd2FzbTogJ2FwcGxpY2F0aW9uL3dhc20nLFxuICBtcDM6ICdhdWRpby9tcGVnJyxcbiAgb2dnOiAnYXVkaW8vb2dnJyxcbiAgd2F2OiAnYXVkaW8vd2F2JyxcbiAgbTRhOiAnYXVkaW8vbXA0JyxcbiAgbXA0OiAndmlkZW8vbXA0JyxcbiAgd2VibTogJ3ZpZGVvL3dlYm0nLFxuICB3ZWJtYW5pZmVzdDogJ2FwcGxpY2F0aW9uL21hbmlmZXN0K2pzb24nLFxuICB0eHQ6ICd0ZXh0L3BsYWluOyBjaGFyc2V0PXV0Zi04JyxcbiAgeG1sOiAnYXBwbGljYXRpb24veG1sOyBjaGFyc2V0PXV0Zi04Jyxcbn07XG5cbmNvbnN0IElNTVVUQUJMRV9DQUNIRV9DT05UUk9MID0gJ3B1YmxpYywgbWF4LWFnZT0zMTUzNjAwMCwgaW1tdXRhYmxlJztcbmNvbnN0IEhUTUxfQ0FDSEVfQ09OVFJPTCA9ICduby1jYWNoZSc7XG5jb25zdCBERUZBVUxUX0NBQ0hFX0NPTlRST0wgPSAncHVibGljLCBtYXgtYWdlPTM2MDAnO1xuXG5mdW5jdGlvbiB0ZXh0UmVzcG9uc2Uoc3RhdHVzOiBudW1iZXIsIG1lc3NhZ2U6IHN0cmluZywgZXh0cmFIZWFkZXJzPzogUmVjb3JkPHN0cmluZywgc3RyaW5nPik6IFJlc3BvbnNlIHtcbiAgcmV0dXJuIG5ldyBSZXNwb25zZShtZXNzYWdlLCB7XG4gICAgc3RhdHVzLFxuICAgIGhlYWRlcnM6IHtcbiAgICAgICdDb250ZW50LVR5cGUnOiAndGV4dC9wbGFpbjsgY2hhcnNldD11dGYtOCcsXG4gICAgICAnQ2FjaGUtQ29udHJvbCc6ICduby1zdG9yZScsXG4gICAgICAuLi5leHRyYUhlYWRlcnMsXG4gICAgfSxcbiAgfSk7XG59XG5cbmZ1bmN0aW9uIG5vdEZvdW5kUmVzcG9uc2UoKTogUmVzcG9uc2Uge1xuICByZXR1cm4gdGV4dFJlc3BvbnNlKDQwNCwgJ05vdCBGb3VuZCcpO1xufVxuXG50eXBlIEluc3BlY3RlZFBhdGggPSB7IHBhdGg6IHN0cmluZzsgc3RhdDogU3RhdHMgfTtcblxuLyoqIOmAkOe6pyBsc3RhdO+8muaLkue7neespuWPt+mTvuaOpS9qdW5jdGlvbu+8jOW5tuS/neivgeavj+S4gOe6p+mDveWcqCB3ZWIg5qC555uu5b2V5YaFICovXG5hc3luYyBmdW5jdGlvbiBpbnNwZWN0UGF0aCh3ZWJSb290OiBzdHJpbmcsIHNlZ21lbnRzOiBzdHJpbmdbXSk6IFByb21pc2U8SW5zcGVjdGVkUGF0aCB8IG51bGw+IHtcbiAgbGV0IGN1cnJlbnQgPSB3ZWJSb290O1xuICBjb25zdCBjaGFpbjogc3RyaW5nW10gPSBbd2ViUm9vdF07XG4gIGZvciAoY29uc3Qgc2VnbWVudCBvZiBzZWdtZW50cykge1xuICAgIGN1cnJlbnQgPSBqb2luKGN1cnJlbnQsIHNlZ21lbnQpO1xuICAgIGNoYWluLnB1c2goY3VycmVudCk7XG4gIH1cblxuICBsZXQgbGFzdFN0YXQ6IFN0YXRzIHwgbnVsbCA9IG51bGw7XG4gIGZvciAobGV0IGluZGV4ID0gMDsgaW5kZXggPCBjaGFpbi5sZW5ndGg7IGluZGV4ICs9IDEpIHtcbiAgICBjb25zdCBwYXRoSXRlbSA9IGNoYWluW2luZGV4XSE7XG4gICAgaWYgKGluZGV4ID4gMCAmJiBwYXRoSXRlbS5zdGFydHNXaXRoKHdlYlJvb3QgKyBzZXApID09PSBmYWxzZSkgcmV0dXJuIG51bGw7XG5cbiAgICBsZXQgaXRlbVN0YXQ6IFN0YXRzO1xuICAgIHRyeSB7XG4gICAgICBpdGVtU3RhdCA9IGF3YWl0IGxzdGF0KHBhdGhJdGVtKTtcbiAgICB9IGNhdGNoIHtcbiAgICAgIHJldHVybiBudWxsO1xuICAgIH1cbiAgICBpZiAoaXRlbVN0YXQuaXNTeW1ib2xpY0xpbmsoKSkgcmV0dXJuIG51bGw7XG4gICAgaWYgKGluZGV4ID09PSAwICYmIGl0ZW1TdGF0LmlzRGlyZWN0b3J5KCkgPT09IGZhbHNlKSByZXR1cm4gbnVsbDtcbiAgICBpZiAoaW5kZXggPiAwICYmIGluZGV4IDwgY2hhaW4ubGVuZ3RoIC0gMSAmJiBpdGVtU3RhdC5pc0RpcmVjdG9yeSgpID09PSBmYWxzZSkgcmV0dXJuIG51bGw7XG4gICAgbGFzdFN0YXQgPSBpdGVtU3RhdDtcbiAgfVxuICBpZiAobGFzdFN0YXQgPT09IG51bGwpIHJldHVybiBudWxsO1xuICByZXR1cm4geyBwYXRoOiBjdXJyZW50LCBzdGF0OiBsYXN0U3RhdCB9O1xufVxuXG4vKiogdHJ5X2ZpbGVzIOivreS5ie+8muaWh+S7tuacrOi6qyDihpIg55uu5b2V5LiLIGluZGV4Lmh0bWzvvJvmnKrlkb3kuK3kuJTor7fmsYLot6/lvoTmsqHmnInmianlsZXlkI3ml7blm57okL0gMjAwLmh0bWwgKi9cbmFzeW5jIGZ1bmN0aW9uIHJlc29sdmVSZXF1ZXN0ZWRGaWxlKHdlYlJvb3Q6IHN0cmluZywgc2VnbWVudHM6IHN0cmluZ1tdKTogUHJvbWlzZTxJbnNwZWN0ZWRQYXRoIHwgbnVsbD4ge1xuICBjb25zdCBkaXJlY3QgPSBhd2FpdCBpbnNwZWN0UGF0aCh3ZWJSb290LCBzZWdtZW50cyk7XG4gIGlmIChkaXJlY3QgIT09IG51bGwpIHtcbiAgICBpZiAoZGlyZWN0LnN0YXQuaXNGaWxlKCkpIHJldHVybiBkaXJlY3Q7XG4gICAgaWYgKGRpcmVjdC5zdGF0LmlzRGlyZWN0b3J5KCkpIHtcbiAgICAgIGNvbnN0IGRpcmVjdG9yeUluZGV4ID0gYXdhaXQgaW5zcGVjdFBhdGgod2ViUm9vdCwgWy4uLnNlZ21lbnRzLCAnaW5kZXguaHRtbCddKTtcbiAgICAgIGlmIChkaXJlY3RvcnlJbmRleCAhPT0gbnVsbCAmJiBkaXJlY3RvcnlJbmRleC5zdGF0LmlzRmlsZSgpKSByZXR1cm4gZGlyZWN0b3J5SW5kZXg7XG4gICAgfVxuICB9XG5cbiAgY29uc3QgbGFzdFNlZ21lbnQgPSBzZWdtZW50c1tzZWdtZW50cy5sZW5ndGggLSAxXSA/PyAnJztcbiAgaWYgKGV4dG5hbWUobGFzdFNlZ21lbnQpICE9PSAnJykgcmV0dXJuIG51bGw7XG5cbiAgY29uc3QgZmFsbGJhY2sgPSBhd2FpdCBpbnNwZWN0UGF0aCh3ZWJSb290LCBbJzIwMC5odG1sJ10pO1xuICBpZiAoZmFsbGJhY2sgIT09IG51bGwgJiYgZmFsbGJhY2suc3RhdC5pc0ZpbGUoKSkgcmV0dXJuIGZhbGxiYWNrO1xuICBjb25zdCBpbmRleEZhbGxiYWNrID0gYXdhaXQgaW5zcGVjdFBhdGgod2ViUm9vdCwgWydpbmRleC5odG1sJ10pO1xuICBpZiAoaW5kZXhGYWxsYmFjayAhPT0gbnVsbCAmJiBpbmRleEZhbGxiYWNrLnN0YXQuaXNGaWxlKCkpIHJldHVybiBpbmRleEZhbGxiYWNrO1xuICByZXR1cm4gbnVsbDtcbn1cblxuZnVuY3Rpb24gYnVpbGRSdGNQYWdlKCk6IFJlc3BvbnNlIHtcbiAgcmV0dXJuIG5ldyBSZXNwb25zZShCT1hfUlRDX1BBR0VfSFRNTCwge1xuICAgIHN0YXR1czogMjAwLFxuICAgIGhlYWRlcnM6IHtcbiAgICAgICdDb250ZW50LVR5cGUnOiAndGV4dC9odG1sOyBjaGFyc2V0PXV0Zi04JyxcbiAgICAgICdDYWNoZS1Db250cm9sJzogJ25vLXN0b3JlJyxcbiAgICAgICdYLUNvbnRlbnQtVHlwZS1PcHRpb25zJzogJ25vc25pZmYnLFxuICAgIH0sXG4gIH0pO1xufVxuXG5mdW5jdGlvbiBidWlsZE1pZ3JhdGlvblBhZ2UoKTogUmVzcG9uc2Uge1xuICAvLyDov4Hnp7vnqpflj6Plj6rnlKjmnaXmiorml6fmupDmlbDmja7lhpnov5vlvZPliY0gb3JpZ2luIOeahCBJbmRleGVkRELvvJvkuI3og73liqDovb3lrozmlbTlupTnlKjku6XlhY3lubblj5HlhpnlupNcbiAgY29uc3QgaHRtbCA9ICc8IWRvY3R5cGUgaHRtbD48aHRtbD48aGVhZD48bWV0YSBjaGFyc2V0PVwidXRmLThcIj48dGl0bGU+UmFiYmlYIE1pZ3JhdGlvbjwvdGl0bGU+PC9oZWFkPjxib2R5PjwvYm9keT48L2h0bWw+JztcbiAgcmV0dXJuIG5ldyBSZXNwb25zZShodG1sLCB7XG4gICAgc3RhdHVzOiAyMDAsXG4gICAgaGVhZGVyczoge1xuICAgICAgJ0NvbnRlbnQtVHlwZSc6ICd0ZXh0L2h0bWw7IGNoYXJzZXQ9dXRmLTgnLFxuICAgICAgJ0NhY2hlLUNvbnRyb2wnOiAnbm8tc3RvcmUnLFxuICAgICAgJ1gtQ29udGVudC1UeXBlLU9wdGlvbnMnOiAnbm9zbmlmZicsXG4gICAgfSxcbiAgfSk7XG59XG5cbmV4cG9ydCBhc3luYyBmdW5jdGlvbiBoYW5kbGVyKGNvbnRleHQ6IE1pbGtpb0NvbnRleHQsIHJlcXVlc3Q6IFJlcXVlc3QpOiBQcm9taXNlPFJlc3BvbnNlPiB7XG4gIGNvbnN0IG1ldGhvZCA9IHJlcXVlc3QubWV0aG9kLnRvVXBwZXJDYXNlKCk7XG4gIGlmIChtZXRob2QgIT09ICdHRVQnICYmIG1ldGhvZCAhPT0gJ0hFQUQnKSB7XG4gICAgcmV0dXJuIHRleHRSZXNwb25zZSg0MDUsICdNZXRob2QgTm90IEFsbG93ZWQnLCB7IEFsbG93OiAnR0VULCBIRUFEJyB9KTtcbiAgfVxuXG4gIC8vIOeUqOivt+axgiBVUkwg55qE5a6e6ZmF6Lev5b6E77yacmF3IOWFnOW6leaLv+WIsOeahCBjb250ZXh0IOi3r+W+hOS4juivt+axgui3r+W+hOW5tuS4jeaAu+aYr+WQjOW9ou+8jFxuICAvLyDov4HlsLEgY29udGV4dCDkvJrorqnnibnmrorot6/lvoTvvIjlpoIgL19fbWlncmF0ZV9f77yJ6JC96L+bIDIwMC5odG1sIOWFnOW6lVxuICBsZXQgcGF0aFN0cmluZzogc3RyaW5nO1xuICB0cnkge1xuICAgIHBhdGhTdHJpbmcgPSBuZXcgVVJMKHJlcXVlc3QudXJsKS5wYXRobmFtZTtcbiAgfSBjYXRjaCB7XG4gICAgcmV0dXJuIG5vdEZvdW5kUmVzcG9uc2UoKTtcbiAgfVxuXG4gIC8vIOmdmeaAgemhtemdouWPquacjeWKoeWuv+S4u+S9v+eUqOeahCBsb2NhbGhvc3Qg5rqQ77ybMTI3LjAuMC4xIOeVmee7meaJqeWxlSBpZnJhbWXvvIjkuI7lrr/kuLvot6jmupDvvInvvIzpgb/lhY3mianlsZXnm7TmjqXmi7/liLDlrr/kuLvpobXpnaJcbiAgY29uc3QgaG9zdEhlYWRlciA9IHJlcXVlc3QuaGVhZGVycy5nZXQoJ2hvc3QnKSA/PyAnJztcbiAgY29uc3QgZXhwZWN0ZWRIb3N0ID0gJ2xvY2FsaG9zdDonICsgU3RyaW5nKGdsb2JhbFRoaXMuZWxlY3Ryb25Qb3J0ID8/ICcnKTtcbiAgaWYgKGhvc3RIZWFkZXIgIT09IGV4cGVjdGVkSG9zdCkgcmV0dXJuIG5vdEZvdW5kUmVzcG9uc2UoKTtcblxuICBpZiAocGF0aFN0cmluZyA9PT0gQk9YX1JUQ19QQUdFX1BBVEgpIHJldHVybiBidWlsZFJ0Y1BhZ2UoKTtcbiAgaWYgKHBhdGhTdHJpbmcgPT09IE1JR1JBVElPTl9QQUdFX1BBVEgpIHJldHVybiBidWlsZE1pZ3JhdGlvblBhZ2UoKTtcblxuICBjb25zdCByYXdTZWdtZW50cyA9IHBhdGhTdHJpbmcuc3BsaXQoJy8nKTtcbiAgY29uc3QgcmVsYXRpdmVTZWdtZW50czogc3RyaW5nW10gPSBbXTtcbiAgZm9yIChjb25zdCByYXdTZWdtZW50IG9mIHJhd1NlZ21lbnRzKSB7XG4gICAgaWYgKHJhd1NlZ21lbnQgPT09ICcnKSBjb250aW51ZTtcbiAgICBsZXQgZGVjb2RlZFNlZ21lbnQ6IHN0cmluZztcbiAgICB0cnkge1xuICAgICAgZGVjb2RlZFNlZ21lbnQgPSBkZWNvZGVVUklDb21wb25lbnQocmF3U2VnbWVudCk7XG4gICAgfSBjYXRjaCB7XG4gICAgICByZXR1cm4gbm90Rm91bmRSZXNwb25zZSgpO1xuICAgIH1cbiAgICBpZiAoZGVjb2RlZFNlZ21lbnQgPT09ICcnIHx8IGRlY29kZWRTZWdtZW50ID09PSAnLicpIGNvbnRpbnVlO1xuICAgIC8vIGAlMmZg44CBYC4uYOOAgeWPjeaWnOadoOOAgU5VTOOAgeWGkuWPt++8iOaVsOaNrua1gS/nm5jnrKbvvInpg73kvJrmlLnlj5jot6/lvoTor63kuYnvvIzkuIDlvovmi5Lnu51cbiAgICBpZiAoZGVjb2RlZFNlZ21lbnQgPT09ICcuLicgfHwgZGVjb2RlZFNlZ21lbnQuaW5jbHVkZXMoJy8nKSB8fCBkZWNvZGVkU2VnbWVudC5pbmNsdWRlcygnXFxcXCcpIHx8IGRlY29kZWRTZWdtZW50LmluY2x1ZGVzKCdcXDAnKSB8fCBkZWNvZGVkU2VnbWVudC5pbmNsdWRlcygnOicpKSB7XG4gICAgICByZXR1cm4gbm90Rm91bmRSZXNwb25zZSgpO1xuICAgIH1cbiAgICByZWxhdGl2ZVNlZ21lbnRzLnB1c2goZGVjb2RlZFNlZ21lbnQpO1xuICB9XG5cbiAgY29uc3Qgd2ViUm9vdCA9IHJlc29sdmUoZ2xvYmFsVGhpcy5hcHBQdWJsaWNQYXRoIHx8IGdsb2JhbFRoaXMuYXBwUm9vdFBhdGgsICd3ZWInKTtcbiAgY29uc3QgaW5zcGVjdGVkID0gYXdhaXQgcmVzb2x2ZVJlcXVlc3RlZEZpbGUod2ViUm9vdCwgcmVsYXRpdmVTZWdtZW50cyk7XG4gIGlmIChpbnNwZWN0ZWQgPT09IG51bGwpIHJldHVybiBub3RGb3VuZFJlc3BvbnNlKCk7XG5cbiAgY29uc3QgZmlsZUV4dGVuc2lvbiA9IGV4dG5hbWUoaW5zcGVjdGVkLnBhdGgpLnRvTG93ZXJDYXNlKCkucmVwbGFjZSgvXlxcLi8sICcnKTtcbiAgY29uc3QgY29udGVudFR5cGUgPSBNSU1FX1RZUEVTW2ZpbGVFeHRlbnNpb25dO1xuICBpZiAoY29udGVudFR5cGUgPT09IHVuZGVmaW5lZCkgcmV0dXJuIG5vdEZvdW5kUmVzcG9uc2UoKTtcblxuICBjb25zdCBpc051eHRBc3NldCA9IHJlbGF0aXZlU2VnbWVudHNbMF0gPT09ICdfbnV4dCc7XG4gIGNvbnN0IGNhY2hlQ29udHJvbCA9IGZpbGVFeHRlbnNpb24gPT09ICdodG1sJyA/IEhUTUxfQ0FDSEVfQ09OVFJPTCA6IGlzTnV4dEFzc2V0ID8gSU1NVVRBQkxFX0NBQ0hFX0NPTlRST0wgOiBERUZBVUxUX0NBQ0hFX0NPTlRST0w7XG4gIGNvbnN0IGhlYWRlcnM6IFJlY29yZDxzdHJpbmcsIHN0cmluZz4gPSB7XG4gICAgJ0NvbnRlbnQtVHlwZSc6IGNvbnRlbnRUeXBlLFxuICAgICdDYWNoZS1Db250cm9sJzogY2FjaGVDb250cm9sLFxuICAgICdYLUNvbnRlbnQtVHlwZS1PcHRpb25zJzogJ25vc25pZmYnLFxuICB9O1xuXG4gIGlmIChtZXRob2QgPT09ICdIRUFEJykgcmV0dXJuIG5ldyBSZXNwb25zZShudWxsLCB7IHN0YXR1czogMjAwLCBoZWFkZXJzIH0pO1xuXG4gIGxldCBib2R5OiBVaW50OEFycmF5PEFycmF5QnVmZmVyPjtcbiAgdHJ5IHtcbiAgICBjb25zdCBzb3VyY2UgPSBhd2FpdCByZWFkRmlsZShpbnNwZWN0ZWQucGF0aCk7XG4gICAgYm9keSA9IG5ldyBVaW50OEFycmF5KHNvdXJjZS5ieXRlTGVuZ3RoKTtcbiAgICBib2R5LnNldChzb3VyY2UpO1xuICB9IGNhdGNoIHtcbiAgICByZXR1cm4gbm90Rm91bmRSZXNwb25zZSgpO1xuICB9XG4gIHJldHVybiBuZXcgUmVzcG9uc2UoYm9keSwgeyBzdGF0dXM6IDIwMCwgaGVhZGVycyB9KTtcbn1cbiJdLCJtYXBwaW5ncyI6Ijs7Ozs7Ozs7Ozs7OztBQVVBLElBQWEsb0JBQW9COzs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7QUNKakMsSUFBYSxPQUFtQixDQUFDOzs7Ozs7OztBQVVqQyxJQUFNLHNCQUFzQjtBQUM1QixJQUFNLG9CQUFvQjtBQUcxQixJQUFNLGFBQXFDO0NBQ3pDLE1BQU07Q0FDTixLQUFLO0NBQ0wsSUFBSTtDQUNKLEtBQUs7Q0FDTCxNQUFNO0NBQ04sS0FBSztDQUNMLEtBQUs7Q0FDTCxLQUFLO0NBQ0wsS0FBSztDQUNMLE1BQU07Q0FDTixNQUFNO0NBQ04sS0FBSztDQUNMLEtBQUs7Q0FDTCxNQUFNO0NBQ04sTUFBTTtDQUNOLE9BQU87Q0FDUCxLQUFLO0NBQ0wsS0FBSztDQUNMLEtBQUs7Q0FDTCxNQUFNO0NBQ04sS0FBSztDQUNMLEtBQUs7Q0FDTCxLQUFLO0NBQ0wsS0FBSztDQUNMLEtBQUs7Q0FDTCxNQUFNO0NBQ04sYUFBYTtDQUNiLEtBQUs7Q0FDTCxLQUFLO0FBQ1A7QUFFQSxJQUFNLDBCQUEwQjtBQUNoQyxJQUFNLHFCQUFxQjtBQUMzQixJQUFNLHdCQUF3QjtBQUU5QixTQUFTLGFBQWEsUUFBZ0IsU0FBaUIsY0FBaUQ7Q0FDdEcsT0FBTyxJQUFJLFNBQVMsU0FBUztFQUMzQjtFQUNBLFNBQVM7R0FDUCxnQkFBZ0I7R0FDaEIsaUJBQWlCO0dBQ2pCLEdBQUc7RUFDTDtDQUNGLENBQUM7QUFDSDtBQUVBLFNBQVMsbUJBQTZCO0NBQ3BDLE9BQU8sYUFBYSxLQUFLLFdBQVc7QUFDdEM7O0FBS0EsZUFBZSxZQUFZLFNBQWlCLFVBQW1EO0NBQzdGLElBQUksVUFBVTtDQUNkLE1BQU0sUUFBa0IsQ0FBQyxPQUFPO0NBQ2hDLEtBQUssTUFBTSxXQUFXLFVBQVU7RUFDOUIsVUFBVSxLQUFLLFNBQVMsT0FBTztFQUMvQixNQUFNLEtBQUssT0FBTztDQUNwQjtDQUVBLElBQUksV0FBeUI7Q0FDN0IsS0FBSyxJQUFJLFFBQVEsR0FBRyxRQUFRLE1BQU0sUUFBUSxTQUFTLEdBQUc7RUFDcEQsTUFBTSxXQUFXLE1BQU07RUFDdkIsSUFBSSxRQUFRLEtBQUssU0FBUyxXQUFXLFVBQVUsR0FBRyxNQUFNLE9BQU8sT0FBTztFQUV0RSxJQUFJO0VBQ0osSUFBSTtHQUNGLFdBQVcsTUFBTSxNQUFNLFFBQVE7RUFDakMsUUFBUTtHQUNOLE9BQU87RUFDVDtFQUNBLElBQUksU0FBUyxlQUFlLEdBQUcsT0FBTztFQUN0QyxJQUFJLFVBQVUsS0FBSyxTQUFTLFlBQVksTUFBTSxPQUFPLE9BQU87RUFDNUQsSUFBSSxRQUFRLEtBQUssUUFBUSxNQUFNLFNBQVMsS0FBSyxTQUFTLFlBQVksTUFBTSxPQUFPLE9BQU87RUFDdEYsV0FBVztDQUNiO0NBQ0EsSUFBSSxhQUFhLE1BQU0sT0FBTztDQUM5QixPQUFPO0VBQUUsTUFBTTtFQUFTLE1BQU07Q0FBUztBQUN6Qzs7QUFHQSxlQUFlLHFCQUFxQixTQUFpQixVQUFtRDtDQUN0RyxNQUFNLFNBQVMsTUFBTSxZQUFZLFNBQVMsUUFBUTtDQUNsRCxJQUFJLFdBQVcsTUFBTTtFQUNuQixJQUFJLE9BQU8sS0FBSyxPQUFPLEdBQUcsT0FBTztFQUNqQyxJQUFJLE9BQU8sS0FBSyxZQUFZLEdBQUc7R0FDN0IsTUFBTSxpQkFBaUIsTUFBTSxZQUFZLFNBQVMsQ0FBQyxHQUFHLFVBQVUsWUFBWSxDQUFDO0dBQzdFLElBQUksbUJBQW1CLFFBQVEsZUFBZSxLQUFLLE9BQU8sR0FBRyxPQUFPO0VBQ3RFO0NBQ0Y7Q0FHQSxJQUFJLFFBRGdCLFNBQVMsU0FBUyxTQUFTLE1BQU0sRUFDOUIsTUFBTSxJQUFJLE9BQU87Q0FFeEMsTUFBTSxXQUFXLE1BQU0sWUFBWSxTQUFTLENBQUMsVUFBVSxDQUFDO0NBQ3hELElBQUksYUFBYSxRQUFRLFNBQVMsS0FBSyxPQUFPLEdBQUcsT0FBTztDQUN4RCxNQUFNLGdCQUFnQixNQUFNLFlBQVksU0FBUyxDQUFDLFlBQVksQ0FBQztDQUMvRCxJQUFJLGtCQUFrQixRQUFRLGNBQWMsS0FBSyxPQUFPLEdBQUcsT0FBTztDQUNsRSxPQUFPO0FBQ1Q7QUFFQSxTQUFTLGVBQXlCO0NBQ2hDLE9BQU8sSUFBSSxTQUFTLG1CQUFtQjtFQUNyQyxRQUFRO0VBQ1IsU0FBUztHQUNQLGdCQUFnQjtHQUNoQixpQkFBaUI7R0FDakIsMEJBQTBCO0VBQzVCO0NBQ0YsQ0FBQztBQUNIO0FBRUEsU0FBUyxxQkFBK0I7Q0FHdEMsT0FBTyxJQUFJLFNBQVMsaUhBQU07RUFDeEIsUUFBUTtFQUNSLFNBQVM7R0FDUCxnQkFBZ0I7R0FDaEIsaUJBQWlCO0dBQ2pCLDBCQUEwQjtFQUM1QjtDQUNGLENBQUM7QUFDSDtBQUVBLGVBQXNCLFFBQVEsU0FBd0IsU0FBcUM7Q0FDekYsTUFBTSxTQUFTLFFBQVEsT0FBTyxZQUFZO0NBQzFDLElBQUksV0FBVyxTQUFTLFdBQVcsUUFDakMsT0FBTyxhQUFhLEtBQUssc0JBQXNCLEVBQUUsT0FBTyxZQUFZLENBQUM7Q0FLdkUsSUFBSTtDQUNKLElBQUk7RUFDRixhQUFhLElBQUksSUFBSSxRQUFRLEdBQUcsQ0FBQyxDQUFDO0NBQ3BDLFFBQVE7RUFDTixPQUFPLGlCQUFpQjtDQUMxQjtDQUtBLEtBRm1CLFFBQVEsUUFBUSxJQUFJLE1BQU0sS0FBSyxRQUM3QixlQUFlLE9BQU8sV0FBVyxnQkFBZ0IsRUFBRSxHQUN2QyxPQUFPLGlCQUFpQjtDQUV6RCxJQUFJLGVBQWUsbUJBQW1CLE9BQU8sYUFBYTtDQUMxRCxJQUFJLGVBQWUscUJBQXFCLE9BQU8sbUJBQW1CO0NBRWxFLE1BQU0sY0FBYyxXQUFXLE1BQU0sR0FBRztDQUN4QyxNQUFNLG1CQUE2QixDQUFDO0NBQ3BDLEtBQUssTUFBTSxjQUFjLGFBQWE7RUFDcEMsSUFBSSxlQUFlLElBQUk7RUFDdkIsSUFBSTtFQUNKLElBQUk7R0FDRixpQkFBaUIsbUJBQW1CLFVBQVU7RUFDaEQsUUFBUTtHQUNOLE9BQU8saUJBQWlCO0VBQzFCO0VBQ0EsSUFBSSxtQkFBbUIsTUFBTSxtQkFBbUIsS0FBSztFQUVyRCxJQUFJLG1CQUFtQixRQUFRLGVBQWUsU0FBUyxHQUFHLEtBQUssZUFBZSxTQUFTLElBQUksS0FBSyxlQUFlLFNBQVMsSUFBSSxLQUFLLGVBQWUsU0FBUyxHQUFHLEdBQzFKLE9BQU8saUJBQWlCO0VBRTFCLGlCQUFpQixLQUFLLGNBQWM7Q0FDdEM7Q0FHQSxNQUFNLFlBQVksTUFBTSxxQkFEUixRQUFRLFdBQVcsaUJBQWlCLFdBQVcsYUFBYSxLQUMvQixHQUFTLGdCQUFnQjtDQUN0RSxJQUFJLGNBQWMsTUFBTSxPQUFPLGlCQUFpQjtDQUVoRCxNQUFNLGdCQUFnQixRQUFRLFVBQVUsSUFBSSxDQUFDLENBQUMsWUFBWSxDQUFDLENBQUMsUUFBUSxPQUFPLEVBQUU7Q0FDN0UsTUFBTSxjQUFjLFdBQVc7Q0FDL0IsSUFBSSxnQkFBZ0IsS0FBQSxHQUFXLE9BQU8saUJBQWlCO0NBRXZELE1BQU0sY0FBYyxpQkFBaUIsT0FBTztDQUU1QyxNQUFNLFVBQWtDO0VBQ3RDLGdCQUFnQjtFQUNoQixpQkFIbUIsa0JBQWtCLFNBQVMscUJBQXFCLGNBQWMsMEJBQTBCO0VBSTNHLDBCQUEwQjtDQUM1QjtDQUVBLElBQUksV0FBVyxRQUFRLE9BQU8sSUFBSSxTQUFTLE1BQU07RUFBRSxRQUFRO0VBQUs7Q0FBUSxDQUFDO0NBRXpFLElBQUk7Q0FDSixJQUFJO0VBQ0YsTUFBTSxTQUFTLE1BQU0sU0FBUyxVQUFVLElBQUk7RUFDNUMsT0FBTyxJQUFJLFdBQVcsT0FBTyxVQUFVO0VBQ3ZDLEtBQUssSUFBSSxNQUFNO0NBQ2pCLFFBQVE7RUFDTixPQUFPLGlCQUFpQjtDQUMxQjtDQUNBLE9BQU8sSUFBSSxTQUFTLE1BQU07RUFBRSxRQUFRO0VBQUs7Q0FBUSxDQUFDO0FBQ3BEIn0=